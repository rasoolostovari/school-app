const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const JSZip = require('jszip');

const BACKEND_ROOT = path.resolve(__dirname, '..', '..');
const PUBLIC_DIR = path.join(BACKEND_ROOT, 'public');
const OTA_DIR = path.join(BACKEND_ROOT, 'ota');
const BUNDLE_PATH = path.join(OTA_DIR, 'ota-bundle.zip');
const MANIFEST_PATH = path.join(OTA_DIR, 'ota-manifest.json');
const FILES_MANIFEST_PATH = path.join(OTA_DIR, 'ota-files-manifest.json');

const SKIP_BASENAMES = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini', '.env']);
const SKIP_EXTS = new Set(['.apk', '.aab', '.map']);

let buildPromise = null;

function isSafeRelPosix(rel) {
  if (!rel || typeof rel !== 'string') return false;
  if (rel.startsWith('/') || rel.includes('\\') || rel.includes('\0')) return false;
  const parts = rel.split('/');
  if (parts.some((p) => !p || p === '.' || p === '..')) return false;
  return true;
}

function collectFiles(dir, baseDir = dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (SKIP_BASENAMES.has(entry.name)) continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      collectFiles(fullPath, baseDir, out);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (SKIP_EXTS.has(ext)) continue;
      const relPosix = path.relative(baseDir, fullPath).split(path.sep).join('/');
      if (!relPosix || relPosix.startsWith('..') || path.isAbsolute(relPosix)) continue;
      out.push({ fullPath, relPosix });
    }
  }
  return out;
}

function getLatestMtimeMs(dir) {
  let max = 0;
  if (!fs.existsSync(dir)) return 0;
  const stack = [dir];
  while (stack.length > 0) {
    const current = stack.pop();
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      try {
        if (entry.isDirectory()) stack.push(full);
        else if (entry.isFile()) {
          const mt = fs.statSync(full).mtimeMs;
          if (mt > max) max = mt;
        }
      } catch {}
    }
  }
  return max;
}

async function buildOtaBundle(sourceDir = PUBLIC_DIR) {
  if (!fs.existsSync(path.join(sourceDir, 'index.html'))) {
    return null;
  }

  fs.mkdirSync(OTA_DIR, { recursive: true });
  const files = collectFiles(sourceDir);
  const zip = new JSZip();
  const filesMap = {};

  for (const item of files) {
    const fileBuf = fs.readFileSync(item.fullPath);
    const fileSha = crypto.createHash('sha256').update(fileBuf).digest('hex');
    filesMap[item.relPosix] = {
      sha256: fileSha,
      size: fileBuf.length,
    };
    zip.file(item.relPosix, fileBuf, {
      compression: 'DEFLATE',
      compressionOptions: { level: 9 },
      date: new Date('2026-01-01T00:00:00Z'), // deterministic zip bytes
    });
  }

  const buffer = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 9 },
  });

  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const buildId = sha256.slice(0, 12);
  const builtAt = new Date().toISOString();
  const manifest = {
    build: buildId,
    sha256,
    size: buffer.length,
    files_count: files.length,
    built_at: builtAt,
    ota_bundle_url: '/api/v1/system/ota-bundle.zip',
    ota_manifest_url: '/api/v1/system/ota-manifest',
    ota_delta_url: '/api/v1/system/ota-delta.zip',
  };

  const filesManifest = {
    build: buildId,
    sha256,
    size: buffer.length,
    files_count: files.length,
    built_at: builtAt,
    files: filesMap,
  };

  const tmpZip = `${BUNDLE_PATH}.tmp`;
  const tmpManifest = `${MANIFEST_PATH}.tmp`;
  const tmpFilesManifest = `${FILES_MANIFEST_PATH}.tmp`;
  fs.writeFileSync(tmpZip, buffer);
  fs.writeFileSync(tmpManifest, JSON.stringify(manifest, null, 2), 'utf8');
  fs.writeFileSync(tmpFilesManifest, JSON.stringify(filesManifest), 'utf8');
  fs.renameSync(tmpZip, BUNDLE_PATH);
  fs.renameSync(tmpManifest, MANIFEST_PATH);
  fs.renameSync(tmpFilesManifest, FILES_MANIFEST_PATH);

  return manifest;
}

