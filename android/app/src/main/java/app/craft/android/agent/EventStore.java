package app.craft.android.agent;

import app.craft.android.store.CraftStore;

import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteStatement;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * Assistant conversation events and the derived model-context snapshot in craft.db.
 *
 * <p>Only assistant events are stored here; an App's model working context lives in
 * {@code <appId>/context.jsonl} and never enters craft.db. One event carries an optional complete
 * UI message, an optional {@code ModelMessage[]} JSON string, or both. Every event that supplies
 * memory is indexed for long-term search in the same transaction. Events are append-only and
 * ordered by seq.
 */
public final class EventStore {
    private static final String INSERT_EVENT =
            "INSERT INTO events(event_id, role, created_at, ui_json, model_json) "
                    + "VALUES (?, ?, ?, ?, ?)";
    private static final String FIND_EVENT = "SELECT seq FROM events WHERE event_id = ? LIMIT 1";
    private static final String UI_PAGE_HEAD =
            "SELECT seq, ui_json FROM events WHERE ui_json IS NOT NULL";
    private static final String UI_PAGE_TAIL = " ORDER BY seq DESC LIMIT ?";
    private static final String HAS_OLDER =
            "SELECT 1 FROM events WHERE ui_json IS NOT NULL AND seq < ? LIMIT 1";
    private static final String READ_SNAPSHOT =
            "SELECT last_seq, payload FROM context_snapshots WHERE id = 1 LIMIT 1";
    private static final String UPSERT_SNAPSHOT =
            "INSERT OR REPLACE INTO context_snapshots(id, last_seq, payload) VALUES (1, ?, ?)";
    private static final String READ_TAIL =
            "SELECT model_json FROM events WHERE seq > ? "
                    + "AND model_json IS NOT NULL AND model_json <> '' ORDER BY seq ASC";
    private static final String READ_MEMORY_WINDOW =
            "SELECT seq, event_id, role, model_json, ui_json FROM events "
                    + "WHERE seq BETWEEN ? AND ? ORDER BY seq ASC";

    private final CraftStore store;

    public EventStore(CraftStore store) {
        this.store = store;
    }

    /** One page of UI messages, oldest first, with the smallest seq on the page. */
    public static final class Page {
        public final List<JSONObject> messages;
        public final boolean hasOlder;
        public final Long firstSeq;

        Page(List<JSONObject> messages, boolean hasOlder, Long firstSeq) {
            this.messages = messages;
            this.hasOlder = hasOlder;
            this.firstSeq = firstSeq;
        }
    }

    /** A derived snapshot and every model line appended after it. */
    public static final class Context {
        public final String snapshot;
        public final long lastSeq;
        public final List<String> tail;

        Context(String snapshot, long lastSeq, List<String> tail) {
            this.snapshot = snapshot;
            this.lastSeq = lastSeq;
            this.tail = tail;
        }
    }

    /** One raw assistant event around a memory hit. */
    public static final class Record {
        public final long seq;
        public final String id;
        public final String role;
        public final String model;
        public final JSONObject ui;

        Record(long seq, String id, String role, String model, JSONObject ui) {
            this.seq = seq;
            this.id = id;
            this.role = role;
            this.model = model;
            this.ui = ui;
        }
    }

    /** Appends one event; replaying the same event id returns its existing seq. */
    public synchronized long append(String eventId, long createdAt, JSONObject ui, String model,
                             AssistantMemory.Entry memory) throws IOException, JSONException {
        String role = roleOf(ui, model, memory);
        String uiJson = ui == null ? null : ui.toString();
        SQLiteDatabase db = store.database.database();
        db.beginTransaction();
        try {
            Long existing = findEvent(db, eventId);
            if (existing != null) {
                db.setTransactionSuccessful();
                return existing;
            }
            SQLiteStatement insert = db.compileStatement(INSERT_EVENT);
            long seq;
            try {
                insert.bindString(1, eventId);
                insert.bindString(2, role);
                insert.bindLong(3, createdAt);
                if (uiJson == null) {
                    insert.bindNull(4);
                } else {
                    insert.bindString(4, uiJson);
                }
                if (model == null) {
                    insert.bindNull(5);
                } else {
                    insert.bindString(5, model);
                }
                seq = insert.executeInsert();
            } finally {
                insert.close();
            }
            if (memory != null) {
                store.memory.insertEventMemory(db, seq, memory);
            }
            db.setTransactionSuccessful();
            return seq;
        } finally {
            db.endTransaction();
        }
    }

