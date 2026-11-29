package app.craft.android;

import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteStatement;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.PriorityQueue;
import java.util.UUID;

/**
 * General long-term memory inside craft.db: an FTS4 index over the general assistant events plus
 * editable free-standing notes.
 *
 * <p>The events table stays the source of truth for chat; this index only serves search. An event
 * row is stored as {@code event:<seq>} in the same transaction that appends the event, and a note
 * lives only here as the single row {@code note:<id>}. Only {@code terms} is searchable; the other
 * columns are UNINDEXED and returned only for rows that match.
 *
 * <p>Android's bundled SQLite is compiled without FTS5, so ranking uses FTS4 {@code matchinfo}
 * statistics and BM25 is computed here in Java. A search streams the matching rows and keeps only
 * the {@code limit} best hits, so memory never grows with the result set.
 */
final class AssistantMemory {

    static final String NOTE_PREFIX = "note:";
    static final String EVENT_PREFIX = "event:";
    private static final String NOTE_ROLE = "note";
    private static final String INSERT_MEMORY =
            "INSERT INTO memory_fts(source, role, terms, text) VALUES (?, ?, ?, ?)";
    private static final String DELETE_MEMORY =
            "DELETE FROM memory_fts WHERE source = ?";
    private static final String HAS_MEMORY =
            "SELECT 1 FROM memory_fts WHERE source = ? LIMIT 1";
    private static final String LIST_NOTES =
            "SELECT source, text FROM memory_fts WHERE role = 'note' AND source LIKE 'note:%' "
                    + "ORDER BY source ASC";
    private static final String SEARCH =
            "SELECT source, role, text, matchinfo(memory_fts, 'pcnalx') FROM memory_fts "
                    + "WHERE memory_fts MATCH ?";
    private static final String EVENT_ID = "SELECT event_id FROM events WHERE seq = ? LIMIT 1";

    /** Position of the only indexed column in the FTS table above. */
    private static final int TERMS_COLUMN = 2;
    private static final double BM25_K1 = 1.2;
    private static final double BM25_B = 0.75;

    private static final Comparator<Hit> WORST_FIRST = new Comparator<Hit>() {
        @Override
        public int compare(Hit left, Hit right) {
            return Double.compare(left.score, right.score);
        }
    };

    private final CraftStore store;

    AssistantMemory(CraftStore store) {
        this.store = store;
    }

    /** One assistant event's searchable memory, normalized by the caller. */
    static final class Entry {
        final String role;
        final String text;
        final List<String> terms;

        Entry(String role, String text, List<String> terms) {
            this.role = role;
            this.text = text;
            this.terms = terms;
        }
    }

    static final class Hit {
        /** {@code event} or {@code note}. */
        final String kind;
        final String id;
        final Long seq; // null for a note
        final String role;
        final String text;
        final double score;

        Hit(String kind, String id, Long seq, String role, String text, double score) {
            this.kind = kind;
            this.id = id;
            this.seq = seq;
            this.role = role;
            this.text = text;
            this.score = score;
        }
    }

    /** An editable note stored under {@code note:<id>}, independent of the event rows. */
    static final class Note {
        final String id;
        final String text;

        Note(String id, String text) {
            this.id = id;
            this.text = text;
        }
    }

    /** Result of a note write: the stored note and whether it replaced an existing one. */
    static final class NoteWrite {
        final Note note;
        final boolean updated;

        NoteWrite(Note note, boolean updated) {
            this.note = note;
            this.updated = updated;
        }
    }

    /** Indexes one general event inside the caller's append transaction. */
    synchronized void insertEventMemory(SQLiteDatabase database, long seq, Entry entry) {
        insert(database, EVENT_PREFIX + seq, entry.role, entry.text, entry.terms);
    }

