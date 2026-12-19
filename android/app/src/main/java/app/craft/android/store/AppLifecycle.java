package app.craft.android.store;

import app.craft.android.core.StoreIo;

import java.io.File;
import java.io.IOException;

/** Uninstall and project deletion. */
final class AppLifecycle {
    private final CraftStore store;

    AppLifecycle(CraftStore store) {
        this.store = store;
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
        if (app.system) throw new IllegalArgumentException("System App workspace cannot be removed");
        String draftBuild = store.artifacts.pointerBuildId(appId, "draft");
        String releaseBuild = store.artifacts.pointerBuildId(appId, "release");
        if (draftBuild != null && !draftBuild.equals(releaseBuild)) {
            StoreIo.deleteRecursively(new File(store.artifacts.buildsDir(appId), draftBuild));
        }
        File dir = store.appDir(appId);
        StoreIo.deleteRecursively(store.workspaceFiles.workspaceDir(appId));
        StoreIo.deleteRecursively(new File(dir, CraftStore.SNAPSHOTS_DIR));
        //noinspection ResultOfMethodCallIgnored
        new File(dir, CraftStore.DRAFT_POINTER).delete();
        //noinspection ResultOfMethodCallIgnored
        new File(dir, CraftStore.MODEL_CONTEXT_FILE).delete();
        if (app.releaseSnapshotId == null) {
            store.registry.deleteApp(appId);
        }
    }
}
