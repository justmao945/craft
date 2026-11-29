package app.craft.android;

import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;

import java.io.File;
import java.io.IOException;

/**
 * The single structured store, {@code Documents/Craft/craft.db}: conversation events, model
 * context snapshots and the general memory FTS index. Opened lazily; WAL, foreign keys and the
 * schema are applied once per process.
 */
final class CraftDatabase {
    static final String DB_FILE = "craft.db";

    private static final String CREATE_EVENTS =
            "CREATE TABLE IF NOT EXISTS events ("
                    + "seq INTEGER PRIMARY KEY AUTOINCREMENT, "
                    + "conversation_id TEXT NOT NULL, "
                    + "event_id TEXT NOT NULL UNIQUE, "
                    + "role TEXT NOT NULL, "
                    + "created_at INTEGER NOT NULL, "
                    + "ui_json TEXT, "
                    + "model_json TEXT)";
    private static final String CREATE_EVENTS_INDEX =
            "CREATE INDEX IF NOT EXISTS events_conversation_seq ON events(conversation_id, seq)";
    private static final String CREATE_SNAPSHOTS =
            "CREATE TABLE IF NOT EXISTS context_snapshots ("
                    + "conversation_id TEXT PRIMARY KEY, "
                    + "last_seq INTEGER NOT NULL, "
                    + "payload TEXT NOT NULL)";
    /** Only terms is indexed; the other columns are returned for the rows that match. */
    private static final String CREATE_MEMORY =
            "CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts4("
                    + "source, role, terms, text, "
                    + "notindexed=source, notindexed=role, notindexed=text, "
                    + "tokenize=unicode61)";

    private final File rootDir;
    private SQLiteDatabase db;

    CraftDatabase(File rootDir) {
        this.rootDir = rootDir;
    }

    synchronized SQLiteDatabase database() throws IOException {
        if (db != null && db.isOpen()) {
            return db;
        }
        if (!rootDir.isDirectory() && !rootDir.mkdirs() && !rootDir.isDirectory()) {
            throw new IOException("Could not create Craft directory: " + rootDir);
        }
        SQLiteDatabase opened = SQLiteDatabase.openOrCreateDatabase(new File(rootDir, DB_FILE), null);
        try {
            try (Cursor cursor = opened.rawQuery("PRAGMA journal_mode=WAL", null)) {
                cursor.moveToFirst();
            }
            // Applied to every pooled connection, not just the one that ran a pragma.
            opened.setForeignKeyConstraintsEnabled(true);
            opened.execSQL(CREATE_EVENTS);
            opened.execSQL(CREATE_EVENTS_INDEX);
            opened.execSQL(CREATE_SNAPSHOTS);
            opened.execSQL(CREATE_MEMORY);
        } catch (RuntimeException e) {
            opened.close();
            throw e;
        }
        db = opened;
        return db;
    }
}
