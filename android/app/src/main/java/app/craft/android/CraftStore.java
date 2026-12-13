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
 * File-backed storage for Craft apps, all under the public Documents directory:
 *
 *   Documents/Craft/apps.json                       app registry ({ id, name, storeId?, createdAt, publishedAt?, releaseSnapshotId?, updatedAt })
 *   Documents/Craft/craft.db                         assistant structured store: conversation
 *                                                    events, model context snapshot, general memory index, app settings
 *   Documents/Craft/apps/                           ONE git repository holding every App's sources;
 *                                                    an App's workspace is apps/<appId>/, flat (entry main.tsx).
 *                                                    upstream = official Craft monorepo, origin = the user's backup repository.
 *   Documents/Craft/<appId>/context.jsonl            App development model context (JSONL)
 *   Documents/Craft/<appId>/snapshots/<id>/meta.json { id, message, createdAt, buildId? }
 *                                                    (snapshot commits live in the shared repo, path-scoped)
 *   Documents/Craft/<appId>/builds/<id>/{app.js,app.css}  immutable builds, outside the source repo
 *   Documents/Craft/<appId>/draft.json               { buildId }
 *   Documents/Craft/<appId>/release.json             { buildId }
 *   Documents/Craft/.general/workspace/**             persistent general drafts and files
 *   Documents/Craft/session.json                     UI session: { drafts }
 *   Documents/Craft/todos.json                      shared task plans keyed by conversation or App id
 *   Documents/Craft/agent-config.json                { apiKey(encrypted), baseUrl, model, reasoningEffort }
 *
 * Layers: an App Store bundle is an installable package; release.json + builds/<id> are the installed
 * App; workspace/ and snapshots/ are the development project; its model context lives in
 * <appId>/context.jsonl, while craft.db holds assistant state only.
 * Uninstalling removes only the release, deleting the project leaves an installed App runnable.
 * Shared files survive uninstall and are never deleted by Craft except for an explicit App deletion.
 * Legacy <filesDir>/craft data is copied without overwriting existing shared files after authorization.
 *
 * This class is the public facade; the implementation lives in package-private collaborators:
 * {@link CraftDatabase}, {@link EventStore}, {@link ScheduleStore}, {@link AppRegistry}, {@link WorkspaceFiles},
 * {@link AppArtifacts}, {@link StateFiles}, {@link AssistantMemory}, {@link AppLifecycle} and
 * {@link StoreIo}. Public synchronized methods keep locking on the store instance.
 */
public class CraftStore {

    public static final String DEFAULT_AGENT_BASE_URL = "https://api.deepseek.com/chat/completions";
    public static final String DEFAULT_AGENT_MODEL = "deepseek-flash";
    /** Virtual release pointer of a bundled system App (not a snapshot). */
    public static final String SYSTEM_RELEASE = "system";

    static final String REGISTRY_FILE = "apps.json";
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
    /** Plans keyed by assistant conversation or App id, outside model context and memory. */
    static final String TODO_FILE = "todos.json";
    /** Per-App development model context; JSONL, one model message batch per line. */
    static final String MODEL_CONTEXT_FILE = "context.jsonl";
    static final String META_FILE = "meta.json";
    static final String BUILD_JS = "app.js";
    static final String BUILD_CSS = "app.css";

    /** App ids are generated slugs; anything else is rejected. */
    static final String APP_ID_PATTERN = "[a-z0-9]+(-[a-z0-9]+)*";
    /** File/dir segments we ever store under an app dir (uuids, generated file names). */
    static final String SAFE_SEGMENT_PATTERN = "[A-Za-z0-9][A-Za-z0-9._-]*";

