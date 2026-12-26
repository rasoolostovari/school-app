const db = require('../../config/database');
const { insertAndReturn, updateAndReturn } = require('../../utils/dbHelpers');
const {
  isSchoolAdmin,
  assertOwnsClass,
  forbiddenError,
  notFoundError,
} = require('../../middleware/auth');
const {
  getParentChildIds,
  getStudentParentIds,
  getClassStudentIds,
  getClassTeacherIds,
} = require('../../utils/parentLinkHelper');
const {
  emitToUsers,
  emitToClassFeed,
  emitToSchoolAdmins,
  emitNotifications,
} = require('../../utils/realtime');

class QuizService {
  async assertQuizInClass(quizId, classId, currentUser = null, { allowEnrolled = false } = {}) {
    const quiz = await db('quizzes').where({ id: quizId }).first();
    if (!quiz) {
      throw notFoundError('کوییز یافت نشد');
    }
    if (classId && quiz.class_id !== classId) {
      throw forbiddenError('این آزمون متعلق به کلاس انتخاب‌شده نیست');
    }
    if (currentUser) {
      await assertOwnsClass(currentUser, quiz.class_id, { allowEnrolled });
    }
    return quiz;
  }

  async create(teacherId, classId, { title, description, duration_minutes, start_time, end_time, has_negative_marking, attachments, questions }, currentUser = null) {
    if (currentUser) {
      await assertOwnsClass(currentUser, classId);
    }

    const quiz = await insertAndReturn(db, 'quizzes', {
      class_id: classId,
      teacher_id: teacherId,
      title,
      description: description || null,
      duration_minutes: duration_minutes ? parseInt(duration_minutes, 10) : 30,
      start_time: start_time || null,
      end_time: end_time || null,
      has_negative_marking: !!has_negative_marking,
      attachments: JSON.stringify(attachments || []),
      is_published: true,
    });

    if (questions && Array.isArray(questions) && questions.length > 0) {
      for (let i = 0; i < questions.length; i++) {
        const q = questions[i];
        const hasTextOrImg = (q.question_text && q.question_text.trim()) || q.question_image_url;
        if (hasTextOrImg) {
          await insertAndReturn(db, 'quiz_questions', {
            quiz_id: quiz.id,
            question_text: (q.question_text && q.question_text.trim()) ? q.question_text.trim() : 'سوال تصویری',
            question_image_url: q.question_image_url || null,
            options: JSON.stringify(q.options || []),
            correct_option: String(q.correct_option ?? '0'),
            points: q.points || 1,
            order_index: i,
          });
        }
      }
    }

    try {
      const cls = await db('classes').where({ id: classId }).first('school_id', 'name');
      const schoolId = cls?.school_id || currentUser?.school_id || null;
      const studentIds = await getClassStudentIds(classId, schoolId);
      const { allParentIds: parentIds } = await getStudentParentIds(studentIds, schoolId);
      const notifs = [];
      for (const uid of studentIds) {
        const n = await insertAndReturn(db, 'notifications', {
          user_id: uid,
          type: 'quiz',
          title: 'آزمون آنلاین جدید',
          body: `آزمون "${title}" برای کلاس ${cls?.name || 'شما'} به اشتراک گذاشته شد`,
          data: JSON.stringify({ quiz_id: quiz.id, class_id: classId }),
        }).catch(() => null);
        if (n) notifs.push(n);
      }
      for (const pid of parentIds) {
        const n = await insertAndReturn(db, 'notifications', {
          user_id: pid,
          type: 'quiz',
          title: 'آزمون جدید فرزند شما',
          body: `آزمون "${title}" در کلاس ${cls?.name || ''} ایجاد شد`,
          data: JSON.stringify({ quiz_id: quiz.id, class_id: classId }),
        }).catch(() => null);
        if (n) notifs.push(n);
      }
      emitNotifications(notifs);
      const payload = { quiz_id: quiz.id, class_id: classId, title };
      emitToClassFeed(classId, 'quiz:created', payload);
      emitToUsers([...studentIds, ...parentIds], 'quiz:created', payload);
      if (schoolId) emitToSchoolAdmins(schoolId, 'quiz:created', payload);
    } catch (notifErr) {
      console.warn('Could not dispatch quiz notifications:', notifErr.message);
    }

    return quiz;
  }

