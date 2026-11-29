package app.craft.android;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Environment;

import androidx.core.content.ContextCompat;

import org.eclipse.jgit.api.Git;
import org.eclipse.jgit.api.errors.GitAPIException;
import org.eclipse.jgit.api.errors.NoHeadException;
import org.eclipse.jgit.lib.PersonIdent;
import org.eclipse.jgit.revwalk.RevCommit;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.security.GeneralSecurityException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

/**
 * File-backed storage for Craft gifts, all under the public Documents directory:
 *
 *   Documents/Craft/gifts.json                       gift registry ({ id, name, squareId?, createdAt, publishedAt?, releaseSnapshotId?, updatedAt })
 *   Documents/Craft/<giftId>/workspace/**             live workspace source files (git repo)
 *   Documents/Craft/<giftId>/snapshots/<id>/meta.json { id, message, createdAt, buildId? }
 *   Documents/Craft/<giftId>/builds/<id>/{app.js,app.css}  immutable builds
 *   Documents/Craft/<giftId>/draft.json               { buildId }
 *   Documents/Craft/<giftId>/release.json             { buildId }
 *   Documents/Craft/<giftId>/conversation.json        single Gift-scoped conversation history
 *   Documents/Craft/<giftId>/context.jsonl            full model transcript (JSONL, lossless)
 *   Documents/Craft/<giftId>/context-archive-<ts>.jsonl  pre-compaction raw transcripts
 *   Documents/Craft/.general/workspace/**             persistent general drafts and files
 *   Documents/Craft/.general/conversation.json        general conversation history
 *   Documents/Craft/.general/context.jsonl            general full model transcript
 *   Documents/Craft/session.json                     UI session: { conversation, drafts, opened, pinned }
 *   Documents/Craft/agent-config.json                { apiKey(encrypted), baseUrl, model, reasoningEffort }
 *
 * Layers: a Square bundle is an installable package; release.json + builds/<id> are the installed
 * Gift; workspace/, snapshots/, conversation and context are the development project. Uninstalling
 * removes only the release, deleting the project leaves an installed Gift runnable.
 * Shared files survive uninstall and are never deleted by Craft except for an explicit Gift deletion.
 * Legacy <filesDir>/craft data is copied without overwriting existing shared files after authorization.
 */
public class CraftStore {

    public static final String DEFAULT_AGENT_BASE_URL = "https://api.deepseek.com/chat/completions";
    public static final String DEFAULT_AGENT_MODEL = "deepseek-flash";

    private static final String REGISTRY_FILE = "gifts.json";
    private static final String WORKSPACE_DIR = "workspace";
    /** Persistent general conversation; deliberately outside the Gift registry and id namespace. */
    private static final String GENERAL_DIR = ".general";
    /** Git internals inside the workspace; never exposed through file traversal. */
    private static final String GIT_DIR = ".git";
    private static final String SNAPSHOTS_DIR = "snapshots";
    private static final String BUILDS_DIR = "builds";
    private static final String DRAFT_POINTER = "draft.json";
    private static final String RELEASE_POINTER = "release.json";
    private static final String AGENT_CONFIG_FILE = "agent-config.json";
    private static final String CONVERSATION_FILE = "conversation.json";
    private static final String CONTEXT_FILE = "context.jsonl";
    private static final String SESSION_FILE = "session.json";
    private static final String ARCHIVE_FILE_PATTERN = "context-archive-\\d+\\.jsonl";
    private static final String META_FILE = "meta.json";
    private static final String BUILD_JS = "app.js";
    private static final String BUILD_CSS = "app.css";

    /** Gift ids are generated slugs; anything else is rejected. */
    private static final String GIFT_ID_PATTERN = "[a-z0-9]+(-[a-z0-9]+)*";
    /** File/dir segments we ever store under a gift dir (uuids, generated file names). */
    private static final String SAFE_SEGMENT_PATTERN = "[A-Za-z0-9][A-Za-z0-9._-]*";

    public static class GiftInfo {
        public final String id;
        public final String name;
        public final String releaseSnapshotId; // nullable
        public final long createdAt;
        /** When the current release was published; 0 while the Gift is in development. */
        public final long publishedAt;
        public final long updatedAt;
        public final String squareId; // nullable: Square work this Gift was installed from
        public final boolean hasDraft; // a draft build other than the release exists
        /** A development workspace exists; independent of whether a release is installed. */
        public final boolean hasWorkspace;

        GiftInfo(String id, String name, String releaseSnapshotId, long createdAt, long publishedAt, long updatedAt,
                String squareId, boolean hasDraft, boolean hasWorkspace) {
            this.id = id;
            this.name = name;
            this.releaseSnapshotId = releaseSnapshotId;
            this.createdAt = createdAt;
            this.publishedAt = publishedAt;
            this.updatedAt = updatedAt;
            this.squareId = squareId;
            this.hasDraft = hasDraft;
            this.hasWorkspace = hasWorkspace;
        }
    }

    public static class SnapshotInfo {
        public final String id;
        public final String message;
        public final long createdAt;
        public final String buildId; // nullable

        SnapshotInfo(String id, String message, long createdAt, String buildId) {
            this.id = id;
            this.message = message;
            this.createdAt = createdAt;
            this.buildId = buildId;
        }
    }

    public static class Build {
        public final String buildId;
        public final String js;
        public final String css;

