package app.suiteleaf.android;

import android.content.res.Configuration;
import android.graphics.Color;
import android.os.Bundle;
import android.view.View;
import android.webkit.WebSettings;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private boolean landscapeKeyboardVisible;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SuiteLeafAndroidPlugin.class);
        registerPlugin(AndroidUpdaterPlugin.class);
        super.onCreate(savedInstanceState);

        // Keep fitted slide text proportional when it scales below WebView's 8px defaults.
        if (getBridge() != null) {
            WebSettings webSettings = getBridge().getWebView().getSettings();
            webSettings.setMinimumFontSize(1);
            webSettings.setMinimumLogicalFontSize(1);
        }

        // Reserve top status bar / display cutout and bottom navigation bar (Android 15+ edge-to-edge).
        applySystemBarTheme(getResources().getConfiguration());

        View content = findViewById(android.R.id.content);
        if (content != null) {
            ViewCompat.setOnApplyWindowInsetsListener(content, (v, windowInsets) -> {
                Insets bars = windowInsets.getInsets(
                        WindowInsetsCompat.Type.systemBars()
                                | WindowInsetsCompat.Type.displayCutout()
                                | WindowInsetsCompat.Type.ime());
                v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                updateLandscapeKeyboard(windowInsets);
                return WindowInsetsCompat.CONSUMED;
            });
            ViewCompat.requestApplyInsets(content);
        }
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        applySystemBarTheme(newConfig);
        View content = findViewById(android.R.id.content);
        if (content != null) ViewCompat.requestApplyInsets(content);
    }

    private void updateLandscapeKeyboard(WindowInsetsCompat insets) {
        // The activity consumes the IME insets, so the WebView can only see a resize.
        boolean visible = getResources().getConfiguration().orientation
                == Configuration.ORIENTATION_LANDSCAPE && insets.isVisible(WindowInsetsCompat.Type.ime());
        if (visible == landscapeKeyboardVisible) return;
        landscapeKeyboardVisible = visible;
        getBridge().getWebView().evaluateJavascript(
                "document.documentElement.toggleAttribute('data-android-landscape-keyboard', " + visible + ")",
                null);
    }

    private void applySystemBarTheme(Configuration config) {
        boolean isNight =
                (config.uiMode & Configuration.UI_MODE_NIGHT_MASK)
                        == Configuration.UI_MODE_NIGHT_YES;
        int barBg = isNight ? Color.parseColor("#18191C") : Color.WHITE;
        WindowInsetsControllerCompat controller =
                WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        if (controller != null) {
            controller.setAppearanceLightStatusBars(!isNight);
            controller.setAppearanceLightNavigationBars(!isNight);
        }
        View content = findViewById(android.R.id.content);
        if (content != null) {
            content.setBackgroundColor(barBg);
        }
    }
}
