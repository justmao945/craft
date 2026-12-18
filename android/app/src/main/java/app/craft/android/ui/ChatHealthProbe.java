package app.craft.android.ui;

import android.app.Activity;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.webkit.WebView;

import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Proves that the resumed chat WebView still runs. A finished page load is not proof: a restored
 * WebView can finish about:blank, so an empty {@code #root} or a script that no longer answers
 * recreates the whole Capacitor bridge once. Pixels are not inspected: a resumed renderer draws
 * nothing until it has thawed, which {@link WindowCover} covers and bounds in time. A healthy
 * answer resets the guard, so later failures can recover again.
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
    private static final String ROOT_PRESENT =
            "document.getElementById('root') && document.getElementById('root').childElementCount ? 1 : 0";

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
            if (webView != host.chatWebView() || !resumed || host.chatDestroyed()
                    || host.previewVisible()) return;
            AtomicBoolean answered = new AtomicBoolean(false);
            webView.evaluateJavascript(ROOT_PRESENT, value -> {
                answered.set(true);
                if (!"1".equals(value)) recover(webView, "empty DOM");
            });
            handler.postDelayed(() -> {
                if (!answered.get()) recover(webView, "JS probe timed out");
            }, PROBE_TIMEOUT_MS);
        }, PROBE_DELAY_MS);
    }

    /** The script may answer, but the compositor committed no frame since the chat came back. */
    public void onNoFrame() {
        recover(host.chatWebView(), "no composited frame");
    }

    private void recover(WebView webView, String reason) {
        if (webView == null || webView != host.chatWebView() || !resumed || host.chatDestroyed()
                || host.previewVisible() || activity.isFinishing() || activity.isDestroyed()) return;
        handler.removeCallbacksAndMessages(null);
        if (host.agentWorking()) {
            // A frozen renderer, a busy JS turn can all look dead. Recreating now would kill the
            // very agent the foreground service is keeping alive. Renderer death has its own
            // onRenderProcessGone path; retry after this run settles.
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
