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
import app.craft.android.ui.WindowCover;

import android.content.Context;
import android.content.Intent;
import android.content.res.Configuration;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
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
import com.getcapacitor.PluginHandle;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;

import java.lang.ref.WeakReference;
import java.util.ArrayList;
import java.util.List;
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
    private WindowCover cover;
    private WebView chatWebView;
    private boolean chatDestroyed;
    /** The window lost its surface; the WebView has to composite everything again on resume. */
    private boolean stopped;
    private boolean recreating;
    private DesktopPreviewController desktopPreview;
    private int backGestureMode = BACK_GESTURE_NONE;
    private boolean restoreDesktop;
    /** Presentation failures in this process, surviving recreation: a new window surface first,
     *  then a process restart. Static because a recreated activity is a new instance; a healthy
     *  presentation resets it. */
    private static int blankRecoveries;
    /** The live page and its bridge moving into the recreated activity, or null on a plain start. */
    private static Handoff handoff;
    private boolean handedOff;
    /** This window's page now lives in another activity: never tear it down here. */
    private boolean pageMovedOut;
    private DesktopPreviewController.HostBridge handoffBridge;
    private String[] handoffApp;

    /** The one thing a surface recovery must not destroy: the running page and its agent work. */
    private static final class Handoff {
        final com.getcapacitor.Bridge bridge;
        final WebView webView;
        final DesktopPreviewController.HostBridge hostBridge;
        /** The visible App at handoff time: ordinary opens never write the intent extras. */
        final String[] app;

        Handoff(com.getcapacitor.Bridge bridge, WebView webView,
                DesktopPreviewController.HostBridge hostBridge, String[] app) {
            this.bridge = bridge;
            this.webView = webView;
            this.hostBridge = hostBridge;
            this.app = app;
        }
    }
    private final Runnable presentationCheck = () -> {
        if (chatDestroyed || chatWebView == null) return;
        // Before the React shell exists the boot splash legitimately owns a bare window.
        chatWebView.evaluateJavascript("(document.querySelector('.shell-track')?1:0)", value -> {
            if (!"1".equals(value)) return;
            // A presented UI ends the ladder: the next incident gets its own recreation first.
            cover.verify(blank -> {
                if (blank) onBlankWindow();
                else blankRecoveries = 0;
            });
        });
    };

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
        // Before super.onCreate: AppCompat builds the decor and its system-bar padding there, so
        // setting it afterwards leaves a recreated activity inset by the status and nav bars.
        SystemBars.applyEdgeToEdge(this);
        super.onCreate(savedInstanceState);

        currentRef = new WeakReference<>(this);
        chatWebView = getBridge().getWebView();
        if (handedOff) rebindBridgeActivity();
        cover = new WindowCover(this);
        cover.setHiddenListener(() -> schedulePresentationCheck(200L));
        // A recreated bridge loads a new page: the window shows the chat's last frame until the
        // restored shell, not the splash, has painted. A handed-off page is already loaded.
        if (WindowCover.hasFrame()) cover.show(!handedOff, this::paintedPages, null);
        desktopPreview = new DesktopPreviewController(
                this, chatWebView, new CraftStore(getApplicationContext()), chatHealth,
                handedOff ? handoffBridge : null);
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
                recreateKeepingFrame();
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
        } else if (handedOff && handoffApp != null) {
            openVisiblePreview(handoffApp[0], handoffApp[1], handoffApp[2]);
        } else if (handedOff) {
            // The old window's App renderer is gone; a retained one in the page must not linger.
            chatWebView.evaluateJavascript("window.dispatchEvent(new Event('craft:preview-close'))", null);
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

    private void schedulePresentationCheck() {
        schedulePresentationCheck(450L);
    }

    private void schedulePresentationCheck(long delayMs) {
        backgroundHandler.removeCallbacks(presentationCheck);
        backgroundHandler.postDelayed(presentationCheck, delayMs);
    }

    /**
     * The window shows its boot colour although every page committed a frame. Recreating the
     * bridge alone keeps the dead window surface, so the whole activity is recreated: a new
     * surface makes the driver rebuild its pipelines. The page and its bridge are handed over, so
     * an agent run keeps working; only if the new window is blank too does the process restart,
     * which is the state a cold start is known to recover from.
     */
    private void onBlankWindow() {
        if (chatDestroyed || isFinishing() || isDestroyed() || isChangingConfigurations()) return;
        if (blankRecoveries > 0) {
            // Never loop a restart inside a freshly started process.
            if (SystemClock.elapsedRealtime() - android.os.Process.getStartUptimeMillis() < 30_000L) return;
            Log.w(TAG, "Window still blank after recreation; restarting the process");
            Intent launch = getPackageManager().getLaunchIntentForPackage(getPackageName());
            if (launch == null) return;
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
            startActivity(launch);
            android.os.Process.killProcess(android.os.Process.myPid());
            return;
        }
        blankRecoveries++;
        Log.w(TAG, "Window presents no UI; recreating the activity surface, keeping the page");
        if (desktopPreview != null && desktopPreview.isVisible() && desktopPreview.renderer() != null) {
            PreviewRenderer current = desktopPreview.renderer();
            getIntent().putExtra(EXTRA_APP_ID, current.appId);
            getIntent().putExtra(EXTRA_ENVIRONMENT, current.environment);
            getIntent().putExtra(EXTRA_TITLE, getTitle().toString());
        }
        recoverSurfaceKeepingPage();
    }

    /**
     * A new window surface without losing the page: the WebView and its bridge move into the
     * recreated activity, so
     * an agent run, its timers and the conversation state keep running.
     * The App renderer is the only thing rebuilt; a visible App reopens from the handed-off identity.
     * This is what makes recovering a blank window safe while development work is in flight.
     */
    private void recoverSurfaceKeepingPage() {
        if (recreating || chatDestroyed || chatWebView == null) return;
        recreating = true;
        chatHealth.cancel();
        backgroundHandler.removeCallbacks(presentationCheck);
        cover.capture(() -> {
            if (isFinishing() || isDestroyed()) return;
            handoff = new Handoff(getBridge(), chatWebView,
                    desktopPreview == null ? null : desktopPreview.hostBridge(),
                    desktopPreview == null ? null : desktopPreview.visibleApp());
            pageMovedOut = true;
            if (chatWebView.getParent() instanceof ViewGroup parent) parent.removeView(chatWebView);
            recreate();
        });
    }

    /** A handoff reuses the bridge instead of building one: no page load, no new WebView. */
    @Override
    protected void load() {
        Handoff pending = handoff;
        handoff = null;
        if (pending == null) {
            super.load();
            return;
        }
        handedOff = true;
        handoffBridge = pending.hostBridge;
        handoffApp = pending.app;
        bridge = pending.bridge;
        keepRunning = bridge.shouldKeepRunning();
        // BridgeActivity already inflated a fresh, never-loaded WebView; swap in the live one.
        View fresh = findViewById(com.getcapacitor.android.R.id.webview);
        ViewGroup parent = (ViewGroup) fresh.getParent();
        int index = parent.indexOfChild(fresh);
        ViewGroup.LayoutParams params = fresh.getLayoutParams();
        parent.removeView(fresh);
        ((WebView) fresh).destroy();
        parent.addView(pending.webView, index, params);
        this.onNewIntent(getIntent());
    }

    /** The bridge still points at the destroyed activity; rebind it so permission dialogs, the
     *  file chooser and startActivity keep working after a handoff. Capacitor has no setter. */
    private void rebindBridgeActivity() {
        try {
            java.lang.reflect.Field context = com.getcapacitor.Bridge.class.getDeclaredField("context");
            context.setAccessible(true);
            context.set(bridge, this);
        } catch (ReflectiveOperationException | RuntimeException failure) {
            Log.w(TAG, "Could not rebind the bridge to the new activity", failure);
        }
        PluginHandle handle = bridge.getPlugin("CraftDevice");
        if (handle != null && handle.getInstance() instanceof CraftDevicePlugin device) device.reattach();
        // The file chooser's ActivityResultLauncher belongs to the old activity's registry too;
        // launching it there crashes with "unregistered ActivityResultLauncher".
        chatWebView.setWebChromeClient(new com.getcapacitor.BridgeWebChromeClient(bridge));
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
        stopped = true;
        super.onStop();
        if (desktopPreview != null && desktopPreview.isVisible() && !isFinishing()
                && !isChangingConfigurations()) {
            backgroundHandler.postDelayed(autoClosePreview, AUTO_CLOSE_MS);
        }
    }

    @Override
    public void onPause() {
        chatHealth.onPause();
        backgroundHandler.removeCallbacks(presentationCheck);
        // The window still shows the page here; this frame covers its next resume.
        cover.capture();
        super.onPause();
    }

    @Override
    public void onResume() {
        super.onResume();
        chatHealth.onResume();
        if (desktopPreview != null) desktopPreview.onResume();
        boolean resuming = stopped;
        stopped = false;
        if (chatDestroyed || chatWebView == null) return;
        // A resumed WebView composites nothing until its renderer has thawed and rasterized: the
        // last frame stays over the window until the pages on screen have committed a new one.
        if (resuming) cover.show(false, this::paintedPages, chatHealth::onNoFrame);
        // Committed frames are not proof of presented ones: check the window itself on every
        // resume, whether or not a cover was needed, also while an App owns the foreground.
        schedulePresentationCheck();
        if (desktopPreview != null && desktopPreview.isVisible()) return;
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

    /** Pages whose first new frame the window cover waits for: the chat, and a visible App. */
    private List<WebView> paintedPages() {
        List<WebView> pages = new ArrayList<>(2);
        if (chatWebView != null && !chatDestroyed) pages.add(chatWebView);
        if (desktopPreview != null && desktopPreview.isVisible() && desktopPreview.renderer() != null) {
            pages.add(desktopPreview.renderer().webView);
        }
        return pages;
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
        recreateKeepingFrame();
    }

    /** The recreated bridge shows the chat's last frame first, so the window is copied while that
     *  frame is still up and the dead page goes right after. One copy serves every caller. */
    private void recreateKeepingFrame() {
        if (recreating) return;
        recreating = true;
        chatHealth.cancel();
        cover.capture(() -> {
            destroyChatWebView();
            if (!isFinishing() && !isDestroyed()) recreate();
        });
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
    public void onDetachedFromWindow() {
        // BridgeActivity destroys the WebView here; a handed-off page belongs to the new window.
        if (pageMovedOut) bridge = null;
        super.onDetachedFromWindow();
    }

    @Override
    public void onDestroy() {
        chatHealth.onPause();
        backgroundHandler.removeCallbacksAndMessages(null);
        if (desktopPreview != null) desktopPreview.destroy(pageMovedOut);
        if (pageMovedOut) {
            // Also stops BridgeActivity.onDestroy/onDetachedFromWindow from tearing down the bridge.
            bridge = null;
        } else {
            destroyChatWebView();
        }
        if (currentRef != null && currentRef.get() == this) currentRef.clear();
        super.onDestroy();
    }
}
