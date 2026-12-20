package app.craft.android.preview;

import app.craft.android.MainActivity;
import app.craft.android.store.CraftStore;
import app.craft.android.ui.ChatHealthProbe;
import app.craft.android.ui.SystemBars;

import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebView;

import org.json.JSONObject;

/** Hosts the isolated native renderer that shows an App over the chat WebView, with the floating
 *  More/Exit capsule, bottom identity sheet and first-frame loading layer. Back closes the page;
 *  the App gets the chance to consume it on an inner page first. */
public final class VisiblePreviewController {
    private final MainActivity activity;
    private final WebView chatWebView;
    private final CraftStore store;
    private final ChatHealthProbe chatHealth;
    private AppContainerView pane;
    private PreviewRenderer preview;

    public VisiblePreviewController(MainActivity activity, WebView chatWebView,
                                    CraftStore store, ChatHealthProbe chatHealth) {
        this.activity = activity;
        this.chatWebView = chatWebView;
        this.store = store;
        this.chatHealth = chatHealth;
    }

    public PreviewRenderer renderer() {
        return preview;
    }

    public boolean isVisible() {
        return preview != null;
    }

    /** Opens an App over the chat page. `onShown` runs once the page covers the chat, and also when the
     *  open is replaced or closed before that, so a caller can close what it showed over the chat
     *  without that change ever being visible. */
    public void open(String appId, String environment, String title, String taskId, Runnable onShown) {
        if (appId == null || appId.isEmpty() || !(chatWebView.getParent() instanceof ViewGroup parent)) {
            if (onShown != null) onShown.run();
            return;
        }
        destroyCurrent();
        chatHealth.cancel();
        String appTitle = title == null || title.trim().isEmpty() ? "Kaiwu Craft Preview" : title.trim();
        JSONObject icon = null;
        try {
            icon = store.getBuildIconFor(appId, environment);
        } catch (Exception ignored) {
            // A bad or missing icon must never stop the App from opening.
        }
        boolean canSwitchVersion = false;
        try {
            CraftStore.AppInfo app = store.requireApp(appId);
            canSwitchVersion = !app.system && app.releaseSnapshotId != null && app.hasDraft
                    && store.hasBuild(appId, "release") && store.hasBuild(appId, "draft");
        } catch (Exception ignored) {
            // A missing or unreadable App has no version switch.
        }
        AppContainerView container = new AppContainerView(activity, appId, appTitle, icon, environment,
                canSwitchVersion, this::handleBack, next -> switchVersion(appId, next));
        int index = Math.min(parent.indexOfChild(chatWebView) + 1, parent.getChildCount());
        parent.addView(container, index, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        container.applySystemInsets();
        pane = container;

        WebView webView = new WebView(activity);
        container.setAppContent(webView);
        preview = new PreviewRenderer(activity, webView, store, this::onRendererGone);
        preview.setOnFirstFrame(container::showContent);
        if ("schedules".equals(appId)) {
            preview.scheduleId = activity.getIntent().getStringExtra(MainActivity.EXTRA_SCHEDULE_ID);
        }
        if ("development".equals(appId)) {
            preview.developmentTaskId = taskId;
        }
        activity.setTitle(appTitle);
        SystemBars.usePreviewAppearance(activity);
        container.setOnRevealed(onShown);
        container.startLoadingReveal();
        preview.load(appId, environment);
    }

    /** Closes the App page and returns to the chat document underneath. */
    public void close() {
        if (preview == null) return;
        activity.clearPreviewIntent();
        destroyCurrent();
        revealChat();
    }

    /** Lets the App consume Back first; Back without an inner page closes the App. */
    public boolean handleBack() {
        AppContainerView currentPane = pane;
        if (currentPane != null && currentPane.handleBack()) return true;
        PreviewRenderer current = preview;
        if (current == null) return false;
        current.requestAppBack(handled -> {
            if (!"true".equals(handled) && preview == current) close();
        });
        return true;
    }

    private void switchVersion(String appId, String nextEnvironment) {
        PreviewRenderer current = preview;
        if (current == null || !appId.equals(current.appId) || nextEnvironment.equals(current.environment)) return;
        try {
            if (!store.hasBuild(appId, nextEnvironment)) return;
        } catch (Exception ignored) {
            return;
        }
        String title = activity.getTitle().toString();
        String taskId = current.developmentTaskId;
        open(appId, nextEnvironment, title, taskId, null);
    }

    public void onResume() {
        if (isVisible()) SystemBars.usePreviewAppearance(activity);
    }

    public void onConfigurationChanged() {
        if (isVisible()) SystemBars.usePreviewAppearance(activity);
    }

    public void destroy() {
        destroyCurrent();
    }

    private void revealChat() {
        chatWebView.setVisibility(View.VISIBLE);
        SystemBars.refreshChatInsets(chatWebView);
        SystemBars.applyPageAppearance(activity);
        chatWebView.requestLayout();
        chatWebView.invalidate();
        chatHealth.schedule();
    }

    private void onRendererGone(PreviewRenderer renderer) {
        if (renderer != preview) {
            renderer.destroy();
            return;
        }
        String appId = renderer.appId;
        String environment = renderer.environment;
        String title = activity.getTitle().toString();
        String taskId = renderer.developmentTaskId;
        destroyCurrent();
        if (!activity.isFinishing() && !activity.isDestroyed()) open(appId, environment, title, taskId, null);
    }

    private void destroyCurrent() {
        PreviewRenderer current = preview;
        preview = null;
        if (current != null) current.destroy();
        AppContainerView currentPane = pane;
        pane = null;
        if (currentPane != null) currentPane.cancelReveal();
        if (currentPane != null && currentPane.getParent() instanceof ViewGroup parent) {
            parent.removeView(currentPane);
        }
    }
}