  async getByClass(classId, role = null, userId = null, currentUser = null) {
    const normRole = String(role || '').toLowerCase();
    const isLearnerView = normRole === 'student' || normRole === 'parent';

    let query = db('quizzes').where({ class_id: classId });
    if (isLearnerView) {
      query = query.andWhere({ is_published: true });
    }
    const quizzes = await query.orderBy('created_at', 'desc');
    if (quizzes.length === 0) return quizzes;

    const quizIds = quizzes.map((q) => q.id);
    const [qCounts, attemptCounts] = await Promise.all([
      db('quiz_questions').whereIn('quiz_id', quizIds).select('quiz_id').count('id as count').groupBy('quiz_id'),
      db('quiz_attempts').whereIn('quiz_id', quizIds).select('quiz_id').count('id as count').groupBy('quiz_id'),
    ]);
    const qCountMap = new Map(qCounts.map((r) => [r.quiz_id, parseInt(r.count || 0, 10)]));
    const attemptCountMap = new Map(attemptCounts.map((r) => [r.quiz_id, parseInt(r.count || 0, 10)]));

    const attemptByQuiz = new Map();
    let childName = null;
    if (normRole === 'student' && userId) {
      const stuAttempts = await db('quiz_attempts').whereIn('quiz_id', quizIds).andWhere({ student_id: userId });
      for (const a of stuAttempts) attemptByQuiz.set(a.quiz_id, a);
    } else if (normRole === 'parent' && (currentUser || userId)) {
      const cls = await db('classes').where({ id: classId }).first('school_id');
      const childIds = await getParentChildIds(currentUser || userId, cls?.school_id || currentUser?.school_id);
      if (childIds.length > 0) {
        const childAttempts = await db('quiz_attempts').whereIn('quiz_id', quizIds).whereIn('student_id', childIds);
        for (const a of childAttempts) {
          if (!attemptByQuiz.has(a.quiz_id)) attemptByQuiz.set(a.quiz_id, a);
        }
        const childUser = await db('users').whereIn('id', childIds).first('display_name');
        if (childUser) childName = childUser.display_name;
      }
    }

    for (const q of quizzes) {
      if (typeof q.attachments === 'string') {
        try { q.attachments = JSON.parse(q.attachments); } catch (_e) { q.attachments = []; }
      } else if (!q.attachments) {
        q.attachments = [];
      }
      q.questions_count = qCountMap.get(q.id) || 0;
      q.attempts_count = attemptCountMap.get(q.id) || 0;
      if (isLearnerView) {
        const att = attemptByQuiz.get(q.id) || null;
        if (att && typeof att.answers === 'string') {
          try { att.answers_data = JSON.parse(att.answers); } catch (_e) { att.answers_data = {}; }
        }
        q.attempt = att;
        if (normRole === 'parent' && childName) q.child_name = childName;
      }
    }
    return quizzes;
  }

