/**
 * Smoke test for real server-side OTA bundle publishing & integrity metadata.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const JSZip = require('jszip');
const { setupHarness, teardownHarness } = require('../support/harness');
const { get } = require('../support/http');

const BACKEND_ROOT = path.resolve(__dirname, '..', '..');
const PUBLIC_DIR = path.join(BACKEND_ROOT, 'public');
const PUBLIC_INDEX = path.join(PUBLIC_DIR, 'index.html');
const OTA_DIR = path.join(BACKEND_ROOT, 'ota');

describe('OTA bundle manifest & zip distribution endpoints', () => {
  let baseUrl;
  let createdTempPublic = false;
  let createdTempPublicIndex = false;
  let createdTempOta = false;

  before(async () => {
    // On clean CI checkouts `backend/public` (gitignored) is absent; seed a deterministic fixture
    // so the real ZIP/SHA-256 OTA pipeline is still exercised end-to-end.
    if (!fs.existsSync(PUBLIC_INDEX)) {
      createdTempPublic = !fs.existsSync(PUBLIC_DIR);
      createdTempPublicIndex = true;
      createdTempOta = !fs.existsSync(OTA_DIR);
      fs.mkdirSync(PUBLIC_DIR, { recursive: true });
      fs.writeFileSync(
        PUBLIC_INDEX,
        `<!doctype html><html><head><title>EduConnect CI OTA Fixture</title></head><body>${crypto.randomBytes(2048).toString('hex')}</body></html>`,
        'utf8'
      );
    }
    const ctx = await setupHarness();
    baseUrl = ctx.baseUrl;
  });

  after(async () => {
    await teardownHarness();
    if (createdTempPublic) {
      fs.rmSync(PUBLIC_DIR, { recursive: true, force: true });
    } else if (createdTempPublicIndex) {
      fs.rmSync(PUBLIC_INDEX, { force: true });
    }
    if (createdTempOta) {
      fs.rmSync(OTA_DIR, { recursive: true, force: true });
    }
  });

  it('returns real OTA manifest metadata in GET /api/v1/system/app-version', async () => {
    const res = await get(baseUrl, '/api/v1/system/app-version');
    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.ota_mode, 'native_delta_ota');
    assert.equal(res.body.ota_ready, true);
    assert.equal(res.body.delta_ready, true);
    assert.equal(res.body.ota_bundle_url, '/api/v1/system/ota-bundle.zip');
    assert.equal(res.body.ota_manifest_url, '/api/v1/system/ota-manifest');
    assert.equal(res.body.ota_delta_url, '/api/v1/system/ota-delta.zip');
    assert.match(String(res.body.sha256), /^[a-f0-9]{64}$/);
    assert.equal(res.body.build, res.body.sha256.slice(0, 12));
    assert.ok(res.body.size > 1000);
  });

  it('serves a valid zip archive with matching X-OTA-SHA256 and index.html', async () => {
    const meta = await get(baseUrl, '/api/v1/system/app-version');
    const resp = await fetch(`${baseUrl}/api/v1/system/ota-bundle.zip`);
    assert.equal(resp.status, 200);
    assert.equal(resp.headers.get('content-type'), 'application/zip');
    assert.equal(resp.headers.get('x-ota-sha256'), meta.body.sha256);
    assert.equal(resp.headers.get('x-ota-build'), meta.body.build);

    const buf = Buffer.from(await resp.arrayBuffer());
    // PK\x03\x04 zip magic bytes
    assert.equal(buf[0], 0x50);
    assert.equal(buf[1], 0x4b);
    const actualSha = crypto.createHash('sha256').update(buf).digest('hex');
    assert.equal(actualSha, meta.body.sha256);

    const zip = await JSZip.loadAsync(buf);
    assert.ok(zip.file('index.html'), 'OTA bundle must contain index.html at root');
  });

  it('serves per-file SHA-256 manifest and builds minimal delta zip while blocking traversal', async () => {
    const manifestRes = await get(baseUrl, '/api/v1/system/ota-manifest');
    assert.equal(manifestRes.status, 200);
    assert.equal(manifestRes.body.success, true);
    assert.ok(manifestRes.body.files['index.html']);
    assert.match(manifestRes.body.files['index.html'].sha256, /^[a-f0-9]{64}$/);

    const badRes = await fetch(`${baseUrl}/api/v1/system/ota-delta.zip`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ files: ['../package.json'] }),
    });
    assert.equal(badRes.status, 400);

    const deltaRes = await fetch(`${baseUrl}/api/v1/system/ota-delta.zip`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ files: ['index.html'] }),
    });
    assert.equal(deltaRes.status, 200);
    assert.equal(deltaRes.headers.get('content-type'), 'application/zip');
    assert.equal(deltaRes.headers.get('x-ota-files-count'), '1');

    const deltaBuf = Buffer.from(await deltaRes.arrayBuffer());
    assert.equal(
      crypto.createHash('sha256').update(deltaBuf).digest('hex'),
      deltaRes.headers.get('x-ota-sha256')
    );

    const zip = await JSZip.loadAsync(deltaBuf);
    const entry = zip.file('index.html');
    assert.ok(entry);
    const entryBuf = await entry.async('nodebuffer');
    assert.equal(
      crypto.createHash('sha256').update(entryBuf).digest('hex'),
      manifestRes.body.files['index.html'].sha256
    );
  });
});
