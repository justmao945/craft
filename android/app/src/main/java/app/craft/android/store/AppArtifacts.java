package app.craft.android.store;

import app.craft.android.core.StoreIo;

import java.io.File;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;
import java.util.UUID;
import java.util.regex.Pattern;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Workspace snapshots (plain file copies), immutable builds, draft/release pointers, publish and rollback. */
final class AppArtifacts {
    private static final Pattern HEX_COLOR = Pattern.compile("#[0-9A-Fa-f]{6}");

    private final CraftStore store;

    AppArtifacts(CraftStore store) {
        this.store = store;
    }

    /**
     * Copies the current workspace into snapshots/&lt;id&gt;/files. buildId attaches a stored
     * build to this snapshot.
     */
    public CraftStore.SnapshotInfo createSnapshot(String appId, String message, String buildId) throws IOException, JSONException {
        store.registry.requireApp(appId);
        String snapshotMessage = message == null ? "" : message;
        String snapshotId = UUID.randomUUID().toString();
        long createdAt = System.currentTimeMillis();
        File filesDir = snapshotFilesDir(appId, snapshotId);
        try {
            if (!filesDir.isDirectory() && !filesDir.mkdirs()) {
                throw new IOException("Could not create snapshot directory");
            }
            JSONObject files = new JSONObject();
            StoreIo.collectFiles(store.workspaceFiles.workspaceDir(appId), "", files);
            Iterator<String> paths = files.keys();
            while (paths.hasNext()) {
                String path = paths.next();
                StoreIo.atomicWriteString(StoreIo.resolveWorkspaceFile(filesDir, path), files.getString(path));
            }
        } catch (IOException | JSONException | RuntimeException e) {
            StoreIo.deleteRecursively(new File(snapshotsDir(appId), snapshotId));
            throw e;
        }

        JSONObject meta = new JSONObject();
        meta.put("id", snapshotId);
        meta.put("message", snapshotMessage);
        meta.put("createdAt", createdAt);
        if (buildId != null) {
            meta.put("buildId", buildId);
        }
        StoreIo.atomicWriteString(metaFile(appId, snapshotId), meta.toString());
        return snapshotFromMeta(meta);
    }

    public List<CraftStore.SnapshotInfo> listSnapshots(String appId) throws IOException, JSONException {
        store.registry.requireApp(appId);
        // Every snapshot has a meta file, including installs/publishes that changed no sources.
        List<CraftStore.SnapshotInfo> out = new ArrayList<>();
        File[] entries = snapshotsDir(appId).listFiles();
        if (entries != null) {
            for (File entry : entries) {
                File meta = new File(entry, CraftStore.META_FILE);
                // Only complete snapshots carrying a source copy are listed.
                if (meta.isFile() && new File(entry, "files").isDirectory()) {
                    out.add(snapshotFromMeta(new JSONObject(StoreIo.readString(meta))));
                }
            }
        }
        out.sort((a, b) -> Long.compare(b.createdAt, a.createdAt));
        return out;
    }

    public JSONObject readSnapshotMeta(String appId, String snapshotId) throws IOException, JSONException {
        checkSegment(snapshotId, "snapshot id");
        File metaFile = metaFile(appId, snapshotId);
        if (!metaFile.isFile()) {
            throw new IllegalArgumentException("Unknown snapshot: " + snapshotId);
        }
        return new JSONObject(StoreIo.readString(metaFile));
    }

    private static CraftStore.SnapshotInfo snapshotFromMeta(JSONObject meta) {
        String buildId = meta.has("buildId") && !meta.isNull("buildId") ? meta.optString("buildId") : null;
        return new CraftStore.SnapshotInfo(meta.optString("id"), meta.optString("message"), meta.optLong("createdAt"), buildId);
    }

    private File snapshotsDir(String appId) {
        return new File(store.appDir(appId), CraftStore.SNAPSHOTS_DIR);
    }

    private File metaFile(String appId, String snapshotId) {
        return new File(new File(snapshotsDir(appId), snapshotId), CraftStore.META_FILE);
    }

    private File snapshotFilesDir(String appId, String snapshotId) {
        return new File(new File(snapshotsDir(appId), snapshotId), "files");
    }

