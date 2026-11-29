package app.craft.android;

import java.io.File;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import org.eclipse.jgit.api.Git;
import org.eclipse.jgit.api.errors.GitAPIException;
import org.eclipse.jgit.api.errors.NoHeadException;
import org.eclipse.jgit.lib.PersonIdent;
import org.eclipse.jgit.revwalk.RevCommit;

import org.json.JSONException;
import org.json.JSONObject;

/** Snapshots (git commits), immutable builds, draft/release pointers, publish and rollback. */
final class GiftArtifacts {
    private final CraftStore store;

    GiftArtifacts(CraftStore store) {
        this.store = store;
    }

    /**
     * Commits the current workspace state as a snapshot. buildId attaches a stored build
     * to this snapshot.
     */
    public CraftStore.SnapshotInfo createSnapshot(String giftId, String message, String buildId) throws IOException, JSONException {
        store.registry.requireGift(giftId);
        String commitMessage = message == null ? "" : message;
        String snapshotId;
        long createdAt;
        try (Git git = store.workspaceFiles.openWorkspaceGit(giftId)) {
            git.add().addFilepattern(".").call();
            git.add().setUpdate(true).addFilepattern(".").call(); // also stage deletions
            PersonIdent ident = new PersonIdent("Craft", "craft@localhost");
            RevCommit commit = git.commit()
                    .setMessage(commitMessage)
                    .setAuthor(ident)
                    .setCommitter(ident)
                    .setAllowEmpty(true) // snapshot an unchanged workspace too
                    .call();
            snapshotId = commit.getName();
            createdAt = commit.getCommitTime() * 1000L;
        } catch (GitAPIException e) {
            throw new IOException("Could not create snapshot", e);
        }

        JSONObject meta = new JSONObject();
        meta.put("id", snapshotId);
        meta.put("message", commitMessage);
        meta.put("createdAt", createdAt);
        if (buildId != null) {
            meta.put("buildId", buildId);
        }
        StoreIo.atomicWriteString(metaFile(giftId, snapshotId), meta.toString());
        return snapshotFromMeta(meta);
    }

    public List<CraftStore.SnapshotInfo> listSnapshots(String giftId) throws IOException, JSONException {
        store.registry.requireGift(giftId);
        List<CraftStore.SnapshotInfo> out = new ArrayList<>();
        try (Git git = store.workspaceFiles.openWorkspaceGit(giftId)) {
            for (RevCommit commit : git.log().call()) {
                out.add(snapshotFromCommit(giftId, commit));
            }
        } catch (NoHeadException e) {
            // no commits yet: an empty history is a valid result
        } catch (GitAPIException e) {
            throw new IOException("Could not list snapshots", e);
        }
        return out;
    }

    public JSONObject readSnapshotMeta(String giftId, String snapshotId) throws IOException, JSONException {
        checkSegment(snapshotId, "snapshot id");
        File metaFile = metaFile(giftId, snapshotId);
        if (!metaFile.isFile()) {
            throw new IllegalArgumentException("Unknown snapshot: " + snapshotId);
        }
        return new JSONObject(StoreIo.readString(metaFile));
    }

    private static CraftStore.SnapshotInfo snapshotFromMeta(JSONObject meta) {
        String buildId = meta.has("buildId") && !meta.isNull("buildId") ? meta.optString("buildId") : null;
        return new CraftStore.SnapshotInfo(meta.optString("id"), meta.optString("message"), meta.optLong("createdAt"), buildId);
    }

    private CraftStore.SnapshotInfo snapshotFromCommit(String giftId, RevCommit commit) throws IOException, JSONException {
        String buildId = null;
        File meta = metaFile(giftId, commit.getName());
        if (meta.isFile()) {
            buildId = snapshotFromMeta(new JSONObject(StoreIo.readString(meta))).buildId;
        }
        return new CraftStore.SnapshotInfo(commit.getName(), commit.getFullMessage(), commit.getCommitTime() * 1000L, buildId);
    }

    private File snapshotsDir(String giftId) {
        return new File(store.giftDir(giftId), CraftStore.SNAPSHOTS_DIR);
    }

    private File metaFile(String giftId, String snapshotId) {
        return new File(new File(snapshotsDir(giftId), snapshotId), CraftStore.META_FILE);
    }

    /**
     * Stores an immutable build under builds/<buildId>. When {@code draft} is true the draft
     * pointer is updated. When {@code snapshotId} is given, the build id is attached to that
     * snapshot's metadata.
     */
    public String saveBuild(String giftId, String snapshotId, String js, String css, boolean draft)
            throws IOException, JSONException {
        store.registry.requireGift(giftId);
        String buildId = UUID.randomUUID().toString();
        File buildDir = new File(buildsDir(giftId), buildId);
        if (!buildDir.exists() && !buildDir.mkdirs()) {
            throw new IOException("Could not create build directory");
        }
        StoreIo.atomicWriteString(new File(buildDir, CraftStore.BUILD_JS), js == null ? "" : js);
        StoreIo.atomicWriteString(new File(buildDir, CraftStore.BUILD_CSS), css == null ? "" : css);

        if (draft) {
            JSONObject pointer = new JSONObject();
            pointer.put("buildId", buildId);
            StoreIo.atomicWriteString(new File(store.giftDir(giftId), CraftStore.DRAFT_POINTER), pointer.toString());
        }
        if (snapshotId != null && !snapshotId.isEmpty()) {
            JSONObject meta = readSnapshotMeta(giftId, snapshotId);
            meta.put("buildId", buildId);
            StoreIo.atomicWriteString(metaFile(giftId, snapshotId), meta.toString());
        }
        return buildId;
    }

