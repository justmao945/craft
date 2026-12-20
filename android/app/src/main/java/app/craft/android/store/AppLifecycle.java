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
            store.stateFiles.deleteAppState(appId);
            StoreIo.deleteRecursively(store.appDir(appId));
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
        File workspace = store.workspaceFiles.workspaceDir(appId);
        File snapshots = new File(dir, CraftStore.SNAPSHOTS_DIR);
        if (app.releaseSnapshotId != null) {
            // Keep exactly the installed release's source snapshot so its id, history entry and
            // rollback stay valid after the project history is gone.
            String keptId = app.releaseSnapshotId;
            boolean valid = keptId.matches(CraftStore.SAFE_SEGMENT_PATTERN);
            File keep = valid ? new File(snapshots, keptId) : null;
            if (keep == null || !new File(keep, CraftStore.META_FILE).isFile()) {
                try {
                    CraftStore.SnapshotInfo recreated = store.artifacts.createSnapshot(
                            appId, "Release before project deletion", releaseBuild);
                    store.registry.updateAppRelease(appId, recreated.id);
                    keep = new File(snapshots, recreated.id);
                } catch (Exception error) {
                    throw new IOException("Could not preserve the release snapshot for " + appId, error);
                }
            }
            File[] entries = snapshots.listFiles();
            if (entries != null) {
                for (File entry : entries) {
                    if (!entry.equals(keep)) StoreIo.deleteRecursively(entry);
                }
            }
        } else {
            StoreIo.deleteRecursively(snapshots);
        }
        StoreIo.deleteRecursively(workspace);
        //noinspection ResultOfMethodCallIgnored
        new File(dir, CraftStore.DRAFT_POINTER).delete();
        //noinspection ResultOfMethodCallIgnored
        new File(dir, CraftStore.MODEL_CONTEXT_FILE).delete();
        store.stateFiles.deleteAppState(appId);
        if (app.releaseSnapshotId == null) {
            store.registry.deleteApp(appId);
            StoreIo.deleteRecursively(dir);
        }
    }
}
