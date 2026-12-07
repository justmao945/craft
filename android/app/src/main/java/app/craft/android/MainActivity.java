package app.craft.android;

import android.content.Intent;
import android.content.res.Configuration;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewTreeObserver;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebView;

import androidx.activity.OnBackPressedCallback;
import androidx.core.splashscreen.SplashScreen;
import androidx.webkit.WebSettingsCompat;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;

import java.lang.ref.WeakReference;
import java.util.concurrent.atomic.AtomicBoolean;

public class MainActivity extends BridgeActivity {

    public static final String EXTRA_GIFT_ID = "giftId";
    public static final String EXTRA_ENVIRONMENT = "environment";
    public static final String EXTRA_TITLE = "title";
    private static final String STATE_RESTORE_PREVIEW_DRAWER = "restorePreviewDrawer";
    private static final long AUTO_CLOSE_MS = 10 * 60 * 1000L;
    private static final float SWIPE_DISTANCE_DP = 64f;
    private static final float SWIPE_DIRECTION_RATIO = 1.4f;
    private static final long BACKGROUND_PROBE_MIN_MS = 10_000L;

    private static volatile WeakReference<MainActivity> currentRef;
    private final Handler resumeProbe = new Handler(Looper.getMainLooper());
    private final Handler backgroundHandler = new Handler(Looper.getMainLooper());
    private final Runnable autoClosePreview = this::closeVisiblePreview;
    private volatile boolean pageLoaded;
    private long backgroundedAt;
    private WebView chatWebView;
    private boolean chatDestroyed;
    private ViewGroup webViewParent;
    private ViewGroup.LayoutParams webViewLayoutParams;
    private int webViewIndex;
    private volatile PreviewRenderer visiblePreview;
    private CraftStore store;
    private OnBackPressedCallback previewBackCallback;
    private boolean restorePreviewDrawer;
    private float swipeStartX;
    private float swipeStartY;
    private int swipePointerId = MotionEvent.INVALID_POINTER_ID;