    CraftStore.Build getBuild(String giftId, String buildId) throws IOException {
        store.registry.requireGift(giftId);
        checkSegment(buildId, "build id");
        File buildDir = new File(buildsDir(giftId), buildId);
        if (!buildDir.isDirectory()) {
            throw new IllegalArgumentException("Unknown build: " + buildId);
        }
        File jsFile = new File(buildDir, CraftStore.BUILD_JS);
        File cssFile = new File(buildDir, CraftStore.BUILD_CSS);
        if (!jsFile.isFile() || !cssFile.isFile()) {
            throw new IllegalArgumentException("CraftStore.Build is incomplete: " + buildId);
        }
        return new CraftStore.Build(buildId, StoreIo.readString(jsFile), StoreIo.readString(cssFile));
    }

    public CraftStore.Build getBuildFor(String giftId, String environment) throws IOException, JSONException {
        store.registry.requireGift(giftId);
        String env = environment == null ? "" : environment;
        if (!"draft".equals(env) && !"release".equals(env)) {
            throw new IllegalArgumentException("Unknown environment: " + env);
        }
        String buildId = pointerBuildId(giftId, env);
        if (buildId == null) {
            if ("draft".equals(env)) {
                throw new IllegalStateException("No draft build available for gift " + giftId
                        + ". Save a build with draft:true first.");
            }
            throw new IllegalStateException("No release build available for gift " + giftId
                    + ". Publish a snapshot first.");
        }
        return getBuild(giftId, buildId);
    }

    String pointerBuildId(String giftId, String environment) throws IOException {
        File pointer = new File(store.giftDir(giftId), "draft".equals(environment) ? CraftStore.DRAFT_POINTER : CraftStore.RELEASE_POINTER);
        if (!pointer.isFile()) {
            return null;
        }
        try {
            JSONObject obj = new JSONObject(StoreIo.readString(pointer));
            String buildId = obj.optString("buildId", "");
            return buildId.isEmpty() ? null : buildId;
        } catch (JSONException e) {
            return null;
        }
    }

    public CraftStore.GiftInfo publish(String giftId, String snapshotId) throws IOException, JSONException {
        store.registry.requireGift(giftId);
        JSONObject meta = readSnapshotMeta(giftId, snapshotId);
        String buildId = meta.has("buildId") && !meta.isNull("buildId") ? meta.optString("buildId") : null;
        if (buildId == null || buildId.isEmpty()) {
            throw new IllegalStateException("Snapshot " + snapshotId
                    + " has no stored build. Save a build with this snapshotId before publishing.");
        }
        JSONObject pointer = new JSONObject();
        pointer.put("buildId", buildId);
        StoreIo.atomicWriteString(new File(store.giftDir(giftId), CraftStore.RELEASE_POINTER), pointer.toString());
        // Publishing promotes the tested draft: workspace, draft and release now describe the
        // same code, so the draft pointer follows and "unpublished changes" clears. The next
        // draft build moves it again.
        StoreIo.atomicWriteString(new File(store.giftDir(giftId), CraftStore.DRAFT_POINTER), pointer.toString());
        return store.registry.updateGiftRelease(giftId, snapshotId);
    }

    /**
     * Restores the target snapshot's files into the workspace via checkout + clean
     * (history stays linear; no hard reset), then creates a new snapshot
     * ("Rollback to <id>") associated with the target build and makes it the release.
     */
    public CraftStore.RollbackResult rollback(String giftId, String snapshotId) throws IOException, JSONException {
        store.registry.requireGift(giftId);
        JSONObject targetMeta = readSnapshotMeta(giftId, snapshotId);
        String targetBuildId = targetMeta.has("buildId") && !targetMeta.isNull("buildId")
                ? targetMeta.optString("buildId")
                : null;

        try (Git git = store.workspaceFiles.openWorkspaceGit(giftId)) {
            git.checkout().setStartPoint(snapshotId).addPath(".").call();
            git.clean().setCleanDirectories(true).call(); // drop files created after the target
        } catch (IOException | GitAPIException e) {
            throw new IOException("Could not restore snapshot " + snapshotId, e);
        }
        // The draft was built from the rolled-back code and no longer describes the workspace.
        //noinspection ResultOfMethodCallIgnored
        new File(store.giftDir(giftId), CraftStore.DRAFT_POINTER).delete();

        CraftStore.SnapshotInfo snapshot = createSnapshot(giftId, "Rollback to " + snapshotId, targetBuildId);
        if (targetBuildId != null) {
            JSONObject pointer = new JSONObject();
            pointer.put("buildId", targetBuildId);
            StoreIo.atomicWriteString(new File(store.giftDir(giftId), CraftStore.RELEASE_POINTER), pointer.toString());
        }
        CraftStore.GiftInfo gift = store.registry.updateGiftRelease(giftId, snapshot.id);
        return new CraftStore.RollbackResult(gift, snapshot);
    }

    File buildsDir(String giftId) {
        return new File(store.giftDir(giftId), CraftStore.BUILDS_DIR);
    }

    private static void checkSegment(String value, String what) {
        if (value == null || !value.matches(CraftStore.SAFE_SEGMENT_PATTERN)) {
            throw new IllegalArgumentException("Invalid " + what + ": " + value);
        }
    }
}
