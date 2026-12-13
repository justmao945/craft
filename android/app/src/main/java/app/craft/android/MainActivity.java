package app.craft.android;

import app.craft.android.agent.CraftForegroundPlugin;
import app.craft.android.bridge.CraftStorePlugin;
import app.craft.android.device.CraftDevicePlugin;
import app.craft.android.preview.CraftPreviewPlugin;
import app.craft.android.preview.PreviewRenderer;
import app.craft.android.schedule.CraftScheduler;
import app.craft.android.store.CraftStore;
import app.craft.android.ui.ChatHealthProbe;
import app.craft.android.ui.CraftSystemBarsPlugin;
import app.craft.android.ui.SystemBars;
import android.content.Context;
import android.content.Intent;
import android.content.res.Configuration;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewTreeObserver;
import android.view.animation.PathInterpolator;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebView;

import androidx.activity.OnBackPressedCallback;
import androidx.core.content.ContextCompat;
import androidx.core.splashscreen.SplashScreen;
import androidx.webkit.WebSettingsCompat;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;

import java.lang.ref.WeakReference;
import java.util.concurrent.atomic.AtomicBoolean;

public class MainActivity extends BridgeActivity implements ChatHealthProbe.Host {

    public static final String EXTRA_APP_ID = "appId";
    public static final String EXTRA_ENVIRONMENT = "environment";
    public static final String EXTRA_TITLE = "title";
    private static final String STATE_RESTORE_PREVIEW_DRAWER = "restorePreviewDrawer";
    private static final String STATE_CHAT_RECOVERY_ATTEMPTED = "chatRecoveryAttempted";
    private static final String TAG = "CraftChat";
    private static final long AUTO_CLOSE_MS = 10 * 60 * 1000L;
    private static final float SWIPE_DISTANCE_DP = 64f;
    private static final float SWIPE_DIRECTION_RATIO = 1.4f;
    private static volatile WeakReference<MainActivity> currentRef;
    private final Handler backgroundHandler = new Handler(Looper.getMainLooper());
    private final Runnable autoClosePreview = this::closeVisiblePreview;
    private ChatHealthProbe chatHealth;
    private WebView chatWebView;
    private boolean chatDestroyed;
    private ViewGroup webViewParent;
    private ViewGroup.LayoutParams webViewLayoutParams;
    private int webViewIndex;
    private volatile PreviewRenderer visiblePreview;
    /** Full-window theme background that fades in with the preview, covering the status bar area
     *  so the bar changes together with the App instead of only after the chat is hidden. */
    private View previewBackdrop;
    private CraftStore store;
    private OnBackPressedCallback previewBackCallback;
    private boolean restorePreviewDrawer;
    private float swipeStartX;
    private float swipeStartY;
    private int swipePointerId = MotionEvent.INVALID_POINTER_ID;

    /** Current activity, used by the preview plugin to find the visible App renderer. */
    public static MainActivity peek() {
        return currentRef == null ? null : currentRef.get();
    }

