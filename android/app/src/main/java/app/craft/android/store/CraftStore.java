package app.craft.android.store;

import app.craft.android.agent.AssistantMemory;
import app.craft.android.agent.EventStore;
import app.craft.android.core.CraftDatabase;
import app.craft.android.core.StoreIo;
import app.craft.android.schedule.ScheduleStore;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Environment;
import android.util.Log;

import androidx.core.content.ContextCompat;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.IOException;
import java.security.GeneralSecurityException;
import java.util.List;

/**
 * File-backed storage for Craft apps. User-visible project data lives under the public Documents
 * directory, while private agent state lives under the App's private files directory:
 *
 *   Documents/Craft/apps.json                       app registry ({ id, name, createdAt, publishedAt?, releaseSnapshotId?, updatedAt })
 *   Documents/Craft/apps/<appId>/                    an App's plain-file workspace, flat (entry main.tsx)
 *   Documents/Craft/<appId>/snapshots/<id>/          { meta.json, files/** } a plain copy of the workspace
 *   Documents/Craft/<appId>/builds/<id>/{app.js,app.css,icon.json?}  immutable builds
 *   Documents/Craft/<appId>/draft.json               { buildId }
 *   Documents/Craft/<appId>/release.json             { buildId }
 *   Documents/Craft/.general/workspace/**             persistent general drafts and files
 *   files/craft-state/craft.db                       assistant events, model snapshot, memory index, schedules, settings
 *   files/craft-state/contexts/<appId>.jsonl         App development model context
 *   files/craft-state/work/{<appId>|new}.json        App work mailbox and latest report
 *   files/craft-state/session.json                   UI session: { drafts }
 *   files/craft-state/todos.json                     shared task plans keyed by conversation or App id
 *   files/craft-state/agent-config.json              { apiKey(encrypted), reasoningEffort, compactionPercent }
 *
 * Layers: release.json + builds/<id> are the installed App; workspace/ and snapshots/ are the
 * development project. Uninstalling removes only the release, deleting the project leaves an
 * installed App runnable (its release snapshot is kept so history stays consistent).
 * Shared files survive uninstall and are never deleted by Craft except for an explicit App deletion.
 * Legacy <filesDir>/craft data and old public internal state are migrated once without overwriting.
 *
 * This class is the public facade. Storage helpers live in {@code core}; workspace collaborators
 * ({@link AppRegistry}, {@link WorkspaceFiles}, {@link AppArtifacts}, {@link StateFiles},
 * {@link AppLifecycle}) stay package-private in this package; schedule, assistant memory,
 * preview and system-App capabilities live in their own packages. Public synchronized methods keep
 * locking on the store instance.
 */
public class CraftStore {

    public static final String DEFAULT_AGENT_BASE_URL = "https://api.deepseek.com/chat/completions";
    public static final String DEFAULT_AGENT_MODEL = "deepseek-flash";
    /** Virtual release pointer of a bundled system App (not a snapshot). */
    public static final String SYSTEM_RELEASE = "system";

    static final String REGISTRY_FILE = "apps.json";
    /** App-private state (database, config, plans, mailboxes, model contexts); never in Documents. */
    static final String STATE_DIR = "craft-state";
    static final String WORKSPACE_DIR = "workspace";
    /** Plain-file App workspaces; one directory per App. */
    public static final String APPS_DIR = "apps";
    /** Persistent general workspace files; the general conversation lives in craft.db. */
    static final String GENERAL_DIR = ".general";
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
    static final String BUILD_ICON = "icon.json";

    /** App ids are generated slugs; anything else is rejected. */
    public static final String APP_ID_PATTERN = "[a-z0-9]+(-[a-z0-9]+)*";
    /** Work mailbox slot used before the new App exists (matches NEW_APP_PLAN_KEY in TS). */
    public static final String NEW_APP_WORK_KEY = "__new__";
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
        public final boolean hasDraft; // a draft build other than the release exists
        /** A development workspace exists; independent of whether a release is installed. */
        public final boolean hasWorkspace;
        /** Built-in system App: movable and runnable like any App, but never uninstallable. */
        public final boolean system;
        /** The release (or unreleased draft) build's custom icon contract; nullable. */
        public final JSONObject icon;

