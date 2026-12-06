package app.craft.android;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Environment;

import androidx.core.content.ContextCompat;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.IOException;
import java.security.GeneralSecurityException;
import java.util.List;

/**
 * File-backed storage for Craft gifts, all under the public Documents directory:
 *
 *   Documents/Craft/gifts.json                       gift registry ({ id, name, squareId?, createdAt, publishedAt?, releaseSnapshotId?, updatedAt })
 *   Documents/Craft/craft.db                         assistant structured store: conversation
 *                                                    events, model context snapshot, general memory index, app settings
 *   Documents/Craft/gifts/                           ONE git repository holding every Gift's sources;
 *                                                    a Gift's workspace is gifts/<giftId>/, flat (entry main.tsx).
 *                                                    upstream = official gifts repo, origin = the user's fork.
 *   Documents/Craft/<giftId>/context.jsonl            Gift development model context (JSONL)
 *   Documents/Craft/<giftId>/snapshots/<id>/meta.json { id, message, createdAt, buildId? }
 *                                                    (snapshot commits live in the shared repo, path-scoped)
 *   Documents/Craft/<giftId>/builds/<id>/{app.js,app.css}  immutable builds, outside the source repo
 *   Documents/Craft/<giftId>/draft.json               { buildId }
 *   Documents/Craft/<giftId>/release.json             { buildId }
 *   Documents/Craft/.general/workspace/**             persistent general drafts and files
 *   Documents/Craft/session.json                     UI session: { drafts }
 *   Documents/Craft/todos.json                      shared task plans keyed by conversation or Gift id
 *   Documents/Craft/agent-config.json                { apiKey(encrypted), baseUrl, model, reasoningEffort }
 *
 * Layers: a Square bundle is an installable package; release.json + builds/<id> are the installed
 * Gift; workspace/ and snapshots/ are the development project; its model context lives in
 * <giftId>/context.jsonl, while craft.db holds assistant state only.
 * Uninstalling removes only the release, deleting the project leaves an installed Gift runnable.
 * Shared files survive uninstall and are never deleted by Craft except for an explicit Gift deletion.
 * Legacy <filesDir>/craft data is copied without overwriting existing shared files after authorization.
 *
 * This class is the public facade; the implementation lives in package-private collaborators:
 * {@link CraftDatabase}, {@link EventStore}, {@link ScheduleStore}, {@link GiftRegistry}, {@link WorkspaceFiles},
 * {@link GiftArtifacts}, {@link StateFiles}, {@link AssistantMemory}, {@link GiftLifecycle} and
 * {@link StoreIo}. Public synchronized methods keep locking on the store instance.
 */
public class CraftStore {

    public static final String DEFAULT_AGENT_BASE_URL = "https://api.deepseek.com/chat/completions";
    public static final String DEFAULT_AGENT_MODEL = "deepseek-flash";

    static final String REGISTRY_FILE = "gifts.json";
    static final String WORKSPACE_DIR = "workspace";
    /** Persistent general workspace files; the general conversation lives in craft.db. */
    static final String GENERAL_DIR = ".general";
    /** Git internals inside the workspace; never exposed through file traversal. */
    static final String GIT_DIR = ".git";
    static final String SNAPSHOTS_DIR = "snapshots";
    static final String BUILDS_DIR = "builds";
    static final String DRAFT_POINTER = "draft.json";
    static final String RELEASE_POINTER = "release.json";
    static final String AGENT_CONFIG_FILE = "agent-config.json";
    static final String SESSION_FILE = "session.json";
    /** Plans keyed by assistant conversation or Gift id, outside model context and memory. */
    static final String TODO_FILE = "todos.json";
    /** Per-Gift development model context; JSONL, one model message batch per line. */
    static final String MODEL_CONTEXT_FILE = "context.jsonl";
    static final String META_FILE = "meta.json";
    static final String BUILD_JS = "app.js";
    static final String BUILD_CSS = "app.css";

