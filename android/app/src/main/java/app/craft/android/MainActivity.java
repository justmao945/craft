package app.craft.android;

import app.craft.android.agent.CraftForegroundPlugin;
import app.craft.android.agent.CraftModelPlugin;
import app.craft.android.bridge.CraftStorePlugin;
import app.craft.android.device.CraftDevicePlugin;
import app.craft.android.preview.CraftPreviewPlugin;
import app.craft.android.preview.VisiblePreviewController;
import app.craft.android.preview.PreviewRenderer;
import app.craft.android.schedule.CraftScheduler;
import app.craft.android.store.CraftStore;
import app.craft.android.system.WallpaperStore;
import app.craft.android.ui.ChatHealthProbe;
import app.craft.android.ui.ChatWebView;
import app.craft.android.ui.CraftLaunchPlugin;
import app.craft.android.ui.SystemBars;

import android.content.Context;
import android.content.Intent;
import android.content.res.Configuration;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;

import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.PickVisualMediaRequest;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.splashscreen.SplashScreen;
import androidx.core.splashscreen.SplashScreenViewProvider;
import androidx.webkit.WebSettingsCompat;

import org.json.JSONObject;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;

import java.lang.ref.WeakReference;

/** One Activity owns the trusted chat document and the App page shown over it. */
public class MainActivity extends BridgeActivity implements ChatHealthProbe.Host {
    public static final String EXTRA_APP_ID = "appId";
    public static final String EXTRA_ENVIRONMENT = "environment";
    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_SCHEDULE_ID = "scheduleId";

    private static final String TAG = "CraftChat";
    /** A page that never reports back cannot pin the launch splash for longer than this. */
    private static final long LAUNCH_HOLD_MS = 3500L;
    private static final long LAUNCH_FADE_MS = 240L;

    private static volatile WeakReference<MainActivity> currentRef;
    private ChatHealthProbe chatHealth;
    private WebView chatWebView;
    private boolean chatDestroyed;
    private VisiblePreviewController visiblePreview;
    private CraftStore store;
    private ActivityResultLauncher<PickVisualMediaRequest> wallpaperPicker;
    private final Handler launchHandler = new Handler(Looper.getMainLooper());
    private final Runnable launchTimeout = this::onPageSettled;
    private SplashScreenViewProvider launchSplash;
    private boolean launchSettled;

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
    protected void load() {
        replaceChatWebView();
        super.load();
    }

