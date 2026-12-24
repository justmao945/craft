package app.craft.android.preview;

import app.craft.android.store.CraftStore;
import app.craft.android.system.SystemAppBridge;
import app.craft.android.system.SystemAppManifest;
import app.craft.android.system.WallpaperStore;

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
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.webkit.WebSettingsCompat;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UnsupportedEncodingException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/** One App page, either visible in MainActivity or kept off-screen for agent debugging. */
public final class PreviewRenderer implements SystemAppBridge.Host {
    public interface StringCallback {
        void onResult(String value);
    }

    public interface RendererGoneCallback {
        void onRendererGone(PreviewRenderer renderer);
    }

    private static final int MAX_LOGS = 500;
    private static final int SCREENSHOT_MAX_EDGE = 1280;
    private static final int SCREENSHOT_JPEG_QUALITY = 82;

    public final Context context;
    private final CraftStore store;
    public final WebView webView;
    private final Object logLock = new Object();
    private final ArrayList<String> logs = new ArrayList<>();
    private final ArrayDeque<ReadyOperation> readyOperations = new ArrayDeque<>();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private static final class ReadyOperation {
        final Runnable ready;
        final Runnable failed;

        ReadyOperation(Runnable ready, Runnable failed) {
            this.ready = ready;
            this.failed = failed;
        }
    }
    private RendererGoneCallback rendererGoneCallback;
    private Runnable firstFrameCallback;
    private boolean pageReady;
    private boolean rendererGone;
    private boolean destroyed;
    private boolean lifecyclePaused;
    private Boolean sentLifecyclePaused;
    public String appId;
    public String environment;
    public String buildId;
    /** Notification-selected schedule row; null for ordinary App launches. */
    public String scheduleId;
    /** Development task selected from a chat card; null when opening the task list. */
    public String developmentTaskId;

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
        // Whitelisted host actions for system Apps, checked against each App's manifest.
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
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                String url = request.getUrl().toString();
                if (WallpaperStore.isWallpaperUrl(url)) return WallpaperStore.intercept(context, url);
                return null;
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                if (destroyed || rendererGone) return true;
                rendererGone = true;
                pageReady = false;
                failReady();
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
                    dispatchLifecycle();
                    flushReady();
                    signalFirstFrame();
                });
            }
        });
    }

    /** Called once after the next page load commits its first drawable frame. */
    public void setOnFirstFrame(Runnable callback) {
        firstFrameCallback = callback;
    }

    /** Per-App and per-environment origin: WebView storage (localStorage) is partitioned by origin. */
    private static String origin(String appId, String environment) {
        String id = appId != null && appId.matches(CraftStore.APP_ID_PATTERN) ? appId : "unknown";
        String env = "release".equals(environment) ? "release" : "draft";
        return "https://" + id + "." + env + ".craft.local/";
    }

    /** Loads the environment pointer's build. */
    public void load(String appId, String environment) {
        load(appId, environment, null);
    }

    /** Loads a specific immutable build (or the environment pointer when buildId is null), or the error page. */
    public void load(String appId, String environment, String buildId) {
        if (destroyed || rendererGone) return;
        this.appId = appId;
        this.environment = environment;
        this.buildId = buildId;
        String origin = origin(appId, environment);
        pageReady = false;
        sentLifecyclePaused = null;
        synchronized (logs) {
            logs.clear();
        }
        CraftStore.Build build;
        try {
            CraftStore.AppInfo app = store.requireApp(appId);
            if (app.system) {
                JSONObject json = new JSONObject(
                        SystemAppManifest.readAssetText(context, "public/system-apps/" + appId + ".json"));
                build = new CraftStore.Build("system-" + appId, json.optString("js", ""),
                        json.optString("css", ""), null);
            } else {
                build = store.getBuildForVersion(appId, environment, buildId);
            }
        } catch (Exception e) {
            String message = e.getMessage() == null ? "Unknown error" : e.getMessage();
            addLog("[preview] " + message);
            webView.loadDataWithBaseURL(origin, PreviewHtml.error(this, message), "text/html", "utf-8", null);
            return;
        }
        webView.loadDataWithBaseURL(origin, PreviewHtml.build(this, build), "text/html", "utf-8", null);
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
        }, () -> callback.onResult(null));
    }

    /** Delivers the host pause/resume state to the current visible App page. */
    public void setLifecyclePaused(boolean paused) {
        lifecyclePaused = paused;
        dispatchLifecycle();
    }

    private void dispatchLifecycle() {
        if (destroyed || rendererGone || !pageReady) return;
        if (sentLifecyclePaused != null && sentLifecyclePaused == lifecyclePaused) return;
        sentLifecyclePaused = lifecyclePaused;
        String state = lifecyclePaused ? "paused" : "active";
        webView.evaluateJavascript(
                "window.dispatchEvent(new CustomEvent('craft:lifecycle',{detail:{state:'" + state + "'}}));",
                null);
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

    /** UI-thread JS evaluation; queued until the page and its first frame are ready. */
    public void evaluateJs(String script, StringCallback callback) {
        whenReady(() -> webView.evaluateJavascript(script, new ValueCallback<String>() {
            @Override
            public void onReceiveValue(String value) {
                callback.onResult(value);
            }
        }), () -> callback.onResult(null));
    }

    @Override
    public Context previewContext() {
        return context;
    }

    @Override
    public String previewAppId() {
        return appId;
    }

    @Override
    public void notifyPage(String script) {
        if (script == null || script.isEmpty()) return;
        mainHandler.post(() -> {
            if (destroyed || rendererGone) return;
            webView.evaluateJavascript(script, null);
        });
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
        failReady();
        mainHandler.removeCallbacksAndMessages(null);
        rendererGoneCallback = null;
        firstFrameCallback = null;
        appId = null;
        environment = null;
        buildId = null;
        scheduleId = null;
        developmentTaskId = null;
        if (webView.getParent() instanceof ViewGroup) {
            ((ViewGroup) webView.getParent()).removeView(webView);
        }
        webView.stopLoading();
        webView.clearHistory();
        webView.removeJavascriptInterface("CraftSystem");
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

    private void whenReady(Runnable ready, Runnable failed) {
        if (destroyed || rendererGone) {
            failed.run();
        } else if (pageReady) {
            ready.run();
        } else {
            readyOperations.add(new ReadyOperation(ready, failed));
        }
    }

    private void flushReady() {
        while (!readyOperations.isEmpty()) readyOperations.removeFirst().ready.run();
    }

    private void failReady() {
        while (!readyOperations.isEmpty()) readyOperations.removeFirst().failed.run();
    }

    /** Waits two animation frames after the document finishes so the App has painted before reveal. */
    private void signalFirstFrame() {
        final Runnable callback = firstFrameCallback;
        if (callback == null) return;
        firstFrameCallback = null;
        final boolean[] delivered = {false};
        final Runnable deliver = () -> {
            if (delivered[0] || destroyed) return;
            delivered[0] = true;
            callback.run();
        };
        final Runnable fallback = () -> mainHandler.post(deliver);
        mainHandler.postDelayed(fallback, 500L);
        final Runnable secondFrame = () -> {
            mainHandler.removeCallbacks(fallback);
            mainHandler.post(deliver);
        };
        webView.invalidate();
        webView.postOnAnimation(() -> webView.postOnAnimation(secondFrame));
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
