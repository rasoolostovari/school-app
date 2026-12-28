package com.educonnect.schoolapp;

import android.app.Activity;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.Bundle;
import android.view.Display;
import android.view.Window;
import android.view.WindowManager;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.plugin.WebView;

public class MainActivity extends BridgeActivity {

    private void enableHighRefreshRate() {
        try {
            Window window = getWindow();
            if (window == null) return;
            Display display = null;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                display = getDisplay();
            }
            if (display == null && getWindowManager() != null) {
                display = getWindowManager().getDefaultDisplay();
            }
            if (display == null) return;

            WindowManager.LayoutParams lp = window.getAttributes();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                Display.Mode activeMode = display.getMode();
                Display.Mode[] modes = display.getSupportedModes();
                Display.Mode bestMode = activeMode;
                if (modes != null && activeMode != null) {
                    for (Display.Mode mode : modes) {
                        boolean sameResolution =
                            mode.getPhysicalWidth() == activeMode.getPhysicalWidth() &&
                            mode.getPhysicalHeight() == activeMode.getPhysicalHeight();
                        if (sameResolution && mode.getRefreshRate() > bestMode.getRefreshRate()) {
                            bestMode = mode;
                        }
                    }
                }
                if (bestMode != null && bestMode.getRefreshRate() > 60f) {
                    lp.preferredDisplayModeId = bestMode.getModeId();
                    lp.preferredRefreshRate = bestMode.getRefreshRate();
                    window.setAttributes(lp);
                }
            }
        } catch (Exception ignored) {}
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Automatic rollback guard: if a newly applied OTA bundle failed to boot
        // and call markReady() across 2 consecutive launches, revert safely to built-in assets.
        try {
            SharedPreferences otaPrefs = getSharedPreferences(EduConnectOtaPlugin.PREFS_NAME, Activity.MODE_PRIVATE);
            if (otaPrefs.getBoolean(EduConnectOtaPlugin.KEY_PENDING_VERIFY, false)) {
                int attempts = otaPrefs.getInt(EduConnectOtaPlugin.KEY_BOOT_ATTEMPTS, 0) + 1;
                if (attempts >= 2) {
                    SharedPreferences webPrefs = getSharedPreferences(WebView.WEBVIEW_PREFS_NAME, Activity.MODE_PRIVATE);
                    webPrefs.edit().putString(WebView.CAP_SERVER_PATH, "").apply();
                    otaPrefs.edit()
                        .putString(EduConnectOtaPlugin.KEY_ACTIVE_BUILD, "")
                        .putString(EduConnectOtaPlugin.KEY_PREVIOUS_PATH, "")
                        .putBoolean(EduConnectOtaPlugin.KEY_PENDING_VERIFY, false)
                        .putInt(EduConnectOtaPlugin.KEY_BOOT_ATTEMPTS, 0)
                        .putBoolean(EduConnectOtaPlugin.KEY_ROLLED_BACK, true)
                        .apply();
                } else {
                    otaPrefs.edit().putInt(EduConnectOtaPlugin.KEY_BOOT_ATTEMPTS, attempts).apply();
                }
            }
        } catch (Exception ignored) {}

        registerPlugin(EduConnectOtaPlugin.class);
        registerPlugin(EduConnectDownloadPlugin.class);
        super.onCreate(savedInstanceState);
        enableHighRefreshRate();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            enableHighRefreshRate();
        }
    }
}
