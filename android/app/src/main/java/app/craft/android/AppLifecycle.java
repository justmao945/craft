package app.craft.android;

import java.io.File;
import java.io.IOException;
import java.util.Iterator;

import org.json.JSONException;
import org.json.JSONObject;

/** Install, uninstall, project deletion and App Store workspace restoration. */
final class AppLifecycle {
    private final CraftStore store;

    AppLifecycle(CraftStore store) {
        this.store = store;
    }

    /**
     * Creates an App from an App Store work: the source files, a release build and the published
     * first snapshot. Nothing is left behind when a step fails.
     */
    public CraftStore.AppInfo installStoreWork(String storeId, String name, JSONObject files, String js, String css, String message)
            throws IOException, JSONException {
        CraftStore.AppInfo app = store.registry.createApp(name, storeId);
        try {
            File workspace = store.workspaceFiles.workspaceDir(app.id);
            Iterator<String> paths = files.keys();
            while (paths.hasNext()) {
                String path = paths.next();
                store.workspaceFiles.writeFileIn(workspace, path, files.getString(path));
            }
            String buildId = store.artifacts.saveBuild(app.id, null, js, css, false);
            CraftStore.SnapshotInfo snapshot = store.artifacts.createSnapshot(app.id, message, buildId);
            return store.artifacts.publish(app.id, snapshot.id);
        } catch (IOException | JSONException | RuntimeException e) {
            try {
                store.registry.deleteApp(app.id);
            } catch (IOException cleanup) {
                e.addSuppressed(cleanup);
            }
            throw e;
        }
    }

    /**
     * Uninstalls the release only: its pointer, build and registry dates. The development
     * workspace survives and can be republished; without one the App disappears entirely.
     * A build the draft pointer also references is kept.
     */
    public void uninstallApp(String appId) throws IOException {
        CraftStore.AppInfo app = store.registry.requireApp(appId);
        if (app.system) throw new IllegalArgumentException("System App cannot be uninstalled");
        String releaseBuild = store.artifacts.pointerBuildId(appId, "release");
        String draftBuild = store.artifacts.pointerBuildId(appId, "draft");
        if (releaseBuild != null && !releaseBuild.equals(draftBuild)) {
            StoreIo.deleteRecursively(new File(store.artifacts.buildsDir(appId), releaseBuild));
        }
        //noinspection ResultOfMethodCallIgnored
        new File(store.appDir(appId), CraftStore.RELEASE_POINTER).delete();
        store.registry.updateAppRelease(appId, null);
        if (!store.workspaceFiles.workspaceDir(appId).isDirectory()) {
            store.registry.deleteApp(appId);
        }
    }

    /**
     * Deletes the development project only: sources, snapshots, the draft build and its model
     * context. An installed release (pointer + build, resolved without snapshots) keeps
     * working; an App with no release left is removed entirely.
     */
    public void deleteWorkspace(String appId) throws IOException {
        CraftStore.AppInfo app = store.registry.requireApp(appId);
        String draftBuild = store.artifacts.pointerBuildId(appId, "draft");
        String releaseBuild = store.artifacts.pointerBuildId(appId, "release");
        if (draftBuild != null && !draftBuild.equals(releaseBuild)) {
            StoreIo.deleteRecursively(new File(store.artifacts.buildsDir(appId), draftBuild));
        }
        File dir = store.appDir(appId);
        store.sourceRepo.deleteAppSources(appId, app.name);
        StoreIo.deleteRecursively(new File(dir, CraftStore.SNAPSHOTS_DIR));
        //noinspection ResultOfMethodCallIgnored
        new File(dir, CraftStore.DRAFT_POINTER).delete();
        //noinspection ResultOfMethodCallIgnored
        new File(dir, CraftStore.MODEL_CONTEXT_FILE).delete();
        if (app.releaseSnapshotId == null) {
            store.registry.deleteApp(appId);
        }
    }

    /**
     * Recreates an App Store App's deleted development sources from the fetched upstream history,
     * leaving the installed release untouched. The restored sources become the first snapshot.
     */
    public CraftStore.AppInfo restoreStoreWorkspace(String appId, JSONObject files, String message)
            throws IOException, JSONException {
        CraftStore.AppInfo app = store.registry.requireApp(appId);
        if (app.storeId == null) {
            throw new IllegalArgumentException("Only an App Store App can restore its workspace: " + appId);
        }
        if (store.workspaceFiles.workspaceDir(appId).isDirectory()) {
            return app;
        }
        store.sourceRepo.adoptFromUpstream(app.storeId);
        store.artifacts.createSnapshot(appId, message, null);
        return store.registry.requireApp(appId);
    }

    /**
     * Adopts an App Store App's fetched {@code upstream/master} sources into its workspace and records
     * the result as a local snapshot. The caller checkpoints dirty sources first.
     */
    public CraftStore.SnapshotInfo adoptUpstreamSources(String appId, String message)
            throws IOException, JSONException {
        CraftStore.AppInfo app = store.registry.requireApp(appId);
        if (app.storeId == null) {
            throw new IllegalArgumentException("Only an App Store App can adopt upstream sources: " + appId);
        }
        store.sourceRepo.adoptFromUpstream(appId);
        return store.artifacts.createSnapshot(appId, message, null);
    }
}
