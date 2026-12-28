package com.educonnect.schoolapp;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import androidx.core.content.pm.PackageInfoCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.plugin.WebView;
import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

@CapacitorPlugin(name = "EduConnectOta")
public class EduConnectOtaPlugin extends Plugin {

    public static final String PREFS_NAME = "EduConnectOtaPrefs";
    public static final String KEY_ACTIVE_BUILD = "active_build";
    public static final String KEY_PREVIOUS_PATH = "previous_path";
    public static final String KEY_PENDING_VERIFY = "pending_verify";
    public static final String KEY_BOOT_ATTEMPTS = "boot_attempts";
    public static final String KEY_ROLLED_BACK = "rolled_back";

    private static final int MAX_REDIRECTS = 5;
    private static final int CONNECT_TIMEOUT_MS = 30000;
    private static final int READ_TIMEOUT_MS = 10 * 60 * 1000;

    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    @PluginMethod
    public void getStatus(PluginCall call) {
        Context ctx = getContext();
        SharedPreferences otaPrefs = ctx.getSharedPreferences(PREFS_NAME, Activity.MODE_PRIVATE);
        SharedPreferences webPrefs = ctx.getSharedPreferences(WebView.WEBVIEW_PREFS_NAME, Activity.MODE_PRIVATE);

        String capPath = webPrefs.getString(WebView.CAP_SERVER_PATH, "");
        boolean isCustomBundle = capPath != null && !capPath.isEmpty() && new File(capPath).exists();
        String activeBuild = isCustomBundle ? otaPrefs.getString(KEY_ACTIVE_BUILD, "") : "";
        boolean rolledBack = otaPrefs.getBoolean(KEY_ROLLED_BACK, false);
        if (rolledBack) {
            otaPrefs.edit().putBoolean(KEY_ROLLED_BACK, false).apply();
        }

        String versionName = "";
        int versionCode = 0;
        try {
            PackageInfo info = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
            versionName = info.versionName != null ? info.versionName : "";
            versionCode = (int) PackageInfoCompat.getLongVersionCode(info);
        } catch (Exception ignored) {}

        JSObject ret = new JSObject();
        ret.put("currentBuild", activeBuild);
        ret.put("currentPath", capPath != null ? capPath : "");
        ret.put("isCustomBundle", isCustomBundle);
        ret.put("rolledBack", rolledBack);
        ret.put("binaryVersionName", versionName);
        ret.put("binaryVersionCode", versionCode);
        call.resolve(ret);
    }

