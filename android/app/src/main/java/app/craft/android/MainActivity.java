package app.craft.android;

import app.craft.android.agent.CraftForegroundPlugin;
import app.craft.android.bridge.CraftStorePlugin;
import app.craft.android.device.CraftDevicePlugin;
import app.craft.android.preview.CraftPreviewPlugin;
import app.craft.android.preview.PreviewDragController;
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

import androidx.activity.BackEventCompat;
import androidx.activity.OnBackPressedCallback;
import androidx.core.content.ContextCompat;
import androidx.core.splashscreen.SplashScreen;
import androidx.webkit.WebSettingsCompat;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;

import org.json.JSONObject;

import java.lang.ref.WeakReference;
import java.util.concurrent.atomic.AtomicBoolean;

public class MainActivity extends BridgeActivity implements ChatHealthProbe.Host, PreviewDragController.Host {

    public static final String EXTRA_APP_ID = "appId";
    public static final String EXTRA_ENVIRONMENT = "environment";
    public static final String EXTRA_TITLE = "title";
    private static final String STATE_RESTORE_PREVIEW_DRAWER = "restorePreviewDrawer";
    private static final String STATE_CHAT_RECOVERY_ATTEMPTED = "chatRecoveryAttempted";
    private static final String TAG = "CraftChat";
    private static final long AUTO_CLOSE_MS = 10 * 60 * 1000L;
    private static final int BACK_GESTURE_NONE = 0;
    private static final int BACK_GESTURE_PREVIEW = 1;
    private static final int BACK_GESTURE_SHELL = 2;
    private static final int BACK_GESTURE_IGNORED = 3;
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
    /** The App renderer stays alive but hidden while the user works in the chat pane. */
    private boolean previewHidden;
    /** Full-window theme background that fades in with the preview, covering the status bar area
     *  so the bar changes together with the App instead of only after the chat is hidden. */
    private View previewBackdrop;
    private CraftStore store;
    private OnBackPressedCallback backCallback;
    private int backGestureMode = BACK_GESTURE_NONE;
    private boolean restorePreviewDrawer;
    private PreviewDragController previewDragController;
    /** +1 toward desktop, -1 toward chat; drives the underlay WebView pager offset. */
    private int previewDragDirection;

    private void dispatchShellBackGesture(String phase, String edge, float progress) {
        if (chatDestroyed || chatWebView == null) return;
        String script;
        if ("start".equals(phase) || "progress".equals(phase)) {
            script = "window.dispatchEvent(new CustomEvent('craft:back-gesture',{detail:{phase:'"
                    + phase + "',edge:'" + edge + "',progress:" + progress + "}}))";
        } else {
            script = "window.dispatchEvent(new CustomEvent('craft:back-gesture',{detail:{phase:'"
                    + phase + "'}}))";
        }
        chatWebView.evaluateJavascript(script, null);
    }

    private void dispatchShellBack() {
        if (chatDestroyed || chatWebView == null) return;
        chatWebView.evaluateJavascript("window.dispatchEvent(new Event('craft:back'))", null);
    }

    private static String backEdge(BackEventCompat event) {
        return event.getSwipeEdge() == BackEventCompat.EDGE_LEFT ? "left" : "right";
    }

    private void handleBackStarted(BackEventCompat event) {
        // Predictive back also wraps hardware / 3-button Back in a synthetic event at (0, 0);
        // only a real edge swipe carries touch coordinates and owns the pane drag.
        if (event.getTouchX() == 0f && event.getTouchY() == 0f) {
            backGestureMode = BACK_GESTURE_NONE;
            return;
        }
        String edge = backEdge(event);
        if (visiblePreview != null && !previewHidden) {
            int direction = "left".equals(edge) ? 1 : -1;
            boolean started = previewDragController != null && previewDragController.beginExternalDrag(direction);
            backGestureMode = started ? BACK_GESTURE_PREVIEW : BACK_GESTURE_IGNORED;
            return;
        }
        backGestureMode = BACK_GESTURE_SHELL;
        dispatchShellBackGesture("start", edge, event.getProgress());
    }

    private void handleBackProgressed(BackEventCompat event) {
        if (backGestureMode == BACK_GESTURE_PREVIEW) {
            if (previewDragController != null) previewDragController.updateExternalDrag(event.getProgress());
        } else if (backGestureMode == BACK_GESTURE_SHELL) {
            dispatchShellBackGesture("progress", backEdge(event), event.getProgress());
        }
    }

