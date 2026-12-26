/**
 * ═══════════════════════════════════════════════════════════════════════════
 * EduConnect — Iranian Domestic Service SMS Gateway Adapter
 * Supports Pattern-Based (خط خدماتی پترن) SMS via Kavenegar / MeliPayamak / FarazSMS
 * with resilient local queue & audit ring-buffer for Iran National Intranet.
 * ═══════════════════════════════════════════════════════════════════════════
 */

const { normalizeIranianMobile } = require('../utils/iranianValidators');

const MAX_SMS_LOGS = 500;
const smsDispatchLog = [];

class SmsGatewayService {
  constructor() {
    this.provider = process.env.SMS_PROVIDER || 'kavenegar_service_line';
    this.apiKey = process.env.SMS_API_KEY || '';
    this.senderLine = process.env.SMS_SENDER_LINE || '3000770099';
    this.timeoutMs = 3500;
  }

  isLiveConfigured() {
    return Boolean(this.apiKey && this.provider !== 'mock');
  }

  async sendPatternSms({
    schoolId = null,
    receptor,
    template = 'educonnect-verify',
    tokens = {},
    messagePreview = '',
    category = 'transactional',
    metadata = {},
  }) {
    const normalizedPhone = normalizeIranianMobile(receptor);
    const targetReceptor = normalizedPhone.formatted || String(receptor || '').trim();
    const messageId = `SMS-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;

    let status = 'queued_invalid_phone';
    let mode = 'local_mock';
    let gatewayError = null;

    if (normalizedPhone.valid) {
      if (this.isLiveConfigured() && String(this.provider).toLowerCase().includes('kavenegar')) {
        mode = 'live_kavenegar';
        try {
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), this.timeoutMs);
          const params = new URLSearchParams({
            receptor: targetReceptor,
            template,
          });
          if (tokens.token1 != null) params.set('token', String(tokens.token1));
          if (tokens.token2 != null) params.set('token2', String(tokens.token2));
          if (tokens.token3 != null) params.set('token3', String(tokens.token3));
          const res = await fetch(`https://api.kavenegar.com/v1/${this.apiKey}/verify/lookup.json`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: params,
            signal: controller.signal,
          });
          clearTimeout(timeoutId);
          const data = await res.json().catch(() => ({}));
          status = data?.return?.status === 200 ? 'delivered_service_line' : 'failed_gateway';
          if (status !== 'delivered_service_line') {
            gatewayError = data?.return?.message || `HTTP ${res.status}`;
          }
        } catch (err) {
          status = 'failed_gateway';
          gatewayError = err.message;
        }
      } else {
        mode = 'local_mock';
        status = 'simulated_local_log';
      }
    }

    const entry = {
      id: messageId,
      school_id: schoolId,
      provider: this.provider,
      sender_line: this.senderLine,
      receptor: targetReceptor,
      valid_phone: normalizedPhone.valid,
      template,
      tokens,
      message_preview: messagePreview,
      category,
      mode,
      status,
      ...(gatewayError ? { error: gatewayError } : {}),
      dispatched_at: new Date().toISOString(),
      metadata,
    };

    smsDispatchLog.unshift(entry);
    if (smsDispatchLog.length > MAX_SMS_LOGS) {
      smsDispatchLog.pop();
    }

    return entry;
  }

  async sendAbsenceAlert({ schoolId, parentPhone, studentName, className, date }) {
    const shamsiDate = date || new Date().toLocaleDateString('fa-IR');
    const preview = `ولی گرامی، دانش‌آموز «${studentName}» در جلسه امروز (${shamsiDate}) کلاس «${className}» غایب ثبت شد. سامانه هوشمند ادوکانکت`;
    return this.sendPatternSms({
      schoolId,
      receptor: parentPhone,
      template: 'school-absence-alert',
      tokens: {
        token1: studentName,
        token2: className,
        token3: shamsiDate,
      },
      messagePreview: preview,
      category: 'attendance_alert',
    });
  }

  async sendTuitionReceiptAlert({ schoolId, parentPhone, studentName, amountRial, refId }) {
    const formattedRial = Number(amountRial || 0).toLocaleString('fa-IR');
    const preview = `ولی گرامی «${studentName}»، پرداخت شهریه به مبلغ ${formattedRial} ریال از طریق شاپرک با کد رهگیری ${refId} با موفقیت تسویه شد.`;
    return this.sendPatternSms({
      schoolId,
      receptor: parentPhone,
      template: 'shaparak-tuition-settled',
      tokens: {
        token1: studentName,
        token2: formattedRial,
        token3: refId,
      },
      messagePreview: preview,
      category: 'finance_receipt',
    });
  }

  getRecentDispatches(schoolId, limit = 50) {
    return smsDispatchLog
      .filter((item) => !schoolId || item.school_id === schoolId)
      .slice(0, limit);
  }
}

module.exports = new SmsGatewayService();
