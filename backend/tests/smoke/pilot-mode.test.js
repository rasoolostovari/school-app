const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { setupHarness, teardownHarness } = require('../support/harness');
const { get, post } = require('../support/http');
const { loginAs } = require('../support/auth');

describe('Pilot mode guards & feedback API', () => {
  let baseUrl;
  let adminToken;
  let teacherToken;
  const prevPilot = process.env.PILOT_MODE;
  const prevLimit = process.env.PILOT_AI_DAILY_LIMIT;

  before(async () => {
    delete process.env.PILOT_MODE;
    delete process.env.PILOT_AI_DAILY_LIMIT;
    const ctx = await setupHarness();
    baseUrl = ctx.baseUrl;
    const admin = await loginAs(baseUrl, 'a', 'admin');
    const teacher = await loginAs(baseUrl, 'a', 'teacher');
    adminToken = admin.accessToken;
    teacherToken = teacher.accessToken;
  });

  after(async () => {
    if (prevPilot === undefined) delete process.env.PILOT_MODE;
    else process.env.PILOT_MODE = prevPilot;
    if (prevLimit === undefined) delete process.env.PILOT_AI_DAILY_LIMIT;
    else process.env.PILOT_AI_DAILY_LIMIT = prevLimit;
    await teardownHarness();
  });

  it('reports pilot_mode disabled by default and stores structured feedback', async () => {
    const statusRes = await get(baseUrl, '/api/v1/system/pilot-status');
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.body?.data?.enabled, false);

    const fbRes = await post(baseUrl, '/api/v1/feedback', {
      token: teacherToken,
      body: {
        category: 'bug',
        rating: 4,
        page_path: '/dashboard/record/',
        message: 'تست ثبت بازخورد در پنل معلم',
        is_anonymous: false,
      },
    });
    assert.equal(fbRes.status, 201);
    assert.match(fbRes.body?.data?.tracking_code || '', /^FB-/);
    assert.match(fbRes.body?.data?.ticket?.message || '', /امتیاز: 4\/5/);
    assert.match(fbRes.body?.data?.ticket?.message || '', /\/dashboard\/record\//);
  });

  it('blocks risky endpoints and enforces AI daily quota when PILOT_MODE=true', async () => {
    process.env.PILOT_MODE = 'true';
    process.env.PILOT_AI_DAILY_LIMIT = '1';

    const statusRes = await get(baseUrl, '/api/v1/system/pilot-status');
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.body?.data?.enabled, true);
    assert.ok(statusRes.body?.data?.locked_features?.includes('real_sms'));

    const smsRes = await post(baseUrl, '/api/v1/school/sms/send-pattern', {
      token: adminToken,
      body: { receptor: '09120000000' },
    });
    assert.equal(smsRes.status, 403);
    assert.equal(smsRes.body?.code, 'PILOT_RESTRICTED');

    const sidaRes = await post(baseUrl, '/api/v1/school/sida/import', {
      token: adminToken,
      body: { rows: [] },
    });
    assert.equal(sidaRes.status, 403);
    assert.equal(sidaRes.body?.code, 'PILOT_RESTRICTED');

    const payRes = await post(baseUrl, '/api/v1/finance/initiate-payment/fake-id', {
      token: adminToken,
      body: {},
    });
    assert.equal(payRes.status, 403);
    assert.equal(payRes.body?.code, 'PILOT_RESTRICTED');

    const backupRes = await get(baseUrl, '/api/v1/system/backups', {
      token: adminToken,
    });
    assert.equal(backupRes.status, 403);
    assert.equal(backupRes.body?.code, 'PILOT_RESTRICTED');

    const ocrCommitRes = await post(baseUrl, '/api/v1/ai/paper-to-digital/commit', {
      token: teacherToken,
      body: {},
    });
    assert.equal(ocrCommitRes.status, 403);
    assert.equal(ocrCommitRes.body?.code, 'PILOT_RESTRICTED');

    // First AI call passes quota; second hits 429
    const ai1 = await post(baseUrl, '/api/v1/ai/generate', {
      token: teacherToken,
      body: { type: 'homework', topic: 'معادلات' },
    });
    assert.equal(ai1.status, 200);

    const ai2 = await post(baseUrl, '/api/v1/ai/generate', {
      token: teacherToken,
      body: { type: 'homework', topic: 'معادلات' },
    });
    assert.equal(ai2.status, 429);
    assert.equal(ai2.body?.code, 'PILOT_QUOTA_EXCEEDED');

    // Feedback MUST stay open during pilot mode
    const fbRes = await post(baseUrl, '/api/v1/feedback', {
      token: teacherToken,
      body: { category: 'pilot_feedback', message: 'در حالت پایلوت بازخورد باز است' },
    });
    assert.equal(fbRes.status, 201);
  });
});