    /** CLEAR_TOP without SINGLE_TOP destroys and recreates the existing chat on a warm notification
     *  tap. Reusing it preserves the live WebView; a cold task still starts normally. */
    public static Intent notificationIntent(Context context) {
        return new Intent(context, MainActivity.class)
                .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP
                        | Intent.FLAG_ACTIVITY_SINGLE_TOP);
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        chatHealth = new ChatHealthProbe(this, this);
        restorePreviewDrawer = savedInstanceState != null
                && savedInstanceState.getBoolean(STATE_RESTORE_PREVIEW_DRAWER, false);
        chatHealth.setRecoveryAttempted(savedInstanceState != null
                && savedInstanceState.getBoolean(STATE_CHAT_RECOVERY_ATTEMPTED, false));
        registerPlugin(CraftStorePlugin.class);
        registerPlugin(CraftPreviewPlugin.class);
        registerPlugin(CraftForegroundPlugin.class);
        registerPlugin(CraftSystemBarsPlugin.class);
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
        // The chat owns the window's full height: the page paints behind the transparent system
        // bars and receives their heights as CSS variables. App previews still get real margins.
        SystemBars.applyEdgeToEdge(this);
        currentRef = new WeakReference<>(this);
        store = new CraftStore(getApplicationContext());
        chatWebView = getBridge().getWebView();
        previewBackCallback = new OnBackPressedCallback(false) {
            @Override
            public void handleOnBackPressed() {
                PreviewRenderer preview = visiblePreview;
                if (preview == null) return;
                preview.requestAppBack(handled -> {
                    if ("true".equals(handled)) return;
                    if (visiblePreview == preview) closeVisiblePreview();
                });
            }
        };
        getOnBackPressedDispatcher().addCallback(this, previewBackCallback);
        // The system can kill the renderer process under memory pressure. Never reuse the
        // affected WebView: destroy it and let recreation build a fresh Capacitor bridge.
        getBridge().setWebViewClient(new BridgeWebViewClient(getBridge()) {
            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                if (chatDestroyed || view != chatWebView) return true;
                Log.w(TAG, "Chat renderer gone; crashed=" + detail.didCrash());
                super.onRenderProcessGone(view, detail);
                chatHealth.cancel();
                destroyChatWebView();
                if (!isFinishing() && !isDestroyed()) recreate();
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                if (chatDestroyed || view != chatWebView) return;
                // A new document starts without the bar heights; resend them before the page's
                // first frame settles its own safe areas.
                SystemBars.refreshChatInsets(view);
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
                chatHealth.schedule();
            }
        });
        // Transparent until the page paints: the window background (boot icon) shows
        // through during WebView startup instead of a flat blank backdrop. The page's
        // own opaque backgrounds (--bg) take over as soon as HTML renders.
        chatWebView.setBackgroundColor(android.graphics.Color.TRANSPARENT);
        // The page paints its own dark theme from prefers-color-scheme; the system must not
        // re-tint it on top once the app theme turns dark.
        WebSettingsCompat.setAlgorithmicDarkeningAllowed(chatWebView.getSettings(), false);
        SystemBars.useChatInsets(chatWebView);
        // Alarms do not survive force-stop; re-arm every task from craft.db on app start.
        new Thread(() -> CraftScheduler.sync(getApplicationContext()), "craft-schedule-sync").start();
        Intent intent = getIntent();
        if (intent != null && intent.hasExtra(EXTRA_APP_ID)) openVisiblePreview(intent);
    }

    @Override
    public void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        // BridgeActivity.load() redispatches the launch intent from inside super.onCreate(),
        // before chatWebView/store and the Back callback have been initialized here.
        if (chatWebView == null) return;
        if (intent.hasExtra(EXTRA_APP_ID)) {
            openVisiblePreview(intent);
        } else if (!chatDestroyed && visiblePreview == null) {
            // A fresh notification tap is an explicit retry even if an earlier automatic recovery
            // did not bring the renderer back.
            chatHealth.setRecoveryAttempted(false);
            chatWebView.requestLayout();
            chatWebView.invalidate();
            chatHealth.schedule();
        }
    }

    /** Replaces the chat with a fresh, isolated App WebView. */
    private void openVisiblePreview(Intent intent) {
        openVisiblePreview(intent.getStringExtra(EXTRA_APP_ID),
                intent.getStringExtra(EXTRA_ENVIRONMENT), intent.getStringExtra(EXTRA_TITLE));
    }

    private void openVisiblePreview(String appId, String environment, String title) {
        chatHealth.cancel();
        backgroundHandler.removeCallbacks(autoClosePreview);
        if (!chatDestroyed) {
            webViewParent = (ViewGroup) chatWebView.getParent();
            webViewIndex = webViewParent.indexOfChild(chatWebView);
            webViewLayoutParams = chatWebView.getLayoutParams();
        }
        destroyVisiblePreview();

        View backdrop = new View(this);
        backdrop.setAlpha(0f);
        int previewIndex = Math.min(webViewIndex + 1, webViewParent.getChildCount());
        webViewParent.addView(backdrop, previewIndex,
                new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        previewBackdrop = backdrop;
        applyPreviewBackdropColor();

        WebView webView = new WebView(this);
        webView.setBackgroundColor(android.graphics.Color.TRANSPARENT);
        // The preview gets its own layout params: insetContent mutates them, and sharing the chat's
        // instance would put the system bar margins back on the chat when the App closes.
        ViewGroup.LayoutParams previewLayoutParams = webViewLayoutParams;
        if (webViewLayoutParams instanceof ViewGroup.MarginLayoutParams) {
            previewLayoutParams = new ViewGroup.MarginLayoutParams(
                    (ViewGroup.MarginLayoutParams) webViewLayoutParams);
        }
        webViewParent.addView(webView, Math.min(previewIndex + 1, webViewParent.getChildCount()),
                previewLayoutParams);
        SystemBars.insetContent(webView);
        float risePx = 36f * getResources().getDisplayMetrics().density;
        webView.setAlpha(0f);
        webView.setScaleX(0.86f);
        webView.setScaleY(0.86f);
        webView.setTranslationY(risePx);
        if (!chatDestroyed) {
            chatWebView.animate().cancel();
            chatWebView.animate()
                    .scaleX(0.95f)
                    .scaleY(0.95f)
                    .setDuration(260)
                    .setInterpolator(new PathInterpolator(0.22f, 1f, 0.36f, 1f))
                    .start();
        }
        backdrop.animate()
                .alpha(1f)
                .setDuration(280)
                .setInterpolator(new PathInterpolator(0.22f, 1f, 0.36f, 1f))
                .start();
        webView.animate()
                .alpha(1f)
                .scaleX(1f)
                .scaleY(1f)
                .translationY(0f)
                .setDuration(280)
                .setInterpolator(new PathInterpolator(0.22f, 1f, 0.36f, 1f))
                .withEndAction(() -> {
                    if (!chatDestroyed && visiblePreview != null && visiblePreview.webView == webView) {
                        chatWebView.onPause();
                        chatWebView.setVisibility(View.GONE);
                        chatWebView.setScaleX(1f);
                        chatWebView.setScaleY(1f);
                    }
                })
                .start();
        visiblePreview = new PreviewRenderer(this, webView, store, this::onVisibleRendererGone);
        SystemBars.usePreviewAppearance(this);
        previewBackCallback.setEnabled(true);
        setTitle(title == null || title.trim().isEmpty() ? "Craft Preview" : title.trim());
        visiblePreview.load(appId, environment);
    }

    private void onVisibleRendererGone(PreviewRenderer renderer) {
        if (renderer != visiblePreview) {
            renderer.destroy();
            return;
        }
        String appId = renderer.appId;
        String environment = renderer.environment;
        destroyVisiblePreview();
        if (!isFinishing() && !isDestroyed()) {
            openVisiblePreview(appId, environment, getTitle().toString());
        }
    }

    public PreviewRenderer getVisiblePreview() {
        return visiblePreview;
    }

    /** Destroys the App and reveals the same live Capacitor chat, preserving its state and
     *  avoiding a second retained BridgeActivity/WebView after every preview. */
    public void closeVisiblePreview() {
        closeVisiblePreview(false);
    }

    /** @param toChat true for the left-swipe return to the middle chat pane; false to show
     *               the desktop drawer as Back and the preview plugin close do. */
    public void closeVisiblePreview(boolean toChat) {
        PreviewRenderer closing = visiblePreview;
        if (closing == null) return;
        visiblePreview = null;
        if (previewBackCallback != null) previewBackCallback.setEnabled(false);
        restorePreviewDrawer = !toChat;
        chatHealth.cancel();
        backgroundHandler.removeCallbacksAndMessages(null);
        Intent intent = getIntent();
        if (intent != null) {
            intent.removeExtra(EXTRA_APP_ID);
            intent.removeExtra(EXTRA_ENVIRONMENT);
            intent.removeExtra(EXTRA_TITLE);
        }
        View backdrop = previewBackdrop;
        previewBackdrop = null;
        if (!chatDestroyed) {
            chatHealth.setRecoveryAttempted(false);
            chatWebView.setVisibility(View.VISIBLE);
            chatWebView.onResume();
            SystemBars.refreshChatInsets(chatWebView);
            restorePreviewDrawer = false;
            SystemBars.applyPageAppearance(this);
            chatWebView.evaluateJavascript("window.dispatchEvent(new Event('craft:preview-close'))", null);
            chatWebView.evaluateJavascript("window.dispatchEvent(new Event('" +
                    (toChat ? "craft:preview-chat" : "craft:preview-open") + "'))", null);
            if (toChat) {
                // The swipe that started on the App can still be tracked by the chat's drawer
                // gesture once the chat is visible; close that drawer after the release settles.
                chatWebView.postDelayed(() -> {
                    if (!chatDestroyed && visiblePreview == null) {
                        chatWebView.evaluateJavascript(
                                "window.dispatchEvent(new Event('craft:preview-chat'))", null);
                    }
                }, 260);
            }
            chatWebView.requestLayout();
            chatWebView.invalidate();
            chatWebView.animate().cancel();
            chatWebView.setScaleX(1.03f);
            chatWebView.setScaleY(1.03f);
            chatWebView.animate()
                    .scaleX(1f)
                    .scaleY(1f)
                    .setDuration(220)
                    .setInterpolator(new PathInterpolator(0.22f, 1f, 0.36f, 1f))
                    .start();
            chatHealth.schedule();
            if (backdrop != null) {
                backdrop.animate().cancel();
                backdrop.animate()
                        .alpha(0f)
                        .setDuration(200)
                        .setInterpolator(new PathInterpolator(0.4f, 0f, 1f, 1f))
                        .withEndAction(() -> removePreviewBackdrop(backdrop))
                        .start();
            }
            closing.webView.animate().cancel();
            closing.webView.bringToFront();
            closing.webView.animate()
                    .alpha(0f)
                    .scaleX(0.92f)
                    .scaleY(0.92f)
                    .setDuration(200)
                    .setInterpolator(new PathInterpolator(0.4f, 0f, 1f, 1f))
                    .withEndAction(closing::destroy)
                    .start();
        } else {
            removePreviewBackdrop(backdrop);
            closing.destroy();
            if (!isFinishing() && !isDestroyed()) recreate();
        }
    }

    private void destroyVisiblePreview() {
        PreviewRenderer renderer = visiblePreview;
        visiblePreview = null;
        if (previewBackCallback != null) previewBackCallback.setEnabled(false);
        View backdrop = previewBackdrop;
        previewBackdrop = null;
        removePreviewBackdrop(backdrop);
        if (renderer != null) {
            renderer.webView.animate().cancel();
            renderer.destroy();
        }
    }

    private static void removePreviewBackdrop(View backdrop) {
        if (backdrop == null) return;
        backdrop.animate().cancel();
        if (backdrop.getParent() instanceof ViewGroup) {
            ((ViewGroup) backdrop.getParent()).removeView(backdrop);
        }
    }

    /** The backdrop is created once per preview; a live theme change must repaint it too. */
    private void applyPreviewBackdropColor() {
        if (previewBackdrop != null) {
            previewBackdrop.setBackgroundColor(ContextCompat.getColor(this, R.color.boot_bg));
        }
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

    @Override
    public void onPause() {
        chatHealth.onPause();
        super.onPause();
    }

    @Override
    public void onResume() {
        super.onResume();
        chatHealth.onResume();
        applyPreviewBackdropColor();
        if (visiblePreview != null || chatDestroyed) return;
        WebView webView = chatWebView;
        if (webView == null) return;
        SystemBars.refreshChatInsets(webView);
        // A live renderer can still own a stale GPU surface after the activity was stopped.
        webView.requestLayout();
        webView.invalidate();
        chatHealth.schedule();
    }

    @Override
    public WebView chatWebView() {
        return chatWebView;
    }

    @Override
    public boolean chatDestroyed() {
        return chatDestroyed;
    }

    @Override
    public boolean previewVisible() {
        return visiblePreview != null;
    }

    @Override
    public void recreateChatBridge() {
        recreate();
    }

    @Override
    public void onSaveInstanceState(Bundle outState) {
        outState.putBoolean(STATE_RESTORE_PREVIEW_DRAWER, restorePreviewDrawer);
        outState.putBoolean(STATE_CHAT_RECOVERY_ATTEMPTED, chatHealth.recoveryAttempted());
        super.onSaveInstanceState(outState);
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        if (visiblePreview != null) {
            SystemBars.usePreviewAppearance(this);
            applyPreviewBackdropColor();
        } else {
            SystemBars.followTheme(this);
        }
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
                    boolean chatSwipe = dx < -distance
                            && Math.abs(dx) > Math.abs(dy) * SWIPE_DIRECTION_RATIO;
                    swipePointerId = MotionEvent.INVALID_POINTER_ID;
                    if (chatSwipe) {
                        // Do not deliver a click to the App after the navigation gesture.
                        MotionEvent cancel = MotionEvent.obtain(event);
                        cancel.setAction(MotionEvent.ACTION_CANCEL);
                        super.dispatchTouchEvent(cancel);
                        cancel.recycle();
                        closeVisiblePreview(true);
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
        chatHealth.onPause();
        backgroundHandler.removeCallbacksAndMessages(null);
        destroyVisiblePreview();
        destroyChatWebView();
        if (currentRef != null && currentRef.get() == this) currentRef.clear();
        super.onDestroy();
    }

}
