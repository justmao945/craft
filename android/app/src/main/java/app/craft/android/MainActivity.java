package app.craft.android;

import android.content.res.Configuration;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.ViewTreeObserver;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebView;

import androidx.core.splashscreen.SplashScreen;
import androidx.webkit.WebSettingsCompat;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;

import java.util.concurrent.atomic.AtomicBoolean;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(CraftStorePlugin.class);
        registerPlugin(CraftPreviewPlugin.class);
        registerPlugin(CraftForegroundPlugin.class);
        registerPlugin(CraftDevicePlugin.class);
        // Drop the platform's default exit animation, but hold the splash view until the
        // activity has committed its first real frame: removing it earlier exposes a blank
        // window while the WebView warms up. A watchdog removes it after 2s regardless.
        AtomicBoolean removed = new AtomicBoolean(false);
        SplashScreen splashScreen = SplashScreen.installSplashScreen(this);
        splashScreen.setOnExitAnimationListener(provider -> {
            Runnable remove = () -> {
                if (removed.compareAndSet(false, true)) provider.remove();
            };
            View decor = getWindow().getDecorView();
            // Remove-on-draw must be deferred: calling removeOnDrawListener synchronously
            // inside onDraw throws IllegalStateException.
            final ViewTreeObserver.OnDrawListener[] self = new ViewTreeObserver.OnDrawListener[1];
            ViewTreeObserver.OnDrawListener drawListener = () -> decor.post(() -> {
                decor.getViewTreeObserver().removeOnDrawListener(self[0]);
                remove.run();
            });
            self[0] = drawListener;
            decor.getViewTreeObserver().addOnDrawListener(drawListener);
            new Handler(Looper.getMainLooper()).postDelayed(() -> {
                if (removed.compareAndSet(false, true)) {
                    decor.getViewTreeObserver().removeOnDrawListener(drawListener);
                    provider.remove();
                }
            }, 2000);
        });
        super.onCreate(savedInstanceState);
        // The system can kill the renderer process under memory pressure. Left unhandled, the
        // WebView reports it nowhere and Android kills the whole app process (verified on the
        // emulator: "Render process ... wasn't handed by all associated webviews"). Handle it:
        // rebuild the activity instead of dying or leaving a blank page behind.
        getBridge().setWebViewClient(new BridgeWebViewClient(getBridge()) {
            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                pageLoaded = false;
                super.onRenderProcessGone(view, detail);
                if (!isFinishing() && !isDestroyed()) recreate();
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                pageLoaded = true;
            }
        });
        View webView = getBridge().getWebView();
        // Transparent until the page paints: the window background (boot icon) shows
        // through during WebView startup instead of a flat blank backdrop. The page's
        // own opaque backgrounds (--bg) take over as soon as HTML renders.
        webView.setBackgroundColor(android.graphics.Color.TRANSPARENT);
        // The page paints its own dark theme from prefers-color-scheme; the system must not
        // re-tint it on top once the app theme turns dark.
        WebSettingsCompat.setAlgorithmicDarkeningAllowed(getBridge().getWebView().getSettings(), false);
        SystemBars.insetContent(webView);
        // Alarms do not survive force-stop; re-arm every task from craft.db on app start.
        new Thread(() -> CraftScheduler.sync(getApplicationContext()), "craft-schedule-sync").start();
    }

    /** Resume watchdog: a page that stopped answering (dead renderer, lost surface) is rebuilt
     *  instead of showing a blank window. The probe is one trivial JS evaluation, and it only
     *  runs for a return from a real background stay over a page that loaded once — probing a
     *  cold start mid-load would recreate in a loop. */
    private static final long BACKGROUND_PROBE_MIN_MS = 10_000L;
    private final Handler resumeProbe = new Handler(Looper.getMainLooper());
    private volatile boolean pageLoaded;
    private long backgroundedAt;

    @Override
    public void onPause() {
        super.onPause();
        resumeProbe.removeCallbacksAndMessages(null);
        backgroundedAt = System.currentTimeMillis();
    }

    @Override
    public void onResume() {
        super.onResume();
        WebView webView = getBridge().getWebView();
        if (webView == null) return;
        // A live renderer can still own a stale GPU surface after the activity was stopped.
        webView.requestLayout();
        webView.invalidate();
        if (!pageLoaded || backgroundedAt == 0
                || System.currentTimeMillis() - backgroundedAt < BACKGROUND_PROBE_MIN_MS) return;
        backgroundedAt = 0;
        final AtomicBoolean healthy = new AtomicBoolean(false);
        webView.evaluateJavascript(
                "document.getElementById('root') && document.getElementById('root').childElementCount ? 1 : 0",
                value -> healthy.set("1".equals(value)));
        resumeProbe.postDelayed(() -> {
            if (!healthy.get() && !isFinishing() && !isDestroyed()) recreate();
        }, 2000);
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        SystemBars.followTheme(this);
    }

}