function readCachedManifest() {
  try {
    if (!fs.existsSync(MANIFEST_PATH) || !fs.existsSync(BUNDLE_PATH)) return null;
    const raw = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
    if (!raw || !raw.build || !raw.sha256) return null;
    return raw;
  } catch {
    return null;
  }
}

function readCachedFilesManifest() {
  try {
    if (!fs.existsSync(FILES_MANIFEST_PATH)) return null;
    const raw = JSON.parse(fs.readFileSync(FILES_MANIFEST_PATH, 'utf8'));
    if (!raw || !raw.build || !raw.files || typeof raw.files !== 'object') return null;
    return raw;
  } catch {
    return null;
  }
}

async function buildDeltaZip(requestedFiles, sourceDir = PUBLIC_DIR) {
  if (!Array.isArray(requestedFiles) || requestedFiles.length === 0) {
    const err = new Error('لیست فایل‌های درخواستی خالی است');
    err.statusCode = 400;
    throw err;
  }
  if (requestedFiles.length > 1500) {
    const err = new Error('تعداد فایل‌های درخواستی بیش از حد مجاز است');
    err.statusCode = 400;
    throw err;
  }

  const ensured = await ensureOtaBundle();
  const filesManifest = readCachedFilesManifest();
  if (!ensured || !filesManifest) {
    const err = new Error('بسته OTA روی سرور آماده نیست');
    err.statusCode = 404;
    throw err;
  }

  const publicRoot = path.resolve(sourceDir) + path.sep;
  const seen = new Set();
  const zip = new JSZip();

  for (const rawPath of requestedFiles) {
    const rel = String(rawPath || '').replace(/\\/g, '/').trim();
    if (!isSafeRelPosix(rel) || !Object.prototype.hasOwnProperty.call(filesManifest.files, rel)) {
      const err = new Error(`مسیر نامعتبر در درخواست Delta OTA: ${rel.slice(0, 80)}`);
      err.statusCode = 400;
      throw err;
    }
    if (seen.has(rel)) continue;
    seen.add(rel);

    const fullPath = path.resolve(sourceDir, ...rel.split('/'));
    if (!fullPath.startsWith(publicRoot) || !fs.existsSync(fullPath)) {
      const err = new Error(`فایل درخواستی روی سرور یافت نشد: ${rel.slice(0, 80)}`);
      err.statusCode = 404;
      throw err;
    }
    zip.file(rel, fs.readFileSync(fullPath), {
      compression: 'DEFLATE',
      compressionOptions: { level: 9 },
      date: new Date('2026-01-01T00:00:00Z'),
    });
  }

  const buffer = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 9 },
  });
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');

  return {
    buffer,
    sha256,
    build: filesManifest.build,
    filesCount: seen.size,
  };
}

async function ensureOtaBundle({ force = false } = {}) {
  if (!fs.existsSync(path.join(PUBLIC_DIR, 'index.html'))) {
    return null;
  }

  if (!force) {
    const cached = readCachedManifest();
    const cachedFiles = readCachedFilesManifest();
    if (cached && cachedFiles && cachedFiles.build === cached.build) {
      const zipStat = fs.statSync(BUNDLE_PATH);
      const latestPublicMs = getLatestMtimeMs(PUBLIC_DIR);
      if (latestPublicMs <= zipStat.mtimeMs + 1000) {
        return { manifest: cached, filesManifest: cachedFiles, zipPath: BUNDLE_PATH };
      }
    }
  }

  if (!buildPromise) {
    buildPromise = buildOtaBundle(PUBLIC_DIR).finally(() => {
      buildPromise = null;
    });
  }
  const manifest = await buildPromise;
  if (!manifest) return null;
  return { manifest, filesManifest: readCachedFilesManifest(), zipPath: BUNDLE_PATH };
}

module.exports = {
  OTA_DIR,
  BUNDLE_PATH,
  MANIFEST_PATH,
  FILES_MANIFEST_PATH,
  buildOtaBundle,
  buildDeltaZip,
  readCachedManifest,
  readCachedFilesManifest,
  ensureOtaBundle,
};
