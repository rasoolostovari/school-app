const express = require('express');
const router = express.Router();
const db = require('../../config/database');
const {
  authenticate,
  authorize,
  assertSameSchool,
  assertTeacherOfStudent,
  forbiddenError,
} = require('../../middleware/auth');
const { getParentChildIds, getStudentParentIds, isParentOfStudent } = require('../../utils/parentLinkHelper');
const { emitToUsers, emitToSchoolRole, emitToSchoolAdmins, emitNotifications } = require('../../utils/realtime');
const { logAudit } = require('../../utils/auditLogger');
const { blockInPilot } = require('../../middleware/pilotGuard');

// In-memory registry of server-issued Shaparak payment authorities per installment (SEC-FIN-001)
const issuedAuthorities = new Map();

router.use(authenticate);

/**
 * GET /api/v1/finance/ledger
 * Returns tuition summary and list of installments without side effects on read (#8/F2, #10/F12)
 */
router.get('/ledger', async (req, res, next) => {
  try {
    let studentId = req.user.id;

    const callerRole = String(req.user.role || '').toLowerCase();
    if (callerRole === 'counselor') {
      throw forbiddenError(
        'مشاور تحصیلی مجاز به مشاهده اطلاعات مالی دانش‌آموزان نیست',
        'Counselors are not permitted to access financial ledgers',
      );
    }

    if (callerRole === 'student') {
      if (req.query.student_id && req.query.student_id !== req.user.id) {
        throw forbiddenError('شما فقط مجاز به مشاهده وضعیت مالی خودتان هستید');
      }
      studentId = req.user.id;
    } else if (callerRole === 'parent') {
      const childIds = await getParentChildIds(req.user, req.user.school_id);
      const requestedId = req.query.student_id || childIds[0];
      if (!requestedId || !childIds.includes(String(requestedId))) {
        throw forbiddenError('شما فقط مجاز به مشاهده وضعیت مالی فرزند خود هستید');
      }
      studentId = requestedId;
    } else if (req.query.student_id && req.query.student_id !== req.user.id) {
      const targetStudent = await assertTeacherOfStudent(req.user, req.query.student_id);
      assertSameSchool(req.user, targetStudent);
      studentId = targetStudent.id;
    }

    const student = await db('users').where('id', studentId).first();
    if (!student) {
      return res.status(404).json({ success: false, message: 'دانش‌آموز یافت نشد' });
    }
    assertSameSchool(req.user, student);

    const ledger = await db('tuition_ledgers')
      .where('student_id', studentId)
      .first();

    const rawInstallments = ledger
      ? await db('tuition_installments')
          .where('ledger_id', ledger.id)
          .orderBy('installment_number', 'asc')
      : [];

    // Data minimization (PRIV-012): redact bank receipt URLs, bank names, and tracking numbers for regular teachers
    const installments = callerRole === 'teacher'
      ? rawInstallments.map((inst) => ({
          ...inst,
          tracking_number: null,
          receipt_url: null,
          bank_name: null,
        }))
      : rawInstallments;

    res.json({
      success: true,
      data: {
        student: {
          id: student.id,
          display_name: student.display_name,
          student_code: student.student_code || 'STD-140301',
        },
        ledger: ledger || null,
        installments,
      },
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/v1/finance/pay-installment/:id
 * Submit payment receipt & tracking number for an installment (#8/F2)
 */
router.post('/pay-installment/:id', async (req, res, next) => {
  try {
    const { id } = req.params;
    const { tracking_number, bank_name, receipt_url } = req.body;

    const installment = await db('tuition_installments').where('id', id).first();
    if (!installment) {
      return res.status(404).json({ success: false, message: 'قسط مورد نظر یافت نشد' });
    }

    const ledger = await db('tuition_ledgers').where('id', installment.ledger_id).first();
    if (!ledger) {
      return res.status(404).json({ success: false, message: 'دفتر کل شهریه یافت نشد' });
    }

    const student = await db('users').where('id', ledger.student_id).first();
    assertSameSchool(req.user, student);

    const callerRole = String(req.user.role || '').toLowerCase();
    if (callerRole === 'counselor' || callerRole === 'teacher') {
      throw forbiddenError(
        'شما مجاز به ثبت یا تغییر تراکنش‌های مالی دانش‌آموزان نیستید',
        'Teachers and counselors are not permitted to submit financial transactions',
      );
    }

    if (callerRole === 'student') {
      if (ledger.student_id !== req.user.id) {
        throw forbiddenError('شما فقط مجاز به ثبت فیش برای اقساط خودتان هستید');
      }
    } else if (callerRole === 'parent') {
      const isLinked = await isParentOfStudent(req.user, ledger.student_id, req.user.school_id);
      if (!isLinked) {
        throw forbiddenError('شما فقط مجاز به ثبت فیش برای فرزند خود هستید');
      }
    } else {
      await assertTeacherOfStudent(req.user, ledger.student_id);
    }

    await db('tuition_installments')
      .where('id', id)
      .update({
        status: 'submitted',
        tracking_number: tracking_number || 'TRX-' + Date.now().toString().slice(-6),
        bank_name: bank_name || 'درگاه شتاب / فیش بانکی',
        receipt_url: receipt_url || null,
        paid_at: new Date().toLocaleDateString('fa-IR'),
      });

    try {
      const finStaff = await db('users')
        .where({ school_id: req.user.school_id })
        .whereIn('role', ['financial_officer', 'accountant', 'admin', 'manager', 'school_admin', 'principal'])
        .pluck('id');
      const { allParentIds: parentIds } = await getStudentParentIds([ledger.student_id], req.user.school_id);
      const notifyIds = Array.from(new Set(finStaff)).filter((uid) => uid !== req.user.id);
      if (notifyIds.length > 0) {
        const nowIso = new Date().toISOString();
        const notifRows = notifyIds.map((uid) => ({
          id: generateId(),
          user_id: uid,
          type: 'finance',
          title: 'ثبت فیش واریزی شهریه جدید',
          body: `فیش پرداختی قسط ${installment.installment_number} برای ${student.display_name || 'دانش‌آموز'} در صف تایید است`,
          data: JSON.stringify({ installment_id: id, ledger_id: ledger.id, student_id: ledger.student_id }),
          is_read: false,
          created_at: nowIso,
        }));
        await db('notifications').insert(notifRows).catch(() => {});
        emitNotifications(notifRows);
      }
      const payload = { installment_id: id, ledger_id: ledger.id, student_id: ledger.student_id, status: 'submitted' };
      emitToUsers([ledger.student_id, ...parentIds, ...finStaff], 'finance:updated', payload);
      emitToSchoolRole(req.user.school_id, ['financial_officer', 'accountant'], 'finance:updated', payload);
      emitToSchoolAdmins(req.user.school_id, 'finance:updated', payload);
    } catch (_e) {}

    res.json({
      success: true,
      message: 'فیش واریزی با موفقیت ثبت شد و در صف تایید حسابداری قرار گرفت! ✅',
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/v1/finance/verify-installment/:id
 * School administrator/manager or financial officer verifies payment (#9/F7)
 */
router.post('/verify-installment/:id', authorize('admin', 'manager', 'financial_officer', 'accountant'), async (req, res, next) => {
  try {
    const { id } = req.params;
    const installment = await db('tuition_installments').where('id', id).first();
    if (!installment) {
      return res.status(404).json({ success: false, message: 'قسط یافت نشد' });
    }

    const ledger = await db('tuition_ledgers').where('id', installment.ledger_id).first();
    if (!ledger) {
      return res.status(404).json({ success: false, message: 'دفتر کل شهریه یافت نشد' });
    }

    const student = await db('users').where('id', ledger.student_id).first();
    assertSameSchool(req.user, student);

    if (installment.status === 'verified') {
      return res.status(409).json({
        success: false,
        message: 'این قسط قبلاً تایید و در مانده حساب اعمال شده است',
      });
    }

    await db.transaction(async (trx) => {
      const updatedRows = await trx('tuition_installments')
        .where({ id })
        .whereNot('status', 'verified')
        .update({
          status: 'verified',
          verified_by: req.user.id,
        });

      if (!updatedRows) {
        const conflictErr = new Error('این قسط قبلاً تایید و در مانده حساب اعمال شده است');
        conflictErr.statusCode = 409;
        throw conflictErr;
      }

      const freshLedger = await trx('tuition_ledgers').where('id', ledger.id).first();
      const newPaid = Number(freshLedger.paid_amount || 0) + Number(installment.amount || 0);
      const newBalance = Math.max(0, Number(freshLedger.balance || 0) - Number(installment.amount || 0));
      await trx('tuition_ledgers').where('id', ledger.id).update({
        paid_amount: newPaid,
        balance: newBalance,
        status: newBalance === 0 ? 'settled' : 'partial',
      });
    });

    logAudit({
      userId: req.user.id,
      userName: req.user.display_name,
      userRole: req.user.role,
      action: 'VERIFY_INSTALLMENT',
      module: 'FINANCE',
      targetId: id,
      details: { ledger_id: ledger.id, student_id: ledger.student_id, amount: installment.amount },
      ip: req.ip,
    });

    try {
      const { allParentIds: parentIds } = await getStudentParentIds([ledger.student_id], req.user.school_id);
      const notifyIds = Array.from(new Set([ledger.student_id, ...parentIds]));
      const nowIso = new Date().toISOString();
      const notifRows = notifyIds.map((uid) => ({
        id: generateId(),
        user_id: uid,
        type: 'finance',
        title: 'تایید پرداخت شهریه',
        body: `پرداخت قسط ${installment.installment_number} برای ${student.display_name || 'دانش‌آموز'} تایید و تسویه شد`,
        data: JSON.stringify({ installment_id: id, ledger_id: ledger.id, student_id: ledger.student_id }),
        is_read: false,
        created_at: nowIso,
      }));
      await db('notifications').insert(notifRows).catch(() => {});
      emitNotifications(notifRows);
      const payload = { installment_id: id, ledger_id: ledger.id, student_id: ledger.student_id, status: 'verified' };
      emitToUsers(notifyIds, 'finance:updated', payload);
      emitToSchoolRole(req.user.school_id, ['financial_officer', 'accountant'], 'finance:updated', payload);
      emitToSchoolAdmins(req.user.school_id, 'finance:updated', payload);
    } catch (_e) {}

    res.json({ success: true, message: 'فیش واریزی تایید شد و مانده حساب به‌روزرسانی گردید.' });
  } catch (err) {
    next(err);
  }
});

const { validateIranianSheba } = require('../../utils/iranianValidators');
const { generateId } = require('../../utils/dbHelpers');
const smsGateway = require('../../services/smsGateway');

/**
 * POST /api/v1/finance/validate-sheba
 * Validates a 26-character Iranian IBAN (شماره شبا) via ISO-7064 Mod-97-10 and returns issuing bank
 */
router.post('/validate-sheba', async (req, res, next) => {
  try {
    const callerRole = String(req.user.role || '').toLowerCase();
    if (callerRole === 'counselor') {
      throw forbiddenError('مشاور تحصیلی مجاز به دسترسی به ماژول مالی نیست');
    }
    const { sheba } = req.body;
    const result = validateIranianSheba(sheba);
    res.json({
      success: result.valid,
      message: result.valid ? `شماره شبا معتبر است (${result.bank_name})` : result.reason,
      data: result,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/v1/finance/create-ledger
 * Creates (or optionally updates if completely unpaid) a tuition ledger with discounts,
 * optional down payment, flexible installment count (1..12), and custom due date.
 */
router.post('/create-ledger', authorize('admin', 'manager', 'financial_officer', 'accountant'), async (req, res, next) => {
  try {
    const {
      student_id,
      total_amount = 450000000,
      academic_year = '1404-1405',
      discount_type = 'none',
      discount_value = 0,
      discount_amount: rawDiscountAmount,
      discount_reason = '',
      installment_count = 3,
      down_payment_amount = 0,
      first_due_date = '1404/07/15',
      replace_if_unpaid = false,
      notes = '',
    } = req.body || {};

    if (!student_id) {
      return res.status(400).json({ success: false, message: 'شناسه دانش‌آموز الزامی است' });
    }

    const totalRial = Math.round(Number(total_amount));
    if (!Number.isFinite(totalRial) || totalRial <= 0) {
      return res.status(400).json({ success: false, message: 'مبلغ شهریه مصوب باید عددی مثبت باشد' });
    }

    let discountRial = 0;
    if (discount_type === 'percent') {
      const pct = Number(discount_value);
      if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
        return res.status(400).json({ success: false, message: 'درصد تخفیف باید بین ۰ تا ۱۰۰ باشد' });
      }
      discountRial = Math.round((totalRial * pct) / 100);
    } else if (discount_type === 'fixed') {
      const fixed = Math.round(Number(discount_value));
      if (!Number.isFinite(fixed) || fixed < 0 || fixed > totalRial) {
        return res.status(400).json({ success: false, message: 'مبلغ تخفیف باید بین ۰ تا کل شهریه باشد' });
      }
      discountRial = fixed;
    } else if (rawDiscountAmount !== undefined && Number(rawDiscountAmount) > 0) {
      const direct = Math.round(Number(rawDiscountAmount));
      if (!Number.isFinite(direct) || direct < 0 || direct > totalRial) {
        return res.status(400).json({ success: false, message: 'مبلغ تخفیف نامعتبر است' });
      }
      discountRial = direct;
    }

    const netRial = Math.max(0, totalRial - discountRial);
    const count = Math.min(12, Math.max(1, Math.round(Number(installment_count) || 3)));
    const downPayment = Math.round(Number(down_payment_amount) || 0);
    if (downPayment < 0 || downPayment > netRial) {
      return res.status(400).json({ success: false, message: 'مبلغ پیش‌پرداخت نمی‌تواند بیشتر از مبلغ خالص شهریه باشد' });
    }

    const student = await db('users')
      .where({ id: student_id, school_id: req.user.school_id, role: 'student' })
      .first();
    if (!student) {
      return res.status(404).json({ success: false, message: 'دانش‌آموز در این مدرسه یافت نشد' });
    }
    assertSameSchool(req.user, student);

    // Build due date helper (increments Shamsi month smoothly from first_due_date)
    const addShamsiMonths = (baseDateStr, offsetMonths) => {
      const clean = String(baseDateStr || '1404/07/15').trim().replace(/-/g, '/');
      const m = clean.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/);
      if (!m) return clean || '1404/07/15';
      let y = Number(m[1]);
      let mo = Number(m[2]) + offsetMonths;
      const d = Math.min(Number(m[3]), 29);
      while (mo > 12) { mo -= 12; y += 1; }
      return `${y}/${String(mo).padStart(2, '0')}/${String(d).padStart(2, '0')}`;
    };

    const buildInstallments = (ledgerId) => {
      if (netRial === 0) {
        return [{
          id: generateId(),
          ledger_id: ledgerId,
          installment_number: 1,
          title: notes ? `بورسیه کامل — ${notes}` : 'بورسیه کامل / تخفیف ۱۰۰ درصدی',
          amount: 0,
          due_date: addShamsiMonths(first_due_date, 0),
          status: 'verified',
          paid_at: new Date().toLocaleDateString('fa-IR'),
          verified_by: req.user.id,
        }];
      }

      if (count === 1) {
        return [{
          id: generateId(),
          ledger_id: ledgerId,
          installment_number: 1,
          title: notes ? `پرداخت نقدی یکجا — ${notes}` : 'پرداخت نقدی یکجای شهریه سال تحصیلی',
          amount: netRial,
          due_date: addShamsiMonths(first_due_date, 0),
          status: 'pending',
        }];
      }

      const monthStep = count <= 3 ? 2 : 1;
      const list = [];
      let remaining = netRial;
      let startIdx = 1;
      let restCount = count;

      if (downPayment > 0 && downPayment < netRial) {
        list.push({
          id: generateId(),
          ledger_id: ledgerId,
          installment_number: 1,
          title: notes ? `پیش‌پرداخت ثبت‌نام — ${notes}` : 'پیش‌پرداخت ثبت‌نام و خدمات آموزشی',
          amount: downPayment,
          due_date: addShamsiMonths(first_due_date, 0),
          status: 'pending',
        });
        remaining -= downPayment;
        startIdx = 2;
        restCount = count - 1;
      }

      const perInstallment = Math.floor(remaining / restCount);
      for (let i = 0; i < restCount; i++) {
        const instNum = startIdx + i;
        const isLast = i === restCount - 1;
        const amt = isLast ? remaining - perInstallment * (restCount - 1) : perInstallment;
        list.push({
          id: generateId(),
          ledger_id: ledgerId,
          installment_number: instNum,
          title: isLast
            ? (notes ? `قسط ${instNum} و تسویه نهایی — ${notes}` : `قسط ${instNum} و تسویه نهایی سال تحصیلی`)
            : (notes ? `قسط ${instNum} — ${notes}` : `قسط ${instNum} شهریه و خدمات آموزشی`),
          amount: amt,
          due_date: addShamsiMonths(first_due_date, (instNum - 1) * monthStep),
          status: 'pending',
        });
      }
      return list;
    };

    let ledger = await db('tuition_ledgers').where({ student_id: student.id }).first();
    let updatedExisting = false;

    if (ledger && replace_if_unpaid) {
      const hasVerified = await db('tuition_installments')
        .where({ ledger_id: ledger.id, status: 'verified' })
        .first();
      if (Number(ledger.paid_amount || 0) > 0 || hasVerified) {
        return res.status(409).json({
          success: false,
          message: 'این دفترچه دارای پرداخت تاییدشده است و نمی‌توان آن را بازنویسی کرد',
        });
      }

      await db.transaction(async (trx) => {
        await trx('tuition_installments').where({ ledger_id: ledger.id }).del();
        await trx('tuition_ledgers').where({ id: ledger.id }).update({
          academic_year,
          total_amount: totalRial,
          paid_amount: 0,
          discount_amount: discountRial,
          discount_reason: discountRial > 0 ? String(discount_reason || 'تخفیف شهریه').slice(0, 200) : null,
          balance: netRial,
          status: netRial === 0 ? 'settled' : 'unpaid',
        });
        await trx('tuition_installments').insert(buildInstallments(ledger.id));
        ledger = await trx('tuition_ledgers').where({ id: ledger.id }).first();
      });
      updatedExisting = true;
    } else if (!ledger) {
      await db.transaction(async (trx) => {
        const ledgerId = generateId();
        await trx('tuition_ledgers').insert({
          id: ledgerId,
          student_id: student.id,
          academic_year,
          total_amount: totalRial,
          paid_amount: 0,
          discount_amount: discountRial,
          discount_reason: discountRial > 0 ? String(discount_reason || 'تخفیف شهریه').slice(0, 200) : null,
          balance: netRial,
          status: netRial === 0 ? 'settled' : 'unpaid',
        });
        await trx('tuition_installments').insert(buildInstallments(ledgerId));
        ledger = await trx('tuition_ledgers').where({ id: ledgerId }).first();
      });
    } else {
      return res.status(409).json({
        success: false,
        message: 'برای این دانش‌آموز قبلاً دفترچه شهریه صادر شده است. برای اعمال تخفیف یا تغییر اقساط، گزینه‌ی «به‌روزرسانی دفترچه پرداخت‌نشده» را فعال کنید.',
      });
    }

    const installments = await db('tuition_installments')
      .where({ ledger_id: ledger.id })
      .orderBy('installment_number', 'asc');

    logAudit({
      userId: req.user.id,
      userName: req.user.display_name,
      userRole: req.user.role,
      action: updatedExisting ? 'UPDATE_TUITION_LEDGER' : 'CREATE_TUITION_LEDGER',
      module: 'FINANCE',
      targetId: ledger.id,
      details: {
        student_id: student.id,
        total_amount: totalRial,
        discount_amount: discountRial,
        discount_reason: discountRial > 0 ? discount_reason : null,
        net_amount: netRial,
        installment_count: count,
      },
      ip: req.ip,
    });

    try {
      const { allParentIds: parentIds } = await getStudentParentIds([student.id], req.user.school_id);
      const notifyIds = Array.from(new Set([student.id, ...parentIds]));
      const nowIso = new Date().toISOString();
      const notifRows = notifyIds.map((uid) => ({
        id: generateId(),
        user_id: uid,
        type: 'finance',
        title: updatedExisting ? 'به‌روزرسانی دفترچه اقساط شهریه' : 'صدور دفترچه اقساط شهریه',
        body: `دفترچه شهریه سال تحصیلی ${academic_year}${discountRial > 0 ? ` با تخفیف ${discountRial.toLocaleString('fa-IR')} ریال` : ''} (${installments.length} قسط) برای ${student.display_name || 'دانش‌آموز'} ${updatedExisting ? 'به‌روزرسانی' : 'صادر'} شد`,
        data: JSON.stringify({ ledger_id: ledger.id, student_id: student.id }),
        is_read: false,
        created_at: nowIso,
      }));
      await db('notifications').insert(notifRows).catch(() => {});
      emitNotifications(notifRows);
      emitToUsers(notifyIds, 'finance:updated', { ledger_id: ledger.id, student_id: student.id });
    } catch (_e) {}

    res.status(updatedExisting ? 200 : 201).json({
      success: true,
      message: updatedExisting
        ? 'دفترچه شهریه، تخفیف و اقساط با موفقیت به‌روزرسانی شد ✅'
        : `دفتر کل شهریه و تقسیط ${installments.length} مرحله‌ای با موفقیت صادر شد ✅`,
      data: { ledger, installments },
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/v1/finance/initiate-payment/:id
 * Initiates an Iranian Shaparak IPG payment session (Zarinpal / Behpardakht Mellat / Saman SEP)
 */
router.post('/initiate-payment/:id', blockInPilot('پرداخت واقعی از درگاه شاپرک'), async (req, res, next) => {
  try {
    const { id } = req.params;
    const { gateway = 'behpardakht_mellat', school_sheba = 'IR062960000000100324200001' } = req.body || {};

    const callerRole = String(req.user.role || '').toLowerCase();
    if (callerRole === 'counselor' || callerRole === 'teacher') {
      throw forbiddenError('شما مجاز به آغاز تراکنش مالی نیستید');
    }

    const installment = await db('tuition_installments').where({ id }).first();
    if (!installment) {
      return res.status(404).json({ success: false, message: 'قسط مورد نظر یافت نشد' });
    }

    const ledger = await db('tuition_ledgers').where({ id: installment.ledger_id }).first();
    if (!ledger) {
      return res.status(404).json({ success: false, message: 'دفتر کل شهریه یافت نشد' });
    }

    const student = await db('users')
      .where({ id: ledger.student_id, school_id: req.user.school_id })
      .first();
    if (!student) {
      throw forbiddenError('دسترسی به اطلاعات مالی مدرسه دیگر مجاز نیست');
    }
    assertSameSchool(req.user, student);

    if (callerRole === 'student' && ledger.student_id !== req.user.id) {
      throw forbiddenError('شما فقط مجاز به پرداخت اقساط خودتان هستید');
    }
    if (callerRole === 'parent') {
      const isLinked = await isParentOfStudent(req.user, ledger.student_id, req.user.school_id);
      if (!isLinked) {
        throw forbiddenError('شما فقط مجاز به پرداخت اقساط فرزند خود هستید');
      }
    }

    if (installment.status === 'verified') {
      return res.status(409).json({
        success: false,
        message: 'این قسط قبلاً پرداخت و تسویه شده است',
      });
    }

    const shebaInfo = validateIranianSheba(school_sheba);
    const authority = `A00000000000000000000000000${Date.now().toString().slice(-9)}`;
    const amountRial = Number(installment.amount) || 0;
    const amountToman = Math.round(amountRial / 10);

    // Record server-issued authority for this installment (SEC-FIN-001)
    issuedAuthorities.set(String(installment.id), {
      authority,
      studentId: ledger.student_id,
      schoolId: req.user.school_id,
      amountRial,
      issuedAt: Date.now(),
    });

    res.json({
      success: true,
      message: 'نشست پرداخت امن شاپرک ایجاد شد',
      data: {
        installment_id: installment.id,
        installment_number: installment.installment_number,
        student_name: student.display_name,
        authority,
        gateway_code: gateway,
        gateway_title:
          gateway === 'zarinpal'
            ? 'درگاه پرداخت اینترنتی زرین‌پال (شاپرک)'
            : 'درگاه پرداخت اینترنتی به‌پرداخت ملت (شاپرک)',
        terminal_id: 'SHP-9841023',
        amount_rial: amountRial,
        amount_toman: amountToman,
        treasury_sheba: shebaInfo.formatted,
        treasury_sheba_valid: shebaInfo.valid,
        treasury_bank_name: shebaInfo.bank_name || 'بانک مرکزی / خزانه مدرسه',
        payment_url: `/dashboard/smart-operations?tab=shaparak&authority=${authority}&installment=${installment.id}`,
      },
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/v1/finance/callback-verify/:id
 * Verifies Shaparak IPG callback and settles the installment & ledger balance atomically
 */
router.post('/callback-verify/:id', blockInPilot('تایید تراکنش واقعی شاپرک'), async (req, res, next) => {
  try {
    const { id } = req.params;
    const { authority, card_pan = '6037-9975-****-4812', status = 'OK' } = req.body || {};

    const callerRole = String(req.user.role || '').toLowerCase();
    if (callerRole === 'counselor' || callerRole === 'teacher') {
      throw forbiddenError('شما مجاز به تایید تراکنش مالی شاپرک نیستید');
    }

    if (status !== 'OK') {
      return res.status(400).json({
        success: false,
        message: 'تراکنش توسط پرداخت‌کننده لغو شد یا با خطای شاپرک مواجه گردید',
      });
    }

    const installment = await db('tuition_installments').where({ id }).first();
    if (!installment) {
      return res.status(404).json({ success: false, message: 'قسط یافت نشد' });
    }

    const ledger = await db('tuition_ledgers').where({ id: installment.ledger_id }).first();
    if (!ledger) {
      return res.status(404).json({ success: false, message: 'دفتر کل شهریه یافت نشد' });
    }

    const student = await db('users')
      .where({ id: ledger.student_id, school_id: req.user.school_id })
      .first();
    if (!student) {
      throw forbiddenError('دسترسی به اطلاعات مالی مدرسه دیگر مجاز نیست');
    }
    assertSameSchool(req.user, student);

    // Ownership & role enforcement (SEC-FIN-001)
    if (callerRole === 'student') {
      if (ledger.student_id !== req.user.id) {
        throw forbiddenError('شما فقط مجاز به تایید پرداخت اقساط خودتان هستید');
      }
    } else if (callerRole === 'parent') {
      const isLinked = await isParentOfStudent(req.user, ledger.student_id, req.user.school_id);
      if (!isLinked) {
        throw forbiddenError('شما فقط مجاز به تایید پرداخت اقساط فرزند خود هستید');
      }
    } else if (!['admin', 'manager', 'financial_officer', 'accountant'].includes(callerRole)) {
      throw forbiddenError('نقش کاربری شما مجاز به تایید تراکنش مالی نیست');
    }

    if (installment.status === 'verified') {
      return res.status(409).json({
        success: false,
        message: 'این قسط قبلاً تسویه شده و در مانده حساب منظور گردیده است',
      });
    }

    // Verify that `authority` was genuinely issued by `/initiate-payment/:id` (SEC-FIN-001)
    const issuedSession = issuedAuthorities.get(String(installment.id));
    if (
      !authority ||
      typeof authority !== 'string' ||
      !issuedSession ||
      issuedSession.authority !== authority.trim()
    ) {
      return res.status(403).json({
        success: false,
        message: 'کد مرجع درگاه شاپرک (Authority) نامعتبر است یا نشست پرداختی برای این قسط آغاز نشده است',
      });
    }

    const refId = `SHP-${Date.now().toString().slice(-8)}`;
    const maskedPan = String(card_pan || '6037-99**-****-1234').replace(/^(\d{4})[\d*-]+(\d{4})$/, '$1-****-****-$2');
    const shamsiDate = new Date().toLocaleDateString('fa-IR');

    let newBalance = 0;
    await db.transaction(async (trx) => {
      const updatedRows = await trx('tuition_installments')
        .where({ id })
        .whereNot('status', 'verified')
        .update({
          status: 'verified',
          tracking_number: refId,
          bank_name: `شاپرک آنلاین (${maskedPan})`,
          paid_at: shamsiDate,
          verified_by: req.user.id,
        });

      if (!updatedRows) {
        const conflictErr = new Error('این قسط قبلاً تسویه شده و در مانده حساب منظور گردیده است');
        conflictErr.statusCode = 409;
        throw conflictErr;
      }

      const freshLedger = await trx('tuition_ledgers').where({ id: ledger.id }).first();
      const newPaid = Number(freshLedger.paid_amount || 0) + Number(installment.amount || 0);
      newBalance = Math.max(0, Number(freshLedger.balance || 0) - Number(installment.amount || 0));

      await trx('tuition_ledgers').where({ id: ledger.id }).update({
        paid_amount: newPaid,
        balance: newBalance,
        status: newBalance === 0 ? 'settled' : 'partial',
      });
    });

    issuedAuthorities.delete(String(installment.id));

    // Send instant pattern SMS receipt to parent/student
    try {
      let stSettings = {};
      try { stSettings = typeof student.settings === 'string' ? JSON.parse(student.settings) : (student.settings || {}); } catch (_e) {}
      const targetPhone = stSettings.parent_phone || student.phone || '09120000000';
      await smsGateway.sendTuitionReceiptAlert({
        schoolId: req.user.school_id,
        parentPhone: targetPhone,
        studentName: student.display_name,
        amountRial: installment.amount,
        refId,
      });
    } catch (_smsErr) {}

    logAudit({
      userId: req.user.id,
      userName: req.user.display_name,
      userRole: req.user.role,
      action: 'SHAPARAK_ONLINE_SETTLEMENT',
      module: 'FINANCE',
      targetId: id,
      details: {
        ledger_id: ledger.id,
        student_id: ledger.student_id,
        amount_rial: installment.amount,
        authority: authority || 'DIRECT',
        shaparak_ref_id: refId,
        masked_card_pan: maskedPan,
      },
      ip: req.ip,
    });

    try {
      const { allParentIds: parentIds } = await getStudentParentIds([ledger.student_id], req.user.school_id);
      const payload = { installment_id: id, ledger_id: ledger.id, student_id: ledger.student_id, status: 'verified' };
      emitToUsers([ledger.student_id, ...parentIds], 'finance:updated', payload);
      emitToSchoolRole(req.user.school_id, ['financial_officer', 'accountant'], 'finance:updated', payload);
      emitToSchoolAdmins(req.user.school_id, 'finance:updated', payload);
    } catch (_e) {}

    res.json({
      success: true,
      message: 'پرداخت آنلاین شاپرک با موفقیت تایید و به صورت آنی از بدهی شهریه کسر گردید ✅',
      data: {
        receipt: {
          shaparak_ref_id: refId,
          authority: authority || `A000000000${Date.now().toString().slice(-8)}`,
          masked_card_pan: maskedPan,
          student_name: student.display_name,
          student_code: student.student_code,
          installment_number: installment.installment_number,
          amount_rial: Number(installment.amount),
          amount_toman: Math.round(Number(installment.amount) / 10),
          paid_at: shamsiDate,
          new_ledger_balance_rial: newBalance,
          ledger_status: newBalance === 0 ? 'settled' : 'partial',
        },
      },
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;