    /** Gift ids are generated slugs; anything else is rejected. */
    static final String GIFT_ID_PATTERN = "[a-z0-9]+(-[a-z0-9]+)*";
    /** File/dir segments we ever store under a gift dir (uuids, generated file names). */
    static final String SAFE_SEGMENT_PATTERN = "[A-Za-z0-9][A-Za-z0-9._-]*";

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

    private final Context appContext;
    final File rootDir;
    final CraftDatabase database;
    final ScheduleStore schedules;
    final GiftRegistry registry;
    final SourceRepo sourceRepo;
    final GitHubAuth gitHubAuth;
    final WorkspaceFiles workspaceFiles;
    final GiftArtifacts artifacts;
    final StateFiles stateFiles;
    final AssistantMemory memory;
    final EventStore events;
    final GiftLifecycle lifecycle;

    public CraftStore(Context context) {
        appContext = context.getApplicationContext();
        rootDir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS), "Craft");
        database = new CraftDatabase(rootDir);
        schedules = new ScheduleStore(this);
        registry = new GiftRegistry(this);
        sourceRepo = new SourceRepo(this);
        gitHubAuth = new GitHubAuth(this);
        workspaceFiles = new WorkspaceFiles(this);
        artifacts = new GiftArtifacts(this);
        stateFiles = new StateFiles(this);
        memory = new AssistantMemory(this);
        events = new EventStore(this);
        lifecycle = new GiftLifecycle(this);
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

    Context context() {
        return appContext;
    }

    /** One-way, non-destructive upgrade from app-private storage; safe to retry after an interrupted copy. */
    public synchronized void migrateLegacyData(Context context) throws IOException {
        File legacyRoot = new File(context.getFilesDir(), "craft");
        if (!legacyRoot.isDirectory()) return;
        if (!rootDir.exists() && !rootDir.mkdirs()) {
            throw new IOException("Could not create shared storage directory: " + rootDir);
        }
        StoreIo.copyMissing(legacyRoot, rootDir);
    }

    File giftDir(String giftId) {
        return new File(rootDir, giftId);
    }

    File generalDir() {
        return new File(rootDir, GENERAL_DIR);
    }

    // ------------------------------------------------------------------ gifts

    public synchronized List<GiftInfo> listGifts() throws IOException {
        return registry.listGifts();
    }

    /** Returns the registered gift, or throws with a clear message. */
    public synchronized GiftInfo requireGift(String giftId) throws IOException {
        return registry.requireGift(giftId);
    }

    public synchronized GiftInfo createGift(String name, String squareId) throws IOException {
        return registry.createGift(name, squareId);
    }

    public GiftInfo installSquareWork(String squareId, String name, JSONObject files, String js, String css, String message)
            throws IOException, JSONException {
        return lifecycle.installSquareWork(squareId, name, files, js, css, message);
    }

    /** Removes the registry entry and every artifact of the project. */
    public synchronized void deleteGift(String giftId) throws IOException {
        registry.deleteGift(giftId);
    }

    public synchronized void uninstallGift(String giftId) throws IOException {
        lifecycle.uninstallGift(giftId);
    }

    public synchronized void deleteWorkspace(String giftId) throws IOException {
        lifecycle.deleteWorkspace(giftId);
    }

    public synchronized GiftInfo restoreSquareWorkspace(String giftId, JSONObject files, String message)
            throws IOException, JSONException {
        return lifecycle.restoreSquareWorkspace(giftId, files, message);
    }

    // ------------------------------------------------------------ workspace

    /** All workspace files as {relativePath -> content}. Includes app.json if present. */
    public JSONObject workspaceFiles(String giftId) throws IOException, JSONException {
        return workspaceFiles.workspaceFiles(giftId);
    }

    /** Sorted relative workspace paths. */
    public List<String> listWorkspaceFiles(String giftId) throws IOException {
        return workspaceFiles.listWorkspaceFiles(giftId);
    }

    public String readFile(String giftId, String path) throws IOException {
        return workspaceFiles.readFile(giftId, path);
    }

    /** Atomic write (temp file + rename) of a single workspace file. Path traversal is rejected. */
    public void writeFile(String giftId, String path, String content) throws IOException {
        workspaceFiles.writeFile(giftId, path, content);
    }

    public List<String> listGeneralFiles() throws IOException {
        return workspaceFiles.listGeneralFiles();
    }

    public String readGeneralFile(String path) throws IOException {
        return workspaceFiles.readGeneralFile(path);
    }

    public void writeGeneralFile(String path, String content) throws IOException {
        workspaceFiles.writeGeneralFile(path, content);
    }

    // ----------------------------------------------------------- conversation

    /**
     * Appends one assistant conversation event. Replaying the same event id returns its existing
     * seq. An event carrying memory is indexed for long-term search in the same transaction.
     */
    public synchronized long appendConversationEvent(String eventId, long createdAt,
                                                     JSONObject ui, String model, AssistantMemory.Entry memory)
            throws IOException, JSONException {
        return events.append(eventId, createdAt, ui, model, memory);
    }

    /** UI messages newest to oldest at the index level, returned oldest first. */
    public synchronized EventStore.Page getConversationPage(Long beforeSeq, int limit)
            throws IOException, JSONException {
        return events.page(beforeSeq, limit);
    }

    /** The derived assistant model snapshot plus every model line appended after it. */
    public synchronized EventStore.Context getModelContext() throws IOException {
        return events.context();
    }

    public synchronized void saveModelContext(long lastSeq, String jsonl) throws IOException {
        events.saveContext(lastSeq, jsonl);
    }

    /** A Gift's development model context; absent files read as empty. */
    public synchronized String getGiftModelContext(String giftId) throws IOException {
        return stateFiles.readGiftContext(giftId);
    }

    /** Atomically replaces a Gift's development model context file. */
    public synchronized void saveGiftModelContext(String giftId, String jsonl) throws IOException {
        stateFiles.writeGiftContext(giftId, jsonl);
    }

    /** Searches assistant event memories and notes. */
    public synchronized List<AssistantMemory.Hit> searchGeneralMemory(List<String> terms, int limit) throws IOException {
        return memory.search(terms, limit);
    }

    /** Raw assistant events around one memory hit, for the memory read tool. */
    public synchronized List<EventStore.Record> readGeneralMemory(long seq, int limit)
            throws IOException, JSONException {
        return events.readMemoryWindow(seq, limit);
    }

    /** Stores one editable note in the memory index; an empty id mints one, an existing id replaces it. */
    public synchronized AssistantMemory.NoteWrite writeGeneralMemory(String id, String text, List<String> terms) throws IOException {
        return memory.writeNote(id, text, terms);
    }

    /** Every editable note, independent of the indexed event memories. */
    public synchronized List<AssistantMemory.Note> listGeneralMemoryNotes() throws IOException {
        return memory.listNotes();
    }

    /** Removes one note's index row; false when no such note was indexed. */
    public synchronized boolean removeGeneralMemory(String id) throws IOException {
        return memory.removeNote(id);
    }

    public synchronized String readSession() throws IOException {
        return stateFiles.readSession();
    }

    public synchronized void writeSession(String json) throws IOException, JSONException {
        stateFiles.writeSession(json);
    }

    public synchronized JSONArray readTodo(String key) throws IOException, JSONException {
        return stateFiles.readTodo(key);
    }

    public synchronized void writeTodo(String key, JSONArray items) throws IOException, JSONException {
        stateFiles.writeTodo(key, items);
    }

    // ------------------------------------------------------------ snapshots

    public SnapshotInfo createSnapshot(String giftId, String message, String buildId) throws IOException, JSONException {
        return artifacts.createSnapshot(giftId, message, buildId);
    }

    /** Snapshots (commits), newest first. */
    public List<SnapshotInfo> listSnapshots(String giftId) throws IOException, JSONException {
        return artifacts.listSnapshots(giftId);
    }

    public JSONObject readSnapshotMeta(String giftId, String snapshotId) throws IOException, JSONException {
        return artifacts.readSnapshotMeta(giftId, snapshotId);
    }

    // --------------------------------------------------------------- builds

    public String saveBuild(String giftId, String snapshotId, String js, String css, boolean draft)
            throws IOException, JSONException {
        return artifacts.saveBuild(giftId, snapshotId, js, css, draft);
    }

    Build getBuild(String giftId, String buildId) throws IOException {
        return artifacts.getBuild(giftId, buildId);
    }

    /** draft/release build; rejects clearly when the pointer is missing. */
    public Build getBuildFor(String giftId, String environment) throws IOException, JSONException {
        return artifacts.getBuildFor(giftId, environment);
    }

    /** Publishes a snapshot: requires a stored build, updates the release pointer. */
    public GiftInfo publish(String giftId, String snapshotId) throws IOException, JSONException {
        return artifacts.publish(giftId, snapshotId);
    }

    public RollbackResult rollback(String giftId, String snapshotId) throws IOException, JSONException {
        return artifacts.rollback(giftId, snapshotId);
    }

    // -------------------------------------------------------- agent config

    public synchronized void setAgentConfig(String apiKey, String baseUrl, String model, String reasoningEffort, Long contextWindow, Double compactionPercent)
            throws IOException, GeneralSecurityException, JSONException {
        stateFiles.setAgentConfig(apiKey, baseUrl, model, reasoningEffort, contextWindow, compactionPercent);
    }

    public synchronized JSONObject getAgentConfig() throws IOException, GeneralSecurityException, JSONException {
        return stateFiles.getAgentConfig();
    }

    // -------------------------------------------------------- source repository

    // Deliberately NOT synchronized on the store: clone/fetch/push are network operations and
    // must never block session/registry/config reads (app startup included). SourceRepo has its
    // own lock for git operations.
    /** Clones/fetches the official gifts repo, merging clean histories and preserving conflicts. */
    public JSONObject syncSourceRepo() throws IOException, JSONException {
        return sourceRepo.sync();
    }

    /** Pushes main to the GitHub repository selected by the authorized user. */
    public JSONObject pushSourceRepo() throws IOException, GeneralSecurityException, JSONException {
        return sourceRepo.pushSelected();
    }

    /** Pulls the selected GitHub repository, merging clean divergent histories. */
    public JSONObject pullSourceRepo() throws IOException, GeneralSecurityException, JSONException {
        return sourceRepo.pullSelected();
    }

    public JSONObject sourceRepoStatus() throws IOException, JSONException {
        return sourceRepo.status(null);
    }

    public JSONObject sourceRepoConflicts() throws IOException, JSONException {
        return sourceRepo.conflicts();
    }

    public JSONObject abortSourceRepoMerge() throws IOException, JSONException {
        return sourceRepo.abort();
    }

    public JSONObject resolveSourceRepoMerge(JSONObject files, String message)
            throws IOException, JSONException {
        return sourceRepo.resolve(files, message);
    }

    public boolean sourceRepoGiftChanged(String giftId, String since) throws IOException {
        return sourceRepo.giftChanged(giftId, since);
    }

    public String readSourceRepoFile(String path) throws IOException {
        return sourceRepo.readRepoFile(path);
    }

    /** All files under one repo directory, e.g. a Square work's sources before installation. */
    public JSONObject sourceRepoFiles(String directory) throws IOException, JSONException {
        return sourceRepo.filesIn(directory);
    }

    // -------------------------------------------------------- app settings (craft.db)

    /** Small JSON values under a caller-chosen key; null when never set. */
    public String getAppSetting(String key) throws IOException {
        return database.getSetting(key);
    }

    public void setAppSetting(String key, String value) throws IOException {
        database.setSetting(key, value);
    }
}
