const config = require('../config');

// In-memory daily quota tracker per user when PILOT_MODE=true
// Map key: `${userId}:${YYYY-MM-DD}` -> count
const aiDailyUsage = new Map();

function isPilotMode() {
  return String(process.env.PILOT_MODE || '').trim().toLowerCase() === 'true';
}

function getPilotLimits() {
  const aiDailyLimit = Math.max(1, parseInt(process.env.PILOT_AI_DAILY_LIMIT, 10) || config.pilot?.aiDailyLimit || 10);
  const maxUploadBytes = Math.max(
    1024 * 1024,
    parseInt(process.env.PILOT_MAX_UPLOAD_BYTES, 10) || config.pilot?.maxUploadBytes || 25 * 1024 * 1024
  );
  const maxLiveParticipants = Math.max(
    2,
    parseInt(process.env.PILOT_MAX_LIVE_PARTICIPANTS, 10) || config.pilot?.maxLiveParticipants || 10
  );
  return {
    ai_daily_per_user: aiDailyLimit,
    max_upload_bytes: maxUploadBytes,
    max_upload_mb: Math.round((maxUploadBytes / (1024 * 1024)) * 10) / 10,
    max_live_participants: maxLiveParticipants,
  };
}

function getPilotStatus() {
  const enabled = isPilotMode();
  return {
    enabled,
    limits: getPilotLimits(),
    locked_features: enabled
      ? [
          'real_sms',
          'real_payment_gateway',
          'sida_import',
          'ocr_commit',
          'member_delete',
          'raw_backups',
        ]
      : [],
  };
}

/**
 * Express middleware that blocks high-risk or costly actions when PILOT_MODE=true.
 */
function blockInPilot(featureLabel = 'این قابلیت') {
  return (_req, res, next) => {
    if (!isPilotMode()) return next();
    return res.status(403).json({
      success: false,
      code: 'PILOT_RESTRICTED',
      pilot_mode: true,
      message: `قابلیت «${featureLabel}» در نسخه پایلوت (تست و بازخورد مدارس) محدود شده است.`,
    });
  };
}

function getTodayKey() {
  return new Date().toISOString().slice(0, 10);
}

function pruneOldAiUsageKeys(today) {
  if (aiDailyUsage.size < 2000) return;
  for (const key of aiDailyUsage.keys()) {
    if (!key.endsWith(`:${today}`)) {
      aiDailyUsage.delete(key);
    }
  }
}

/**
 * Express middleware enforcing per-user daily AI/OCR quota in PILOT_MODE=true.
 */
function enforcePilotAiQuota(req, res, next) {
  if (!isPilotMode()) return next();
  const limits = getPilotLimits();
  const today = getTodayKey();
  pruneOldAiUsageKeys(today);

  const userId = req.user?.id || req.ip || 'anonymous';
  const key = `${userId}:${today}`;
  const used = aiDailyUsage.get(key) || 0;

  if (used >= limits.ai_daily_per_user) {
    return res.status(429).json({
      success: false,
      code: 'PILOT_QUOTA_EXCEEDED',
      pilot_mode: true,
      message: `سهمیه روزانه دستیار هوش مصنوعی در نسخه پایلوت (${limits.ai_daily_per_user.toLocaleString('fa-IR')} درخواست در روز) به پایان رسیده است.`,
    });
  }

  aiDailyUsage.set(key, used + 1);
  return next();
}

module.exports = {
  isPilotMode,
  getPilotLimits,
  getPilotStatus,
  blockInPilot,
  enforcePilotAiQuota,
};
