package com.educonnect.schoolapp;

import android.Manifest;
import android.app.DownloadManager;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.MimeTypeMap;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "EduConnectDownload")
public class EduConnectDownloadPlugin extends Plugin {

    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    private String sanitizeFilename(String rawName, String mimeType) {
        String name = rawName == null ? "" : rawName.trim();
        name = name.replaceAll("[\\\\/:*?\"<>|\\r\\n\\t]+", "_");
        while (name.contains("..")) {
            name = name.replace("..", ".");
        }
        name = name.replaceAll("^\\.+", "").trim();
        if (name.isEmpty()) {
            name = "educonnect_file_" + System.currentTimeMillis();
        }
        if (name.length() > 140) {
            int dot = name.lastIndexOf('.');
            if (dot > 0 && name.length() - dot <= 10) {
                String ext = name.substring(dot);
                name = name.substring(0, 140 - ext.length()) + ext;
            } else {
                name = name.substring(0, 140);
            }
        }
        String cleanMime = mimeType == null ? "" : mimeType.split(";")[0].trim();
        if (!name.contains(".") && !cleanMime.isEmpty()) {
            String ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(cleanMime);
            if (ext != null && !ext.isEmpty()) {
                name = name + "." + ext;
            }
        }
        return name;
    }

    private String resolveMimeType(String rawMime, String filename) {
        String cleanMime = rawMime == null ? "" : rawMime.split(";")[0].trim();
        if (!cleanMime.isEmpty() && !cleanMime.equalsIgnoreCase("application/octet-stream")) {
            return cleanMime;
        }
        int dot = filename.lastIndexOf('.');
        if (dot >= 0 && dot < filename.length() - 1) {
            String ext = filename.substring(dot + 1).toLowerCase();
            String guessed = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
            if (guessed != null && !guessed.isEmpty()) {
                return guessed;
            }
        }
        return "application/octet-stream";
    }