    /**
     * Stores an immutable build under builds/<buildId>, including an optional icon.json. When
     * {@code draft} is true the draft pointer is updated. When {@code snapshotId} is given, the
     * build id is attached to that snapshot's metadata.
     */
    public String saveBuild(String appId, String snapshotId, String js, String css, boolean draft, String icon)
            throws IOException, JSONException {
        store.registry.requireApp(appId);
        String buildId = UUID.randomUUID().toString();
        File buildDir = new File(buildsDir(appId), buildId);
        if (!buildDir.exists() && !buildDir.mkdirs()) {
            throw new IOException("Could not create build directory");
        }
        StoreIo.atomicWriteString(new File(buildDir, CraftStore.BUILD_JS), js == null ? "" : js);
        StoreIo.atomicWriteString(new File(buildDir, CraftStore.BUILD_CSS), css == null ? "" : css);
        if (icon != null && !icon.trim().isEmpty()) {
            StoreIo.atomicWriteString(new File(buildDir, CraftStore.BUILD_ICON), icon);
        }

        if (draft) {
            JSONObject pointer = new JSONObject();
            pointer.put("buildId", buildId);
            StoreIo.atomicWriteString(new File(store.appDir(appId), CraftStore.DRAFT_POINTER), pointer.toString());
        }
        if (snapshotId != null && !snapshotId.isEmpty()) {
            JSONObject meta = readSnapshotMeta(appId, snapshotId);
            meta.put("buildId", buildId);
            StoreIo.atomicWriteString(metaFile(appId, snapshotId), meta.toString());
        }
        return buildId;
    }

    CraftStore.Build getBuild(String appId, String buildId) throws IOException {
        store.registry.requireApp(appId);
        checkSegment(buildId, "build id");
        File buildDir = new File(buildsDir(appId), buildId);
        if (!buildDir.isDirectory()) {
            throw new IllegalArgumentException("Unknown build: " + buildId);
        }
        File jsFile = new File(buildDir, CraftStore.BUILD_JS);
        File cssFile = new File(buildDir, CraftStore.BUILD_CSS);
        if (!jsFile.isFile() || !cssFile.isFile()) {
            throw new IllegalArgumentException("CraftStore.Build is incomplete: " + buildId);
        }
        return new CraftStore.Build(buildId, StoreIo.readString(jsFile), StoreIo.readString(cssFile),
                readBuildIcon(buildDir));
    }

    /** Resolves a build id's icon.json, failing closed to null on any bad data. */
    JSONObject iconForBuild(String appId, String buildId) {
        if (buildId == null || !buildId.matches(CraftStore.SAFE_SEGMENT_PATTERN)) return null;
        return readBuildIcon(new File(buildsDir(appId), buildId));
    }

    /** The requested environment's build icon; system Apps and missing/bad icons yield null. */
    JSONObject getBuildIconFor(String appId, String environment) throws IOException {
        return getBuildIconForVersion(appId, environment, null);
    }

    /** The selected build's icon, or the environment pointer's icon when buildId is null. */
    JSONObject getBuildIconForVersion(String appId, String environment, String buildId) throws IOException {
        CraftStore.AppInfo app = store.registry.requireApp(appId);
        if (app.system) return null;
        String env = environment == null ? "" : environment;
        if (!"draft".equals(env) && !"release".equals(env)) {
            throw new IllegalArgumentException("Unknown environment: " + env);
        }
        if (buildId != null && !buildId.isEmpty()) {
            if (!buildId.matches(CraftStore.SAFE_SEGMENT_PATTERN)) {
                throw new IllegalArgumentException("Invalid build id: " + buildId);
            }
            return iconForBuild(appId, buildId);
        }
        return iconForBuild(appId, pointerBuildId(appId, env));
    }

    private static JSONObject readBuildIcon(File buildDir) {
        File iconFile = new File(buildDir, CraftStore.BUILD_ICON);
        if (!iconFile.isFile()) return null;
        try {
            JSONObject icon = new JSONObject(StoreIo.readString(iconFile));
            Object svg = icon.opt("svg");
            if (!(svg instanceof String) || ((String) svg).trim().isEmpty()) return null;
            if (!isColor(icon.opt("background"), false)) return null;
            Object viewBoxValue = icon.opt("viewBox");
            if (!(viewBoxValue instanceof JSONArray)) return null;
            JSONArray viewBox = (JSONArray) viewBoxValue;
            if (viewBox.length() != 4) return null;
            Double[] box = new Double[4];
            for (int i = 0; i < 4; i++) {
                box[i] = finiteNumber(viewBox.opt(i));
                if (box[i] == null) return null;
            }
            if (box[2] <= 0d || box[3] <= 0d) return null;
            Object pathsValue = icon.opt("paths");
            if (!(pathsValue instanceof JSONArray)) return null;
            JSONArray paths = (JSONArray) pathsValue;
            if (paths.length() == 0) return null;
            for (int i = 0; i < paths.length(); i++) {
                if (!validIconPath(paths.optJSONObject(i))) return null;
            }
            return icon;
        } catch (IOException | JSONException | RuntimeException e) {
            return null;
        }
    }

