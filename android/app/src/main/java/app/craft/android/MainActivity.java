package app.craft.android;

import app.craft.android.agent.CraftForegroundPlugin;
import app.craft.android.bridge.CraftStorePlugin;
import app.craft.android.device.CraftDevicePlugin;
import app.craft.android.preview.CraftPreviewPlugin;
import app.craft.android.preview.DesktopPreviewController;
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
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebView;

import androidx.activity.BackEventCompat;
import androidx.activity.OnBackPressedCallback;
import androidx.core.splashscreen.SplashScreen;
import androidx.webkit.WebSettingsCompat;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;

import java.lang.ref.WeakReference;
import java.util.concurrent.atomic.AtomicBoolean;

/** One Activity owns the trusted chat document. Its three-column shell and the desktop's native
 *  App child are coordinated by the shell state machine and DesktopPreviewController. */
public class MainActivity extends BridgeActivity implements ChatHealthProbe.Host {
    public static final String EXTRA_APP_ID = "appId";
    public static final String EXTRA_ENVIRONMENT = "environment";
    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_SCHEDULE_ID = "scheduleId";

    private static final String STATE_RESTORE_DESKTOP = "restoreDesktop";
    private static final String STATE_CHAT_RECOVERY_ATTEMPTED = "chatRecoveryAttempted";
    private static final String TAG = "CraftChat";
    private static final long AUTO_CLOSE_MS = 10 * 60 * 1000L;
    private static final int BACK_GESTURE_NONE = 0;
    private static final int BACK_GESTURE_PREVIEW = 1;
    private static final int BACK_GESTURE_SHELL = 2;
    private static final int BACK_GESTURE_IGNORED = 3;