    /** Bridge.Builder looks up the chat WebView by id, so replace it before the Bridge is created. */
    private void replaceChatWebView() {
        View old = findViewById(com.getcapacitor.android.R.id.webview);
        if (!(old instanceof WebView) || old instanceof ChatWebView) return;
        ViewGroup parent = old.getParent() instanceof ViewGroup ? (ViewGroup) old.getParent() : null;
        if (parent == null) return;
        int index = parent.indexOfChild(old);
        ViewGroup.LayoutParams params = old.getLayoutParams();
        parent.removeView(old);
        ChatWebView replacement = new ChatWebView(this);
        replacement.setId(com.getcapacitor.android.R.id.webview);
        parent.addView(replacement, index, params != null ? params : new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        ((WebView) old).destroy();
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // First: the launch theme gives way to the page theme here, and the splash the system drew (the
        // Craft tile on the page colour) is handed over at the first content draw, while the page is
        // still blank. Keep it until the page has restored the chat, then fade it out over that.
        SplashScreen.installSplashScreen(this).setOnExitAnimationListener(this::holdLaunchSplash);
        launchHandler.postDelayed(launchTimeout, LAUNCH_HOLD_MS);
        chatHealth = new ChatHealthProbe(this, this);
        registerPlugin(CraftStorePlugin.class);
        registerPlugin(CraftPreviewPlugin.class);
        registerPlugin(CraftForegroundPlugin.class);
        registerPlugin(CraftModelPlugin.class);
        registerPlugin(CraftDevicePlugin.class);
        registerPlugin(CraftLaunchPlugin.class);
        // Before super.onCreate: AppCompat builds the decor and its system-bar padding there, so
        // setting it afterwards leaves a recreated activity inset by the status and nav bars.
        SystemBars.applyEdgeToEdge(this);
        super.onCreate(savedInstanceState);

        currentRef = new WeakReference<>(this);
        chatWebView = getBridge().getWebView();
        syncChatWorkVisibility();
        store = CraftStore.get(getApplicationContext());
        wallpaperPicker = registerForActivityResult(new ActivityResultContracts.PickVisualMedia(), uri -> {
            if (uri != null) savePickedWallpaper(uri);
        });
        visiblePreview = new VisiblePreviewController(this, chatWebView, store, chatHealth);
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (visiblePreview != null && visiblePreview.handleBack()) return;
                dispatchShellBack();
            }
        });

        getBridge().setWebViewClient(new BridgeWebViewClient(getBridge()) {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                String url = request.getUrl().toString();
                if (WallpaperStore.isWallpaperUrl(url)) return WallpaperStore.intercept(MainActivity.this, url);
                return super.shouldInterceptRequest(view, request);
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                if (chatDestroyed || view != chatWebView) return true;
                Log.w(TAG, "Chat renderer gone; crashed=" + detail.didCrash());
                super.onRenderProcessGone(view, detail);
                recreateChatBridge();
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                if (chatDestroyed || view != chatWebView) return;
                SystemBars.refreshChatInsets(view);
                view.post(() -> {
                    if (!chatDestroyed && view == chatWebView) chatHealth.schedule();
                });
            }
        });
        chatWebView.setBackgroundColor(android.graphics.Color.TRANSPARENT);
        WebSettingsCompat.setAlgorithmicDarkeningAllowed(chatWebView.getSettings(), false);
        SystemBars.useChatInsets(chatWebView);
        if (CraftStore.hasStorageAccess(getApplicationContext())) {
            new Thread(() -> CraftScheduler.sync(getApplicationContext()), "craft-schedule-sync").start();
        }
        Intent intent = getIntent();
        if (intent != null && intent.hasExtra(EXTRA_APP_ID)) {
            openVisiblePreview(intent.getStringExtra(EXTRA_APP_ID),
                    intent.getStringExtra(EXTRA_ENVIRONMENT), intent.getStringExtra(EXTRA_TITLE), null, null);
        }
    }

    @Override
    public void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (chatWebView == null) return;
        if (intent.hasExtra(EXTRA_APP_ID)) {
            openVisiblePreview(intent.getStringExtra(EXTRA_APP_ID),
                    intent.getStringExtra(EXTRA_ENVIRONMENT), intent.getStringExtra(EXTRA_TITLE), null, null);
        } else if (!chatDestroyed) {
            chatWebView.requestLayout();
            chatWebView.invalidate();
            chatHealth.schedule();
        }
    }

    /** Opens an App over the chat; `onShown` runs once its page covers the chat, see
     *  VisiblePreviewController.open. */
    public void openVisiblePreview(String appId, String environment, String title, String taskId, Runnable onShown) {
        if (visiblePreview == null) {
            if (onShown != null) onShown.run();
            return;
        }
        visiblePreview.open(appId, environment, title, taskId, onShown);
    }

    /** The system hands the launch splash over at the first content draw, while the page is still
     *  blank: hold it. A page that settled before that hands it straight back. */
    private void holdLaunchSplash(SplashScreenViewProvider provider) {
        launchSplash = provider;
        releaseLaunchSplash();
    }

    /** The page has restored the chat (CraftLaunchPlugin.ready), or has had long enough. Idempotent. */
    public void onPageSettled() {
        if (launchSettled) return;
        launchSettled = true;
        launchHandler.removeCallbacks(launchTimeout);
        releaseLaunchSplash();
    }

    /** Fades the held splash out over the page that has been drawing beneath it. */
    private void releaseLaunchSplash() {
        SplashScreenViewProvider provider = launchSplash;
        if (provider == null || !launchSettled) return;
        launchSplash = null;
        provider.getView().animate().alpha(0f).setDuration(LAUNCH_FADE_MS).withEndAction(provider::remove).start();
    }

    /** Sends a host action to the React shell; only manifest-gated system Apps reach this. */
    public void emitSystemAction(String action, String payloadJson) {
        String js = "window.dispatchEvent(new CustomEvent('craft:system-action',{detail:{action:"
                + JSONObject.quote(action) + ",payload:"
                + (payloadJson == null ? "null" : payloadJson) + "}}))";
        runOnUiThread(() -> {
            if (getBridge() != null && getBridge().getWebView() != null) {
                getBridge().getWebView().evaluateJavascript(js, null);
            }
        });
    }

    /** Called from the manifest-gated Settings bridge; opens the system photo picker. */
    public void requestWallpaperPick() {
        runOnUiThread(() -> {
            if (isFinishing() || isDestroyed() || wallpaperPicker == null) {
                failWallpaperPick("Photo picker is unavailable", null);
                return;
            }
            try {
                wallpaperPicker.launch(new PickVisualMediaRequest.Builder()
                        .setMediaType(ActivityResultContracts.PickVisualMedia.ImageOnly.INSTANCE)
                        .build());
            } catch (Exception e) {
                failWallpaperPick("Could not open photo picker", e);
            }
        });
    }

    private void savePickedWallpaper(Uri uri) {
        Context appContext = getApplicationContext();
        new Thread(() -> {
            try {
                WallpaperStore.saveSelectedImage(appContext, uri);
                store.setAppSetting(WallpaperStore.SETTING_KEY, WallpaperStore.imageJson());
            } catch (Exception e) {
                runOnUiThread(() -> failWallpaperPick("Could not save the selected image", e));
                return;
            }
            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed()) return;
                String raw = WallpaperStore.imageJson();
                emitSystemAction("settings:wallpaper", raw);
                notifyVisibleSettings("window.dispatchEvent(new CustomEvent('craft:wallpaper-picked',{detail:"
                        + raw + "}))");
            });
        }, "craft-wallpaper-save").start();
    }

    private void failWallpaperPick(String message, Exception error) {
        if (error == null) {
            Log.w(TAG, "Wallpaper pick failed: " + message);
        } else {
            Log.w(TAG, "Wallpaper pick failed: " + message, error);
        }
        if (isFinishing() || isDestroyed()) return;
        notifyVisibleSettings("window.dispatchEvent(new CustomEvent('craft:wallpaper-pick-error',{detail:"
                + JSONObject.quote(message) + "}))");
    }

    private void notifyVisibleSettings(String js) {
        PreviewRenderer preview = getVisiblePreview();
        if (preview != null && "settings".equals(preview.appId)) {
            preview.evaluateJs(js, ignored -> { });
        }
    }

    /** The page consumes Back: an overlay closes first, else the chat goes to the foreground. */
    private void dispatchShellBack() {
        if (chatDestroyed || chatWebView == null) return;
        chatWebView.evaluateJavascript("window.dispatchEvent(new Event('craft:back'))", null);
    }

    /** Keeps the chat WebView's page visibility alive while an agent works, from any thread. */
    public void syncChatWorkVisibility() {
        if (Looper.myLooper() != Looper.getMainLooper()) {
            runOnUiThread(this::syncChatWorkVisibility);
            return;
        }
        if (chatDestroyed || !(chatWebView instanceof ChatWebView)) return;
        ((ChatWebView) chatWebView).syncWorkActive();
    }

    public PreviewRenderer getVisiblePreview() {
        return visiblePreview == null ? null : visiblePreview.renderer();
    }

    public void closeVisiblePreview() {
        if (visiblePreview != null) visiblePreview.close();
    }

    /** The App launch extras describe one open only; a later recreation stays on the page shown. */
    public void clearPreviewIntent() {
        Intent intent = getIntent();
        if (intent == null) return;
        intent.removeExtra(EXTRA_APP_ID);
        intent.removeExtra(EXTRA_ENVIRONMENT);
        intent.removeExtra(EXTRA_TITLE);
        intent.removeExtra(EXTRA_SCHEDULE_ID);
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
    public void onPause() {
        chatHealth.onPause();
        if (visiblePreview != null) visiblePreview.onPause();
        super.onPause();
    }

    @Override
    public void onResume() {
        super.onResume();
        chatHealth.onResume();
        if (visiblePreview != null) visiblePreview.onResume();
        syncChatWorkVisibility();
        if (chatDestroyed || chatWebView == null) return;
        if (visiblePreview != null && visiblePreview.isVisible()) return;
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
        return visiblePreview != null && visiblePreview.isVisible();
    }

    @Override
    public boolean agentWorking() {
        return CraftForegroundPlugin.isWorkActive();
    }

    @Override
    public void recreateChatBridge() {
        if (!isFinishing() && !isDestroyed()) recreate();
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        if (visiblePreview != null) visiblePreview.onConfigurationChanged();
        if (visiblePreview == null || !visiblePreview.isVisible()) SystemBars.followTheme(this);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (visiblePreview != null) visiblePreview.onWindowFocusChanged(hasFocus);
    }

    @Override
    public void onDestroy() {
        chatHealth.onPause();
        if (visiblePreview != null) visiblePreview.destroy();
        destroyChatWebView();
        if (currentRef != null && currentRef.get() == this) currentRef.clear();
        launchHandler.removeCallbacksAndMessages(null);
        if (launchSplash != null) launchSplash.remove();
        super.onDestroy();
    }
}