    private void handleBackCancelled() {
        int mode = backGestureMode;
        backGestureMode = BACK_GESTURE_NONE;
        if (mode == BACK_GESTURE_PREVIEW && previewDragController != null) {
            previewDragController.finishExternalDrag(false);
        } else if (mode == BACK_GESTURE_SHELL) {
            dispatchShellBackGesture("cancel", "left", 0f);
        }
    }

    private void handleBackPressed() {
        int mode = backGestureMode;
        backGestureMode = BACK_GESTURE_NONE;
        if (mode == BACK_GESTURE_PREVIEW) {
            if (previewDragController != null) previewDragController.finishExternalDrag(true);
            return;
        }
        if (mode == BACK_GESTURE_SHELL) {
            dispatchShellBackGesture("press", "left", 0f);
            return;
        }
        if (mode == BACK_GESTURE_IGNORED) return;
        PreviewRenderer preview = visiblePreview;
        if (preview != null && !previewHidden) {
            preview.requestAppBack(handled -> {
                if ("true".equals(handled)) return;
                // Hardware Back keeps the App alive behind chat. Only an explicit close
                // destroys it.
                if (visiblePreview == preview) hideVisiblePreviewToChat();
            });
            return;
        }
        dispatchShellBack();
    }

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
        previewDragController = new PreviewDragController(this, this);
        backCallback = new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackStarted(BackEventCompat event) {
                handleBackStarted(event);
            }

            @Override
            public void handleOnBackProgressed(BackEventCompat event) {
                handleBackProgressed(event);
            }

            @Override
            public void handleOnBackCancelled() {
                handleBackCancelled();
            }