  async getById(quizId, userId, role, classId = null, currentUser = null) {
    const quiz = await db('quizzes')
      .join('classes', 'classes.id', 'quizzes.class_id')
      .where({ 'quizzes.id': quizId })
      .select(
        'quizzes.*',
        'classes.name as class_name',
        'classes.grade as class_grade',
        'classes.subject as class_subject',
        'classes.school_id as class_school_id',
        'classes.teacher_id as class_teacher_id'
      )
      .first();

    if (!quiz) return null;

    if (classId && quiz.class_id !== classId) {
      throw forbiddenError('این آزمون متعلق به کلاس انتخاب‌شده نیست');
    }

    const user = currentUser || await db('users').where({ id: userId }).first();
    const sameSchool = Boolean(user && user.school_id && quiz.class_school_id === user.school_id);
    const isOwnerOrSchoolAdmin = sameSchool && (
      quiz.teacher_id === userId
      || quiz.class_teacher_id === userId
      || isSchoolAdmin(user)
    );

    if (!sameSchool) {
      return {
        id: quiz.id,
        class_id: quiz.class_id,
        questions: [],
        attachments: [],
      };
    }

    if (typeof quiz.attachments === 'string') {
      try {
        quiz.attachments = JSON.parse(quiz.attachments);
      } catch (_e) {
        quiz.attachments = [];
      }
    } else if (!quiz.attachments) {
      quiz.attachments = [];
    }

    quiz.questions = await db('quiz_questions').where({ quiz_id: quizId }).orderBy('order_index');
    quiz.questions.forEach((q) => {
      q.options = typeof q.options === 'string' ? JSON.parse(q.options) : q.options;
      if (!isOwnerOrSchoolAdmin) {
        delete q.correct_option;
      }
    });

    if (role === 'student') {
      quiz.attempt = await db('quiz_attempts').where({ quiz_id: quizId, student_id: userId }).first();
      if (quiz.attempt && typeof quiz.attempt.answers === 'string') {
        try {
          quiz.attempt.answers_data = JSON.parse(quiz.attempt.answers);
        } catch (_e) {
          quiz.attempt.answers_data = {};
        }
      }
    } else if (String(role || '').toLowerCase() === 'parent') {
      const childIds = await getParentChildIds(user, quiz.class_school_id);
      quiz.attempt = childIds.length > 0
        ? (await db('quiz_attempts').where({ quiz_id: quizId }).whereIn('student_id', childIds).first() || null)
        : null;
      if (quiz.attempt && typeof quiz.attempt.answers === 'string') {
        try {
          quiz.attempt.answers_data = JSON.parse(quiz.attempt.answers);
        } catch (_e) {
          quiz.attempt.answers_data = {};
        }
      }
      if (childIds.length > 0) {
        const childUser = await db('users').whereIn('id', childIds).first('display_name');
        if (childUser) quiz.child_name = childUser.display_name;
      }
    }

    if (isOwnerOrSchoolAdmin) {
      quiz.attempts = await db('quiz_attempts')
        .join('users', 'users.id', 'quiz_attempts.student_id')
        .where({ quiz_id: quizId })
        .select(
          'quiz_attempts.*',
          'users.display_name as student_name',
          'users.student_code as student_code',
          'users.avatar_url as student_avatar',
          'users.phone as student_phone'
        )
        .orderBy('quiz_attempts.started_at', 'desc');

      quiz.attempts.forEach((att) => {
        if (typeof att.answers === 'string') {
          try {
            att.answers_data = JSON.parse(att.answers);
          } catch (_e) {
            att.answers_data = {};
          }
        }
      });

      try {
        const classStudents = await db('class_members')
          .join('users', 'users.id', 'class_members.user_id')
          .where({ 'class_members.class_id': quiz.class_id })
          .where(function () {
            this.where('class_members.role', 'student').orWhereNull('class_members.role');
          })
          .select(
            'users.id as student_id',
            'users.display_name as student_name',
            'users.student_code as student_code',
            'users.avatar_url as student_avatar',
            'users.phone as student_phone'
          );
        quiz.class_students = classStudents || [];
      } catch (_err) {
        quiz.class_students = [];
      }
    }

    return quiz;
  }

  async publish(quizId, classId = null, currentUser = null) {
    const quiz = await this.assertQuizInClass(quizId, classId, currentUser);
    const updated = await updateAndReturn(db, 'quizzes', { id: quizId }, { is_published: true });
    try {
      const cls = await db('classes').where({ id: quiz.class_id }).first('school_id');
      const schoolId = cls?.school_id || currentUser?.school_id || null;
      const studentIds = await getClassStudentIds(quiz.class_id, schoolId);
      const { allParentIds: parentIds } = await getStudentParentIds(studentIds, schoolId);
      const payload = { quiz_id: quizId, class_id: quiz.class_id, is_published: true };
      emitToClassFeed(quiz.class_id, 'quiz:published', payload);
      emitToUsers([...studentIds, ...parentIds], 'quiz:published', payload);
      if (schoolId) emitToSchoolAdmins(schoolId, 'quiz:published', payload);
    } catch (_e) {}
    return updated;
  }

