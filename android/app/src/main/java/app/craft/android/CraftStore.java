package app.craft.android;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Environment;

import androidx.core.content.ContextCompat;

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
 *   Documents/Craft/.general/memory.sqlite            general long-term memory FTS4 index
 *   Documents/Craft/session.json                     UI session: { conversation, drafts, opened, pinned }
 *   Documents/Craft/agent-config.json                { apiKey(encrypted), baseUrl, model, reasoningEffort }
 *
 * Layers: a Square bundle is an installable package; release.json + builds/<id> are the installed
 * Gift; workspace/, snapshots/, conversation and context are the development project. Uninstalling
 * removes only the release, deleting the project leaves an installed Gift runnable.
 * Shared files survive uninstall and are never deleted by Craft except for an explicit Gift deletion.
 * Legacy <filesDir>/craft data is copied without overwriting existing shared files after authorization.
 *
 * This class is the public facade; the implementation lives in package-private collaborators:
 * {@link GiftRegistry}, {@link GiftWorkspace}, {@link GiftHistory}, {@link GiftSessions},
 * {@link AssistantMemory}, {@link GiftLifecycle} and {@link StoreIo}. Public synchronized methods keep
 * locking on the store instance, exactly as before the split.
 */
public class CraftStore {

    public static final String DEFAULT_AGENT_BASE_URL = "https://api.deepseek.com/chat/completions";
    public static final String DEFAULT_AGENT_MODEL = "deepseek-flash";

    static final String REGISTRY_FILE = "gifts.json";
    static final String WORKSPACE_DIR = "workspace";
    /** Persistent general conversation; deliberately outside the Gift registry and id namespace. */
    static final String GENERAL_DIR = ".general";
    /** Git internals inside the workspace; never exposed through file traversal. */
    static final String GIT_DIR = ".git";
    static final String SNAPSHOTS_DIR = "snapshots";
    static final String BUILDS_DIR = "builds";
    static final String DRAFT_POINTER = "draft.json";
    static final String RELEASE_POINTER = "release.json";
    static final String AGENT_CONFIG_FILE = "agent-config.json";
    static final String CONVERSATION_FILE = "conversation.json";
    static final String CONTEXT_FILE = "context.jsonl";
    static final String SESSION_FILE = "session.json";
    static final String MEMORY_DB_FILE = "memory.sqlite";
    static final String ARCHIVE_FILE_PATTERN = "context-archive-\\d+\\.jsonl";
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

    final File rootDir;
    final GiftRegistry registry;
    final GiftWorkspace workspace;
    final GiftHistory history;
    final GiftSessions sessions;
    final AssistantMemory memory;
    final GiftLifecycle lifecycle;

