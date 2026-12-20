package app.craft.android.preview;

import app.craft.android.MainActivity;
import app.craft.android.store.CraftStore;
import app.craft.android.ui.ChatHealthProbe;
import app.craft.android.ui.SystemBars;

import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebView;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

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
    /** Pause reasons accumulated from Activity, window focus and the native More sheet. */
    private final Set<String> pauseReasons = new HashSet<>();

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
        if (appId == null || appId.isEmpty() || !(chatWebView.getParent() instanceof ViewGroup)) {
            if (onShown != null) onShown.run();
            return;
        }
        String buildId = null;
        try {
            CraftStore.AppInfo app = store.requireApp(appId);
            if (!app.system) buildId = store.buildIdFor(appId, environment);
        } catch (Exception ignored) {
            // A missing pointer still opens the renderer's error page with its usual message.
        }
        open(appId, environment, buildId, title, taskId, onShown);
    }

    private void open(String appId, String environment, String buildId, String title, String taskId, Runnable onShown) {
        if (appId == null || appId.isEmpty() || !(chatWebView.getParent() instanceof ViewGroup parent)) {
            if (onShown != null) onShown.run();
            return;
        }
        destroyCurrent();
        chatHealth.cancel();
        String appTitle = title == null || title.trim().isEmpty() ? "Kaiwu Craft Preview" : title.trim();
        JSONObject icon = null;
        try {
            icon = store.getBuildIconForVersion(appId, environment, buildId);
        } catch (Exception ignored) {
            // A bad or missing icon must never stop the App from opening.
        }
        List<AppContainerView.VersionOption> versions = listVersions(appId);
        AppContainerView container = new AppContainerView(activity, appId, appTitle, icon, buildId, versions,
                this::handleBack, (nextBuildId, nextEnvironment) -> switchVersion(appId, nextBuildId, nextEnvironment),
                this::onMenuVisibilityChanged);
        int index = Math.min(parent.indexOfChild(chatWebView) + 1, parent.getChildCount());
        parent.addView(container, index, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        container.applySystemInsets();
        pane = container;

        WebView webView = new WebView(activity);
        container.setAppContent(webView);
        preview = new PreviewRenderer(activity, webView, store, this::onRendererGone);
        preview.setOnFirstFrame(container::showContent);
        preview.setLifecyclePaused(!pauseReasons.isEmpty());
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
        preview.load(appId, environment, buildId);
    }

    private List<AppContainerView.VersionOption> listVersions(String appId) {
        List<AppContainerView.VersionOption> versions = new ArrayList<>();
        try {
            CraftStore.AppInfo app = store.requireApp(appId);
            if (app.system) return versions;
            String releaseBuildId = store.buildIdFor(appId, "release");
            String draftBuildId = store.buildIdFor(appId, "draft");
            List<CraftStore.SnapshotInfo> snapshots = store.listSnapshots(appId);
            Set<String> seen = new HashSet<>();
            // Prefer the release snapshot's own label when several snapshots share its build.
            for (int pass = 0; pass < 2; pass++) {
                for (CraftStore.SnapshotInfo snapshot : snapshots) {
                    boolean isReleaseSnapshot = snapshot.id.equals(app.releaseSnapshotId);
                    if (pass == 0 && !isReleaseSnapshot) continue;
                    if (pass == 1 && isReleaseSnapshot) continue;
                    if (snapshot.buildId == null || snapshot.buildId.isEmpty() || seen.contains(snapshot.buildId)) continue;
                    if (!store.hasBuildId(appId, snapshot.buildId)) continue;
                    seen.add(snapshot.buildId);
                    boolean currentRelease = snapshot.buildId.equals(releaseBuildId);
                    versions.add(new AppContainerView.VersionOption(snapshot.buildId, "release",
                            snapshot.message, snapshot.createdAt, false, currentRelease));
                }
            }
            if (releaseBuildId != null && !releaseBuildId.isEmpty() && !seen.contains(releaseBuildId)
                    && store.hasBuildId(appId, releaseBuildId)) {
                seen.add(releaseBuildId);
                versions.add(new AppContainerView.VersionOption(releaseBuildId, "release", "", 0L, false, true));
            }
            if (draftBuildId != null && !draftBuildId.isEmpty() && !draftBuildId.equals(releaseBuildId)
                    && !seen.contains(draftBuildId) && store.hasBuildId(appId, draftBuildId)) {
                versions.add(new AppContainerView.VersionOption(draftBuildId, "draft", "", Long.MAX_VALUE, true, false));
            }
            versions.sort((left, right) -> {
                if (left.draft != right.draft) return left.draft ? -1 : 1;
                return Long.compare(right.createdAt, left.createdAt);
            });
        } catch (Exception ignored) {
            // An unreadable App still opens, just without version choices.
        }
        return versions;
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

    private void switchVersion(String appId, String buildId, String nextEnvironment) {
        PreviewRenderer current = preview;
        if (current == null || !appId.equals(current.appId) || buildId == null || buildId.isEmpty()) return;
        if (buildId.equals(current.buildId) && nextEnvironment.equals(current.environment)) return;
        if (!"release".equals(nextEnvironment) && !"draft".equals(nextEnvironment)) return;
        try {
            if (!store.hasBuildId(appId, buildId)) return;
        } catch (Exception ignored) {
            return;
        }
        String title = activity.getTitle().toString();
        String taskId = current.developmentTaskId;
        open(appId, nextEnvironment, buildId, title, taskId, null);
    }

    public void onPause() {
        setPauseReason("activity", true);
    }

    public void onResume() {
        setPauseReason("activity", false);
        if (isVisible()) SystemBars.usePreviewAppearance(activity);
    }

    public void onWindowFocusChanged(boolean hasFocus) {
        setPauseReason("focus", !hasFocus);
    }

    private void onMenuVisibilityChanged(boolean open) {
        setPauseReason("menu", open);
    }

    private void setPauseReason(String reason, boolean paused) {
        boolean before = !pauseReasons.isEmpty();
        if (paused) pauseReasons.add(reason);
        else pauseReasons.remove(reason);
        boolean after = !pauseReasons.isEmpty();
        if (before == after || preview == null) return;
        preview.setLifecyclePaused(after);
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
        String buildId = renderer.buildId;
        String title = activity.getTitle().toString();
        String taskId = renderer.developmentTaskId;
        destroyCurrent();
        if (!activity.isFinishing() && !activity.isDestroyed()) open(appId, environment, buildId, title, taskId, null);
    }

    private void destroyCurrent() {
        pauseReasons.remove("menu");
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