        AppInfo(String id, String name, String releaseSnapshotId, long createdAt, long publishedAt, long updatedAt,
                boolean hasDraft, boolean hasWorkspace, boolean system, JSONObject icon) {
            this.id = id;
            this.name = name;
            this.releaseSnapshotId = releaseSnapshotId;
            this.createdAt = createdAt;
            this.publishedAt = publishedAt;
            this.updatedAt = updatedAt;
            this.hasDraft = hasDraft;
            this.hasWorkspace = hasWorkspace;
            this.system = system;
            this.icon = icon;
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
        /** Parsed icon.json contract; null for old or invalid icons. */
        public final JSONObject icon;

        public Build(String buildId, String js, String css, JSONObject icon) {
            this.buildId = buildId;
            this.js = js;
            this.css = css;
            this.icon = icon;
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

    private static CraftStore instance;
    final Context appContext;
    public final File rootDir;
    private final File stateDir;
    private boolean legacyMigrated;
    public final CraftDatabase database;
    public final ScheduleStore schedules;
    final AppRegistry registry;
    final WorkspaceFiles workspaceFiles;
    final AppArtifacts artifacts;
    final StateFiles stateFiles;
    public final AssistantMemory memory;
    final EventStore events;
    final AppLifecycle lifecycle;

    /** One process-wide store: a single database connection and one lock for every caller. */
    public static synchronized CraftStore get(Context context) {
        if (instance == null) instance = new CraftStore(context.getApplicationContext());
        return instance;
    }

    public CraftStore(Context context) {
        appContext = context.getApplicationContext();
        rootDir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS), "Craft");
        stateDir = new File(appContext.getFilesDir(), STATE_DIR);
        if (hasStorageAccess(appContext)) {
            if (!rootDir.exists()) {
                //noinspection ResultOfMethodCallIgnored
                rootDir.mkdirs();
            }
            try {
                migrateLegacyData(appContext);
            } catch (IOException error) {
                Log.w("CraftStore", "Could not migrate legacy data yet", error);
                try {
                    StateMigration.migrateShared(this);
                } catch (IOException retryError) {
                    Log.w("CraftStore", "Could not migrate internal state yet", retryError);
                }
            }
        }
        database = new CraftDatabase(stateDir);
        schedules = new ScheduleStore(this);
        registry = new AppRegistry(this);
        workspaceFiles = new WorkspaceFiles(this);
        artifacts = new AppArtifacts(this);
        stateFiles = new StateFiles(this);
        memory = new AssistantMemory(this);
        events = new EventStore(this);
        lifecycle = new AppLifecycle(this);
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

    public Context context() {
        return appContext;
    }

    /** One-way, non-destructive upgrade from app-private storage plus internal state relocation;
     *  safe to retry after an interrupted copy. */
    public synchronized void migrateLegacyData(Context context) throws IOException {
        if (legacyMigrated) return;
        StateMigration.migrate(this, context);
        legacyMigrated = true;
    }

    File stateDir() {
        return stateDir;
    }

    File stateFile(String name) {
        return new File(stateDir, name);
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

    public synchronized AppInfo createApp(String name) throws IOException {
        return registry.createApp(name);
    }

    public synchronized void uninstallApp(String appId) throws IOException {
        lifecycle.uninstallApp(appId);
    }

    public synchronized void deleteWorkspace(String appId) throws IOException {
        lifecycle.deleteWorkspace(appId);
    }

    // ------------------------------------------------------------ workspace

    /** All workspace files as {relativePath -> content}. Includes app.json if present. */
    public synchronized JSONObject workspaceFiles(String appId) throws IOException, JSONException {
        return workspaceFiles.workspaceFiles(appId);
    }

    /** Sorted relative workspace paths. */
    public synchronized List<String> listWorkspaceFiles(String appId) throws IOException {
        return workspaceFiles.listWorkspaceFiles(appId);
    }

    public synchronized String readFile(String appId, String path) throws IOException {
        return workspaceFiles.readFile(appId, path);
    }

    /** Atomic write (temp file + rename) of a single workspace file. Path traversal is rejected. */
    public synchronized void writeFile(String appId, String path, String content) throws IOException {
        workspaceFiles.writeFile(appId, path, content);
    }

    public synchronized List<String> listGeneralFiles() throws IOException {
        return workspaceFiles.listGeneralFiles();
    }

    public synchronized String readGeneralFile(String path) throws IOException {
        return workspaceFiles.readGeneralFile(path);
    }

    public synchronized void writeGeneralFile(String path, String content) throws IOException {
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

    /** Durable mailbox JSON of an App work session (or the new-App slot). */
    public synchronized String readWorkState(String key) throws IOException {
        return stateFiles.readWorkState(key);
    }

    public synchronized void writeWorkState(String key, String json) throws IOException, JSONException {
        stateFiles.writeWorkState(key, json);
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

    public synchronized SnapshotInfo createSnapshot(String appId, String message, String buildId) throws IOException, JSONException {
        return artifacts.createSnapshot(appId, message, buildId);
    }

    /** Snapshots (commits), newest first. */
    public synchronized List<SnapshotInfo> listSnapshots(String appId) throws IOException, JSONException {
        return artifacts.listSnapshots(appId);
    }

    // --------------------------------------------------------------- builds

    public synchronized String saveBuild(String appId, String snapshotId, String js, String css, boolean draft, String icon)
            throws IOException, JSONException {
        return artifacts.saveBuild(appId, snapshotId, js, css, draft, icon);
    }

    /** draft/release build; rejects clearly when the pointer is missing. */
    public synchronized Build getBuildFor(String appId, String environment) throws IOException, JSONException {
        return artifacts.getBuildFor(appId, environment);
    }

    /** Whether an environment pointer resolves to a complete build directory, without reading its files. */
    public synchronized boolean hasBuild(String appId, String environment) throws IOException, JSONException {
        return artifacts.hasBuild(appId, environment);
    }

    /** Requested environment's build icon, or null when absent/invalid; null for system Apps. */
    public synchronized JSONObject getBuildIconFor(String appId, String environment) throws IOException {
        return artifacts.getBuildIconFor(appId, environment);
    }

    /** Publishes a snapshot: requires a stored build, updates the release pointer. */
    public synchronized AppInfo publish(String appId, String snapshotId) throws IOException, JSONException {
        return artifacts.publish(appId, snapshotId);
    }

    public synchronized RollbackResult rollback(String appId, String snapshotId) throws IOException, JSONException {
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

    // -------------------------------------------------------- app settings (craft.db)

    /** Small JSON values under a caller-chosen key; null when never set. */
    public synchronized String getAppSetting(String key) throws IOException {
        return database.getSetting(key);
    }

    public synchronized void setAppSetting(String key, String value) throws IOException {
        database.setSetting(key, value);
    }
}
