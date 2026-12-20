package app.craft.android.core;

import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;

import java.io.File;
import java.io.IOException;

/**
 * The single structured store, {@code files/craft-state/craft.db}: assistant conversation events,
 * the assistant model-context snapshot, the general memory FTS index and scheduled tasks/results.
 * App development contexts live in private files outside craft.db. Opened lazily; WAL, foreign keys
 * and schema migrations run once when the database file's user_version is behind.
 */
public final class CraftDatabase {
    static final String DB_FILE = "craft.db";
    private static final int SCHEMA_VERSION = 1;

    private static final String CREATE_EVENTS =
            "CREATE TABLE IF NOT EXISTS events ("
                    + "seq INTEGER PRIMARY KEY AUTOINCREMENT, "
                    + "event_id TEXT NOT NULL UNIQUE, "
                    + "role TEXT NOT NULL, "
                    + "created_at INTEGER NOT NULL, "
                    + "ui_json TEXT, "
                    + "model_json TEXT)";
    /** One assistant state row; the fixed id keeps a single snapshot per database. */
    private static final String CREATE_SNAPSHOTS =
            "CREATE TABLE IF NOT EXISTS context_snapshots ("
                    + "id INTEGER PRIMARY KEY CHECK (id = 1), "
                    + "last_seq INTEGER NOT NULL, "
                    + "payload TEXT NOT NULL)";
    /** Only terms is indexed; the other columns are returned for the rows that match. */
    private static final String CREATE_MEMORY =
            "CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts4("
                    + "source, role, terms, text, "
                    + "notindexed=source, notindexed=role, notindexed=text, "
                    + "tokenize=unicode61)";
    /** Small JSON app settings (persona, proactive behavior config, schedules' companions). */
    private static final String CREATE_SETTINGS =
            "CREATE TABLE IF NOT EXISTS settings ("
                    + "key TEXT PRIMARY KEY, "
                    + "value TEXT NOT NULL)";
    /** WorkManager owns wake-up persistence; this table owns user data and the latest result. */
    private static final String CREATE_SCHEDULES =
            "CREATE TABLE IF NOT EXISTS schedules ("
                    + "id TEXT PRIMARY KEY, "
                    + "title TEXT NOT NULL, "
                    + "brief TEXT NOT NULL, "
                    + "kind TEXT NOT NULL, "
                    + "run_at INTEGER NOT NULL, "
                    + "next_run_at INTEGER NOT NULL, "
                    + "interval_minutes INTEGER NOT NULL DEFAULT 0, "
                    + "interval_value INTEGER NOT NULL DEFAULT 0, "
                    + "interval_unit TEXT NOT NULL DEFAULT '', "
                    + "enabled INTEGER NOT NULL DEFAULT 1, "
                    + "created_at INTEGER NOT NULL, "
                    + "last_run_at INTEGER NOT NULL DEFAULT 0, "
                    + "last_result TEXT NOT NULL DEFAULT '', "
                    + "last_error TEXT NOT NULL DEFAULT '')";

    /** When each scheduled run started and what started it: how a late or missed task is explained. */
    private static final String CREATE_SCHEDULE_LOG =
            "CREATE TABLE IF NOT EXISTS schedule_log ("
                    + "seq INTEGER PRIMARY KEY AUTOINCREMENT, "
                    + "at INTEGER NOT NULL, "
                    + "task_id TEXT NOT NULL, "
                    + "title TEXT NOT NULL, "
                    + "kind TEXT NOT NULL, "
                    + "scheduled_at INTEGER NOT NULL, "
                    + "source TEXT NOT NULL, "
                    + "cold INTEGER NOT NULL)";

    private final File stateDir;
    private SQLiteDatabase db;

    public CraftDatabase(File stateDir) {
        this.stateDir = stateDir;
    }

    public synchronized SQLiteDatabase database() throws IOException {
        if (db != null && db.isOpen()) {
            return db;
        }
        if (!stateDir.isDirectory() && !stateDir.mkdirs() && !stateDir.isDirectory()) {
            throw new IOException("Could not create Kaiwu Craft state directory: " + stateDir);
        }
        SQLiteDatabase opened = SQLiteDatabase.openOrCreateDatabase(new File(stateDir, DB_FILE), null);
        try {
            try (Cursor cursor = opened.rawQuery("PRAGMA journal_mode=WAL", null)) {
                cursor.moveToFirst();
            }
            // Applied to every pooled connection, not just the one that ran a pragma.
            opened.setForeignKeyConstraintsEnabled(true);
            int version = opened.getVersion();
            if (version < SCHEMA_VERSION) {
                int previous = version;
                opened.execSQL(CREATE_EVENTS);
                opened.execSQL(CREATE_SNAPSHOTS);
                opened.execSQL(CREATE_MEMORY);
                opened.execSQL(CREATE_SETTINGS);
                opened.execSQL(CREATE_SCHEDULES);
                opened.execSQL(CREATE_SCHEDULE_LOG);
                if (previous == 0) {
                    ensureScheduleColumns(opened);
                    // Tool results and reasoning were indexed before memory became dialogue-only.
                    opened.execSQL("DELETE FROM memory_fts WHERE role='tool'");
                }
                opened.setVersion(SCHEMA_VERSION);
            }
        } catch (RuntimeException e) {
            opened.close();
            throw e;
        }
        db = opened;
        return db;
    }

    private static void ensureScheduleColumns(SQLiteDatabase db) {
        boolean hasIntervalValue = false;
        boolean hasIntervalUnit = false;
        try (Cursor cursor = db.rawQuery("PRAGMA table_info(schedules)", null)) {
            int nameColumn = cursor.getColumnIndexOrThrow("name");
            while (cursor.moveToNext()) {
                String name = cursor.getString(nameColumn);
                if ("interval_value".equals(name)) hasIntervalValue = true;
                if ("interval_unit".equals(name)) hasIntervalUnit = true;
            }
        }
        if (!hasIntervalValue) {
            db.execSQL("ALTER TABLE schedules ADD COLUMN interval_value INTEGER NOT NULL DEFAULT 0");
        }
        if (!hasIntervalUnit) {
            db.execSQL("ALTER TABLE schedules ADD COLUMN interval_unit TEXT NOT NULL DEFAULT ''");
        }
    }

    /** The stored JSON text for key, or null when unset. */
    public String getSetting(String key) throws IOException {
        try (Cursor cursor = database().rawQuery("SELECT value FROM settings WHERE key=?", new String[]{key})) {
            return cursor.moveToFirst() ? cursor.getString(0) : null;
        }
    }

    public void setSetting(String key, String value) throws IOException {
        database().execSQL("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)", new Object[]{key, value});
    }
}
