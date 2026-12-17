package app.craft.android.ui;

import android.app.Activity;
import android.graphics.Bitmap;
import android.graphics.Rect;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.PixelCopy;
import android.webkit.WebView;

import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Proves that the resumed chat WebView actually rendered. A finished page load is not proof:
 * a restored WebView can finish about:blank or keep a dead GPU surface, so an empty {@code #root}
 * or a uniform frame recreates the whole Capacitor bridge once. A healthy frame resets the guard,
 * so later failures can recover again.
 */
public final class ChatHealthProbe {
    /** The activity-owned state the probe reads; all checks run against the current chat. */
    public interface Host {
        WebView chatWebView();

        boolean chatDestroyed();

        boolean previewVisible();

        boolean agentWorking();

        void recreateChatBridge();
    }

    private static final String TAG = "CraftChat";
    private static final long PROBE_DELAY_MS = 2_000L;
    private static final long PROBE_TIMEOUT_MS = 1_500L;

    private final Activity activity;
    private final Host host;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private boolean resumed;
    private boolean recoveryAttempted;

    public ChatHealthProbe(Activity activity, Host host) {
        this.activity = activity;
        this.host = host;
    }

    public boolean recoveryAttempted() {
        return recoveryAttempted;
    }

    public void setRecoveryAttempted(boolean attempted) {
        recoveryAttempted = attempted;
    }

    public void onResume() {
        resumed = true;
    }

    public void onPause() {
        resumed = false;
        cancel();
    }

    public void cancel() {
        handler.removeCallbacksAndMessages(null);
    }

    /** Schedules one probe after the page settles; a new chat needs later probes. */
    public void schedule() {
        handler.removeCallbacksAndMessages(null);
        WebView webView = host.chatWebView();
        if (webView == null || host.chatDestroyed() || host.previewVisible()) return;
        handler.postDelayed(() -> {
            if (webView != host.chatWebView() || !resumed || host.chatDestroyed() || host.previewVisible()) {
                return;
            }
            AtomicBoolean answered = new AtomicBoolean(false);
            webView.evaluateJavascript(
                    "document.getElementById('root') && document.getElementById('root').childElementCount ? 1 : 0",
                    value -> {
                        answered.set(true);
                        if (!"1".equals(value)) recover(webView, "empty DOM");
                        else probeChatPixels(webView);
                    });
            handler.postDelayed(() -> {
                if (!answered.get()) recover(webView, "JS probe timed out");
            }, PROBE_TIMEOUT_MS);
        }, PROBE_DELAY_MS);
    }

    /** A responsive document can still have a dead GPU surface: read the pixels actually in the window. */
    private void probeChatPixels(WebView webView) {
        if (webView != host.chatWebView() || !resumed || host.chatDestroyed() || host.previewVisible()
                || !webView.isShown() || webView.getWidth() == 0 || webView.getHeight() == 0) {
            recover(webView, "invisible or zero-sized chat");
            return;
        }
        int[] location = new int[2];
        webView.getLocationInWindow(location);
        Rect source = new Rect(location[0], location[1],
                location[0] + webView.getWidth(), location[1] + webView.getHeight());
        Bitmap sample = Bitmap.createBitmap(48, 48, Bitmap.Config.ARGB_8888);
        PixelCopy.request(activity.getWindow(), source, sample, result -> {
            if (webView != host.chatWebView() || !resumed || host.chatDestroyed() || host.previewVisible()) {
                sample.recycle();
                return;
            }
            if (result != PixelCopy.SUCCESS) {
                sample.recycle();
                recover(webView, "no copyable frame; PixelCopy=" + result);
                return;
            }
            boolean blank = isUniform(sample);
            sample.recycle();
            if (blank) {
                recover(webView, "uniform rendered frame");
            } else {
                recoveryAttempted = false;
            }
        }, handler);
    }

    private static boolean isUniform(Bitmap bitmap) {
        int[] pixels = new int[bitmap.getWidth() * bitmap.getHeight()];
        bitmap.getPixels(pixels, 0, bitmap.getWidth(), 0, 0, bitmap.getWidth(), bitmap.getHeight());
        int first = pixels[0];
        for (int pixel : pixels) {
            if (pixel != first) return false;
        }
        return true;
    }

    private void recover(WebView webView, String reason) {
        if (webView != host.chatWebView() || !resumed || host.chatDestroyed() || host.previewVisible()
                || activity.isFinishing() || activity.isDestroyed()) return;
        handler.removeCallbacksAndMessages(null);
        if (host.agentWorking()) {
            // A frozen renderer, a busy JS turn or a resume-transition PixelCopy can all look dead.
            // Recreating now would kill the very agent the foreground service is keeping alive.
            // Renderer death has its own onRenderProcessGone path; retry after this run settles.
            Log.i(TAG, "Deferring chat recovery while agent works: " + reason);
            handler.postDelayed(this::schedule, PROBE_DELAY_MS * 2);
            return;
        }
        if (recoveryAttempted) {
            Log.w(TAG, "Recovery already attempted; skipped: " + reason);
            return;
        }
        recoveryAttempted = true;
        Log.w(TAG, "Recreating chat: " + reason);
        // Never reload a WebView whose renderer may have died; recreate its whole Capacitor bridge.
        host.recreateChatBridge();
    }
}