    /** Current activity, used by the preview plugin to find the visible Gift renderer. */
    public static MainActivity peek() {
        return currentRef == null ? null : currentRef.get();
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        restorePreviewDrawer = savedInstanceState != null
                && savedInstanceState.getBoolean(STATE_RESTORE_PREVIEW_DRAWER, false);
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
        currentRef = new WeakReference<>(this);
        store = new CraftStore(getApplicationContext());
        chatWebView = getBridge().getWebView();
        previewBackCallback = new OnBackPressedCallback(false) {
            @Override
            public void handleOnBackPressed() {
                closeVisiblePreview();
            }
        };
        getOnBackPressedDispatcher().addCallback(this, previewBackCallback);
        // The system can kill the renderer process under memory pressure. Never reuse the
        // affected WebView: destroy it and let recreation build a fresh Capacitor bridge.
        getBridge().setWebViewClient(new BridgeWebViewClient(getBridge()) {
            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                if (chatDestroyed || view != chatWebView) return true;
                super.onRenderProcessGone(view, detail);
                pageLoaded = false;
                resumeProbe.removeCallbacksAndMessages(null);
                destroyChatWebView();
                if (!isFinishing() && !isDestroyed()) recreate();
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                if (chatDestroyed || view != chatWebView) return;
                pageLoaded = true;
                if (restorePreviewDrawer) {
                    restorePreviewDrawer = false;
                    // Let React commit and register its listener before notifying the new chat.
                    view.post(() -> {
                        if (!chatDestroyed && view == chatWebView) {
                            view.evaluateJavascript(
                                    "window.dispatchEvent(new Event('craft:preview-open'))", null);
                        }
                    });
                }
            }
        });
        // Transparent until the page paints: the window background (boot icon) shows
        // through during WebView startup instead of a flat blank backdrop. The page's
        // own opaque backgrounds (--bg) take over as soon as HTML renders.
        chatWebView.setBackgroundColor(android.graphics.Color.TRANSPARENT);
        // The page paints its own dark theme from prefers-color-scheme; the system must not
        // re-tint it on top once the app theme turns dark.
        WebSettingsCompat.setAlgorithmicDarkeningAllowed(chatWebView.getSettings(), false);
        SystemBars.insetContent(chatWebView);
        // Alarms do not survive force-stop; re-arm every task from craft.db on app start.
        new Thread(() -> CraftScheduler.sync(getApplicationContext()), "craft-schedule-sync").start();
        Intent intent = getIntent();
        if (intent != null && intent.hasExtra(EXTRA_GIFT_ID)) openVisiblePreview(intent);
    }

    @Override
    public void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        // BridgeActivity.load() redispatches the launch intent from inside super.onCreate(),
        // before chatWebView/store and the Back callback have been initialized here.
        if (chatWebView != null && intent.hasExtra(EXTRA_GIFT_ID)) openVisiblePreview(intent);
    }

    /** Replaces the chat with a fresh, isolated Gift WebView. */
    private void openVisiblePreview(Intent intent) {
        openVisiblePreview(intent.getStringExtra(EXTRA_GIFT_ID),
                intent.getStringExtra(EXTRA_ENVIRONMENT), intent.getStringExtra(EXTRA_TITLE));
    }

    private void openVisiblePreview(String giftId, String environment, String title) {
        resumeProbe.removeCallbacksAndMessages(null);
        backgroundHandler.removeCallbacks(autoClosePreview);
        backgroundedAt = 0;
        pageLoaded = false;
        if (!chatDestroyed) {
            webViewParent = (ViewGroup) chatWebView.getParent();
            webViewIndex = webViewParent.indexOfChild(chatWebView);
            webViewLayoutParams = chatWebView.getLayoutParams();
            // Keep the Bridge's WebView alive but hidden: Capacitor destroys detached WebViews
            // itself and continues to send lifecycle calls to its owned instance. It is rebuilt
            // when the Gift closes; only the plain, isolated Gift surface is visible meanwhile.
            chatWebView.onPause();
            chatWebView.setVisibility(View.GONE);
        }
        destroyVisiblePreview();

        WebView webView = new WebView(this);
        webViewParent.addView(webView, Math.min(webViewIndex, webViewParent.getChildCount()),
                webViewLayoutParams);
        SystemBars.insetContent(webView);
        visiblePreview = new PreviewRenderer(this, webView, store, this::onVisibleRendererGone);
        previewBackCallback.setEnabled(true);
        setTitle(title == null || title.trim().isEmpty() ? "Craft Preview" : title.trim());
        visiblePreview.load(giftId, environment);
    }

    private void onVisibleRendererGone(PreviewRenderer renderer) {
        if (renderer != visiblePreview) {
            renderer.destroy();
            return;
        }
        String giftId = renderer.giftId;
        String environment = renderer.environment;
        destroyVisiblePreview();
        if (!isFinishing() && !isDestroyed()) {
            openVisiblePreview(giftId, environment, getTitle().toString());
        }
    }

    PreviewRenderer getVisiblePreview() {
        return visiblePreview;
    }

    /** Destroys the Gift and reveals the same live Capacitor chat, preserving its state and
     *  avoiding a second retained BridgeActivity/WebView after every preview. */
    void closeVisiblePreview() {
        if (visiblePreview == null) return;
        restorePreviewDrawer = true;
        resumeProbe.removeCallbacksAndMessages(null);
        backgroundHandler.removeCallbacksAndMessages(null);
        backgroundedAt = 0;
        destroyVisiblePreview();
        Intent intent = getIntent();
        if (intent != null) {
            intent.removeExtra(EXTRA_GIFT_ID);
            intent.removeExtra(EXTRA_ENVIRONMENT);
            intent.removeExtra(EXTRA_TITLE);
        }
        if (!chatDestroyed) {
            chatWebView.setVisibility(View.VISIBLE);
            chatWebView.onResume();
            pageLoaded = true;
            restorePreviewDrawer = false;
            chatWebView.evaluateJavascript("window.dispatchEvent(new Event('craft:preview-open'))", null);
        } else if (!isFinishing() && !isDestroyed()) {
            recreate();
        }
    }

    private void destroyVisiblePreview() {
        PreviewRenderer renderer = visiblePreview;
        visiblePreview = null;
        if (previewBackCallback != null) previewBackCallback.setEnabled(false);
        if (renderer != null) renderer.destroy();
    }

    private void destroyChatWebView() {
        if (chatDestroyed || chatWebView == null) return;
        chatDestroyed = true;
        if (chatWebView.getParent() instanceof ViewGroup) {
            ((ViewGroup) chatWebView.getParent()).removeView(chatWebView);
        }
        chatWebView.stopLoading();
        chatWebView.clearHistory();
        chatWebView.setWebChromeClient(null);
        chatWebView.setWebViewClient(null);
        chatWebView.destroy();
    }

    @Override
    public void onStart() {
        super.onStart();
        backgroundHandler.removeCallbacks(autoClosePreview);
    }

    @Override
    public void onStop() {
        super.onStop();
        if (visiblePreview != null && !isFinishing() && !isChangingConfigurations()) {
            backgroundHandler.postDelayed(autoClosePreview, AUTO_CLOSE_MS);
        }
    }

    /** Resume watchdog: only the Capacitor chat is probed. A visible Gift owns the window and
     *  its original chat WebView has already been destroyed. */
    @Override
    public void onPause() {
        super.onPause();
        resumeProbe.removeCallbacksAndMessages(null);
        backgroundedAt = System.currentTimeMillis();
    }

    @Override
    public void onResume() {
        super.onResume();
        if (visiblePreview != null || chatDestroyed) {
            backgroundedAt = 0;
            return;
        }
        WebView webView = chatWebView;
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
            if (visiblePreview == null && !chatDestroyed && !healthy.get()
                    && !isFinishing() && !isDestroyed()) recreate();
        }, 2000);
    }

    @Override
    public void onSaveInstanceState(Bundle outState) {
        outState.putBoolean(STATE_RESTORE_PREVIEW_DRAWER, restorePreviewDrawer);
        super.onSaveInstanceState(outState);
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        SystemBars.followTheme(this);
    }

    @Override
    public boolean dispatchTouchEvent(MotionEvent event) {
        if (visiblePreview == null) return super.dispatchTouchEvent(event);
        switch (event.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                swipePointerId = event.getPointerId(0);
                swipeStartX = event.getX();
                swipeStartY = event.getY();
                break;
            case MotionEvent.ACTION_POINTER_DOWN:
            case MotionEvent.ACTION_CANCEL:
                swipePointerId = MotionEvent.INVALID_POINTER_ID;
                break;
            case MotionEvent.ACTION_UP:
                int index = event.findPointerIndex(swipePointerId);
                if (index >= 0) {
                    float dx = event.getX(index) - swipeStartX;
                    float dy = event.getY(index) - swipeStartY;
                    float distance = SWIPE_DISTANCE_DP * getResources().getDisplayMetrics().density;
                    boolean backgroundSwipe = dx < -distance
                            && Math.abs(dx) > Math.abs(dy) * SWIPE_DIRECTION_RATIO;
                    swipePointerId = MotionEvent.INVALID_POINTER_ID;
                    if (backgroundSwipe) {
                        // Do not deliver a click to the Gift after the navigation gesture.
                        MotionEvent cancel = MotionEvent.obtain(event);
                        cancel.setAction(MotionEvent.ACTION_CANCEL);
                        super.dispatchTouchEvent(cancel);
                        cancel.recycle();
                        moveTaskToBack(true);
                        return true;
                    }
                }
                break;
            default:
                break;
        }
        return super.dispatchTouchEvent(event);
    }

    @Override
    public void onDestroy() {
        backgroundHandler.removeCallbacksAndMessages(null);
        resumeProbe.removeCallbacksAndMessages(null);
        destroyVisiblePreview();
        destroyChatWebView();
        if (currentRef != null && currentRef.get() == this) currentRef.clear();
        super.onDestroy();
    }

}