    @PluginMethod
    public void downloadUrl(PluginCall call) {
        final String rawUrl = call.getString("url", "").trim();
        final String rawName = call.getString("filename", "download");
        final String rawMime = call.getString("mimeType", "");
        final String authToken = call.getString("authToken", "").trim();

        if (rawUrl.isEmpty() || (!rawUrl.startsWith("https://") && !rawUrl.startsWith("http://"))) {
            call.reject("آدرس فایل برای دانلود نامعتبر است.");
            return;
        }

        try {
            Context ctx = getContext();
            DownloadManager dm = (DownloadManager) ctx.getSystemService(Context.DOWNLOAD_SERVICE);
            if (dm == null) {
                call.reject("سرویس مدیریت دانلود اندروید در دسترس نیست.");
                return;
            }

            String safeFilename = sanitizeFilename(rawName, rawMime);
            String resolvedMime = resolveMimeType(rawMime, safeFilename);

            DownloadManager.Request request = new DownloadManager.Request(Uri.parse(rawUrl));
            request.setTitle(safeFilename);
            request.setDescription("در حال دانلود فایل از ادوکانکت...");
            request.setMimeType(resolvedMime);
            request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            request.setAllowedOverMetered(true);
            request.setAllowedOverRoaming(true);

            if (!authToken.isEmpty()) {
                request.addRequestHeader("Authorization", "Bearer " + authToken);
            }

            String destination;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, safeFilename);
                destination = "Downloads/" + safeFilename;
            } else {
                boolean hasWrite = ContextCompat.checkSelfPermission(ctx, Manifest.permission.WRITE_EXTERNAL_STORAGE)
                    == PackageManager.PERMISSION_GRANTED;
                if (hasWrite) {
                    request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, safeFilename);
                    destination = "Downloads/" + safeFilename;
                } else {
                    request.setDestinationInExternalFilesDir(ctx, Environment.DIRECTORY_DOWNLOADS, safeFilename);
                    destination = "Android/data/" + ctx.getPackageName() + "/files/Download/" + safeFilename;
                }
            }

            long downloadId = dm.enqueue(request);

            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("downloadId", String.valueOf(downloadId));
            ret.put("filename", safeFilename);
            ret.put("destination", destination);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("خطا در شروع دانلود روی گوشی: " + e.getMessage());
        }
    }

    @PluginMethod
    public void saveBase64(PluginCall call) {
        final String rawBase64 = call.getString("base64", "");
        final String rawName = call.getString("filename", "download");
        final String rawMime = call.getString("mimeType", "application/octet-stream");

        if (rawBase64 == null || rawBase64.isEmpty()) {
            call.reject("محتوای فایل برای ذخیره خالی است.");
            return;
        }

        executor.execute(() -> {
            try {
                String cleanBase64 = rawBase64;
                int commaIdx = cleanBase64.indexOf(',');
                if (cleanBase64.startsWith("data:") && commaIdx >= 0) {
                    cleanBase64 = cleanBase64.substring(commaIdx + 1);
                }

                byte[] bytes = Base64.decode(cleanBase64, Base64.DEFAULT);
                String safeFilename = sanitizeFilename(rawName, rawMime);
                String resolvedMime = resolveMimeType(rawMime, safeFilename);
                Context ctx = getContext();

                String destination;
                String savedUriStr = "";

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentResolver resolver = ctx.getContentResolver();
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.MediaColumns.DISPLAY_NAME, safeFilename);
                    values.put(MediaStore.MediaColumns.MIME_TYPE, resolvedMime);
                    values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                    values.put(MediaStore.Downloads.IS_PENDING, 1);

                    Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                    if (uri == null) {
                        throw new Exception("ایجاد فایل در پوشه Downloads ناموفق بود.");
                    }

                    try (OutputStream out = resolver.openOutputStream(uri)) {
                        if (out == null) {
                            throw new Exception("باز کردن مسیر خروجی برای ذخیره فایل ناموفق بود.");
                        }
                        out.write(bytes);
                        out.flush();
                    } catch (Exception writeErr) {
                        try {
                            resolver.delete(uri, null, null);
                        } catch (Exception ignored) {}
                        throw writeErr;
                    }

                    ContentValues finishValues = new ContentValues();
                    finishValues.put(MediaStore.Downloads.IS_PENDING, 0);
                    resolver.update(uri, finishValues, null, null);

                    destination = "Downloads/" + safeFilename;
                    savedUriStr = uri.toString();
                } else {
                    boolean hasWrite = ContextCompat.checkSelfPermission(ctx, Manifest.permission.WRITE_EXTERNAL_STORAGE)
                        == PackageManager.PERMISSION_GRANTED;
                    File targetDir = hasWrite
                        ? Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
                        : ctx.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                    if (targetDir == null) {
                        targetDir = ctx.getFilesDir();
                    }
                    if (!targetDir.exists()) {
                        targetDir.mkdirs();
                    }
                    File outFile = new File(targetDir, safeFilename);
                    if (outFile.exists()) {
                        int dot = safeFilename.lastIndexOf('.');
                        String base = dot > 0 ? safeFilename.substring(0, dot) : safeFilename;
                        String ext = dot > 0 ? safeFilename.substring(dot) : "";
                        outFile = new File(targetDir, base + "_" + System.currentTimeMillis() + ext);
                    }
                    try (FileOutputStream fos = new FileOutputStream(outFile)) {
                        fos.write(bytes);
                        fos.flush();
                    }
                    destination = hasWrite ? "Downloads/" + outFile.getName() : outFile.getAbsolutePath();
                    savedUriStr = Uri.fromFile(outFile).toString();
                }

                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("filename", safeFilename);
                ret.put("destination", destination);
                ret.put("uri", savedUriStr);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("خطا در ذخیره فایل روی گوشی: " + e.getMessage());
            }
        });
    }

    private void launchNativePdfIntent(Context ctx, File pdfFile, PluginCall call) {
        try {
            Uri contentUri = FileProvider.getUriForFile(
                ctx,
                ctx.getPackageName() + ".fileprovider",
                pdfFile
            );
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(contentUri, "application/pdf");
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            Intent chooser = Intent.createChooser(intent, "نمایش فایل PDF");
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(chooser);

            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("filename", pdfFile.getName());
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("اپلیکیشن نمایش PDF روی گوشی یافت نشد: " + e.getMessage());
        }
    }

    @PluginMethod
    public void openPdfUrl(PluginCall call) {
        final String rawUrl = call.getString("url", "").trim();
        final String rawName = call.getString("filename", "document.pdf");
        final String authToken = call.getString("authToken", "").trim();

        if (rawUrl.isEmpty() || (!rawUrl.startsWith("https://") && !rawUrl.startsWith("http://"))) {
            call.reject("آدرس فایل PDF نامعتبر است.");
            return;
        }

        executor.execute(() -> {
            HttpURLConnection conn = null;
            try {
                Context ctx = getContext();
                String safeFilename = sanitizeFilename(rawName, "application/pdf");
                if (!safeFilename.toLowerCase().endsWith(".pdf")) {
                    safeFilename = safeFilename + ".pdf";
                }
                File pdfDir = new File(ctx.getCacheDir(), "shared_pdfs");
                if (!pdfDir.exists()) pdfDir.mkdirs();
                File outFile = new File(pdfDir, safeFilename);

                URL url = new URL(rawUrl);
                conn = (HttpURLConnection) url.openConnection();
                conn.setConnectTimeout(30000);
                conn.setReadTimeout(120000);
                if (!authToken.isEmpty()) {
                    conn.setRequestProperty("Authorization", "Bearer " + authToken);
                }
                int code = conn.getResponseCode();
                if (code < 200 || code >= 300) {
                    call.reject("خطای سرور هنگام دریافت فایل PDF (کد " + code + ")");
                    return;
                }

                try (InputStream in = conn.getInputStream();
                     FileOutputStream fos = new FileOutputStream(outFile)) {
                    byte[] buf = new byte[16384];
                    int read;
                    while ((read = in.read(buf)) != -1) {
                        fos.write(buf, 0, read);
                    }
                    fos.flush();
                }

                launchNativePdfIntent(ctx, outFile, call);
            } catch (Exception e) {
                call.reject("خطا در باز کردن PDF: " + e.getMessage());
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }

    @PluginMethod
    public void openPdfBase64(PluginCall call) {
        final String rawBase64 = call.getString("base64", "");
        final String rawName = call.getString("filename", "document.pdf");
        if (rawBase64 == null || rawBase64.isEmpty()) {
            call.reject("محتوای PDF خالی است.");
            return;
        }
        executor.execute(() -> {
            try {
                String cleanBase64 = rawBase64;
                int commaIdx = cleanBase64.indexOf(',');
                if (cleanBase64.startsWith("data:") && commaIdx >= 0) {
                    cleanBase64 = cleanBase64.substring(commaIdx + 1);
                }
                byte[] bytes = Base64.decode(cleanBase64, Base64.DEFAULT);
                Context ctx = getContext();
                String safeFilename = sanitizeFilename(rawName, "application/pdf");
                if (!safeFilename.toLowerCase().endsWith(".pdf")) {
                    safeFilename = safeFilename + ".pdf";
                }
                File pdfDir = new File(ctx.getCacheDir(), "shared_pdfs");
                if (!pdfDir.exists()) pdfDir.mkdirs();
                File outFile = new File(pdfDir, safeFilename);
                try (FileOutputStream fos = new FileOutputStream(outFile)) {
                    fos.write(bytes);
                    fos.flush();
                }
                launchNativePdfIntent(ctx, outFile, call);
            } catch (Exception e) {
                call.reject("خطا در باز کردن PDF: " + e.getMessage());
            }
        });
    }
}