    public static class AppInfo {
        public final String id;
        public final String name;
        public final String releaseSnapshotId; // nullable
        public final long createdAt;
        /** When the current release was published; 0 while the App is in development. */
        public final long publishedAt;
        public final long updatedAt;
        public final String storeId; // nullable: App Store work this App was installed from
        public final boolean hasDraft; // a draft build other than the release exists
        /** A development workspace exists; independent of whether a release is installed. */
        public final boolean hasWorkspace;
        /** Built-in system App: movable and runnable like any App, but never uninstallable. */
        public final boolean system;

        AppInfo(String id, String name, String releaseSnapshotId, long createdAt, long publishedAt, long updatedAt,
                String storeId, boolean hasDraft, boolean hasWorkspace, boolean system) {
            this.id = id;
            this.name = name;
            this.releaseSnapshotId = releaseSnapshotId;
            this.createdAt = createdAt;
            this.publishedAt = publishedAt;
            this.updatedAt = updatedAt;
            this.storeId = storeId;
            this.hasDraft = hasDraft;
            this.hasWorkspace = hasWorkspace;
            this.system = system;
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
        public final AppInfo app;
        public final SnapshotInfo snapshot;

        RollbackResult(AppInfo app, SnapshotInfo snapshot) {
            this.app = app;
            this.snapshot = snapshot;
        }
    }

    final Context appContext;
    final File rootDir;
    final CraftDatabase database;
    final ScheduleStore schedules;
    final AppRegistry registry;
    final SourceRepo sourceRepo;
    final GitHubAuth gitHubAuth;
    final WorkspaceFiles workspaceFiles;
    final AppArtifacts artifacts;
    final StateFiles stateFiles;
    final AssistantMemory memory;
    final EventStore events;
    final AppLifecycle lifecycle;

    public CraftStore(Context context) {
        appContext = context.getApplicationContext();
        rootDir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS), "Craft");
        database = new CraftDatabase(rootDir);
        schedules = new ScheduleStore(this);
        registry = new AppRegistry(this);
        sourceRepo = new SourceRepo(this);
        gitHubAuth = new GitHubAuth(this);
        workspaceFiles = new WorkspaceFiles(this);
        artifacts = new AppArtifacts(this);
        stateFiles = new StateFiles(this);
        memory = new AssistantMemory(this);
        events = new EventStore(this);
        lifecycle = new AppLifecycle(this);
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

    File appDir(String appId) {
        return new File(rootDir, appId);
    }

    File generalDir() {
        return new File(rootDir, GENERAL_DIR);
    }

    // ------------------------------------------------------------------ apps

    public synchronized List<AppInfo> listApps() throws IOException {
        return registry.listApps();
    }

    /** True for built-in system Apps (bundled, never uninstallable). */
    public synchronized boolean isSystemApp(String appId) throws IOException {
        return registry.requireApp(appId).system;
    }

    /** Returns the registered app, or throws with a clear message. */
    public synchronized AppInfo requireApp(String appId) throws IOException {
        return registry.requireApp(appId);
    }

    public synchronized AppInfo createApp(String name, String storeId) throws IOException {
        return registry.createApp(name, storeId);
    }

    public AppInfo installStoreWork(String storeId, String name, JSONObject files, String js, String css, String message)
            throws IOException, JSONException {
        return lifecycle.installStoreWork(storeId, name, files, js, css, message);
    }

    /** Removes the registry entry and every artifact of the project. */
    public synchronized void deleteApp(String appId) throws IOException {
        registry.deleteApp(appId);
    }

    public synchronized void uninstallApp(String appId) throws IOException {
        lifecycle.uninstallApp(appId);
    }

    public synchronized void deleteWorkspace(String appId) throws IOException {
        lifecycle.deleteWorkspace(appId);
    }

    public synchronized AppInfo restoreStoreWorkspace(String appId, JSONObject files, String message)
            throws IOException, JSONException {
        return lifecycle.restoreStoreWorkspace(appId, files, message);
    }

    // ------------------------------------------------------------ workspace

