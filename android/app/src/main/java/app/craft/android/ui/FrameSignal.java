package app.craft.android.ui;

import android.os.CancellationSignal;
import android.webkit.ValueCallback;
import android.webkit.WebView;

/**
 * Waits until a page has handed a fresh frame to its compositor. A finished load or a responsive
 * script says nothing about pixels: an idle, hidden or just-thawed renderer draws nothing until
 * its next animation frame. Two nested animation frames mean the frame before the callback was
 * committed, so a view may be uncovered from then on. The page is only read through
 * evaluateJavascript, so an App page never receives a native object.
 */
public final class FrameSignal {
    private FrameSignal() {}

    private static final String ARM =
            "(function(){try{window.__craftFrame=0;"
            + "requestAnimationFrame(function(){requestAnimationFrame(function(){"
            + "window.__craftFrame=1})})}catch(e){}})()";
    private static final String READ = "(function(){try{return window.__craftFrame||0}catch(e){return -1}})()";
    /** Reads are spaced out: a frozen renderer keeps every evaluation until it thaws. */
    private static final long READ_INTERVAL_MS = 48L;

    /** Starts the two animation frames; `read` reports 1 once the first of them was committed. */
    public static void arm(WebView webView) {
        webView.evaluateJavascript(ARM, null);
    }

    public static void read(WebView webView, ValueCallback<String> callback) {
        webView.evaluateJavascript(READ, callback);
    }

    public static boolean painted(String value) {
        return "1".equals(value);
    }

    /** Runs `done` on the UI thread once the page committed a frame since this call, or when
     *  `timeoutMs` passed without one. A page that never answers also ends in `done`. */
    public static void await(WebView webView, long timeoutMs, Runnable done) {
        CancellationSignal signal = new CancellationSignal();
        arm(webView);
        webView.postDelayed(() -> finish(signal, done), timeoutMs);
        poll(webView, signal, done);
    }

    private static void poll(WebView webView, CancellationSignal signal, Runnable done) {
        if (signal.isCanceled()) return;
        read(webView, value -> {
            if (signal.isCanceled()) return;
            if (painted(value)) finish(signal, done);
            else webView.postDelayed(() -> poll(webView, signal, done), READ_INTERVAL_MS);
        });
    }

    private static void finish(CancellationSignal signal, Runnable done) {
        if (signal.isCanceled()) return;
        signal.cancel();
        done.run();
    }
}
