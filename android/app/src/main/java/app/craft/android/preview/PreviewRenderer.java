package app.craft.android.preview;

import app.craft.android.schedule.AppSchedules;
import app.craft.android.store.CraftStore;
import app.craft.android.system.SystemAppBridge;
import app.craft.android.system.SystemAppManifest;
import app.craft.android.ui.FrameSignal;

import android.annotation.SuppressLint;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.util.Base64OutputStream;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.ConsoleMessage;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.webkit.WebSettingsCompat;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UnsupportedEncodingException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicBoolean;

/** One App page, either visible in MainActivity or kept off-screen for agent debugging. */
public final class PreviewRenderer {
    public interface StringCallback {
        void onResult(String value);
    }

    public interface RendererGoneCallback {
        void onRendererGone(PreviewRenderer renderer);
    }

    private static final String BASE_URL = "https://craft.local/";
    private static final int MAX_LOGS = 500;
    private static final int SCREENSHOT_MAX_EDGE = 1280;
    private static final int SCREENSHOT_JPEG_QUALITY = 82;
    private static final long PAINT_TIMEOUT_MS = 2_500L;

    public final Context context;
    private final CraftStore store;
    public final WebView webView;
    private final Object logLock = new Object();
    private final ArrayList<String> logs = new ArrayList<>();
    private final ArrayDeque<Runnable> readyOperations = new ArrayDeque<>();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private RendererGoneCallback rendererGoneCallback;
    private boolean pageReady;
    private boolean rendererGone;
    private boolean destroyed;
    public String appId;
    public String environment;
    /** Notification-selected schedule row; null for ordinary App launches. */
    public String scheduleId;

