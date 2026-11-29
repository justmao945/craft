package app.craft.android;

import java.io.File;
import java.io.IOException;
import java.util.Iterator;

import org.eclipse.jgit.api.Git;
import org.eclipse.jgit.api.errors.GitAPIException;

import org.json.JSONException;
import org.json.JSONObject;

/** Install, uninstall, project deletion and Square workspace restoration. */
final class GiftLifecycle {
    private final CraftStore store;

    GiftLifecycle(CraftStore store) {
        this.store = store;
    }

    /**
     * Creates a Gift from a Square work: the source files, a release build and the published
     * first snapshot. Nothing is left behind when a step fails.
     */
    public CraftStore.GiftInfo installSquareWork(String squareId, String name, JSONObject files, String js, String css, String message)
            throws IOException, JSONException {
        CraftStore.GiftInfo gift = store.registry.createGift(name, squareId);
        try {
            File workspace = store.workspace.workspaceDir(gift.id);
            Iterator<String> paths = files.keys();
            while (paths.hasNext()) {
                String path = paths.next();
                store.workspace.writeFileIn(workspace, path, files.getString(path));
            }
            String buildId = store.history.saveBuild(gift.id, null, js, css, false);
            CraftStore.SnapshotInfo snapshot = store.history.createSnapshot(gift.id, message, buildId);
            return store.history.publish(gift.id, snapshot.id);
        } catch (IOException | JSONException | RuntimeException e) {
            try {
                store.registry.deleteGift(gift.id);
            } catch (IOException cleanup) {
                e.addSuppressed(cleanup);
            }
            throw e;
        }
    }

    /**
     * Uninstalls the release only: its pointer, build and registry dates. The development
     * workspace survives and can be republished; without one the Gift disappears entirely.
     * A build the draft pointer also references is kept.
     */
    public void uninstallGift(String giftId) throws IOException {
        store.registry.requireGift(giftId);
        String releaseBuild = store.history.pointerBuildId(giftId, "release");
        String draftBuild = store.history.pointerBuildId(giftId, "draft");
        if (releaseBuild != null && !releaseBuild.equals(draftBuild)) {
            StoreIo.deleteRecursively(new File(store.history.buildsDir(giftId), releaseBuild));
        }
        //noinspection ResultOfMethodCallIgnored
        new File(store.giftDir(giftId), CraftStore.RELEASE_POINTER).delete();
        store.registry.updateGiftRelease(giftId, null);
        if (!store.workspace.workspaceDir(giftId).isDirectory()) {
            store.registry.deleteGift(giftId);
        }
    }

    /**
     * Deletes the development project only: sources, snapshots, the draft build, the conversation
     * and the model context. An installed release (pointer + build, resolved without snapshots)
     * keeps working; a Gift with no release left is removed entirely.
     */
    public void deleteWorkspace(String giftId) throws IOException {
        CraftStore.GiftInfo gift = store.registry.requireGift(giftId);
        String draftBuild = store.history.pointerBuildId(giftId, "draft");
        String releaseBuild = store.history.pointerBuildId(giftId, "release");
        if (draftBuild != null && !draftBuild.equals(releaseBuild)) {
            StoreIo.deleteRecursively(new File(store.history.buildsDir(giftId), draftBuild));
        }
        File dir = store.giftDir(giftId);
        StoreIo.deleteRecursively(store.workspace.workspaceDir(giftId));
        StoreIo.deleteRecursively(new File(dir, CraftStore.SNAPSHOTS_DIR));
        //noinspection ResultOfMethodCallIgnored
        new File(dir, CraftStore.DRAFT_POINTER).delete();
        //noinspection ResultOfMethodCallIgnored
        new File(dir, CraftStore.CONVERSATION_FILE).delete();
        //noinspection ResultOfMethodCallIgnored
        new File(dir, CraftStore.CONTEXT_FILE).delete();
        File[] archives = dir.listFiles((file, name) -> name.matches(CraftStore.ARCHIVE_FILE_PATTERN));
        if (archives != null) {
            for (File archive : archives) {
                StoreIo.deleteRecursively(archive);
            }
        }
        if (gift.releaseSnapshotId == null) {
            store.registry.deleteGift(giftId);
        }
    }

    /**
     * Recreates a Square Gift's deleted development workspace from the bundled sources, leaving
     * the installed release untouched. The restored sources become the first snapshot.
     */
    public CraftStore.GiftInfo restoreSquareWorkspace(String giftId, JSONObject files, String message)
            throws IOException, JSONException {
        CraftStore.GiftInfo gift = store.registry.requireGift(giftId);
        if (gift.squareId == null) {
            throw new IllegalArgumentException("Only a Square Gift can restore its workspace: " + giftId);
        }
        if (store.workspace.workspaceDir(giftId).isDirectory()) {
            return gift;
        }
        File workspace = store.workspace.workspaceDir(giftId);
        //noinspection ResultOfMethodCallIgnored
        workspace.mkdirs();
        try (Git git = Git.init().setDirectory(workspace).call()) {
            // repository initialized; the restored sources are committed below
        } catch (GitAPIException e) {
            throw new IOException("Could not initialize gift workspace repository", e);
        }
        Iterator<String> paths = files.keys();
        while (paths.hasNext()) {
            String path = paths.next();
            store.workspace.writeFileIn(workspace, path, files.getString(path));
        }
        store.history.createSnapshot(giftId, message, null);
        return store.registry.requireGift(giftId);
    }
}
