package app.craft.android;

import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteStatement;

import java.io.File;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.PriorityQueue;

/**
 * Assistant long-term memory: a local SQLite FTS4 index over the general JSONL archives.
 *
 * <p>The archives stay the source of truth; this database only serves search. One row per archive
 * line keeps the index small: only {@code terms} is searchable, while {@code file}, {@code line},
 * {@code role} and {@code text} are UNINDEXED and returned only for rows that match.
 *
 * <p>Android's bundled SQLite is compiled without FTS5, so ranking uses FTS4 {@code matchinfo}
 * statistics and BM25 is computed here in Java. A search streams the matching rows and keeps only
 * the {@code limit} best hits, so memory never grows with the result set.
 */
final class GiftMemory {

    private static final String CREATE_FILES =
            "CREATE TABLE IF NOT EXISTS memory_files (file TEXT PRIMARY KEY)";
    private static final String CREATE_FTS =
            "CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts4("
                    + "file, line, role, terms, text, "
                    + "notindexed=file, notindexed=line, notindexed=role, notindexed=text, "
                    + "tokenize=unicode61)";
    private static final String HAS_FILE =
            "SELECT 1 FROM memory_files WHERE file = ? LIMIT 1";
    private static final String INSERT_FILE =
            "INSERT INTO memory_files(file) VALUES (?)";
    private static final String INSERT_ENTRY =
            "INSERT INTO memory_fts(file, line, role, terms, text) VALUES (?, ?, ?, ?, ?)";
    private static final String LIST_FILES =
            "SELECT file FROM memory_files ORDER BY file ASC";
    private static final String SEARCH =
            "SELECT file, line, role, text, matchinfo(memory_fts, 'pcnalx') FROM memory_fts "
                    + "WHERE memory_fts MATCH ?";

    /** Position of the only indexed column in the FTS table above. */
    private static final int TERMS_COLUMN = 3;
    private static final double BM25_K1 = 1.2;
    private static final double BM25_B = 0.75;

    private static final Comparator<Hit> WORST_FIRST = new Comparator<Hit>() {
        @Override
        public int compare(Hit left, Hit right) {
            return Double.compare(left.score, right.score);
        }
    };

    private final CraftStore store;
    private SQLiteDatabase db;

    GiftMemory(CraftStore store) {
        this.store = store;
    }

    /** One line of an archive, already normalized by the caller. */
    static final class Entry {
        final int line;
        final String role;
        final String text;
        final List<String> terms;

        Entry(int line, String role, String text, List<String> terms) {
            this.line = line;
            this.role = role;
            this.text = text;
            this.terms = terms;
        }
    }

    static final class Hit {
        final String file;
        final int line;
        final String role;
        final String text;
        final double score;

        Hit(String file, int line, String role, String text, double score) {
            this.file = file;
            this.line = line;
            this.role = role;
            this.text = text;
            this.score = score;
        }
    }

    /** Inserts every entry and the file marker atomically; an already indexed file is left untouched. */
    synchronized boolean index(String file, List<Entry> entries) throws IOException {
        SQLiteDatabase database = database();
        database.beginTransaction();
        try {
            if (isIndexed(database, file)) {
                database.setTransactionSuccessful();
                return false;
            }
            SQLiteStatement insert = database.compileStatement(INSERT_ENTRY);
            try {
                for (Entry entry : entries) {
                    insert.clearBindings();
                    insert.bindString(1, file);
                    insert.bindLong(2, entry.line);
                    insert.bindString(3, entry.role);
                    insert.bindString(4, joinTerms(entry.terms));
                    insert.bindString(5, entry.text);
                    insert.executeInsert();
                }
            } finally {
                insert.close();
            }
            SQLiteStatement mark = database.compileStatement(INSERT_FILE);
            try {
                mark.bindString(1, file);
                mark.executeInsert();
            } finally {
                mark.close();
            }
            database.setTransactionSuccessful();
            return true;
        } finally {
            database.endTransaction();
        }
    }

    synchronized List<String> listFiles() throws IOException {
        List<String> files = new ArrayList<>();
        try (Cursor cursor = database().rawQuery(LIST_FILES, null)) {
            while (cursor.moveToNext()) {
                files.add(cursor.getString(0));
            }
        }
        return files;
    }

    /**
     * Streams every FTS match and keeps the best {@code limit} hits in a min-heap. FTS4 cannot rank
     * in SQL, so the heap bounds the retained result set instead of a database-side LIMIT.
     */
    synchronized List<Hit> search(List<String> terms, int limit) throws IOException {
        List<Hit> hits = new ArrayList<>();
        if (terms.isEmpty() || limit <= 0) {
            return hits;
        }
        PriorityQueue<Hit> best = new PriorityQueue<>(Math.min(limit, 256), WORST_FIRST);
        try (Cursor cursor = database().rawQuery(SEARCH, new String[]{matchExpression(terms)})) {
            while (cursor.moveToNext()) {
                Hit hit = new Hit(cursor.getString(0), cursor.getInt(1), cursor.getString(2),
                        cursor.getString(3), bm25(cursor.getBlob(4)));
                if (best.size() < limit) {
                    best.add(hit);
                } else if (hit.score > best.peek().score) {
                    best.poll();
                    best.add(hit);
                }
            }
        }
        hits.addAll(best);
        hits.sort((left, right) -> Double.compare(right.score, left.score));
        return hits;
    }

    private SQLiteDatabase database() throws IOException {
        if (db == null || !db.isOpen()) {
            File dir = store.generalDir();
            if (!dir.isDirectory() && !dir.mkdirs() && !dir.isDirectory()) {
                throw new IOException("Could not create memory directory: " + dir);
            }
            SQLiteDatabase opened = SQLiteDatabase.openOrCreateDatabase(
                    new File(dir, CraftStore.MEMORY_DB_FILE), null);
            try {
                opened.execSQL(CREATE_FILES);
                opened.execSQL(CREATE_FTS);
            } catch (RuntimeException e) {
                opened.close();
                throw e;
            }
            db = opened;
        }
        return db;
    }

    private static boolean isIndexed(SQLiteDatabase database, String file) {
        try (Cursor cursor = database.rawQuery(HAS_FILE, new String[]{file})) {
            return cursor.moveToFirst();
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