    private static boolean validIconPath(JSONObject path) {
        if (path == null) return false;
        Object data = path.opt("data");
        if (!(data instanceof String) || ((String) data).trim().isEmpty()) return false;
        if (path.has("fill") && !isColor(path.opt("fill"), true)) return false;
        if (path.has("stroke") && !isColor(path.opt("stroke"), true)) return false;
        if (path.has("strokeWidth")) {
            Double strokeWidth = finiteNumber(path.opt("strokeWidth"));
            if (strokeWidth == null || strokeWidth < 0d) return false;
        }
        if (path.has("lineCap") && !isOneOf(path.opt("lineCap"), "butt", "round", "square")) return false;
        if (path.has("lineJoin") && !isOneOf(path.opt("lineJoin"), "miter", "round", "bevel")) return false;
        if (path.has("fillRule") && !isOneOf(path.opt("fillRule"), "nonzero", "evenodd")) return false;
        return validOpacity(path, "opacity") && validOpacity(path, "fillOpacity") && validOpacity(path, "strokeOpacity");
    }

    private static boolean validOpacity(JSONObject path, String key) {
        if (!path.has(key)) return true;
        Double value = finiteNumber(path.opt(key));
        return value != null && value >= 0d && value <= 1d;
    }

    private static boolean isOneOf(Object value, String... allowed) {
        if (!(value instanceof String)) return false;
        for (String candidate : allowed) {
            if (candidate.equals(value)) return true;
        }
        return false;
    }

    private static boolean isColor(Object value, boolean allowNone) {
        if (!(value instanceof String)) return false;
        String text = (String) value;
        if (allowNone && "none".equals(text)) return true;
        return HEX_COLOR.matcher(text).matches();
    }

    private static Double finiteNumber(Object value) {
        if (!(value instanceof Number)) return null;
        double number = ((Number) value).doubleValue();
        if (Double.isNaN(number) || Double.isInfinite(number)) return null;
        return number;
    }

    /** True when the named immutable build directory has both bundle files. */
    boolean hasBuildId(String appId, String buildId) throws IOException {
        store.registry.requireApp(appId);
        if (buildId == null || !buildId.matches(CraftStore.SAFE_SEGMENT_PATTERN)) return false;
        File buildDir = new File(buildsDir(appId), buildId);
        return new File(buildDir, CraftStore.BUILD_JS).isFile() && new File(buildDir, CraftStore.BUILD_CSS).isFile();
    }

    /** True when the environment pointer resolves to a build directory with both bundle files. */
    boolean hasBuild(String appId, String environment) throws IOException, JSONException {
        store.registry.requireApp(appId);
        String env = environment == null ? "" : environment;
        if (!"draft".equals(env) && !"release".equals(env)) {
            throw new IllegalArgumentException("Unknown environment: " + env);
        }
        String buildId = pointerBuildId(appId, env);
        if (buildId == null || !buildId.matches(CraftStore.SAFE_SEGMENT_PATTERN)) return false;
        File buildDir = new File(buildsDir(appId), buildId);
        return new File(buildDir, CraftStore.BUILD_JS).isFile() && new File(buildDir, CraftStore.BUILD_CSS).isFile();
    }

    public CraftStore.Build getBuildFor(String appId, String environment) throws IOException, JSONException {
        return getBuildForVersion(appId, environment, null);
    }

    /** The named immutable build, or the environment pointer's build when buildId is null. */
    public CraftStore.Build getBuildForVersion(String appId, String environment, String buildId) throws IOException, JSONException {
        store.registry.requireApp(appId);
        String env = environment == null ? "" : environment;
        if (!"draft".equals(env) && !"release".equals(env)) {
            throw new IllegalArgumentException("Unknown environment: " + env);
        }
        if (buildId != null && !buildId.isEmpty()) {
            return getBuild(appId, buildId);
        }
        String pointedBuildId = pointerBuildId(appId, env);
        if (pointedBuildId == null) {
            if ("draft".equals(env)) {
                throw new IllegalStateException("No draft build available for app " + appId
                        + ". Save a build with draft:true first.");
            }
            throw new IllegalStateException("No release build available for app " + appId
                    + ". Publish a snapshot first.");
        }
        return getBuild(appId, pointedBuildId);
    }

