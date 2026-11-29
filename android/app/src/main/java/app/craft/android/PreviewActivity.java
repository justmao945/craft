package app.craft.android;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.res.Configuration;
import android.content.Intent;
import android.content.res.ColorStateList;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.os.Bundle;
import android.util.Base64;
import android.util.Base64OutputStream;
import android.util.TypedValue;
import android.view.View;
import android.webkit.ConsoleMessage;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.TextView;

import androidx.core.content.ContextCompat;
import androidx.core.widget.ImageViewCompat;
import androidx.webkit.WebSettingsCompat;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UnsupportedEncodingException;
import java.lang.ref.WeakReference;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Standalone native preview: a WebView with no Capacitor bridge that renders a stored draft or
 * release build from {@link CraftStore}, under a bar that goes back and offers the same menu as
 * the app's header ({@link PreviewMenu}). {@link PreviewHtml} assembles the page with an https
 * app-local base URL, the bundled runtime script inlined before the app JS, and CRAFT_CONTEXT
 * injected before everything else.
 */
public class PreviewActivity extends Activity {

    /** Single-argument async callback for screenshot/evaluate results. */
    public interface StringCallback {
        void onResult(String value);
    }

    public static final String EXTRA_GIFT_ID = "giftId";
    public static final String EXTRA_ENVIRONMENT = "environment";
    public static final String EXTRA_TITLE = "title";

    private static final String BASE_URL = "https://craft.local/";
    private static final int MAX_LOGS = 500;
    /** Longest edge of an encoded screenshot; smaller captures keep their size. */
    private static final int SCREENSHOT_MAX_EDGE = 1280;
    private static final int SCREENSHOT_JPEG_QUALITY = 82;

    private static WeakReference<PreviewActivity> currentRef;

    private WebView webView;
    CraftStore store;
    String giftId;
    String environment;
    /** The Gift these extras point at; null only for a broken install, which still offers pinning. */
    CraftStore.GiftInfo gift;
    private PreviewMenu previewMenu;

    private final Object logLock = new Object();
    private final ArrayList<String> logs = new ArrayList<>();

    /** Current preview instance, or null while none is open. */
    public static PreviewActivity peek() {
        return currentRef == null ? null : currentRef.get();
    }

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        currentRef = new WeakReference<>(this);
        store = new CraftStore(getApplicationContext());
        previewMenu = new PreviewMenu(this);