    /** Drops the event rows of a deleted conversation inside the caller's transaction. */
    synchronized void deleteEventMemories(SQLiteDatabase database, List<Long> seqs) {
        SQLiteStatement delete = database.compileStatement(DELETE_MEMORY);
        try {
            for (Long seq : seqs) {
                delete.clearBindings();
                delete.bindString(1, EVENT_PREFIX + seq);
                delete.executeUpdateDelete();
            }
        } finally {
            delete.close();
        }
    }

    /**
     * Stores one note as a single indexed row {@code note:<id>}. A missing id mints one; an id that
     * is already indexed has its old row replaced in the same transaction.
     */
    synchronized NoteWrite writeNote(String id, String text, List<String> terms) throws IOException {
        String noteId = id == null ? UUID.randomUUID().toString() : id;
        String source = NOTE_PREFIX + noteId;
        SQLiteDatabase database = store.database.database();
        boolean updated;
        database.beginTransaction();
        try {
            updated = exists(database, source);
            if (updated) {
                delete(database, source);
            }
            insert(database, source, NOTE_ROLE, text, terms);
            database.setTransactionSuccessful();
        } finally {
            database.endTransaction();
        }
        return new NoteWrite(new Note(noteId, text), updated);
    }

    synchronized List<Note> listNotes() throws IOException {
        List<Note> notes = new ArrayList<>();
        try (Cursor cursor = store.database.database().rawQuery(LIST_NOTES, null)) {
            while (cursor.moveToNext()) {
                String source = cursor.getString(0);
                notes.add(new Note(source.substring(NOTE_PREFIX.length()), cursor.getString(1)));
            }
        }
        return notes;
    }

    /** Drops a note's indexed row; false when the note was not indexed. */
    synchronized boolean removeNote(String id) throws IOException {
        return delete(store.database.database(), NOTE_PREFIX + id);
    }

    /**
     * Streams every FTS match and keeps the best {@code limit} hits in a min-heap. FTS4 cannot rank
     * in SQL, so the heap bounds the retained result set instead of a database-side LIMIT. Event
     * ids are resolved only for the selected rows.
     */
    synchronized List<Hit> search(List<String> terms, int limit) throws IOException {
        List<Hit> hits = new ArrayList<>();
        if (terms.isEmpty() || limit <= 0) {
            return hits;
        }
        SQLiteDatabase database = store.database.database();
        PriorityQueue<Hit> best = new PriorityQueue<>(Math.min(limit, 256), WORST_FIRST);
        try (Cursor cursor = database.rawQuery(SEARCH, new String[]{matchExpression(terms)})) {
            while (cursor.moveToNext()) {
                String source = cursor.getString(0);
                String role = cursor.getString(1);
                String text = cursor.getString(2);
                double score = bm25(cursor.getBlob(3));
                Hit hit;
                if (source.startsWith(NOTE_PREFIX)) {
                    hit = new Hit("note", source.substring(NOTE_PREFIX.length()), null, NOTE_ROLE, text, score);
                } else if (source.startsWith(EVENT_PREFIX)) {
                    long seq = parseSeq(source);
                    if (seq < 0) {
                        continue;
                    }
                    hit = new Hit("event", source, seq, role, text, score);
                } else {
                    continue;
                }
                if (best.size() < limit) {
                    best.add(hit);
                } else if (hit.score > best.peek().score) {
                    best.poll();
                    best.add(hit);
                }
            }
        }
        List<Hit> selected = new ArrayList<>(best);
        selected.sort((left, right) -> Double.compare(right.score, left.score));
        for (Hit hit : selected) {
            if (hit.seq == null) {
                hits.add(hit);
            } else {
                hits.add(new Hit(hit.kind, eventId(database, hit.seq), hit.seq, hit.role, hit.text, hit.score));
            }
        }
        return hits;
    }

    private static void insert(SQLiteDatabase database, String source, String role, String text,
                               List<String> terms) {
        SQLiteStatement insert = database.compileStatement(INSERT_MEMORY);
        try {
            insert.bindString(1, source);
            insert.bindString(2, role);
            insert.bindString(3, joinTerms(terms));
            insert.bindString(4, text);
            insert.executeInsert();
        } finally {
            insert.close();
        }
    }