    String pointerBuildId(String appId, String environment) throws IOException {
        File pointer = new File(store.appDir(appId), "draft".equals(environment) ? CraftStore.DRAFT_POINTER : CraftStore.RELEASE_POINTER);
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

    public CraftStore.AppInfo publish(String appId, String snapshotId) throws IOException, JSONException {
        store.registry.requireApp(appId);
        JSONObject meta = readSnapshotMeta(appId, snapshotId);
        String buildId = meta.has("buildId") && !meta.isNull("buildId") ? meta.optString("buildId") : null;
        if (buildId == null || buildId.isEmpty()) {
            throw new IllegalStateException("Snapshot " + snapshotId
                    + " has no stored build. Save a build with this snapshotId before publishing.");
        }
        getBuild(appId, buildId);
        JSONObject pointer = new JSONObject();
        pointer.put("buildId", buildId);
        StoreIo.atomicWriteString(new File(store.appDir(appId), CraftStore.RELEASE_POINTER), pointer.toString());
        // Publishing promotes the tested draft: workspace, draft and release now describe the
        // same code, so the draft pointer follows and "unpublished changes" clears. The next
        // draft build moves it again.
        StoreIo.atomicWriteString(new File(store.appDir(appId), CraftStore.DRAFT_POINTER), pointer.toString());
        return store.registry.updateAppRelease(appId, snapshotId);
    }

    /**
     * Restores the target snapshot's files into the workspace without exposing a half-copied
     * directory, deletes the stale draft pointer, and records a new rollback snapshot. A snapshot
     * whose attached build was removed restores sources only and leaves the release untouched; a
     * source-only checkpoint likewise never changes the release.
     */
    public CraftStore.RollbackResult rollback(String appId, String snapshotId) throws IOException, JSONException {
        store.registry.requireApp(appId);
        JSONObject targetMeta = readSnapshotMeta(appId, snapshotId);
        String targetBuildId = targetMeta.has("buildId") && !targetMeta.isNull("buildId")
                ? targetMeta.optString("buildId")
                : null;
        if (targetBuildId != null && targetBuildId.isEmpty()) targetBuildId = null;
        File storedFiles = snapshotFilesDir(appId, snapshotId);
        if (!storedFiles.isDirectory()) {
            throw new IOException("Snapshot " + snapshotId + " has no stored source files");
        }
        if (targetBuildId != null) {
            try {
                getBuild(appId, targetBuildId);
            } catch (IllegalArgumentException missing) {
                // Uninstall removes a release build while old snapshots still name it; rebuild instead.
                targetBuildId = null;
            }
        }

        File workspace = store.workspaceFiles.workspaceDir(appId);
        replaceWorkspace(storedFiles, workspace);
        // The draft was built from the rolled-back code and no longer describes the workspace.
        //noinspection ResultOfMethodCallIgnored
        new File(store.appDir(appId), CraftStore.DRAFT_POINTER).delete();

        CraftStore.SnapshotInfo snapshot = createSnapshot(appId, "Rollback to " + snapshotId, targetBuildId);
        if (targetBuildId != null) {
            JSONObject pointer = new JSONObject();
            pointer.put("buildId", targetBuildId);
            StoreIo.atomicWriteString(new File(store.appDir(appId), CraftStore.RELEASE_POINTER), pointer.toString());
            CraftStore.AppInfo app = store.registry.updateAppRelease(appId, snapshot.id);
            return new CraftStore.RollbackResult(app, snapshot);
        }
        return new CraftStore.RollbackResult(store.registry.requireApp(appId), snapshot);
    }

    /** Replaces the workspace with the snapshot files after a complete staged copy, keeping the old
     *  directory as a backup until the staged directory is in place. */
    private static void replaceWorkspace(File source, File target) throws IOException {
        File parent = target.getParentFile();
        if (parent == null) throw new IOException("Workspace has no parent directory: " + target);
        File staged = new File(parent, target.getName() + ".restore-" + UUID.randomUUID());
        File backup = new File(parent, target.getName() + ".old-" + UUID.randomUUID());
        try {
            StoreIo.copyTree(source, staged);
            boolean movedOld = false;
            if (target.exists()) {
                if (!target.renameTo(backup)) throw new IOException("Could not replace workspace: " + target);
                movedOld = true;
            }
            if (!staged.renameTo(target)) {
                if (movedOld) //noinspection ResultOfMethodCallIgnored
                    backup.renameTo(target);
                throw new IOException("Could not move restored workspace into place");
            }
            if (movedOld) StoreIo.deleteRecursively(backup);
        } finally {
            if (staged.exists()) StoreIo.deleteRecursively(staged);
        }
    }

    File buildsDir(String appId) {
        return new File(store.appDir(appId), CraftStore.BUILDS_DIR);
    }

    private static void checkSegment(String value, String what) {
        if (value == null || !value.matches(CraftStore.SAFE_SEGMENT_PATTERN)) {
            throw new IllegalArgumentException("Invalid " + what + ": " + value);
        }
    }
}