    @SuppressLint("SetJavaScriptEnabled")
    public PreviewRenderer(Context context, WebView webView, CraftStore store,
                    RendererGoneCallback rendererGoneCallback) {
        this.context = context;
        this.webView = webView;
        this.store = store;
        this.rendererGoneCallback = rendererGoneCallback;
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setLoadsImagesAutomatically(true);
        webView.setBackgroundColor(android.graphics.Color.TRANSPARENT);
        WebSettingsCompat.setAlgorithmicDarkeningAllowed(settings, false);
        // Read-only schedule rows, for the first-party schedules App only (the bridge refuses others).
        webView.addJavascriptInterface(new AppSchedules(this, store), "CraftSchedule");
        // Whitelisted host actions for built-in system mini-apps ('store' and 'settings') only.
        webView.addJavascriptInterface(new SystemAppBridge(this, store), "CraftSystem");
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage message) {
                addLog(formatConsole(message));
                return true;
            }
        });
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                if (destroyed || rendererGone) return true;
                rendererGone = true;
                pageReady = false;
                readyOperations.clear();
                // A WebView whose renderer died must never be reloaded. Its owner destroys this
                // instance and, for a visible App, creates a new renderer in its place.
                mainHandler.post(() -> {
                    if (!destroyed && rendererGoneCallback != null) {
                        rendererGoneCallback.onRendererGone(PreviewRenderer.this);
                    }
                });
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                if (destroyed || rendererGone) return;
                // React commits after the page's scripts; a main-loop turn includes that commit.
                mainHandler.post(() -> {
                    if (destroyed || rendererGone) return;
                    layoutForScreenshot();
                    pageReady = true;
                    flushReady();
                });
            }
        });
    }

    /** Loads a stored build, or the error page when its pointer or files are missing. */
    public void load(String appId, String environment) {
        if (destroyed || rendererGone) return;
        this.appId = appId;
        this.environment = environment;
        pageReady = false;
        synchronized (logs) {
            logs.clear();
        }
        CraftStore.Build build;
        try {
            if (store.isSystemApp(appId)) {
                org.json.JSONObject json = new org.json.JSONObject(
                        SystemAppManifest.readAssetText(context, "public/system-apps/" + appId + ".json"));
                build = new CraftStore.Build("system-" + appId, json.optString("js", ""), json.optString("css", ""));
            } else {
                build = store.getBuildFor(appId, environment);
            }
        } catch (Exception e) {
            String message = e.getMessage() == null ? "Unknown error" : e.getMessage();
            addLog("[preview] " + message);
            webView.loadDataWithBaseURL(BASE_URL, PreviewHtml.error(this, message), "text/html", "utf-8", null);
            return;
        }
        webView.loadDataWithBaseURL(BASE_URL, PreviewHtml.build(this, build), "text/html", "utf-8", null);
    }

    /** UI-thread capture. An off-screen page is laid out at display size before it is drawn. */
    public void captureScreenshot(StringCallback callback) {
        whenReady(() -> {
            layoutForScreenshot();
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
                if (scaled != rendered) rendered.recycle();
                callback.onResult("data:image/jpeg;base64," + encodeJpegBase64(scaled));
            } finally {
                if (scaled != null && scaled != rendered) scaled.recycle();
                rendered.recycle();
            }
        });
    }

    /** Asks the loaded App to consume Back first; true keeps the App open on its inner page. */
    public void requestAppBack(StringCallback callback) {
        if (destroyed || rendererGone) {
            callback.onResult("false");
            return;
        }
        webView.evaluateJavascript(
                "(typeof window.craftSystemBack === 'function' && window.craftSystemBack()) ? true : false",
                value -> callback.onResult("true".equals(value) ? "true" : "false"));
    }

    /** Runs `painted` on the UI thread once this page has committed its first frame after loading,
     *  or when it has taken too long. The container stays unseen until then. */
    public void awaitPainted(Runnable painted) {
        AtomicBoolean once = new AtomicBoolean();
        Runnable done = () -> {
            if (once.compareAndSet(false, true)) painted.run();
        };
        mainHandler.postDelayed(done, PAINT_TIMEOUT_MS);
        whenReady(() -> FrameSignal.await(webView, PAINT_TIMEOUT_MS, done));
    }

    /** UI-thread JS evaluation; queued until the page and its first frame are ready. */
    public void evaluateJs(String script, StringCallback callback) {
        whenReady(() -> webView.evaluateJavascript(script, new ValueCallback<String>() {
            @Override
            public void onReceiveValue(String value) {
                callback.onResult(value);
            }
        }));
    }

    public List<String> getLogsSnapshot() {
        synchronized (logLock) {
            return new ArrayList<>(logs);
        }
    }

    public void destroy() {
        if (destroyed) return;
        destroyed = true;
        pageReady = false;
        mainHandler.removeCallbacksAndMessages(null);
        readyOperations.clear();
        rendererGoneCallback = null;
        appId = null;
        environment = null;
        scheduleId = null;
        if (webView.getParent() instanceof ViewGroup) {
            ((ViewGroup) webView.getParent()).removeView(webView);
        }
        webView.stopLoading();
        webView.clearHistory();
        webView.removeJavascriptInterface("CraftSchedule");
        webView.setWebChromeClient(null);
        webView.setWebViewClient(null);
        webView.destroy();
    }

    private void layoutForScreenshot() {
        // The visible Activity's layout owns its WebView; only an unattached page needs one.
        if (webView.isAttachedToWindow()) return;
        int width = webView.getWidth();
        int height = webView.getHeight();
        if (width <= 0) width = context.getResources().getDisplayMetrics().widthPixels;
        if (height <= 0) height = context.getResources().getDisplayMetrics().heightPixels;
        if (width <= 0 || height <= 0) return;
        webView.measure(View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY));
        webView.layout(0, 0, width, height);
    }

    private void whenReady(Runnable operation) {
        if (destroyed || rendererGone) return;
        if (pageReady) {
            operation.run();
        } else {
            readyOperations.add(operation);
        }
    }

    private void flushReady() {
        while (!readyOperations.isEmpty()) readyOperations.removeFirst().run();
    }

    private static Bitmap scaleForScreenshot(Bitmap source) {
        int width = source.getWidth();
        int height = source.getHeight();
        int longest = Math.max(width, height);
        if (longest <= SCREENSHOT_MAX_EDGE) return source;
        float scale = SCREENSHOT_MAX_EDGE / (float) longest;
        return Bitmap.createScaledBitmap(source, Math.max(1, Math.round(width * scale)),
                Math.max(1, Math.round(height * scale)), true);
    }

    private static String encodeJpegBase64(Bitmap bitmap) {
        ByteArrayOutputStream encoded = new ByteArrayOutputStream();
        Base64OutputStream base64 = new Base64OutputStream(encoded, Base64.NO_WRAP);
        try {
            bitmap.compress(Bitmap.CompressFormat.JPEG, SCREENSHOT_JPEG_QUALITY, base64);
        } finally {
            try {
                base64.close();
            } catch (IOException ignored) {
                // A ByteArrayOutputStream cannot fail to close.
            }
        }
        try {
            return encoded.toString(StandardCharsets.US_ASCII.name());
        } catch (UnsupportedEncodingException e) {
            throw new IllegalStateException("US-ASCII is always supported", e);
        }
    }

    public void addLog(String line) {
        synchronized (logLock) {
            if (logs.size() >= MAX_LOGS) logs.remove(0);
            logs.add(line);
        }
    }

    private String formatConsole(ConsoleMessage message) {
        ConsoleMessage.MessageLevel level = message.messageLevel();
        String levelName = level == null ? "log" : level.toString().toLowerCase(Locale.US);
        String line = "[" + levelName + "] " + (message.message() == null ? "" : message.message());
        if (level == ConsoleMessage.MessageLevel.ERROR && message.sourceId() != null && !message.sourceId().isEmpty()) {
            line += " (" + shortSource(message.sourceId()) + ":" + message.lineNumber() + ")";
        }
        return line;
    }

    private static String shortSource(String sourceId) {
        int slash = Math.max(sourceId.lastIndexOf('/'), sourceId.lastIndexOf('\\'));
        return slash >= 0 ? sourceId.substring(slash + 1) : sourceId;
    }
}