  async shareQuiz(quizId, teacherId, { sendToAnnouncements = true, customMessage = '' } = {}, classId = null, currentUser = null) {
    await this.assertQuizInClass(quizId, classId, currentUser);

    const quiz = await db('quizzes')
      .join('classes', 'classes.id', 'quizzes.class_id')
      .where({ 'quizzes.id': quizId })
      .select('quizzes.*', 'classes.name as class_name', 'classes.grade as class_grade', 'classes.subject as class_subject', 'classes.school_id as class_school_id')
      .first();

    if (!quiz) {
      throw notFoundError('آزمون یافت نشد');
    }

    await db('quizzes').where({ id: quizId }).update({ is_published: true });

    let notifiedCount = 0;
    const schoolId = quiz.class_school_id || currentUser?.school_id || null;
    const studentIds = await getClassStudentIds(quiz.class_id, schoolId);
    const { allParentIds: parentIds } = await getStudentParentIds(studentIds, schoolId);
    try {
      const notifs = [];
      notifiedCount = studentIds.length;
      for (const uid of studentIds) {
        const n = await insertAndReturn(db, 'notifications', {
          user_id: uid,
          type: 'quiz',
          title: 'آزمون آنلاین: ' + quiz.title,
          body: customMessage || `آزمون آنلاین "${quiz.title}" هم‌اکنون فعال و آماده شرکت است (مدت: ${quiz.duration_minutes} دقیقه)`,
          data: JSON.stringify({ quiz_id: quiz.id, class_id: quiz.class_id }),
        }).catch(() => null);
        if (n) notifs.push(n);
      }
      for (const pid of parentIds) {
        const n = await insertAndReturn(db, 'notifications', {
          user_id: pid,
          type: 'quiz',
          title: 'برگزاری آزمون فرزند شما: ' + quiz.title,
          body: customMessage || `آزمون آنلاین "${quiz.title}" در کلاس ${quiz.class_name || ''} فعال شد (مدت: ${quiz.duration_minutes} دقیقه)`,
          data: JSON.stringify({ quiz_id: quiz.id, class_id: quiz.class_id }),
        }).catch(() => null);
        if (n) notifs.push(n);
      }
      emitNotifications(notifs);
    } catch (e) {
      console.warn('Error sending quiz notifications:', e.message);
    }

    let announcement = null;
    if (sendToAnnouncements) {
      try {
        announcement = await insertAndReturn(db, 'announcements', {
          teacher_id: teacherId,
          class_id: quiz.class_id,
          title: `📢 برگزاری آزمون آنلاین: ${quiz.title}`,
          content: customMessage || `دانش‌آموزان گرامی، آزمون آنلاین «${quiz.title}» برای کلاس شما به اشتراک گذاشته شد. مدت زمان آزمون ${quiz.duration_minutes} دقیقه می‌باشد. لطفاً از طریق منوی آزمون‌ها در آزمون شرکت فرمایید.`,
          attachments: quiz.attachments || '[]',
          is_pinned: true,
        }).catch(() => null);
      } catch (annErr) {
        console.warn('Could not create announcement for quiz:', annErr.message);
      }
    }

    const payload = { quiz_id: quizId, class_id: quiz.class_id, title: quiz.title };
    emitToClassFeed(quiz.class_id, 'quiz:shared', payload);
    emitToUsers([...studentIds, ...parentIds], 'quiz:shared', payload);
    if (announcement) {
      emitToClassFeed(quiz.class_id, 'announcement:new', { announcement_id: announcement.id, class_id: quiz.class_id, title: announcement.title });
      emitToUsers([...studentIds, ...parentIds], 'announcement:new', { announcement_id: announcement.id, class_id: quiz.class_id, title: announcement.title });
    }
    if (schoolId) emitToSchoolAdmins(schoolId, 'quiz:shared', payload);

    return {
      quizId,
      classId: quiz.class_id,
      className: quiz.class_name,
      notifiedCount,
      announcementCreated: !!announcement,
      shareLink: `/dashboard/quizzes?classId=${quiz.class_id}&quizId=${quiz.id}`,
    };
  }

  async startAttempt(quizId, studentId, classId = null, currentUser = null) {
    await this.assertQuizInClass(quizId, classId, currentUser, { allowEnrolled: true });

    const quiz = await db('quizzes').where({ id: quizId, is_published: true }).first();
    if (!quiz) {
      throw notFoundError('کوییز یافت نشد یا هنوز فعال نشده است');
    }

    const existing = await db('quiz_attempts').where({ quiz_id: quizId, student_id: studentId }).first();
    if (existing) {
      return existing;
    }

    try {
      return await insertAndReturn(db, 'quiz_attempts', {
        quiz_id: quizId,
        student_id: studentId,
        started_at: new Date().toISOString(),
        answers: '{}',
        score: 0,
        total_points: 0,
      });
    } catch (_err) {
      return db('quiz_attempts').where({ quiz_id: quizId, student_id: studentId }).first();
    }
  }

