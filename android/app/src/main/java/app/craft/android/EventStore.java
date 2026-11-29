package app.craft.android;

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
 * Conversation events and model-context snapshots in craft.db.
 *
 * <p>One event carries an optional complete UI message, an optional {@code ModelMessage[]} JSON
 * string, or both. The general conversation uses {@link #GENERAL_CONVERSATION}; gift events never
 * enter the long-term memory index. Events are append-only and ordered by seq.
 */
final class EventStore {
    /** Internal id of the general conversation; the public API omits giftId instead. */
    static final String GENERAL_CONVERSATION = "__general__";

    private static final String INSERT_EVENT =
            "INSERT INTO events(conversation_id, event_id, role, created_at, ui_json, model_json) "
                    + "VALUES (?, ?, ?, ?, ?, ?)";
    private static final String FIND_EVENT = "SELECT seq FROM events WHERE event_id = ? LIMIT 1";
    private static final String UI_PAGE_HEAD =
            "SELECT seq, ui_json FROM events WHERE conversation_id = ? AND ui_json IS NOT NULL";
    private static final String UI_PAGE_TAIL = " ORDER BY seq DESC LIMIT ?";
    private static final String HAS_OLDER =
            "SELECT 1 FROM events WHERE conversation_id = ? AND ui_json IS NOT NULL AND seq < ? LIMIT 1";
    private static final String READ_SNAPSHOT =
            "SELECT last_seq, payload FROM context_snapshots WHERE conversation_id = ? LIMIT 1";
    private static final String UPSERT_SNAPSHOT =
            "INSERT OR REPLACE INTO context_snapshots(conversation_id, last_seq, payload) VALUES (?, ?, ?)";
    private static final String READ_TAIL =
            "SELECT model_json FROM events WHERE conversation_id = ? AND seq > ? "
                    + "AND model_json IS NOT NULL AND model_json <> '' ORDER BY seq ASC";
    private static final String DELETE_EVENTS = "DELETE FROM events WHERE conversation_id = ?";
    private static final String DELETE_SNAPSHOT = "DELETE FROM context_snapshots WHERE conversation_id = ?";
    private static final String CONVERSATION_SEQS = "SELECT seq FROM events WHERE conversation_id = ?";
    private static final String READ_MEMORY_WINDOW =
            "SELECT seq, event_id, role, model_json, ui_json FROM events "
                    + "WHERE conversation_id = ? AND seq BETWEEN ? AND ? ORDER BY seq ASC";

    private final CraftStore store;

    EventStore(CraftStore store) {
        this.store = store;
    }

    /** One page of UI messages, oldest first, with the smallest seq on the page. */
    static final class Page {
        final List<JSONObject> messages;
        final boolean hasOlder;
        final Long firstSeq;

        Page(List<JSONObject> messages, boolean hasOlder, Long firstSeq) {
            this.messages = messages;
            this.hasOlder = hasOlder;
            this.firstSeq = firstSeq;
        }
    }

    /** A derived snapshot and every model line appended after it. */
    static final class Context {
        final String snapshot;
        final long lastSeq;
        final List<String> tail;

        Context(String snapshot, long lastSeq, List<String> tail) {
            this.snapshot = snapshot;
            this.lastSeq = lastSeq;
            this.tail = tail;
        }
    }

    /** One raw general event around a memory hit. */
    static final class Record {
        final long seq;
        final String id;
        final String role;
        final String model;
        final JSONObject ui;

        Record(long seq, String id, String role, String model, JSONObject ui) {
            this.seq = seq;
            this.id = id;
            this.role = role;
            this.model = model;
            this.ui = ui;
        }
    }

    /** Appends one event; replaying the same event id returns its existing seq. */
    synchronized long append(String giftId, String eventId, long createdAt, JSONObject ui, String model,
                             AssistantMemory.Entry memory) throws IOException, JSONException {
        String conversationId = conversationOf(giftId);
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
                insert.bindString(1, conversationId);
                insert.bindString(2, eventId);
                insert.bindString(3, role);
                insert.bindLong(4, createdAt);
                if (uiJson == null) {
                    insert.bindNull(5);
                } else {
                    insert.bindString(5, uiJson);
                }
                if (model == null) {
                    insert.bindNull(6);
                } else {
                    insert.bindString(6, model);
                }
                seq = insert.executeInsert();
            } finally {
                insert.close();
            }
            if (memory != null && GENERAL_CONVERSATION.equals(conversationId)) {
                store.memory.insertEventMemory(db, seq, memory);
            }
            db.setTransactionSuccessful();
            return seq;
        } finally {
            db.endTransaction();
        }
    }

    /** UI messages only, newest seq first in the database and oldest first in the result. */
    synchronized Page page(String giftId, Long beforeSeq, int limit) throws IOException, JSONException {
        String conversationId = conversationOf(giftId);
        SQLiteDatabase db = store.database.database();
        boolean bounded = beforeSeq != null;
        String sql = UI_PAGE_HEAD + (bounded ? " AND seq < ?" : "") + UI_PAGE_TAIL;
        List<JSONObject> messages = new ArrayList<>();
        List<Long> seqs = new ArrayList<>();
        try (Cursor cursor = bounded
                ? db.rawQuery(sql, new String[]{conversationId, Long.toString(beforeSeq), Integer.toString(limit)})
                : db.rawQuery(sql, new String[]{conversationId, Integer.toString(limit)})) {
            while (cursor.moveToNext()) {
                seqs.add(cursor.getLong(0));
                messages.add(new JSONObject(cursor.getString(1)));
            }
        }
        Collections.reverse(seqs);
        Collections.reverse(messages);
        Long firstSeq = seqs.isEmpty() ? null : seqs.get(0);
        boolean hasOlder = firstSeq != null && hasOlder(db, conversationId, firstSeq);
        return new Page(messages, hasOlder, firstSeq);
    }

    synchronized Context context(String giftId) throws IOException {
        String conversationId = conversationOf(giftId);
        SQLiteDatabase db = store.database.database();
        String snapshot = "";
        long lastSeq = 0;
        try (Cursor cursor = db.rawQuery(READ_SNAPSHOT, new String[]{conversationId})) {
            if (cursor.moveToFirst()) {
                lastSeq = cursor.getLong(0);
                snapshot = cursor.getString(1);
            }
        }
        List<String> tail = new ArrayList<>();
        try (Cursor cursor = db.rawQuery(READ_TAIL, new String[]{conversationId, Long.toString(lastSeq)})) {
            while (cursor.moveToNext()) {
                tail.add(cursor.getString(0));
            }
        }
        return new Context(snapshot, lastSeq, tail);
    }

    synchronized void saveContext(String giftId, long lastSeq, String jsonl) throws IOException {
        String conversationId = conversationOf(giftId);
        SQLiteDatabase db = store.database.database();
        SQLiteStatement upsert = db.compileStatement(UPSERT_SNAPSHOT);
        try {
            upsert.bindString(1, conversationId);
            upsert.bindLong(2, lastSeq);
            upsert.bindString(3, jsonl);
            upsert.executeInsert();
        } finally {
            upsert.close();
        }
    }

    /** Removes a conversation's events, snapshot and every memory row indexed from its events. */
    synchronized boolean delete(String giftId) throws IOException {
        String conversationId = conversationOf(giftId);
        SQLiteDatabase db = store.database.database();
        db.beginTransaction();
        try {
            List<Long> seqs = new ArrayList<>();
            try (Cursor cursor = db.rawQuery(CONVERSATION_SEQS, new String[]{conversationId})) {
                while (cursor.moveToNext()) {
                    seqs.add(cursor.getLong(0));
                }
            }
            if (GENERAL_CONVERSATION.equals(conversationId) && !seqs.isEmpty()) {
                store.memory.deleteEventMemories(db, seqs);
            }
            SQLiteStatement events = db.compileStatement(DELETE_EVENTS);
            try {
                events.bindString(1, conversationId);
                events.executeUpdateDelete();
            } finally {
                events.close();
            }
            SQLiteStatement snapshot = db.compileStatement(DELETE_SNAPSHOT);
            try {
                snapshot.bindString(1, conversationId);
                snapshot.executeUpdateDelete();
            } finally {
                snapshot.close();
            }
            db.setTransactionSuccessful();
            return true;
        } finally {
            db.endTransaction();
        }
    }

    /** Raw general events in a window of {@code limit} events around {@code seq}, oldest first. */
    synchronized List<Record> readMemoryWindow(long seq, int limit) throws IOException, JSONException {
        long before = (limit - 1) / 2;
        long start = Math.max(1, seq - before);
        long end = start + (long) limit - 1;
        if (end < start) {
            end = Long.MAX_VALUE;
        }
        List<Record> records = new ArrayList<>();
        SQLiteDatabase db = store.database.database();
        try (Cursor cursor = db.rawQuery(READ_MEMORY_WINDOW, new String[]{
                GENERAL_CONVERSATION, Long.toString(start), Long.toString(end)})) {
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

    static String conversationOf(String giftId) {
        if (giftId == null || giftId.isEmpty() || GENERAL_CONVERSATION.equals(giftId)) {
            return GENERAL_CONVERSATION;
        }
        return giftId;
    }

    private static Long findEvent(SQLiteDatabase db, String eventId) {
        try (Cursor cursor = db.rawQuery(FIND_EVENT, new String[]{eventId})) {
            return cursor.moveToFirst() ? cursor.getLong(0) : null;
        }
    }

    private static boolean hasOlder(SQLiteDatabase db, String conversationId, long firstSeq) {
        try (Cursor cursor = db.rawQuery(HAS_OLDER, new String[]{conversationId, Long.toString(firstSeq)})) {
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