        setContentView(R.layout.activity_preview);
        webView = findViewById(R.id.preview_web);
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setLoadsImagesAutomatically(true);
        // Transparent until the page paints: the window background (boot mark) shows instead
        // of a flat backdrop, as on the main window.
        webView.setBackgroundColor(android.graphics.Color.TRANSPARENT);
        // Gifts paint their own dark theme from prefers-color-scheme; no system re-tinting.
        WebSettingsCompat.setAlgorithmicDarkeningAllowed(settings, false);
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage message) {
                addLog(formatConsole(message));
                return true;
            }
        });
        findViewById(R.id.preview_back).setOnClickListener(view -> finish());
        View menu = findViewById(R.id.preview_menu);
        menu.setOnClickListener(view -> previewMenu.show(menu));
        applyBarTheme();
        SystemBars.insetContent(findViewById(R.id.preview_root));
        applyIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        applyIntent(intent);
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        previewMenu.dismiss();
        SystemBars.followTheme(this);
        applyBarTheme();
    }

    @Override
    protected void onDestroy() {
        previewMenu.dismiss();
        if (currentRef != null && currentRef.get() == this) {
            currentRef.clear();
        }
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    /** Loads (or reloads) the build described by the intent extras. */
    public void applyIntent(Intent intent) {
        giftId = intent.getStringExtra(EXTRA_GIFT_ID);
        environment = intent.getStringExtra(EXTRA_ENVIRONMENT);
        try {
            gift = store.requireGift(giftId);
        } catch (Exception e) {
            // A broken install has no Gift record; the preview still opens and offers pinning only.
            gift = null;
        }
        String title = intent.getStringExtra(EXTRA_TITLE);
        String name = title == null || title.trim().isEmpty() ? "Craft Preview" : title.trim();
        setTitle(name);
        ((TextView) findViewById(R.id.preview_title)).setText(name);
        loadCurrentBuild();
    }

    int dp(int value) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value,
                getResources().getDisplayMetrics()));
    }

    /** Colours of the bar carry night qualifiers, and the window lives through a theme change. */
    private void applyBarTheme() {
        findViewById(R.id.preview_bar).setBackgroundColor(ContextCompat.getColor(this, R.color.boot_bg));
        ((TextView) findViewById(R.id.preview_title)).setTextColor(ContextCompat.getColor(this, R.color.preview_ink));
        ImageViewCompat.setImageTintList(findViewById(R.id.preview_back),
                ColorStateList.valueOf(ContextCompat.getColor(this, R.color.preview_ink)));
        ImageViewCompat.setImageTintList(findViewById(R.id.preview_menu),
                ColorStateList.valueOf(ContextCompat.getColor(this, R.color.preview_ink_2)));
    }

    /** Shows the stored build the intent points at. */
    private void loadCurrentBuild() {
        CraftStore.Build build;
        try {
            build = store.getBuildFor(giftId, environment);
        } catch (Exception e) {
            String message = e.getMessage() == null ? "Unknown error" : e.getMessage();
            addLog("[preview] " + message);
            webView.loadDataWithBaseURL(BASE_URL, PreviewHtml.error(this, message), "text/html", "utf-8", null);
            return;
        }
        webView.loadDataWithBaseURL(BASE_URL, PreviewHtml.build(this, build), "text/html", "utf-8", null);
    }

    // ------------------------------------------------------ driver helpers

    /** Must be called on the UI thread. Captures the actual rendered WebView pixels. */
    public void captureScreenshot(StringCallback callback) {
        if (webView == null) {
            callback.onResult(null);
            return;
        }
        int width = webView.getWidth();
        int height = webView.getHeight();
        if (width <= 0 || height <= 0) {
            callback.onResult(null);
            return;
        }
        Bitmap rendered = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
        Bitmap scaled = null;
        try {
            Canvas canvas = new Canvas(rendered);
            webView.draw(canvas);
            scaled = scaleForScreenshot(rendered);
            if (scaled != rendered) {
                // Free the full-size frame before encoding the smaller copy.
                rendered.recycle();
            }
            callback.onResult("data:image/jpeg;base64," + encodeJpegBase64(scaled));
        } finally {
            if (scaled != null && scaled != rendered) {
                scaled.recycle();
            }
            rendered.recycle();
        }
    }

    /** Downscales once to fit the longest-edge cap; the source itself is returned when it fits. */
    private static Bitmap scaleForScreenshot(Bitmap source) {
        int width = source.getWidth();
        int height = source.getHeight();
        int longest = Math.max(width, height);
        if (longest <= SCREENSHOT_MAX_EDGE) {
            return source;
        }
        float scale = SCREENSHOT_MAX_EDGE / (float) longest;
        int scaledWidth = Math.max(1, Math.round(width * scale));
        int scaledHeight = Math.max(1, Math.round(height * scale));
        return Bitmap.createScaledBitmap(source, scaledWidth, scaledHeight, true);
    }

    /** Encodes JPEG straight into base64; only the ASCII result is copied into a string. */
    private static String encodeJpegBase64(Bitmap bitmap) {
        ByteArrayOutputStream encoded = new ByteArrayOutputStream();
        Base64OutputStream base64 = new Base64OutputStream(encoded, Base64.NO_WRAP);
        try {
            bitmap.compress(Bitmap.CompressFormat.JPEG, SCREENSHOT_JPEG_QUALITY, base64);
        } finally {
            try {
                base64.close(); // flush the final base64 quantum into the byte stream
            } catch (IOException ignored) {
                // A ByteArrayOutputStream close cannot fail; the bytes already live in memory.
            }
        }
        try {
            return encoded.toString(StandardCharsets.US_ASCII.name());
        } catch (UnsupportedEncodingException e) {
            throw new IllegalStateException("US-ASCII is always supported", e);
        }
    }

    /** Must be called on the UI thread. Resolves with the raw JSON result text. */
    public void evaluateJs(String script, final StringCallback callback) {
        if (webView == null) {
            callback.onResult(null);
            return;
        }
        webView.evaluateJavascript(script, new ValueCallback<String>() {
            @Override
            public void onReceiveValue(String value) {
                callback.onResult(value);
            }
        });
    }

    /** Bounded copy of captured console + runtime error logs. */
    public List<String> getLogsSnapshot() {
        synchronized (logLock) {
            return new ArrayList<>(logs);
        }
    }

    void addLog(String line) {
        synchronized (logLock) {
            if (logs.size() >= MAX_LOGS) {
                logs.remove(0);
            }
            logs.add(line);
        }
    }

    private String formatConsole(ConsoleMessage message) {
        ConsoleMessage.MessageLevel level = message.messageLevel();
        String levelName = level == null ? "log" : level.toString().toLowerCase(Locale.US);
        String line = "[" + levelName + "] " + (message.message() == null ? "" : message.message());
        if (level == ConsoleMessage.MessageLevel.ERROR
                && message.sourceId() != null && !message.sourceId().isEmpty()) {
            line += " (" + shortSource(message.sourceId()) + ":" + message.lineNumber() + ")";
        }
        return line;
    }

    private static String shortSource(String sourceId) {
        int slash = Math.max(sourceId.lastIndexOf('/'), sourceId.lastIndexOf('\\'));
        return slash >= 0 ? sourceId.substring(slash + 1) : sourceId;
    }
}