            @Override
            public void handleOnBackPressed() {
                handleBackPressed();
            }
        };
        getOnBackPressedDispatcher().addCallback(this, backCallback);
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
                if (visiblePreview != null || restorePreviewDrawer) {
                    // Let React commit and register its listener before syncing the shell state
                    // the native side owns across a chat reload or recreated activity.
                    view.post(() -> {
                        if (chatDestroyed || view != chatWebView) return;
                        boolean showDesktop = restorePreviewDrawer;
                        restorePreviewDrawer = false;
                        if (visiblePreview != null && !previewHidden) {
                            view.evaluateJavascript(
                                    "window.dispatchEvent(new Event('craft:preview-open'))", null);
                        } else if (visiblePreview != null) {
                            view.evaluateJavascript(
                                    "window.dispatchEvent(new Event('craft:preview-chat'))", null);
                        } else if (showDesktop) {
                            view.evaluateJavascript(
                                    "window.dispatchEvent(new CustomEvent('craft:preview-close',{detail:{reveal:'desktop'}}))",
                                    null);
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
        restorePreviewDrawer = false;
        if (previewHidden && visiblePreview != null && appId != null
                && appId.equals(visiblePreview.appId) && resumeVisiblePreview()) {
            return;
        }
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
                    // Keep the live chat painted underneath the opaque preview. Switching it
                    // GONE makes some WebViews flash blank for seconds when the App is
                    // backgrounded back to chat; the preview fully covers it either way.
                    if (!chatDestroyed && visiblePreview != null && visiblePreview.webView == webView) {
                        chatWebView.setScaleX(1f);
                        chatWebView.setScaleY(1f);
                    }
                })
                .start();
        visiblePreview = new PreviewRenderer(this, webView, store, this::onVisibleRendererGone);
        SystemBars.usePreviewAppearance(this);
        setTitle(title == null || title.trim().isEmpty() ? "Craft Preview" : title.trim());
        visiblePreview.load(appId, environment);
    }

    private void onVisibleRendererGone(PreviewRenderer renderer) {
        if (renderer != visiblePreview) {
            renderer.destroy();
            return;
        }
        boolean wasHidden = previewHidden;
        String appId = renderer.appId;
        String environment = renderer.environment;
        destroyVisiblePreview();
        if (wasHidden) {
            if (!chatDestroyed) {
                chatWebView.evaluateJavascript(
                        "window.dispatchEvent(new Event('craft:preview-close'))", null);
            }
            return;
        }
        if (!isFinishing() && !isDestroyed()) {
            openVisiblePreview(appId, environment, getTitle().toString());
        }
    }

    public PreviewRenderer getVisiblePreview() {
        return visiblePreview;
    }

    /** Destroys the App and reveals the desktop drawer over the same live Capacitor chat. */
    public void closeVisiblePreview() {
        closeVisiblePreview(false);
    }

    /** Ends the App; `toChat` reveals the middle chat pane (a confirmation card), otherwise the
     *  expanded desktop drawer (a right swipe or an App removal). A hidden renderer is dropped
     *  without moving the current pane. */
    public void closeVisiblePreview(boolean toChat) {
        if (previewHidden) {
            if (previewDragController != null) previewDragController.cancelAndReset();
            discardHiddenPreview(toChat);
            return;
        }
        PreviewRenderer closing = visiblePreview;
        if (closing == null) return;
        if (previewDragController != null
                && previewDragController.animateExternalCommit(toChat ? -1 : 1, toChat)) {
            return;
        }
        if (previewDragController != null) previewDragController.cancelAndReset();
        visiblePreview = null;
        previewHidden = false;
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
            String reveal = toChat ? "chat" : "desktop";
            chatWebView.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('craft:preview-close',{detail:{reveal:'"
                            + reveal + "'}}))", null);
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

    /** Hardware Back keeps the App alive behind chat: the renderer is only detached from the
     *  window, so its timers, form state and scroll position survive. A rightward swipe from
     *  chat, or tapping the App's desktop icon, resumes that same instance. */
    private void hideVisiblePreviewToChat() {
        PreviewRenderer closing = visiblePreview;
        if (closing == null || previewHidden) return;
        if (previewDragController != null && previewDragController.animateExternalCommit(-1, false)) {
            return;
        }
        if (previewDragController != null) previewDragController.cancelAndReset();
        if (chatDestroyed) {
            visiblePreview = null;
            previewHidden = false;
            removePreviewBackdrop(previewBackdrop);
            previewBackdrop = null;
            closing.destroy();
            if (!isFinishing() && !isDestroyed()) recreate();
            return;
        }
        previewHidden = true;
        restorePreviewDrawer = false;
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
        String detail = "{\"appId\":" + JSONObject.quote(closing.appId)
                + ",\"title\":" + JSONObject.quote(getTitle().toString()) + "}";
        String backgroundEvent = "window.dispatchEvent(new CustomEvent('craft:preview-chat',{detail:"
                + detail + "}))";
        chatHealth.setRecoveryAttempted(false);
        chatWebView.setVisibility(View.VISIBLE);
        chatWebView.onResume();
        SystemBars.refreshChatInsets(chatWebView);
        SystemBars.applyPageAppearance(this);
        chatWebView.evaluateJavascript(backgroundEvent, null);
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
                .withEndAction(() -> {
                    // GONE alone leaves a stale WebView surface on some devices. Detaching the
                    // live renderer removes its window while keeping its DOM and JS state for
                    // the next resume; destroy() is the only operation that would lose it.
                    if (previewHidden && visiblePreview == closing
                            && closing.webView.getParent() instanceof ViewGroup) {
                        ((ViewGroup) closing.webView.getParent()).removeView(closing.webView);
                    }
                })
                .start();
        chatHealth.schedule();
    }

    /** Brings a backgrounded App renderer back above the same live chat without reloading it. */
    public boolean resumeVisiblePreview() {
        PreviewRenderer preview = visiblePreview;
        if (preview == null || !previewHidden || chatDestroyed || webViewParent == null) return false;
        if (previewDragController != null) previewDragController.cancelAndReset();
        chatWebView.setTranslationX(0f);
        int index = webViewParent.indexOfChild(preview.webView);
        boolean detached = index < 0;
        if (detached) {
            index = Math.min(webViewIndex + 1, webViewParent.getChildCount());
        }
        previewHidden = false;
        backgroundHandler.removeCallbacks(autoClosePreview);
        chatHealth.cancel();
        View backdrop = new View(this);
        // Keep the old pane visible until the retained renderer commits its first frame; an
        // opaque backdrop before that point flashes the theme colour between chat and the App.
        backdrop.setAlpha(0f);
        webViewParent.addView(backdrop, index,
                new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        previewBackdrop = backdrop;
        applyPreviewBackdropColor();
        // A return to the existing renderer must not replay its entrance: starting transparent
        // or scaled exposes the chat/desktop underneath and looks like the App is reopening.
        preview.webView.animate().cancel();
        preview.webView.setAlpha(1f);
        preview.webView.setScaleX(1f);
        preview.webView.setScaleY(1f);
        preview.webView.setTranslationX(0f);
        preview.webView.setTranslationY(0f);
        if (detached) {
            ViewGroup.LayoutParams params = preview.webView.getLayoutParams();
            if (params == null) {
                params = new ViewGroup.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
            }
            webViewParent.addView(preview.webView, Math.min(index + 1, webViewParent.getChildCount()), params);
            SystemBars.insetContent(preview.webView);
        }
        preview.webView.setVisibility(View.VISIBLE);
        preview.webView.onResume();
        preview.webView.bringToFront();
        SystemBars.usePreviewAppearance(this);
        chatWebView.animate().cancel();
        chatWebView.setScaleX(1f);
        chatWebView.setScaleY(1f);
        preview.webView.requestLayout();
        preview.webView.invalidate();
        chatWebView.requestLayout();
        chatWebView.invalidate();
        preview.webView.postVisualStateCallback(0, new WebView.VisualStateCallback() {
            @Override
            public void onComplete(long requestId) {
                if (previewBackdrop == backdrop && visiblePreview == preview && !previewHidden) {
                    backdrop.setAlpha(1f);
                }
            }
        });
        chatWebView.evaluateJavascript("window.dispatchEvent(new Event('craft:preview-resume'))", null);
        return true;
    }

    /** Drops a backgrounded App (plugin close, App removal) without replaying the close animation.
     *  A confirmation close still asks the shell to reveal the chat pane where its card lives. */
    private void discardHiddenPreview(boolean revealChat) {
        PreviewRenderer hidden = visiblePreview;
        visiblePreview = null;
        previewHidden = false;
        removePreviewBackdrop(previewBackdrop);
        previewBackdrop = null;
        if (hidden != null) {
            hidden.webView.animate().cancel();
            hidden.destroy();
        }
        if (!chatDestroyed) {
            chatWebView.setTranslationX(0f);
            chatWebView.evaluateJavascript(revealChat
                    ? "window.dispatchEvent(new CustomEvent('craft:preview-close',{detail:{reveal:'chat'}}))"
                    : "window.dispatchEvent(new Event('craft:preview-close'))", null);
        }
    }

    /** Finishes a committed rightward drag: the App is gone and the desktop remains underneath. */
    private void finishPreviewDragToDesktop() {
        PreviewRenderer closing = visiblePreview;
        if (closing == null) return;
        visiblePreview = null;
        previewHidden = false;
        restorePreviewDrawer = false;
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
        removePreviewBackdrop(backdrop);
        closing.webView.animate().cancel();
        closing.webView.setTranslationX(0f);
        closing.destroy();
        if (!chatDestroyed) {
            chatWebView.setTranslationX(0f);
            chatHealth.setRecoveryAttempted(false);
            chatWebView.setVisibility(View.VISIBLE);
            chatWebView.onResume();
            SystemBars.refreshChatInsets(chatWebView);
            SystemBars.applyPageAppearance(this);
            chatWebView.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('craft:preview-close',{detail:{reveal:'desktop'}}))",
                    null);
            chatWebView.requestLayout();
            chatWebView.invalidate();
            chatWebView.animate().cancel();
            chatWebView.setScaleX(1f);
            chatWebView.setScaleY(1f);
            chatHealth.schedule();
        } else if (!isFinishing() && !isDestroyed()) {
            recreate();
        }
    }

    /** Finishes a committed leftward transition: destroy the App or keep it alive behind chat. */
    private void finishPreviewDragToChat(boolean destroy) {
        PreviewRenderer closing = visiblePreview;
        if (closing == null) return;
        if (chatDestroyed) {
            visiblePreview = null;
            previewHidden = false;
            removePreviewBackdrop(previewBackdrop);
            previewBackdrop = null;
            closing.webView.animate().cancel();
            closing.webView.setTranslationX(0f);
            closing.destroy();
            if (!isFinishing() && !isDestroyed()) recreate();
            return;
        }
        if (destroy) {
            visiblePreview = null;
            previewHidden = false;
            restorePreviewDrawer = false;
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
            removePreviewBackdrop(backdrop);
            chatWebView.setTranslationX(0f);
            closing.webView.animate().cancel();
            closing.webView.setTranslationX(0f);
            closing.destroy();
            chatHealth.setRecoveryAttempted(false);
            chatWebView.setVisibility(View.VISIBLE);
            chatWebView.onResume();
            SystemBars.refreshChatInsets(chatWebView);
            SystemBars.applyPageAppearance(this);
            chatWebView.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('craft:preview-close',{detail:{reveal:'chat'}}))",
                    null);
            chatWebView.requestLayout();
            chatWebView.invalidate();
            chatWebView.animate().cancel();
            chatWebView.setScaleX(1f);
            chatWebView.setScaleY(1f);
            chatHealth.schedule();
            return;
        }
        previewHidden = true;
        restorePreviewDrawer = false;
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
        removePreviewBackdrop(backdrop);
        String detail = "{\"appId\":" + JSONObject.quote(closing.appId)
                + ",\"title\":" + JSONObject.quote(getTitle().toString()) + "}";
        chatHealth.setRecoveryAttempted(false);
        chatWebView.setTranslationX(0f);
        chatWebView.setVisibility(View.VISIBLE);
        chatWebView.onResume();
        SystemBars.refreshChatInsets(chatWebView);
        SystemBars.applyPageAppearance(this);
        chatWebView.evaluateJavascript(
                "window.dispatchEvent(new CustomEvent('craft:preview-chat',{detail:" + detail + "}))", null);
        chatWebView.requestLayout();
        chatWebView.invalidate();
        chatWebView.animate().cancel();
        chatWebView.setScaleX(1f);
        chatWebView.setScaleY(1f);
        closing.webView.animate().cancel();
        closing.webView.setTranslationX(0f);
        closing.webView.setAlpha(1f);
        closing.webView.setScaleX(1f);
        closing.webView.setScaleY(1f);
        closing.webView.setVisibility(View.VISIBLE);
        if (closing.webView.getParent() instanceof ViewGroup) {
            ((ViewGroup) closing.webView.getParent()).removeView(closing.webView);
        }
        chatHealth.schedule();
    }

    @Override
    public int previewDragWidth() {
        if (webViewParent != null && webViewParent.getWidth() > 0) return webViewParent.getWidth();
        return getResources().getDisplayMetrics().widthPixels;
    }

    @Override
    public void cancelPreviewTouch(MotionEvent event) {
        if (visiblePreview == null) return;
        MotionEvent cancel = MotionEvent.obtain(event);
        cancel.setAction(MotionEvent.ACTION_CANCEL);
        super.dispatchTouchEvent(cancel);
        cancel.recycle();
    }

    @Override
    public void startPreviewDragUnderlay(String direction, Runnable ready) {
        previewDragDirection = "desktop".equals(direction) ? 1 : -1;
        if (chatDestroyed || chatWebView == null) {
            ready.run();
            return;
        }
        chatWebView.evaluateJavascript(
                "window.dispatchEvent(new CustomEvent('craft:preview-drag-start',{detail:{direction:'"
                        + direction + "'}})); true;",
                value -> ready.run());
    }

    @Override
    public void cancelPreviewDragUnderlay() {
        if (!chatDestroyed && chatWebView != null) {
            chatWebView.evaluateJavascript(
                    "window.dispatchEvent(new Event('craft:preview-drag-cancel'))", null);
        }
    }

    @Override
    public void applyPreviewDragOffset(float translationX) {
        if (visiblePreview != null) visiblePreview.webView.setTranslationX(translationX);
        if (previewBackdrop != null) previewBackdrop.setTranslationX(translationX);
        if (!chatDestroyed && chatWebView != null) {
            float chatX = 0f;
            if (translationX != 0f && previewDragDirection != 0) {
                float width = previewDragWidth();
                chatX = translationX + (previewDragDirection > 0 ? -width : width);
            }
            chatWebView.setTranslationX(chatX);
        }
    }

    @Override
    public void commitPreviewDragToDesktop() {
        finishPreviewDragToDesktop();
    }

    @Override
    public void commitPreviewDragToChat(boolean destroy) {
        finishPreviewDragToChat(destroy);
    }

    private void destroyVisiblePreview() {
        if (previewDragController != null) previewDragController.cancelAndReset();
        PreviewRenderer renderer = visiblePreview;
        visiblePreview = null;
        previewHidden = false;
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
        if (visiblePreview != null && !previewHidden && !isFinishing() && !isChangingConfigurations()) {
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
        if ((visiblePreview != null && !previewHidden) || chatDestroyed) return;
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
        return visiblePreview != null && !previewHidden;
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
        if (previewDragController != null) previewDragController.cancelAndReset();
        if (visiblePreview != null && !previewHidden) {
            SystemBars.usePreviewAppearance(this);
            applyPreviewBackdropColor();
        } else {
            SystemBars.followTheme(this);
        }
    }

    @Override
    public boolean dispatchTouchEvent(MotionEvent event) {
        if (visiblePreview == null || previewHidden || previewDragController == null) {
            return super.dispatchTouchEvent(event);
        }
        if (previewDragController.dispatchTouchEvent(event)) return true;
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