    /** UI messages only, newest seq first in the database and oldest first in the result. */
    public synchronized Page page(Long beforeSeq, int limit) throws IOException, JSONException {
        SQLiteDatabase db = store.database.database();
        boolean bounded = beforeSeq != null;
        String sql = UI_PAGE_HEAD + (bounded ? " AND seq < ?" : "") + UI_PAGE_TAIL;
        List<JSONObject> messages = new ArrayList<>();
        List<Long> seqs = new ArrayList<>();
        try (Cursor cursor = bounded
                ? db.rawQuery(sql, new String[]{Long.toString(beforeSeq), Integer.toString(limit)})
                : db.rawQuery(sql, new String[]{Integer.toString(limit)})) {
            while (cursor.moveToNext()) {
                seqs.add(cursor.getLong(0));
                messages.add(new JSONObject(cursor.getString(1)));
            }
        }
        Collections.reverse(seqs);
        Collections.reverse(messages);
        Long firstSeq = seqs.isEmpty() ? null : seqs.get(0);
        boolean hasOlder = firstSeq != null && hasOlder(db, firstSeq);
        return new Page(messages, hasOlder, firstSeq);
    }

    public synchronized Context context() throws IOException {
        SQLiteDatabase db = store.database.database();
        String snapshot = "";
        long lastSeq = 0;
        try (Cursor cursor = db.rawQuery(READ_SNAPSHOT, null)) {
            if (cursor.moveToFirst()) {
                lastSeq = cursor.getLong(0);
                snapshot = cursor.getString(1);
            }
        }
        List<String> tail = new ArrayList<>();
        try (Cursor cursor = db.rawQuery(READ_TAIL, new String[]{Long.toString(lastSeq)})) {
            while (cursor.moveToNext()) {
                tail.add(cursor.getString(0));
            }
        }
        return new Context(snapshot, lastSeq, tail);
    }

    public synchronized void saveContext(long lastSeq, String jsonl) throws IOException {
        SQLiteDatabase db = store.database.database();
        SQLiteStatement upsert = db.compileStatement(UPSERT_SNAPSHOT);
        try {
            upsert.bindLong(1, lastSeq);
            upsert.bindString(2, jsonl);
            upsert.executeInsert();
        } finally {
            upsert.close();
        }
    }

    /** Raw assistant events in a window of {@code limit} events around {@code seq}, oldest first. */
    public synchronized List<Record> readMemoryWindow(long seq, int limit) throws IOException, JSONException {
        long before = (limit - 1) / 2;
        long start = Math.max(1, seq - before);
        long end = start + (long) limit - 1;
        if (end < start) {
            end = Long.MAX_VALUE;
        }
        List<Record> records = new ArrayList<>();
        SQLiteDatabase db = store.database.database();
        try (Cursor cursor = db.rawQuery(READ_MEMORY_WINDOW, new String[]{
                Long.toString(start), Long.toString(end)})) {
            while (cursor.moveToNext()) {
                String uiJson = cursor.getString(4);
                records.add(new Record(
                        cursor.getLong(0),
                        cursor.getString(1),
                        cursor.getString(2),
                        cursor.getString(3),
                        uiJson == null ? null : new JSONObject(uiJson)));
            }
        }
        return records;
    }

    private static Long findEvent(SQLiteDatabase db, String eventId) {
        try (Cursor cursor = db.rawQuery(FIND_EVENT, new String[]{eventId})) {
            return cursor.moveToFirst() ? cursor.getLong(0) : null;
        }
    }

    private static boolean hasOlder(SQLiteDatabase db, long firstSeq) {
        try (Cursor cursor = db.rawQuery(HAS_OLDER, new String[]{Long.toString(firstSeq)})) {
            return cursor.moveToFirst();
        }
    }

    /**
     * The assistant's memory role wins; a UI message supplies it next, then the first model
     * message of the event. A model-only tool result therefore lands as {@code tool}.
     */
    private static String roleOf(JSONObject ui, String model, AssistantMemory.Entry memory) {
        if (memory != null && !memory.role.isEmpty()) {
            return memory.role;
        }
        if (ui != null) {
            String role = ui.optString("role", "");
            if (!role.isEmpty()) {
                return role;
            }
        }
        if (model != null) {
            try {
                JSONArray messages = new JSONArray(model);
                for (int i = 0; i < messages.length(); i++) {
                    JSONObject message = messages.optJSONObject(i);
                    if (message == null) {
                        continue;
                    }
                    String role = message.optString("role", "");
                    if (!role.isEmpty()) {
                        return role;
                    }
                }
            } catch (JSONException ignored) {
                // validated before storage; an unreadable model line leaves the role empty
            }
        }
        return "";
    }
}