        Build(String buildId, String js, String css) {
            this.buildId = buildId;
            this.js = js;
            this.css = css;
        }
    }

    public static class RollbackResult {
        public final GiftInfo gift;
        public final SnapshotInfo snapshot;

        RollbackResult(GiftInfo gift, SnapshotInfo snapshot) {
            this.gift = gift;
            this.snapshot = snapshot;
        }
    }

    private final File rootDir;

    public CraftStore(Context context) {
        rootDir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS), "Craft");
        if (hasStorageAccess(context) && !rootDir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            rootDir.mkdirs();
        }
    }

    public static boolean hasStorageAccess(Context context) {
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.R) {
            return Environment.isExternalStorageManager();
        }
        return ContextCompat.checkSelfPermission(context, Manifest.permission.WRITE_EXTERNAL_STORAGE)
                == PackageManager.PERMISSION_GRANTED;
    }

    public String rootPath() {
        return rootDir.getAbsolutePath();
    }

    /** One-way, non-destructive upgrade from app-private storage; safe to retry after an interrupted copy. */
    public synchronized void migrateLegacyData(Context context) throws IOException {
        File legacyRoot = new File(context.getFilesDir(), "craft");
        if (!legacyRoot.isDirectory()) return;
        if (!rootDir.exists() && !rootDir.mkdirs()) {
            throw new IOException("Could not create shared storage directory: " + rootDir);
        }
        copyMissing(legacyRoot, rootDir);
    }

    // ------------------------------------------------------------------ gifts

    public synchronized List<GiftInfo> listGifts() throws IOException {
        JSONObject registry = readRegistry();
        JSONArray gifts = registry.optJSONArray("gifts");
        List<GiftInfo> out = new ArrayList<>();
        if (gifts == null) {
            return out;
        }
        boolean dated = false;
        for (int i = 0; i < gifts.length(); i++) {
            JSONObject entry = gifts.optJSONObject(i);
            if (entry != null) {
                dated |= fillDates(entry);
                out.add(giftFromEntry(entry));
            }
        }
        if (dated) {
            atomicWriteString(registryFile(), registry.toString());
        }
        return out;
    }

    /** Returns the registered gift, or throws with a clear message. */
    public synchronized GiftInfo requireGift(String giftId) throws IOException {
        if (giftId == null || !giftId.matches(GIFT_ID_PATTERN)) {
            throw new IllegalArgumentException("Invalid gift id: " + (giftId == null ? "(null)" : giftId));
        }
        JSONArray gifts = readRegistry().optJSONArray("gifts");
        if (gifts != null) {
            for (int i = 0; i < gifts.length(); i++) {
                JSONObject entry = gifts.optJSONObject(i);
                if (entry != null && giftId.equals(entry.optString("id"))) {
                    return giftFromEntry(entry);
                }
            }
        }
        throw new IllegalArgumentException("Unknown gift: " + giftId);
    }

    public synchronized GiftInfo createGift(String name, String squareId) throws IOException {
        if (name == null || name.trim().isEmpty()) {
            throw new IllegalArgumentException("Gift name is required");
        }
        String trimmed = name.trim();
        JSONObject registry = readRegistry();
        JSONArray gifts = registry.optJSONArray("gifts");
        if (gifts == null) {
            gifts = new JSONArray();
        }
        String slug = slugify(trimmed);
        String giftId;
        do {
            giftId = slug + "-" + UUID.randomUUID().toString().substring(0, 8);
        } while (containsGift(gifts, giftId));

        JSONObject entry = new JSONObject();
        try {
            entry.put("id", giftId);
            entry.put("name", trimmed);
            if (squareId != null && !squareId.isEmpty()) {
                entry.put("squareId", squareId);
            }
            long now = System.currentTimeMillis();
            entry.put("createdAt", now);
            entry.put("updatedAt", now);
            gifts.put(entry);
            registry.put("gifts", gifts);
        } catch (JSONException e) {
            throw new IOException("Could not build gift registry entry", e);
        }
        atomicWriteString(registryFile(), registry.toString());

        File giftDir = giftDir(giftId);
        File workspace = new File(giftDir, WORKSPACE_DIR);
        //noinspection ResultOfMethodCallIgnored
        workspace.mkdirs();
        try (Git git = Git.init().setDirectory(workspace).call()) {
            // repository initialized; the first commit happens on the first snapshot
        } catch (GitAPIException e) {
            throw new IOException("Could not initialize gift workspace repository", e);
        }
        //noinspection ResultOfMethodCallIgnored
        new File(giftDir, SNAPSHOTS_DIR).mkdirs();
        //noinspection ResultOfMethodCallIgnored
        new File(giftDir, BUILDS_DIR).mkdirs();
        return giftFromEntry(entry);
    }

    /**
     * Creates a Gift from a Square work: the source files, a release build and the published
     * first snapshot. Nothing is left behind when a step fails.
     */
    public GiftInfo installSquareWork(String squareId, String name, JSONObject files, String js, String css, String message)
            throws IOException, JSONException {
        GiftInfo gift = createGift(name, squareId);
        try {
            File workspace = workspaceDir(gift.id);
            Iterator<String> paths = files.keys();
            while (paths.hasNext()) {
                String path = paths.next();
                writeFileIn(workspace, path, files.getString(path));
            }
            String buildId = saveBuild(gift.id, null, js, css, false);
            SnapshotInfo snapshot = createSnapshot(gift.id, message, buildId);
            return publish(gift.id, snapshot.id);
        } catch (IOException | JSONException | RuntimeException e) {
            try {
                deleteGift(gift.id);
            } catch (IOException cleanup) {
                e.addSuppressed(cleanup);
            }
            throw e;
        }
    }

    /** Sets releaseSnapshotId (or clears it when null), dates the release and refreshes updatedAt. */
    private synchronized GiftInfo updateGiftRelease(String giftId, String snapshotId) throws IOException {
        JSONObject registry = readRegistry();
        JSONArray gifts = registry.optJSONArray("gifts");
        if (gifts != null) {
            for (int i = 0; i < gifts.length(); i++) {
                JSONObject entry = gifts.optJSONObject(i);
                if (entry != null && giftId.equals(entry.optString("id"))) {
                    try {
                        if (snapshotId != null) {
                            entry.put("releaseSnapshotId", snapshotId);
                            entry.put("publishedAt", System.currentTimeMillis());
                        } else {
                            entry.remove("releaseSnapshotId");
                            entry.remove("publishedAt");
                        }
                        entry.put("updatedAt", System.currentTimeMillis());
                    } catch (JSONException e) {
                        throw new IOException("Could not update gift entry", e);
                    }
                    atomicWriteString(registryFile(), registry.toString());
                    return giftFromEntry(entry);
                }
            }
        }
        throw new IllegalArgumentException("Unknown gift: " + giftId);
    }

    private GiftInfo giftFromEntry(JSONObject entry) throws IOException {
        String releaseSnapshotId = entry.has("releaseSnapshotId") && !entry.isNull("releaseSnapshotId")
                ? entry.optString("releaseSnapshotId")
                : null;
        String squareId = entry.optString("squareId", "");
        String id = entry.optString("id");
        String draftBuild = pointerBuildId(id, "draft");
        boolean hasDraft = draftBuild != null && !draftBuild.equals(pointerBuildId(id, "release"));
        return new GiftInfo(id, entry.optString("name"), releaseSnapshotId, entry.optLong("createdAt"),
                entry.optLong("publishedAt"), entry.optLong("updatedAt"), squareId.isEmpty() ? null : squareId, hasDraft,
                workspaceDir(id).isDirectory());
    }

    /**
     * Entries saved before the registry kept dates get them once, and the registry is written back.
     * A published Gift was created no later than its first snapshot and released at the snapshot the
     * release points at; one in development keeps the creation time in updatedAt, which nothing
     * changes before the first release.
     */
    private boolean fillDates(JSONObject entry) throws IOException {
        boolean filled = false;
        try {
            String id = entry.optString("id");
            if (!entry.has("createdAt")) {
                long createdAt = entry.optLong("updatedAt");
                try {
                    List<SnapshotInfo> snapshots = listSnapshots(id);
                    if (!snapshots.isEmpty()) {
                        createdAt = snapshots.get(snapshots.size() - 1).createdAt;
                    }
                } catch (JSONException e) {
                    throw new IOException("Could not date gift " + id, e);
                }
                entry.put("createdAt", createdAt);
                filled = true;
            }
            boolean published = entry.has("releaseSnapshotId") && !entry.isNull("releaseSnapshotId");
            if (published && !entry.has("publishedAt")) {
                long publishedAt = 0;
                try {
                    publishedAt = readSnapshotMeta(id, entry.optString("releaseSnapshotId")).optLong("createdAt");
                } catch (IllegalArgumentException | IOException e) {
                    // a release pointer without its snapshot file: the last change is the closest date
                }
                entry.put("publishedAt", publishedAt > 0 ? publishedAt : entry.optLong("updatedAt"));
                filled = true;
            }
        } catch (JSONException e) {
            throw new IOException("Could not date gift entry", e);
        }
        return filled;
    }

    private static boolean containsGift(JSONArray gifts, String giftId) {
        for (int i = 0; i < gifts.length(); i++) {
            JSONObject entry = gifts.optJSONObject(i);
            if (entry != null && giftId.equals(entry.optString("id"))) {
                return true;
            }
        }
        return false;
    }

    private static String slugify(String name) {
        String slug = name.toLowerCase(Locale.US).replaceAll("[^a-z0-9]+", "-").replaceAll("^-+|-+$", "");
        if (slug.isEmpty()) {
            slug = "app";
        }
        if (slug.length() > 40) {
            slug = slug.substring(0, 40).replaceAll("-+$", "");
        }
        return slug;
    }

    private synchronized JSONObject readRegistry() throws IOException {
        File file = registryFile();
        if (!file.isFile()) {
            return new JSONObject();
        }
        try {
            return new JSONObject(readString(file));
        } catch (JSONException e) {
            throw new IOException("Corrupted gift registry: " + REGISTRY_FILE, e);
        }
    }

    private File registryFile() {
        return new File(rootDir, REGISTRY_FILE);
    }

    // ------------------------------------------------------------ workspace

    /** All workspace files as {relativePath -> content}. Includes app.json if present. */
    public JSONObject workspaceFiles(String giftId) throws IOException, JSONException {
        requireGift(giftId);
        JSONObject files = new JSONObject();
        File workspace = workspaceDir(giftId);
        collectFiles(workspace, "", files);
        return files;
    }

    /** Sorted relative workspace paths. */
    public List<String> listWorkspaceFiles(String giftId) throws IOException {
        requireGift(giftId);
        return listFilesIn(workspaceDir(giftId));
    }

    public String readFile(String giftId, String path) throws IOException {
        requireGift(giftId);
        return readFileIn(workspaceDir(giftId), path);
    }

    /** Atomic write (temp file + rename) of a single workspace file. Path traversal is rejected. */
    public void writeFile(String giftId, String path, String content) throws IOException {
        requireGift(giftId);
        writeFileIn(workspaceDir(giftId), path, content);
    }

    public List<String> listGeneralFiles() throws IOException {
        return listFilesIn(generalWorkspaceDir());
    }

    public String readGeneralFile(String path) throws IOException {
        return readFileIn(generalWorkspaceDir(), path);
    }

    public void writeGeneralFile(String path, String content) throws IOException {
        writeFileIn(generalWorkspaceDir(), path, content);
    }

    private List<String> listFilesIn(File workspace) {
        List<String> out = new ArrayList<>();
        collectPaths(workspace, "", out);
        String[] arr = out.toArray(new String[0]);
        Arrays.sort(arr);
        return Arrays.asList(arr);
    }

    private String readFileIn(File workspace, String path) throws IOException {
        File file = resolveWorkspaceFile(workspace, path);
        if (!file.isFile()) {
            throw new IOException("File not found: " + path);
        }
        return readString(file);
    }

    private void writeFileIn(File workspace, String path, String content) throws IOException {
        atomicWriteString(resolveWorkspaceFile(workspace, path), content == null ? "" : content);
    }

    private File workspaceDir(String giftId) {
        return new File(giftDir(giftId), WORKSPACE_DIR);
    }

    private File generalDir() {
        return new File(rootDir, GENERAL_DIR);
    }

    private File generalWorkspaceDir() {
        return new File(generalDir(), WORKSPACE_DIR);
    }

    /** Opens the git repository embedded in the gift's workspace, initializing it on first use. */
    private Git openWorkspaceGit(String giftId) throws IOException {
        File workspace = workspaceDir(giftId);
        try {
            if (!new File(workspace, GIT_DIR).isDirectory()) {
                // legacy gift created before git versioning: upgrade in place
                return Git.init().setDirectory(workspace).call();
            }
            return Git.open(workspace);
        } catch (GitAPIException | IOException e) {
            throw new IOException("Could not open gift workspace repository: " + giftId, e);
        }
    }

    // ---------------------------------------------------------- conversation

    /** One conversation per gift; stored outside the workspace so it never ships with gift source. */
    public synchronized String readConversation(String giftId) throws IOException {
        requireGift(giftId);
        return readConversationIn(giftDir(giftId));
    }

    public synchronized void writeConversation(String giftId, String json) throws IOException, JSONException {
        requireGift(giftId);
        writeConversationIn(giftDir(giftId), json);
    }

    public synchronized String readGeneralConversation() throws IOException {
        return readConversationIn(generalDir());
    }

    public synchronized void writeGeneralConversation(String json) throws IOException, JSONException {
        writeConversationIn(generalDir(), json);
    }

    private String readConversationIn(File dir) throws IOException {
        File file = new File(dir, CONVERSATION_FILE);
        return file.isFile() ? readString(file) : "[]";
    }

    private void writeConversationIn(File dir, String json) throws IOException, JSONException {
        new JSONArray(json); // reject malformed payloads before they corrupt the saved history
        atomicWriteString(new File(dir, CONVERSATION_FILE), json);
    }

    /** Lossless model transcript; unlike conversation.json this keeps tool calls and reasoning. */
    public synchronized String readModelContext(String giftId) throws IOException {
        requireGift(giftId);
        return readModelContextIn(giftDir(giftId));
    }

    public synchronized void writeModelContext(String giftId, String jsonl) throws IOException {
        requireGift(giftId);
        writeModelContextIn(giftDir(giftId), jsonl);
    }

    public synchronized String readGeneralModelContext() throws IOException {
        return readModelContextIn(generalDir());
    }

    public synchronized void writeGeneralModelContext(String jsonl) throws IOException {
        writeModelContextIn(generalDir(), jsonl);
    }

    private String readModelContextIn(File dir) throws IOException {
        File file = new File(dir, CONTEXT_FILE);
        return file.isFile() ? readString(file) : "";
    }

    private void writeModelContextIn(File dir, String jsonl) throws IOException {
        atomicWriteString(new File(dir, CONTEXT_FILE), jsonl == null ? "" : jsonl);
    }

    /** Each compaction archives the dropped raw messages as a NEW timestamped file. */
    public synchronized String archiveModelContext(String giftId, String jsonl) throws IOException {
        requireGift(giftId);
        return archiveModelContextIn(giftDir(giftId), jsonl);
    }

    public synchronized String archiveGeneralModelContext(String jsonl) throws IOException {
        return archiveModelContextIn(generalDir(), jsonl);
    }

    private String archiveModelContextIn(File dir, String jsonl) throws IOException {
        File file = new File(dir, "context-archive-" + System.currentTimeMillis() + ".jsonl");
        atomicWriteString(file, jsonl == null ? "" : jsonl);
        return file.getName();
    }

    public synchronized List<String> listContextArchives(String giftId) throws IOException {
        requireGift(giftId);
        return listContextArchivesIn(giftDir(giftId));
    }

    public synchronized List<String> listGeneralContextArchives() throws IOException {
        return listContextArchivesIn(generalDir());
    }

    private List<String> listContextArchivesIn(File dir) {
        List<String> out = new ArrayList<>();
        File[] kids = dir.listFiles();
        if (kids != null) {
            for (File kid : kids) {
                if (kid.isFile() && kid.getName().matches(ARCHIVE_FILE_PATTERN)) {
                    out.add(kid.getName());
                }
            }
        }
        out.sort(Comparator.naturalOrder());
        return out;
    }

    public synchronized String readContextArchive(String giftId, String name) throws IOException {
        requireGift(giftId);
        return readContextArchiveIn(giftDir(giftId), name);
    }

    public synchronized String readGeneralContextArchive(String name) throws IOException {
        return readContextArchiveIn(generalDir(), name);
    }

    private String readContextArchiveIn(File dir, String name) throws IOException {
        if (name == null || !name.matches(ARCHIVE_FILE_PATTERN)) {
            throw new IllegalArgumentException("Invalid archive file name");
        }
        File file = new File(dir, name);
        if (!file.isFile()) {
            throw new IOException("Archive not found: " + name);
        }
        return readString(file);
    }

    /** Removes the registry entry and every artifact of the project. */
    public synchronized void deleteGift(String giftId) throws IOException {
        requireGift(giftId);
        JSONObject registry = readRegistry();
        JSONArray gifts = registry.optJSONArray("gifts");
        JSONArray kept = new JSONArray();
        if (gifts != null) {
            for (int i = 0; i < gifts.length(); i++) {
                JSONObject entry = gifts.optJSONObject(i);
                if (entry != null && !giftId.equals(entry.optString("id"))) {
                    kept.put(entry);
                }
            }
        }
        try {
            registry.put("gifts", kept);
        } catch (JSONException e) {
            throw new IOException("Could not update gift registry", e);
        }
        atomicWriteString(registryFile(), registry.toString());
        deleteRecursively(giftDir(giftId));
    }

    /**
     * Uninstalls the release only: its pointer, build and registry dates. The development
     * workspace survives and can be republished; without one the Gift disappears entirely.
     * A build the draft pointer also references is kept.
     */
    public synchronized void uninstallGift(String giftId) throws IOException {
        requireGift(giftId);
        String releaseBuild = pointerBuildId(giftId, "release");
        String draftBuild = pointerBuildId(giftId, "draft");
        if (releaseBuild != null && !releaseBuild.equals(draftBuild)) {
            deleteRecursively(new File(buildsDir(giftId), releaseBuild));
        }
        //noinspection ResultOfMethodCallIgnored
        new File(giftDir(giftId), RELEASE_POINTER).delete();
        updateGiftRelease(giftId, null);
        if (!workspaceDir(giftId).isDirectory()) {
            deleteGift(giftId);
        }
    }

    /**
     * Deletes the development project only: sources, snapshots, the draft build, the conversation
     * and the model context. An installed release (pointer + build, resolved without snapshots)
     * keeps working; a Gift with no release left is removed entirely.
     */
    public synchronized void deleteWorkspace(String giftId) throws IOException {
        GiftInfo gift = requireGift(giftId);
        String draftBuild = pointerBuildId(giftId, "draft");
        String releaseBuild = pointerBuildId(giftId, "release");
        if (draftBuild != null && !draftBuild.equals(releaseBuild)) {
            deleteRecursively(new File(buildsDir(giftId), draftBuild));
        }
        File dir = giftDir(giftId);
        deleteRecursively(workspaceDir(giftId));
        deleteRecursively(new File(dir, SNAPSHOTS_DIR));
        //noinspection ResultOfMethodCallIgnored
        new File(dir, DRAFT_POINTER).delete();
        //noinspection ResultOfMethodCallIgnored
        new File(dir, CONVERSATION_FILE).delete();
        //noinspection ResultOfMethodCallIgnored
        new File(dir, CONTEXT_FILE).delete();
        File[] archives = dir.listFiles((file, name) -> name.matches(ARCHIVE_FILE_PATTERN));
        if (archives != null) {
            for (File archive : archives) {
                deleteRecursively(archive);
            }
        }
        if (gift.releaseSnapshotId == null) {
            deleteGift(giftId);
        }
    }

    /**
     * Recreates a Square Gift's deleted development workspace from the bundled sources, leaving
     * the installed release untouched. The restored sources become the first snapshot.
     */
    public synchronized GiftInfo restoreSquareWorkspace(String giftId, JSONObject files, String message)
            throws IOException, JSONException {
        GiftInfo gift = requireGift(giftId);
        if (gift.squareId == null) {
            throw new IllegalArgumentException("Only a Square Gift can restore its workspace: " + giftId);
        }
        if (workspaceDir(giftId).isDirectory()) {
            return gift;
        }
        File workspace = workspaceDir(giftId);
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
            writeFileIn(workspace, path, files.getString(path));
        }
        createSnapshot(giftId, message, null);
        return requireGift(giftId);
    }

    public synchronized String readSession() throws IOException {
        File file = new File(rootDir, SESSION_FILE);
        return file.isFile() ? readString(file) : "";
    }

    public synchronized void writeSession(String json) throws IOException, JSONException {
        new JSONObject(json);
        atomicWriteString(new File(rootDir, SESSION_FILE), json);
    }

    private File giftDir(String giftId) {
        return new File(rootDir, giftId);
    }

    private File resolveWorkspaceFile(File workspace, String relPath) throws IOException {
        if (relPath == null || relPath.trim().isEmpty()) {
            throw new IllegalArgumentException("Path must not be empty");
        }
        if (relPath.indexOf('\u0000') >= 0) {
            throw new IllegalArgumentException("Invalid path: " + relPath);
        }
        if (relPath.startsWith("/") || relPath.indexOf('\\') >= 0) {
            throw new IllegalArgumentException("Invalid path: " + relPath);
        }
        File target = new File(workspace, relPath);
        String canonical = target.getCanonicalPath();
        String base = workspace.getCanonicalPath() + File.separator;
        if (!canonical.equals(workspace.getCanonicalPath()) && !canonical.startsWith(base)) {
            throw new IllegalArgumentException("Path escapes the selected workspace: " + relPath);
        }
        return target;
    }

    private void collectFiles(File dir, String prefix, JSONObject files) throws IOException, JSONException {
        File[] kids = dir.listFiles();
        if (kids == null) {
            return;
        }
        Arrays.sort(kids, BY_NAME);
        for (File kid : kids) {
            if (GIT_DIR.equals(kid.getName())) {
                continue; // never expose git internals to agent tooling
            }
            String rel = prefix.isEmpty() ? kid.getName() : prefix + "/" + kid.getName();
            if (kid.isDirectory()) {
                collectFiles(kid, rel, files);
            } else if (kid.isFile()) {
                files.put(rel, readString(kid));
            }
        }
    }

    private void collectPaths(File dir, String prefix, List<String> out) {
        File[] kids = dir.listFiles();
        if (kids == null) {
            return;
        }
        Arrays.sort(kids, BY_NAME);
        for (File kid : kids) {
            if (GIT_DIR.equals(kid.getName())) {
                continue; // never expose git internals to agent tooling
            }
            String rel = prefix.isEmpty() ? kid.getName() : prefix + "/" + kid.getName();
            if (kid.isDirectory()) {
                collectPaths(kid, rel, out);
            } else if (kid.isFile()) {
                out.add(rel);
            }
        }
    }

    private static final Comparator<File> BY_NAME = new Comparator<File>() {
        @Override
        public int compare(File a, File b) {
            return a.getName().compareTo(b.getName());
        }
    };

    // ------------------------------------------------------------ snapshots

    /**
     * Commits the current workspace state as a snapshot. buildId attaches a stored build
     * to this snapshot.
     */
    public SnapshotInfo createSnapshot(String giftId, String message, String buildId) throws IOException, JSONException {
        requireGift(giftId);
        String commitMessage = message == null ? "" : message;
        String snapshotId;
        long createdAt;
        try (Git git = openWorkspaceGit(giftId)) {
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
        atomicWriteString(metaFile(giftId, snapshotId), meta.toString());
        return snapshotFromMeta(meta);
    }

    /** Snapshots (commits), newest first. */
    public List<SnapshotInfo> listSnapshots(String giftId) throws IOException, JSONException {
        requireGift(giftId);
        List<SnapshotInfo> out = new ArrayList<>();
        try (Git git = openWorkspaceGit(giftId)) {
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
        return new JSONObject(readString(metaFile));
    }

    private static SnapshotInfo snapshotFromMeta(JSONObject meta) {
        String buildId = meta.has("buildId") && !meta.isNull("buildId") ? meta.optString("buildId") : null;
        return new SnapshotInfo(meta.optString("id"), meta.optString("message"), meta.optLong("createdAt"), buildId);
    }

    /** Snapshot info from a commit; buildId comes from the snapshot's meta.json when present. */
    private SnapshotInfo snapshotFromCommit(String giftId, RevCommit commit) throws IOException, JSONException {
        String buildId = null;
        File meta = metaFile(giftId, commit.getName());
        if (meta.isFile()) {
            buildId = snapshotFromMeta(new JSONObject(readString(meta))).buildId;
        }
        return new SnapshotInfo(commit.getName(), commit.getFullMessage(), commit.getCommitTime() * 1000L, buildId);
    }

    private File snapshotsDir(String giftId) {
        return new File(giftDir(giftId), SNAPSHOTS_DIR);
    }

    private File metaFile(String giftId, String snapshotId) {
        return new File(new File(snapshotsDir(giftId), snapshotId), META_FILE);
    }

    // --------------------------------------------------------------- builds

    /**
     * Stores an immutable build under builds/<buildId>. When {@code draft} is true the draft
     * pointer is updated. When {@code snapshotId} is given, the build id is attached to that
     * snapshot's metadata.
     */
    public String saveBuild(String giftId, String snapshotId, String js, String css, boolean draft)
            throws IOException, JSONException {
        requireGift(giftId);
        String buildId = UUID.randomUUID().toString();
        File buildDir = new File(buildsDir(giftId), buildId);
        if (!buildDir.exists() && !buildDir.mkdirs()) {
            throw new IOException("Could not create build directory");
        }
        atomicWriteString(new File(buildDir, BUILD_JS), js == null ? "" : js);
        atomicWriteString(new File(buildDir, BUILD_CSS), css == null ? "" : css);

        if (draft) {
            JSONObject pointer = new JSONObject();
            pointer.put("buildId", buildId);
            atomicWriteString(new File(giftDir(giftId), DRAFT_POINTER), pointer.toString());
        }
        if (snapshotId != null && !snapshotId.isEmpty()) {
            JSONObject meta = readSnapshotMeta(giftId, snapshotId);
            meta.put("buildId", buildId);
            atomicWriteString(metaFile(giftId, snapshotId), meta.toString());
        }
        return buildId;
    }

    Build getBuild(String giftId, String buildId) throws IOException {
        requireGift(giftId);
        checkSegment(buildId, "build id");
        File buildDir = new File(buildsDir(giftId), buildId);
        if (!buildDir.isDirectory()) {
            throw new IllegalArgumentException("Unknown build: " + buildId);
        }
        File jsFile = new File(buildDir, BUILD_JS);
        File cssFile = new File(buildDir, BUILD_CSS);
        if (!jsFile.isFile() || !cssFile.isFile()) {
            throw new IllegalArgumentException("Build is incomplete: " + buildId);
        }
        return new Build(buildId, readString(jsFile), readString(cssFile));
    }

    /** draft/release build; rejects clearly when the pointer is missing. */
    public Build getBuildFor(String giftId, String environment) throws IOException, JSONException {
        requireGift(giftId);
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

    private String pointerBuildId(String giftId, String environment) throws IOException {
        File pointer = new File(giftDir(giftId), "draft".equals(environment) ? DRAFT_POINTER : RELEASE_POINTER);
        if (!pointer.isFile()) {
            return null;
        }
        try {
            JSONObject obj = new JSONObject(readString(pointer));
            String buildId = obj.optString("buildId", "");
            return buildId.isEmpty() ? null : buildId;
        } catch (JSONException e) {
            return null;
        }
    }

    /** Publishes a snapshot: requires a stored build, updates the release pointer. */
    public GiftInfo publish(String giftId, String snapshotId) throws IOException, JSONException {
        requireGift(giftId);
        JSONObject meta = readSnapshotMeta(giftId, snapshotId);
        String buildId = meta.has("buildId") && !meta.isNull("buildId") ? meta.optString("buildId") : null;
        if (buildId == null || buildId.isEmpty()) {
            throw new IllegalStateException("Snapshot " + snapshotId
                    + " has no stored build. Save a build with this snapshotId before publishing.");
        }
        JSONObject pointer = new JSONObject();
        pointer.put("buildId", buildId);
        atomicWriteString(new File(giftDir(giftId), RELEASE_POINTER), pointer.toString());
        // Publishing promotes the tested draft: workspace, draft and release now describe the
        // same code, so the draft pointer follows and "unpublished changes" clears. The next
        // draft build moves it again.
        atomicWriteString(new File(giftDir(giftId), DRAFT_POINTER), pointer.toString());
        return updateGiftRelease(giftId, snapshotId);
    }

    /**
     * Restores the target snapshot's files into the workspace via checkout + clean
     * (history stays linear; no hard reset), then creates a new snapshot
     * ("Rollback to <id>") associated with the target build and makes it the release.
     */
    public RollbackResult rollback(String giftId, String snapshotId) throws IOException, JSONException {
        requireGift(giftId);
        JSONObject targetMeta = readSnapshotMeta(giftId, snapshotId);
        String targetBuildId = targetMeta.has("buildId") && !targetMeta.isNull("buildId")
                ? targetMeta.optString("buildId")
                : null;

        try (Git git = openWorkspaceGit(giftId)) {
            git.checkout().setStartPoint(snapshotId).addPath(".").call();
            git.clean().setCleanDirectories(true).call(); // drop files created after the target
        } catch (IOException | GitAPIException e) {
            throw new IOException("Could not restore snapshot " + snapshotId, e);
        }
        // The draft was built from the rolled-back code and no longer describes the workspace.
        //noinspection ResultOfMethodCallIgnored
        new File(giftDir(giftId), DRAFT_POINTER).delete();

        SnapshotInfo snapshot = createSnapshot(giftId, "Rollback to " + snapshotId, targetBuildId);
        if (targetBuildId != null) {
            JSONObject pointer = new JSONObject();
            pointer.put("buildId", targetBuildId);
            atomicWriteString(new File(giftDir(giftId), RELEASE_POINTER), pointer.toString());
        }
        GiftInfo gift = updateGiftRelease(giftId, snapshot.id);
        return new RollbackResult(gift, snapshot);
    }

    private File buildsDir(String giftId) {
        return new File(giftDir(giftId), BUILDS_DIR);
    }

    private static void checkSegment(String value, String what) {
        if (value == null || !value.matches(SAFE_SEGMENT_PATTERN)) {
            throw new IllegalArgumentException("Invalid " + what + ": " + value);
        }
    }

    // -------------------------------------------------------- agent config

    /**
     * Stores agent configuration. baseUrl/model/reasoningEffort are stored as plaintext; the API key is
     * AES/GCM encrypted with an Android Keystore key and never logged. Missing optional
     * fields keep their previous values.
     */
    public synchronized void setAgentConfig(String apiKey, String baseUrl, String model, String reasoningEffort, Long contextWindow, Double compactionPercent)
            throws IOException, GeneralSecurityException, JSONException {
        JSONObject config = readAgentConfig();
        if (apiKey != null && !apiKey.isEmpty()) {
            config.put("apiKey", AgentCrypto.encrypt(apiKey));
        }
        if (baseUrl != null && !baseUrl.isEmpty()) {
            config.put("baseUrl", baseUrl);
        }
        if (model != null && !model.isEmpty()) {
            config.put("model", model);
        }
        if (reasoningEffort != null && !reasoningEffort.isEmpty()) {
            config.put("reasoningEffort", reasoningEffort);
        }
        if (contextWindow != null && contextWindow > 0) {
            config.put("contextWindow", contextWindow.longValue());
        }
        if (compactionPercent != null && compactionPercent > 0 && compactionPercent <= 100) {
            config.put("compactionPercent", compactionPercent);
        }
        atomicWriteString(agentConfigFile(), config.toString());
    }

    public synchronized JSONObject getAgentConfig() throws IOException, GeneralSecurityException, JSONException {
        JSONObject config = readAgentConfig();
        JSONObject out = new JSONObject();

        String encrypted = config.optString("apiKey", "");
        String apiKey = "";
        if (!encrypted.isEmpty()) {
            try {
                apiKey = AgentCrypto.decrypt(encrypted);
            } catch (GeneralSecurityException error) {
                // The shared ciphertext survives uninstall, but its Android Keystore key does not.
                apiKey = "";
            }
        }
        out.put("apiKey", apiKey);

        String baseUrl = config.optString("baseUrl", "");
        out.put("baseUrl", baseUrl.isEmpty() ? DEFAULT_AGENT_BASE_URL : baseUrl);

        String model = config.optString("model", "");
        out.put("model", model.isEmpty() ? DEFAULT_AGENT_MODEL : model);
        out.put("reasoningEffort", config.optString("reasoningEffort", "high"));
        out.put("contextWindow", config.optLong("contextWindow", 0L));
        out.put("compactionPercent", config.optDouble("compactionPercent", 0d));
        return out;
    }

    private JSONObject readAgentConfig() throws IOException {
        File file = agentConfigFile();
        if (!file.isFile()) {
            return new JSONObject();
        }
        try {
            return new JSONObject(readString(file));
        } catch (JSONException e) {
            throw new IOException("Corrupted agent config: " + AGENT_CONFIG_FILE, e);
        }
    }

    private File agentConfigFile() {
        return new File(rootDir, AGENT_CONFIG_FILE);
    }

    // --------------------------------------------------------------- io

    private static void copyMissing(File source, File target) throws IOException {
        if (source.isDirectory()) {
            if (!target.exists()) {
                File temp = new File(target.getParentFile(), target.getName() + ".migrate-" + UUID.randomUUID());
                try {
                    copyTree(source, temp);
                    if (!temp.renameTo(target)) throw new IOException("Could not move migrated data into " + target);
                } finally {
                    if (temp.exists()) deleteRecursively(temp);
                }
                return;
            }
            if (!target.isDirectory()) return; // Never replace an existing shared file.
            File[] children = source.listFiles();
            if (children != null) {
                for (File child : children) copyMissing(child, new File(target, child.getName()));
            }
            return;
        }
        if (target.exists()) return;
        File parent = target.getParentFile();
        if (parent != null && !parent.exists() && !parent.mkdirs()) {
            throw new IOException("Could not create migration directory: " + parent);
        }
        File temp = new File(parent, target.getName() + ".migrate-" + UUID.randomUUID());
        try (FileInputStream input = new FileInputStream(source); FileOutputStream output = new FileOutputStream(temp)) {
            byte[] buffer = new byte[8192];
            int count;
            while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
            output.getFD().sync();
            if (!temp.renameTo(target)) throw new IOException("Could not move migrated file into " + target);
        } finally {
            if (temp.exists()) //noinspection ResultOfMethodCallIgnored
                temp.delete();
        }
    }

    private static void copyTree(File source, File target) throws IOException {
        if (source.isDirectory()) {
            if (!target.mkdirs()) throw new IOException("Could not create migration directory: " + target);
            File[] children = source.listFiles();
            if (children != null) {
                for (File child : children) copyTree(child, new File(target, child.getName()));
            }
            return;
        }
        try (FileInputStream input = new FileInputStream(source); FileOutputStream output = new FileOutputStream(target)) {
            byte[] buffer = new byte[8192];
            int count;
            while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
            output.getFD().sync();
        }
    }

    private static void atomicWriteString(File target, String content) throws IOException {
        File parent = target.getParentFile();
        if (parent != null && !parent.exists() && !parent.mkdirs()) {
            throw new IOException("Could not create directory: " + parent);
        }
        File temp = new File(parent, target.getName() + ".tmp-" + UUID.randomUUID());
        FileOutputStream fos = new FileOutputStream(temp);
        try {
            fos.write(content.getBytes(StandardCharsets.UTF_8));
            fos.getFD().sync();
        } finally {
            fos.close();
        }
        if (target.exists() && !target.delete()) {
            //noinspection ResultOfMethodCallIgnored
            temp.delete();
            throw new IOException("Could not replace file: " + target);
        }
        if (!temp.renameTo(target)) {
            //noinspection ResultOfMethodCallIgnored
            temp.delete();
            throw new IOException("Could not finalize write: " + target);
        }
    }

    private static String readString(File file) throws IOException {
        FileInputStream fis = new FileInputStream(file);
        try {
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            int read;
            while ((read = fis.read(buffer)) != -1) {
                bos.write(buffer, 0, read);
            }
            return new String(bos.toByteArray(), StandardCharsets.UTF_8);
        } finally {
            fis.close();
        }
    }

    private static void deleteRecursively(File file) {
        File[] kids = file.listFiles();
        if (kids != null) {
            for (File kid : kids) {
                deleteRecursively(kid);
            }
        }
        //noinspection ResultOfMethodCallIgnored
        file.delete();
    }
}