    /** Deletes one source row; true when anything was removed. */
    private static boolean delete(SQLiteDatabase database, String source) {
        SQLiteStatement delete = database.compileStatement(DELETE_MEMORY);
        try {
            delete.bindString(1, source);
            return delete.executeUpdateDelete() > 0;
        } finally {
            delete.close();
        }
    }

    private static boolean exists(SQLiteDatabase database, String source) {
        try (Cursor cursor = database.rawQuery(HAS_MEMORY, new String[]{source})) {
            return cursor.moveToFirst();
        }
    }

    private static String eventId(SQLiteDatabase database, long seq) {
        try (Cursor cursor = database.rawQuery(EVENT_ID, new String[]{Long.toString(seq)})) {
            return cursor.moveToFirst() ? cursor.getString(0) : Long.toString(seq);
        }
    }

    private static long parseSeq(String source) {
        try {
            return Long.parseLong(source.substring(EVENT_PREFIX.length()));
        } catch (NumberFormatException e) {
            return -1;
        }
    }

    private static String joinTerms(List<String> terms) {
        StringBuilder out = new StringBuilder();
        for (String term : terms) {
            if (out.length() > 0) {
                out.append(' ');
            }
            out.append(term);
        }
        return out.toString();
    }

    /**
     * Builds {@code "a" OR "b"}. Every term is a quoted FTS4 string so user text cannot inject
     * query operators; embedded quotes are escaped by doubling them. Only the terms column is
     * indexed, so no column filter is needed.
     */
    static String matchExpression(List<String> terms) {
        StringBuilder out = new StringBuilder();
        for (int i = 0; i < terms.size(); i++) {
            if (i > 0) {
                out.append(" OR ");
            }
            out.append('"').append(terms.get(i).replace("\"", "\"\"")).append('"');
        }
        return out.toString();
    }

    /**
     * BM25 over the terms column from a {@code pcnalx} matchinfo blob:
     * {@code p, c, n}, then {@code a} and {@code l} per column, then a
     * {@code [hits in row, hits overall, docs with hits]} triple per phrase/column.
     */
    static double bm25(byte[] info) {
        if (info == null || info.length < 12) {
            return 0;
        }
        ByteBuffer buffer = ByteBuffer.wrap(info).order(ByteOrder.LITTLE_ENDIAN);
        int phrases = buffer.getInt(0);
        int columns = buffer.getInt(4);
        int totalRows = buffer.getInt(8);
        if (columns <= TERMS_COLUMN) {
            return 0;
        }
        int aStart = 12;
        int lStart = aStart + columns * 4;
        int xStart = lStart + columns * 4;
        if (info.length < xStart + phrases * columns * 3 * 4) {
            return 0;
        }
        int averageTokens = buffer.getInt(aStart + TERMS_COLUMN * 4);
        int documentTokens = buffer.getInt(lStart + TERMS_COLUMN * 4);
        double length = averageTokens == 0
                ? 0
                : 1 - BM25_B + BM25_B * ((double) documentTokens / averageTokens);
        double score = 0;
        for (int phrase = 0; phrase < phrases; phrase++) {
            int base = xStart + ((phrase * columns) + TERMS_COLUMN) * 3 * 4;
            int frequency = buffer.getInt(base);
            int documents = buffer.getInt(base + 8);
            if (frequency == 0) {
                continue;
            }
            // Lucene/BM25 smoothing: always positive, unlike log((N-df+0.5)/(df+0.5)),
            // which is zero when df == N/2 (e.g. a term in one of two indexed lines).
            double idf = Math.log1p(Math.max(0, (totalRows - documents + 0.5) / (documents + 0.5)));
            if (idf <= 0) {
                continue;
            }
            score += idf * (frequency * (BM25_K1 + 1))
                    / (frequency + BM25_K1 * length);
        }
        return score;
    }
}