    public CraftStore(Context context) {
        rootDir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS), "Craft");
        registry = new GiftRegistry(this);
        workspace = new GiftWorkspace(this);
        history = new GiftHistory(this);
        sessions = new GiftSessions(this);
        memory = new AssistantMemory(this);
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
        return workspace.workspaceFiles(giftId);
    }

    /** Sorted relative workspace paths. */
    public List<String> listWorkspaceFiles(String giftId) throws IOException {
        return workspace.listWorkspaceFiles(giftId);
    }

    public String readFile(String giftId, String path) throws IOException {
        return workspace.readFile(giftId, path);
    }

    /** Atomic write (temp file + rename) of a single workspace file. Path traversal is rejected. */
    public void writeFile(String giftId, String path, String content) throws IOException {
        workspace.writeFile(giftId, path, content);
    }

    public List<String> listGeneralFiles() throws IOException {
        return workspace.listGeneralFiles();
    }

    public String readGeneralFile(String path) throws IOException {
        return workspace.readGeneralFile(path);
    }

    public void writeGeneralFile(String path, String content) throws IOException {
        workspace.writeGeneralFile(path, content);
    }

    // ---------------------------------------------------------- conversation

    public synchronized String readConversation(String giftId) throws IOException {
        return sessions.readConversation(giftId);
    }

    public synchronized void writeConversation(String giftId, String json) throws IOException, JSONException {
        sessions.writeConversation(giftId, json);
    }

    public synchronized String readGeneralConversation() throws IOException {
        return sessions.readGeneralConversation();
    }

    public synchronized void writeGeneralConversation(String json) throws IOException, JSONException {
        sessions.writeGeneralConversation(json);
    }

    public synchronized String readModelContext(String giftId) throws IOException {
        return sessions.readModelContext(giftId);
    }

    public synchronized void writeModelContext(String giftId, String jsonl) throws IOException {
        sessions.writeModelContext(giftId, jsonl);
    }

    public synchronized String readGeneralModelContext() throws IOException {
        return sessions.readGeneralModelContext();
    }

    public synchronized void writeGeneralModelContext(String jsonl) throws IOException {
        sessions.writeGeneralModelContext(jsonl);
    }

    public synchronized String archiveModelContext(String giftId, String jsonl) throws IOException {
        return sessions.archiveModelContext(giftId, jsonl);
    }

    public synchronized String archiveGeneralModelContext(String jsonl) throws IOException {
        return sessions.archiveGeneralModelContext(jsonl);
    }

    public synchronized List<String> listContextArchives(String giftId) throws IOException {
        return sessions.listContextArchives(giftId);
    }

    public synchronized List<String> listGeneralContextArchives() throws IOException {
        return sessions.listGeneralContextArchives();
    }

    public synchronized String readContextArchive(String giftId, String name) throws IOException {
        return sessions.readContextArchive(giftId, name);
    }

    public synchronized String readGeneralContextArchive(String name) throws IOException {
        return sessions.readGeneralContextArchive(name);
    }

    /** Indexes one general archive unless it was already indexed; all inserts share one transaction. */
    public synchronized boolean indexGeneralMemory(String file, List<AssistantMemory.Entry> entries) throws IOException {
        return memory.index(file, entries);
    }

    /** General archives already present in the index, for backfilling older archives. */
    public synchronized List<String> listGeneralMemoryFiles() throws IOException {
        return memory.listFiles();
    }

    public synchronized List<AssistantMemory.Hit> searchGeneralMemory(List<String> terms, int limit) throws IOException {
        return memory.search(terms, limit);
    }

    /** Stores one editable note in the memory index; an empty id mints one, an existing id replaces it. */
    public synchronized AssistantMemory.NoteWrite writeGeneralMemory(String id, String text, List<String> terms) throws IOException {
        return memory.writeNote(id, text, terms);
    }

    /** Every editable note, independent of the archive files listed by {@link #listGeneralMemoryFiles()}. */
    public synchronized List<AssistantMemory.Note> listGeneralMemoryNotes() throws IOException {
        return memory.listNotes();
    }

    /** Removes one note's index row and marker; false when no such note was indexed. */
    public synchronized boolean removeGeneralMemory(String id) throws IOException {
        return memory.removeNote(id);
    }

    public synchronized String readSession() throws IOException {
        return sessions.readSession();
    }

    public synchronized void writeSession(String json) throws IOException, JSONException {
        sessions.writeSession(json);
    }

    // ------------------------------------------------------------ snapshots

    public SnapshotInfo createSnapshot(String giftId, String message, String buildId) throws IOException, JSONException {
        return history.createSnapshot(giftId, message, buildId);
    }

    /** Snapshots (commits), newest first. */
    public List<SnapshotInfo> listSnapshots(String giftId) throws IOException, JSONException {
        return history.listSnapshots(giftId);
    }

    public JSONObject readSnapshotMeta(String giftId, String snapshotId) throws IOException, JSONException {
        return history.readSnapshotMeta(giftId, snapshotId);
    }

    // --------------------------------------------------------------- builds

    public String saveBuild(String giftId, String snapshotId, String js, String css, boolean draft)
            throws IOException, JSONException {
        return history.saveBuild(giftId, snapshotId, js, css, draft);
    }

    Build getBuild(String giftId, String buildId) throws IOException {
        return history.getBuild(giftId, buildId);
    }

    /** draft/release build; rejects clearly when the pointer is missing. */
    public Build getBuildFor(String giftId, String environment) throws IOException, JSONException {
        return history.getBuildFor(giftId, environment);
    }

    /** Publishes a snapshot: requires a stored build, updates the release pointer. */
    public GiftInfo publish(String giftId, String snapshotId) throws IOException, JSONException {
        return history.publish(giftId, snapshotId);
    }

    public RollbackResult rollback(String giftId, String snapshotId) throws IOException, JSONException {
        return history.rollback(giftId, snapshotId);
    }

    // -------------------------------------------------------- agent config

    public synchronized void setAgentConfig(String apiKey, String baseUrl, String model, String reasoningEffort, Long contextWindow, Double compactionPercent)
            throws IOException, GeneralSecurityException, JSONException {
        sessions.setAgentConfig(apiKey, baseUrl, model, reasoningEffort, contextWindow, compactionPercent);
    }

    public synchronized JSONObject getAgentConfig() throws IOException, GeneralSecurityException, JSONException {
        return sessions.getAgentConfig();
    }
}