    @PluginMethod
    public void markReady(PluginCall call) {
        Context ctx = getContext();
        SharedPreferences otaPrefs = ctx.getSharedPreferences(PREFS_NAME, Activity.MODE_PRIVATE);
        otaPrefs.edit()
            .putBoolean(KEY_PENDING_VERIFY, false)
            .putInt(KEY_BOOT_ATTEMPTS, 0)
            .apply();

        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void rollback(PluginCall call) {
        Context ctx = getContext();
        SharedPreferences otaPrefs = ctx.getSharedPreferences(PREFS_NAME, Activity.MODE_PRIVATE);
        SharedPreferences webPrefs = ctx.getSharedPreferences(WebView.WEBVIEW_PREFS_NAME, Activity.MODE_PRIVATE);

        webPrefs.edit().putString(WebView.CAP_SERVER_PATH, "").apply();
        otaPrefs.edit()
            .putString(KEY_ACTIVE_BUILD, "")
            .putString(KEY_PREVIOUS_PATH, "")
            .putBoolean(KEY_PENDING_VERIFY, false)
            .putInt(KEY_BOOT_ATTEMPTS, 0)
            .apply();

        getBridge().setServerAssetPath("public");

        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void downloadAndApply(PluginCall call) {
        final String rawUrl = call.getString("url", "").trim();
        final String rawBuild = call.getString("build", "").trim();
        final String expectedSha256 = call.getString("sha256", "").trim().toLowerCase();

        if (rawUrl.isEmpty() || (!rawUrl.startsWith("https://") && !rawUrl.startsWith("http://"))) {
            call.reject("آدرس بسته OTA نامعتبر است.");
            return;
        }

        final String safeBuild = sanitizeBuildId(rawBuild);
        if (safeBuild.isEmpty()) {
            call.reject("شناسه نسخه OTA نامعتبر است.");
            return;
        }

        executor.execute(() -> {
            Context ctx = getContext();
            File tmpDir = new File(ctx.getFilesDir(), "ota_tmp");
            File bundlesRoot = new File(ctx.getFilesDir(), "ota_bundles");
            if (!tmpDir.exists()) tmpDir.mkdirs();
            if (!bundlesRoot.exists()) bundlesRoot.mkdirs();

            File zipFile = new File(tmpDir, "bundle_" + safeBuild + ".zip");
            File extractDir = new File(bundlesRoot, safeBuild);
            File stagingDir = new File(bundlesRoot, safeBuild + "_staging");

            try {
                // 1. Download zip while computing real SHA-256
                String actualSha = downloadWithSha256(rawUrl, zipFile);

                if (!expectedSha256.isEmpty() && !expectedSha256.equals(actualSha)) {
                    throw new IllegalStateException("عدم تطابق امضای SHA-256 بسته دانلودشده.");
                }

                // 2. Clean staging dir & extract safely (strict Zip-Slip guard)
                deleteRecursive(stagingDir);
                if (!stagingDir.mkdirs()) {
                    throw new IllegalStateException("امکان ایجاد پوشه استخراج OTA وجود ندارد.");
                }
                unzipSafely(zipFile, stagingDir);

                File indexHtml = new File(stagingDir, "index.html");
                if (!indexHtml.exists() || !indexHtml.isFile()) {
                    throw new IllegalStateException("فایل index.html در بسته OTA یافت نشد.");
                }

                // 3. Atomic swap into final bundle directory
                deleteRecursive(extractDir);
                if (!stagingDir.renameTo(extractDir)) {
                    throw new IllegalStateException("خطا در جایگزینی پوشه نسخه جدید.");
                }

                // 4. Persist CAP_SERVER_PATH + rollback metadata
                SharedPreferences webPrefs = ctx.getSharedPreferences(WebView.WEBVIEW_PREFS_NAME, Activity.MODE_PRIVATE);
                SharedPreferences otaPrefs = ctx.getSharedPreferences(PREFS_NAME, Activity.MODE_PRIVATE);
                String previousPath = webPrefs.getString(WebView.CAP_SERVER_PATH, "");

                webPrefs.edit()
                    .putString(WebView.CAP_SERVER_PATH, extractDir.getAbsolutePath())
                    .apply();

                otaPrefs.edit()
                    .putString(KEY_ACTIVE_BUILD, safeBuild)
                    .putString(KEY_PREVIOUS_PATH, previousPath != null ? previousPath : "")
                    .putBoolean(KEY_PENDING_VERIFY, true)
                    .putInt(KEY_BOOT_ATTEMPTS, 0)
                    .apply();

                // 5. Cleanup temp zip and old unused bundle dirs
                safeDelete(zipFile);
                cleanupOldBundles(bundlesRoot, extractDir.getName());

                // 6. Switch live Capacitor WebView root immediately
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("build", safeBuild);
                ret.put("sha256", actualSha);
                ret.put("path", extractDir.getAbsolutePath());
                call.resolve(ret);

                getBridge().setServerBasePath(extractDir.getAbsolutePath());
            } catch (Exception e) {
                safeDelete(zipFile);
                deleteRecursive(stagingDir);
                call.reject("خطا در دانلود یا نصب OTA: " + (e.getMessage() != null ? e.getMessage() : "unknown"));
            }
        });
    }

    private String downloadWithSha256(String urlString, File destFile) throws Exception {
        String currentUrl = urlString;
        HttpURLConnection conn = null;

        for (int i = 0; i < MAX_REDIRECTS; i++) {
            URL url = new URL(currentUrl);
            conn = (HttpURLConnection) url.openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
            conn.setReadTimeout(READ_TIMEOUT_MS);
            conn.setRequestProperty("Accept", "application/zip, application/octet-stream");
            conn.setRequestProperty("Cache-Control", "no-cache");

            int code = conn.getResponseCode();
            if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                String loc = conn.getHeaderField("Location");
                conn.disconnect();
                if (loc == null || loc.isEmpty()) {
                    throw new IllegalStateException("ریدایرکت نامعتبر از سرور.");
                }
                URL nextUrl = new URL(url, loc);
                currentUrl = nextUrl.toString();
                continue;
            }
            if (code < 200 || code >= 300) {
                throw new IllegalStateException("پاسخ ناموفق سرور (HTTP " + code + ")");
            }

            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            try (InputStream in = new BufferedInputStream(conn.getInputStream());
                 FileOutputStream out = new FileOutputStream(destFile)) {
                byte[] buf = new byte[16384];
                int n;
                while ((n = in.read(buf)) != -1) {
                    digest.update(buf, 0, n);
                    out.write(buf, 0, n);
                }
                out.flush();
            } finally {
                conn.disconnect();
            }

            byte[] hash = digest.digest();
            StringBuilder hex = new StringBuilder(hash.length * 2);
            for (byte b : hash) {
                hex.append(String.format("%02x", b));
            }
            return hex.toString();
        }
        throw new IllegalStateException("تعداد ریدایرکت‌های سرور بیش از حد مجاز است.");
    }

    private void unzipSafely(File zipFile, File targetDir) throws Exception {
        String canonicalRoot = targetDir.getCanonicalPath() + File.separator;
        byte[] buf = new byte[16384];

        try (ZipInputStream zis = new ZipInputStream(new BufferedInputStream(new FileInputStream(zipFile)))) {
            ZipEntry entry;
            while ((entry = zis.getNextEntry()) != null) {
                String name = entry.getName().replace('\\', '/');
                if (name.isEmpty() || name.startsWith("/") || name.contains("..")) {
                    throw new SecurityException("مسیر نامعتبر در فایل فشرده OTA: " + name);
                }
                File outFile = new File(targetDir, name);
                String canonicalDest = outFile.getCanonicalPath();
                if (!canonicalDest.startsWith(canonicalRoot)) {
                    throw new SecurityException("تلاش خروج از مسیر مجاز در بسته OTA: " + name);
                }

                if (entry.isDirectory()) {
                    outFile.mkdirs();
                } else {
                    File parent = outFile.getParentFile();
                    if (parent != null && !parent.exists()) {
                        parent.mkdirs();
                    }
                    try (BufferedOutputStream bos = new BufferedOutputStream(new FileOutputStream(outFile))) {
                        int n;
                        while ((n = zis.read(buf)) != -1) {
                            bos.write(buf, 0, n);
                        }
                    }
                }
                zis.closeEntry();
            }
        }
    }

    private void cleanupOldBundles(File root, String keepName) {
        File[] children = root.listFiles();
        if (children == null) return;
        for (File child : children) {
            if (!child.getName().equals(keepName)) {
                deleteRecursive(child);
            }
        }
    }

    private String sanitizeBuildId(String raw) {
        if (raw == null) return "";
        return raw.replaceAll("[^a-zA-Z0-9._-]", "").trim();
    }

    private void safeDelete(File f) {
        try {
            if (f != null && f.exists()) f.delete();
        } catch (Exception ignored) {}
    }

    private void deleteRecursive(File target) {
        if (target == null || !target.exists()) return;
        if (target.isDirectory()) {
            File[] children = target.listFiles();
            if (children != null) {
                for (File child : children) {
                    deleteRecursive(child);
                }
            }
        }
        safeDelete(target);
    }
}