  async submitAttempt(quizId, studentId, body = {}, classId = null, currentUser = null) {
    await this.assertQuizInClass(quizId, classId, currentUser, { allowEnrolled: true });

    const quiz = await db('quizzes').where({ id: quizId, is_published: true }).first();
    if (!quiz) {
      throw notFoundError('کوییز یافت نشد');
    }

    let answers = {};
    let files = [];
    let note = '';
    let autoSubmitted = false;

    if (body && typeof body === 'object') {
      if (body.answers !== undefined) {
        answers = body.answers || {};
        files = body.files || [];
        note = body.note || '';
        autoSubmitted = !!body.auto_submitted;
      } else {
        answers = body;
      }
    }

    const existingAttempt = await db('quiz_attempts')
      .where({ quiz_id: quizId, student_id: studentId })
      .first();

    if (existingAttempt && existingAttempt.completed_at) {
      const e = new Error('پاسخنامه شما برای این آزمون قبلاً نهایی و ثبت شده است');
      e.statusCode = 409;
      throw e;
    }

    // Enforce server-side quiz duration limit with a 2-minute network grace window (BL-QUIZ-002 / FBA-017)
    // Note: auto_submitted flag from client must NOT bypass the server-side deadline!
    if (existingAttempt?.started_at && quiz.duration_minutes) {
      const startedMs = new Date(existingAttempt.started_at).getTime();
      const maxAllowedMs = (Number(quiz.duration_minutes) + 2) * 60 * 1000;
      if (!Number.isNaN(startedMs) && Date.now() - startedMs > maxAllowedMs) {
        const timeoutErr = new Error('مهلت زمانی شرکت در این آزمون به پایان رسیده است');
        timeoutErr.statusCode = 403;
        throw timeoutErr;
      }
    }

    const questions = await db('quiz_questions').where({ quiz_id: quizId });
    let score = 0;
    let totalPoints = 0;
    let correctCount = 0;
    let wrongCount = 0;
    let blankCount = 0;

    if (questions && questions.length > 0) {
      for (const q of questions) {
        totalPoints += q.points;
        const studentAns = answers[q.id];
        if (studentAns === q.correct_option) {
          correctCount++;
          score += q.points;
        } else if (studentAns !== undefined && studentAns !== null && studentAns !== '') {
          wrongCount++;
          if (quiz.has_negative_marking) {
            score -= (q.points / 3);
          }
        } else {
          blankCount++;
        }
      }

      score = Math.max(0, parseFloat(score.toFixed(2)));
      const totalQ = questions.length || 1;
      const percentage = quiz.has_negative_marking
        ? Math.max(0, parseFloat((((3 * correctCount - wrongCount) / (3 * totalQ)) * 100).toFixed(1)))
        : (totalPoints > 0 ? Math.round((score / totalPoints) * 100) : 0);

      const diagnostic = {
        correctCount,
        wrongCount,
        blankCount,
        percentage,
        has_negative_marking: !!quiz.has_negative_marking,
        submitted_answers: answers,
        student_files: files,
        student_note: note,
        auto_submitted: autoSubmitted,
        konkur_score: percentage,
      };

      const payload = {
        answers: JSON.stringify(diagnostic),
        score: Math.round(score),
        total_points: totalPoints,
        completed_at: new Date().toISOString(),
      };

      const currentAttempt = await db('quiz_attempts')
        .where({ quiz_id: quizId, student_id: studentId })
        .first();

      const savedAttempt = currentAttempt
        ? await updateAndReturn(db, 'quiz_attempts', { id: currentAttempt.id }, payload)
        : await insertAndReturn(db, 'quiz_attempts', {
            quiz_id: quizId,
            student_id: studentId,
            ...payload,
          });

      try {
        const cls = await db('classes').where({ id: quiz.class_id }).first('school_id', 'name');
        const schoolId = cls?.school_id || currentUser?.school_id || null;
        const teacherIds = await getClassTeacherIds(quiz.class_id, schoolId);
        const { allParentIds: parentIds } = await getStudentParentIds([studentId], schoolId);
        const studentName = currentUser?.display_name || (await db('users').where({ id: studentId }).first('display_name'))?.display_name || 'دانش‌آموز';
        const notifs = [];
        for (const tid of teacherIds) {
          const n = await insertAndReturn(db, 'notifications', {
            user_id: tid,
            type: 'quiz',
            title: 'ثبت پاسخنامه آزمون',
            body: `${studentName} در آزمون «${quiz.title}» شرکت کرد (نمره: ${payload.score}/${totalPoints})`,
            data: JSON.stringify({ quiz_id: quizId, class_id: quiz.class_id, student_id: studentId, score: payload.score }),
          }).catch(() => null);
          if (n) notifs.push(n);
        }
        for (const pid of parentIds) {
          const n = await insertAndReturn(db, 'notifications', {
            user_id: pid,
            type: 'quiz',
            title: 'نتیجه آزمون فرزند شما',
            body: `نمره ${studentName} در آزمون «${quiz.title}»: ${payload.score} از ${totalPoints}`,
            data: JSON.stringify({ quiz_id: quizId, class_id: quiz.class_id, student_id: studentId, score: payload.score }),
          }).catch(() => null);
          if (n) notifs.push(n);
        }
        emitNotifications(notifs);
        const evPayload = { quiz_id: quizId, class_id: quiz.class_id, student_id: studentId, score: payload.score };
        emitToUsers([...teacherIds, ...parentIds, studentId], 'quiz:submitted', evPayload);
        emitToClassFeed(quiz.class_id, 'quiz:submitted', evPayload);
        if (schoolId) emitToSchoolAdmins(schoolId, 'quiz:submitted', evPayload);
      } catch (_e) {}

      return savedAttempt;
    } else {
      const diagnostic = {
        is_file_exam: true,
        submitted_answers: answers,
        student_files: files,
        student_note: note,
        auto_submitted: autoSubmitted,
        submitted_at: new Date().toISOString(),
      };

      const payload = {
        answers: JSON.stringify(diagnostic),
        score: 0,
        total_points: 20,
        completed_at: new Date().toISOString(),
      };

      const currentAttempt = await db('quiz_attempts')
        .where({ quiz_id: quizId, student_id: studentId })
        .first();

      const savedAttempt = currentAttempt
        ? await updateAndReturn(db, 'quiz_attempts', { id: currentAttempt.id }, payload)
        : await insertAndReturn(db, 'quiz_attempts', {
            quiz_id: quizId,
            student_id: studentId,
            ...payload,
          });

      try {
        const cls = await db('classes').where({ id: quiz.class_id }).first('school_id', 'name');
        const schoolId = cls?.school_id || currentUser?.school_id || null;
        const teacherIds = await getClassTeacherIds(quiz.class_id, schoolId);
        const { allParentIds: parentIds } = await getStudentParentIds([studentId], schoolId);
        const studentName = currentUser?.display_name || (await db('users').where({ id: studentId }).first('display_name'))?.display_name || 'دانش‌آموز';
        const notifs = [];
        for (const tid of teacherIds) {
          const n = await insertAndReturn(db, 'notifications', {
            user_id: tid,
            type: 'quiz',
            title: 'دریافت پاسخنامه تشریحی/فایل آزمون',
            body: `${studentName} پاسخنامه آزمون «${quiz.title}» را ارسال کرد`,
            data: JSON.stringify({ quiz_id: quizId, class_id: quiz.class_id, student_id: studentId }),
          }).catch(() => null);
          if (n) notifs.push(n);
        }
        emitNotifications(notifs);
        const evPayload = { quiz_id: quizId, class_id: quiz.class_id, student_id: studentId };
        emitToUsers([...teacherIds, ...parentIds, studentId], 'quiz:submitted', evPayload);
        emitToClassFeed(quiz.class_id, 'quiz:submitted', evPayload);
        if (schoolId) emitToSchoolAdmins(schoolId, 'quiz:submitted', evPayload);
      } catch (_e) {}

      return savedAttempt;
    }
  }
}

module.exports = new QuizService();