    /** All workspace files as {relativePath -> content}. Includes app.json if present. */
    public JSONObject workspaceFiles(String appId) throws IOException, JSONException {
        return workspaceFiles.workspaceFiles(appId);
    }

    /** Sorted relative workspace paths. */
    public List<String> listWorkspaceFiles(String appId) throws IOException {
        return workspaceFiles.listWorkspaceFiles(appId);
    }

    public String readFile(String appId, String path) throws IOException {
        return workspaceFiles.readFile(appId, path);
    }

    /** Atomic write (temp file + rename) of a single workspace file. Path traversal is rejected. */
    public void writeFile(String appId, String path, String content) throws IOException {
        workspaceFiles.writeFile(appId, path, content);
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

    /** An App's development model context; absent files read as empty. */
    public synchronized String getAppModelContext(String appId) throws IOException {
        return stateFiles.readAppContext(appId);
    }

    /** Atomically replaces an App's development model context file. */
    public synchronized void saveAppModelContext(String appId, String jsonl) throws IOException {
        stateFiles.writeAppContext(appId, jsonl);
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

    public SnapshotInfo createSnapshot(String appId, String message, String buildId) throws IOException, JSONException {
        return artifacts.createSnapshot(appId, message, buildId);
    }

    /** Snapshots (commits), newest first. */
    public List<SnapshotInfo> listSnapshots(String appId) throws IOException, JSONException {
        return artifacts.listSnapshots(appId);
    }

    public JSONObject readSnapshotMeta(String appId, String snapshotId) throws IOException, JSONException {
        return artifacts.readSnapshotMeta(appId, snapshotId);
    }

    // --------------------------------------------------------------- builds

    public String saveBuild(String appId, String snapshotId, String js, String css, boolean draft)
            throws IOException, JSONException {
        return artifacts.saveBuild(appId, snapshotId, js, css, draft);
    }

    Build getBuild(String appId, String buildId) throws IOException {
        return artifacts.getBuild(appId, buildId);
    }

    /** draft/release build; rejects clearly when the pointer is missing. */
    public Build getBuildFor(String appId, String environment) throws IOException, JSONException {
        return artifacts.getBuildFor(appId, environment);
    }

    /** Publishes a snapshot: requires a stored build, updates the release pointer. */
    public AppInfo publish(String appId, String snapshotId) throws IOException, JSONException {
        return artifacts.publish(appId, snapshotId);
    }

    public RollbackResult rollback(String appId, String snapshotId) throws IOException, JSONException {
        return artifacts.rollback(appId, snapshotId);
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
    /** Clones/fetches the official Craft monorepo; local main and the worktree are never rewritten. */
    public JSONObject syncSourceRepo() throws IOException, JSONException {
        return sourceRepo.sync();
    }

    /** Backs up local main to the GitHub repository selected by the authorized user. */
    public JSONObject pushSourceRepo() throws IOException, GeneralSecurityException, JSONException {
        return sourceRepo.pushSelected();
    }

    /** Adopts an App Store App's fetched upstream sources with a local snapshot. */
    public SnapshotInfo adoptUpstreamSources(String appId, String message)
            throws IOException, JSONException {
        return lifecycle.adoptUpstreamSources(appId, message);
    }

    public JSONObject sourceRepoStatus() throws IOException, JSONException {
        return sourceRepo.status(null);
    }

    /** Whether an App's upstream sources differ from the installed release commit. */
    public boolean sourceRepoAppChanged(String appId, String since) throws IOException {
        return sourceRepo.appChangedFromUpstream(appId, since);
    }

    public String readSourceRepoFile(String path) throws IOException {
        return sourceRepo.readRepoFile(path);
    }

    /** File paths under one upstream/master directory, or the whole tree; capped at 500. */
    public JSONArray listUpstreamFiles(String path, int limit) throws IOException {
        return sourceRepo.listUpstreamFiles(path, limit);
    }

    /** All files under one repo directory, e.g. an App Store work's sources before installation. */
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