    private static volatile WeakReference<MainActivity> currentRef;
    private final Handler backgroundHandler = new Handler(Looper.getMainLooper());
    private final Runnable autoClosePreview = () -> closeVisiblePreview(false);
    private ChatHealthProbe chatHealth;
    private WebView chatWebView;
    private boolean chatDestroyed;
    private DesktopPreviewController desktopPreview;
    private int backGestureMode = BACK_GESTURE_NONE;
    private boolean restoreDesktop;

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
        // Hardware / three-button Back arrives as a synthetic event at (0, 0), not an edge drag.
        if (event.getTouchX() == 0f && event.getTouchY() == 0f) {
            backGestureMode = BACK_GESTURE_NONE;
            return;
        }
        String edge = backEdge(event);
        if (desktopPreview != null && desktopPreview.isVisible()) {
            // Desktop is leftmost: only the right-edge, leftward gesture moves to chat. The
            // opposite edge remains an App Back action, just like Back on a development child.
            if ("right".equals(edge) && desktopPreview.beginBackDrag()) {
                backGestureMode = BACK_GESTURE_PREVIEW;
            } else {
                backGestureMode = "right".equals(edge) ? BACK_GESTURE_IGNORED : BACK_GESTURE_NONE;
            }
            return;
        }
        backGestureMode = BACK_GESTURE_SHELL;
        dispatchShellBackGesture("start", edge, event.getProgress());
    }

    private void handleBackProgressed(BackEventCompat event) {
        if (backGestureMode == BACK_GESTURE_PREVIEW) {
            if (desktopPreview != null) desktopPreview.updateBackDrag(event.getProgress());
        } else if (backGestureMode == BACK_GESTURE_SHELL) {
            dispatchShellBackGesture("progress", backEdge(event), event.getProgress());
        }
    }

    private void handleBackCancelled() {
        int mode = backGestureMode;
        backGestureMode = BACK_GESTURE_NONE;
        if (mode == BACK_GESTURE_PREVIEW && desktopPreview != null) {
            desktopPreview.finishBackDrag(false);
        } else if (mode == BACK_GESTURE_SHELL) {
            dispatchShellBackGesture("cancel", "left", 0f);
        }
    }

    private void handleBackPressed() {
        int mode = backGestureMode;
        backGestureMode = BACK_GESTURE_NONE;
        if (mode == BACK_GESTURE_PREVIEW) {
            if (desktopPreview != null) desktopPreview.finishBackDrag(true);
            return;
        }
        if (mode == BACK_GESTURE_SHELL) {
            dispatchShellBackGesture("press", "left", 0f);
            return;
        }
        if (mode == BACK_GESTURE_IGNORED) return;
        if (desktopPreview != null && desktopPreview.handleBack()) return;
        dispatchShellBack();
    }

    public static MainActivity peek() {
        return currentRef == null ? null : currentRef.get();
    }

    /** CLEAR_TOP without SINGLE_TOP destroys the warm chat on notification taps. */
    public static Intent notificationIntent(Context context) {
        return new Intent(context, MainActivity.class)
                .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP
                        | Intent.FLAG_ACTIVITY_SINGLE_TOP);
    }

    /** A schedule result opens its system App with the exact row, in both cold and warm starts. */
    public static Intent scheduleNotificationIntent(Context context, String scheduleId) {
        return notificationIntent(context)
                .putExtra(EXTRA_APP_ID, "schedules")
                .putExtra(EXTRA_ENVIRONMENT, "release")
                .putExtra(EXTRA_TITLE, context.getString(R.string.schedule_app_name))
                .putExtra(EXTRA_SCHEDULE_ID, scheduleId);
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        chatHealth = new ChatHealthProbe(this, this);
        restoreDesktop = savedInstanceState != null
                && savedInstanceState.getBoolean(STATE_RESTORE_DESKTOP, false);
        chatHealth.setRecoveryAttempted(savedInstanceState != null
                && savedInstanceState.getBoolean(STATE_CHAT_RECOVERY_ATTEMPTED, false));
        registerPlugin(CraftStorePlugin.class);
        registerPlugin(CraftPreviewPlugin.class);
        registerPlugin(CraftForegroundPlugin.class);
        registerPlugin(CraftSystemBarsPlugin.class);
        registerPlugin(CraftDevicePlugin.class);

        AtomicBoolean removed = new AtomicBoolean(false);
        SplashScreen splashScreen = SplashScreen.installSplashScreen(this);
        splashScreen.setOnExitAnimationListener(provider -> {
            Runnable remove = () -> {
                if (removed.compareAndSet(false, true)) provider.remove();
            };
            View decor = getWindow().getDecorView();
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

        SystemBars.applyEdgeToEdge(this);
        currentRef = new WeakReference<>(this);
        chatWebView = getBridge().getWebView();
        desktopPreview = new DesktopPreviewController(
                this, chatWebView, new CraftStore(getApplicationContext()), chatHealth);
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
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
                MainActivity.this.handleBackPressed();
            }
        });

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
                SystemBars.refreshChatInsets(view);
                view.post(() -> {
                    if (chatDestroyed || view != chatWebView) return;
                    boolean showDesktop = restoreDesktop;
                    restoreDesktop = false;
                    desktopPreview.syncShell(showDesktop);
                });
                chatHealth.schedule();
            }
        });
        chatWebView.setBackgroundColor(android.graphics.Color.TRANSPARENT);
        WebSettingsCompat.setAlgorithmicDarkeningAllowed(chatWebView.getSettings(), false);
        SystemBars.useChatInsets(chatWebView);
        new Thread(() -> CraftScheduler.sync(getApplicationContext()), "craft-schedule-sync").start();
        Intent intent = getIntent();
        if (intent != null && intent.hasExtra(EXTRA_APP_ID)) {
            openVisiblePreview(intent.getStringExtra(EXTRA_APP_ID),
                    intent.getStringExtra(EXTRA_ENVIRONMENT), intent.getStringExtra(EXTRA_TITLE));
        }
    }

    @Override
    public void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (chatWebView == null) return;
        if (intent.hasExtra(EXTRA_APP_ID)) {
            openVisiblePreview(intent.getStringExtra(EXTRA_APP_ID),
                    intent.getStringExtra(EXTRA_ENVIRONMENT), intent.getStringExtra(EXTRA_TITLE));
        } else if (!chatDestroyed && (desktopPreview == null || !desktopPreview.isVisible())) {
            chatHealth.setRecoveryAttempted(false);
            chatWebView.requestLayout();
            chatWebView.invalidate();
            chatHealth.schedule();
        }
    }

    private void openVisiblePreview(String appId, String environment, String title) {
        if (desktopPreview != null) desktopPreview.open(appId, environment, title);
    }

    public PreviewRenderer getVisiblePreview() {
        return desktopPreview == null ? null : desktopPreview.renderer();
    }

    public void closeVisiblePreview(boolean toChat) {
        if (desktopPreview != null) desktopPreview.close(toChat);
    }

    public boolean resumeVisiblePreview() {
        return desktopPreview != null && desktopPreview.resume();
    }

    public void hideVisiblePreview() {
        if (desktopPreview != null) desktopPreview.hide();
    }

    public void setRestoreDesktop(boolean restore) {
        restoreDesktop = restore;
    }

    /** Sends a cancel to the App without re-entering the column drag dispatcher. */
    public void cancelPreviewTouch(MotionEvent event) {
        MotionEvent cancel = MotionEvent.obtain(event);
        cancel.setAction(MotionEvent.ACTION_CANCEL);
        super.dispatchTouchEvent(cancel);
        cancel.recycle();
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
        if (desktopPreview != null && desktopPreview.isVisible() && !isFinishing()
                && !isChangingConfigurations()) {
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
        if (desktopPreview != null) desktopPreview.onResume();
        if ((desktopPreview != null && desktopPreview.isVisible()) || chatDestroyed) return;
        if (chatWebView == null) return;
        SystemBars.refreshChatInsets(chatWebView);
        chatWebView.requestLayout();
        chatWebView.invalidate();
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
        return desktopPreview != null && desktopPreview.isVisible();
    }

    @Override
    public boolean agentWorking() {
        return CraftForegroundPlugin.isWorkActive();
    }

    @Override
    public void recreateChatBridge() {
        recreate();
    }

    @Override
    public void onSaveInstanceState(Bundle outState) {
        outState.putBoolean(STATE_RESTORE_DESKTOP, restoreDesktop);
        outState.putBoolean(STATE_CHAT_RECOVERY_ATTEMPTED, chatHealth.recoveryAttempted());
        super.onSaveInstanceState(outState);
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        if (desktopPreview != null) desktopPreview.onConfigurationChanged();
        if (desktopPreview != null && desktopPreview.isVisible()) SystemBars.usePreviewAppearance(this);
        else SystemBars.followTheme(this);
    }

    @Override
    public boolean dispatchTouchEvent(MotionEvent event) {
        if (desktopPreview != null && desktopPreview.dispatchTouchEvent(event)) return true;
        return super.dispatchTouchEvent(event);
    }

    @Override
    public void onDestroy() {
        chatHealth.onPause();
        backgroundHandler.removeCallbacksAndMessages(null);
        if (desktopPreview != null) desktopPreview.destroy();
        destroyChatWebView();
        if (currentRef != null && currentRef.get() == this) currentRef.clear();
        super.onDestroy();
    }
}
