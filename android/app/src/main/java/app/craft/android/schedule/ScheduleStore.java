package app.craft.android.schedule;

import app.craft.android.store.CraftStore;

import android.content.ContentValues;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.os.Process;
import android.os.SystemClock;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.List;
import java.util.UUID;

/** Durable scheduled tasks and their latest results, stored in craft.db. */
public final class ScheduleStore {
    public static final String REMINDER = "reminder";
    public static final String AGENT = "agent";

    public static final class Task {
        String id;
        String title;
        String brief;
        String kind;
        long runAt;
        long nextRunAt;
        int intervalMinutes;
        int intervalValue;
        String intervalUnit = "";
        boolean enabled;
        long createdAt;
        long lastRunAt;
        String lastResult;
        String lastError;

        public JSONObject toJson() throws JSONException {
            return new JSONObject()
                    .put("id", id)
                    .put("title", title)
                    .put("brief", brief)
                    .put("kind", kind)
                    .put("runAt", runAt)
                    .put("nextRunAt", nextRunAt)
                    .put("intervalMinutes", intervalMinutes)
                    .put("intervalValue", intervalValue)
                    .put("intervalUnit", intervalUnit)
                    .put("enabled", enabled)
                    .put("status", enabled ? "scheduled" : lastError.isEmpty() ? "completed" : "failed")
                    .put("createdAt", createdAt)
                    .put("lastRunAt", lastRunAt)
                    .put("lastResult", lastResult)
                    .put("lastError", lastError);
        }
    }

    private static final String COLUMNS = "id,title,brief,kind,run_at,next_run_at,interval_minutes,"
            + "interval_value,interval_unit,enabled,created_at,last_run_at,last_result,last_error";

    private static final String LOG_INSERT =
            "INSERT INTO schedule_log(at, task_id, title, kind, scheduled_at, source, cold) "
                    + "VALUES (?, ?, ?, ?, ?, ?, ?)";
    /** Runs kept for the assistant; a series stays judgeable and the table small. */
    private static final int LOG_KEEP = 30;
    /** A process this young was started by what runs now, as an alarm starts a closed app. */
    private static final long COLD_PROCESS_MS = 15_000L;
    private final CraftStore store;

    public ScheduleStore(CraftStore store) {
        this.store = store;
    }

    synchronized Task create(String title, String brief, String kind, long runAt, int intervalValue,
            String intervalUnit) throws IOException {
        if (brief == null || brief.trim().isEmpty()) throw new IllegalArgumentException("Task brief is required");
        if (!REMINDER.equals(kind) && !AGENT.equals(kind)) throw new IllegalArgumentException("Unknown schedule kind");
        if (intervalUnit == null) throw new IllegalArgumentException("Interval unit is required");
        int intervalMinutes;
        if (intervalUnit.isEmpty()) {
            if (intervalValue != 0) {
                throw new IllegalArgumentException("One-shot tasks must use interval value 0");
            }
            intervalMinutes = 0;
        } else {
            if (intervalValue <= 0) {
                throw new IllegalArgumentException("Recurring interval value must be positive");
            }
            try {
                switch (intervalUnit) {
                    case "hours":
                        intervalMinutes = Math.multiplyExact(intervalValue, 60);
                        break;
                    case "days":
                        intervalMinutes = Math.multiplyExact(intervalValue, 1440);
                        break;
                    case "months":
                        intervalMinutes = 0;
                        break;
                    default:
                        throw new IllegalArgumentException("Unknown interval unit");
                }
            } catch (ArithmeticException error) {
                throw new IllegalArgumentException("Interval is too large", error);
            }
        }
        long now = System.currentTimeMillis();
        if (runAt <= now) throw new IllegalArgumentException("Scheduled time must be in the future");
        Task task = new Task();
        task.id = UUID.randomUUID().toString();
        task.title = title == null || title.trim().isEmpty()
                ? brief.substring(0, Math.min(60, brief.length())) : title.trim();
        task.brief = brief.trim();
        task.kind = kind;
        task.runAt = runAt;
        task.nextRunAt = runAt;
        task.intervalMinutes = intervalMinutes;
        task.intervalValue = intervalValue;
        task.intervalUnit = intervalUnit;
        task.enabled = true;
        task.createdAt = now;
        task.lastResult = "";
        task.lastError = "";
        ContentValues values = new ContentValues();
        values.put("id", task.id);
        values.put("title", task.title);
        values.put("brief", task.brief);
        values.put("kind", task.kind);
        values.put("run_at", task.runAt);
        values.put("next_run_at", task.nextRunAt);
        values.put("interval_minutes", task.intervalMinutes);
        values.put("interval_value", task.intervalValue);
        values.put("interval_unit", task.intervalUnit);
        values.put("enabled", 1);
        values.put("created_at", task.createdAt);
        values.put("last_run_at", 0L);
        values.put("last_result", "");
        values.put("last_error", "");
        database().insertOrThrow("schedules", null, values);
        return task;
    }

    synchronized Task get(String id) throws IOException {
        try (Cursor cursor = database().rawQuery("SELECT " + COLUMNS + " FROM schedules WHERE id=?", new String[]{id})) {
            return cursor.moveToFirst() ? normalizeDaily(task(cursor)) : null;
        }
    }

    public synchronized JSONArray list() throws IOException, JSONException {
        long expired = System.currentTimeMillis() - 7L * 24 * 60 * 60 * 1000;
        database().delete("schedules", "enabled=0 AND last_run_at>0 AND last_run_at<?", new String[]{String.valueOf(expired)});
        JSONArray out = new JSONArray();
        List<Task> tasks = new ArrayList<>();
        try (Cursor cursor = database().rawQuery("SELECT " + COLUMNS
                + " FROM schedules ORDER BY enabled DESC,next_run_at ASC,created_at DESC LIMIT 200", null)) {
            while (cursor.moveToNext()) tasks.add(task(cursor));
        }
        for (Task task : tasks) out.put(normalizeDaily(task).toJson());
        return out;
    }

    /** One started run: `source` is what started it and `cold` that the process was young enough
     *  to have been started for it, next to the time the run was due. */
    synchronized void log(Task task, String source, boolean cold) throws IOException {
        database().execSQL(LOG_INSERT, new Object[]{ System.currentTimeMillis(), task.id, task.title, task.kind,
                task.nextRunAt, source, cold ? 1 : 0 });
        database().execSQL("DELETE FROM schedule_log WHERE seq NOT IN "
                + "(SELECT seq FROM schedule_log ORDER BY seq DESC LIMIT " + LOG_KEEP + ")");
    }

    /** The newest runs, newest first: what the assistant reads to explain a late or missed task. */
    public synchronized JSONArray recent() throws IOException, JSONException {
        JSONArray out = new JSONArray();
        try (Cursor cursor = database().rawQuery(
                "SELECT at, title, kind, scheduled_at, source, cold FROM schedule_log ORDER BY seq DESC LIMIT 8", null)) {
            while (cursor.moveToNext()) {
                out.put(new JSONObject()
                        .put("title", cursor.getString(1))
                        .put("kind", cursor.getString(2))
                        .put("scheduledAt", cursor.getLong(3))
                        .put("startedAt", cursor.getLong(0))
                        .put("lateMs", cursor.getLong(0) - cursor.getLong(3))
                        .put("source", cursor.getString(4))
                        .put("cold", cursor.getInt(5) == 1));
            }
        }
        return out;
    }

    /** Whether alarms have shown they can start Craft themselves. The newest run that says
     *  something decides: an alarm that woke a young process proves it, a fallback or startup run
     *  means the alarm before it never arrived, and an alarm into a running app says nothing. */
    synchronized String wakeState() throws IOException {
        try (Cursor cursor = database().rawQuery(
                "SELECT source, cold FROM schedule_log ORDER BY seq DESC LIMIT " + LOG_KEEP, null)) {
            while (cursor.moveToNext()) {
                if (CraftScheduler.SOURCE_ALARM.equals(cursor.getString(0))) {
                    if (cursor.getInt(1) == 1) return "verified";
                } else {
                    return "failed";
                }
            }
        }
        return "unverified";
    }

    static boolean coldProcess() {
        return SystemClock.elapsedRealtime() - Process.getStartElapsedRealtime() < COLD_PROCESS_MS;
    }

    /** Upgrade rows written by the old completion-time algorithm without waiting for another run.
     *  Past rows stay overdue so startup can catch them up; future rows are re-armed by sync(). */
    private Task normalizeDaily(Task task) throws IOException {
        long now = System.currentTimeMillis();
        if (task.enabled && task.intervalUnit.isEmpty() && task.intervalMinutes == 1440 && task.nextRunAt > now) {
            long corrected = nextRunAt(task, now);
            if (corrected != task.nextRunAt) {
                ContentValues values = new ContentValues();
                values.put("next_run_at", corrected);
                database().update("schedules", values, "id=?", new String[]{task.id});
                task.nextRunAt = corrected;
            }
        }
        return task;
    }

    /** Records a result only while the task still exists; cancellation wins a concurrent model call. */
    synchronized boolean finish(String id, String result, String error) throws IOException {
        Task current = get(id);
        if (current == null || !current.enabled) return false;
        long now = System.currentTimeMillis();
        ContentValues values = new ContentValues();
        values.put("last_run_at", now);
        values.put("last_result", result == null ? "" : result);
        values.put("last_error", error == null ? "" : error);
        if (current.intervalValue == 0 && current.intervalMinutes == 0) {
            values.put("enabled", 0);
            values.put("next_run_at", 0L);
        } else {
            values.put("next_run_at", nextRunAt(current, now));
        }
        return database().update("schedules", values, "id=? AND enabled=1", new String[]{id}) == 1;
    }

    /** Day and month tasks advance from the original local-time anchor without accumulating calendar
     *  drift. Legacy daily rows retain their normalized wall-clock behavior; other intervals retain
     *  their fixed spacing. */
    static long nextRunAt(ScheduleStore.Task task, long now) {
        if ("days".equals(task.intervalUnit) || "months".equals(task.intervalUnit)) {
            int field = "days".equals(task.intervalUnit) ? Calendar.DAY_OF_YEAR : Calendar.MONTH;
            Calendar next = Calendar.getInstance();
            for (int occurrence = 1; ; occurrence++) {
                next.setTimeInMillis(task.runAt);
                next.add(field, Math.multiplyExact(task.intervalValue, occurrence));
                long nextRunAt = next.getTimeInMillis();
                if (nextRunAt > now) return nextRunAt;
            }
        }
        if (task.intervalUnit.isEmpty() && task.intervalMinutes == 1440) {
            Calendar anchor = Calendar.getInstance();
            anchor.setTimeInMillis(task.runAt);
            Calendar next = Calendar.getInstance();
            next.setTimeInMillis(now);
            next.set(Calendar.HOUR_OF_DAY, anchor.get(Calendar.HOUR_OF_DAY));
            next.set(Calendar.MINUTE, anchor.get(Calendar.MINUTE));
            next.set(Calendar.SECOND, 0);
            next.set(Calendar.MILLISECOND, 0);
            if (next.getTimeInMillis() <= now) next.add(Calendar.DAY_OF_YEAR, 1);
            return next.getTimeInMillis();
        }
        long interval = task.intervalMinutes * 60_000L;
        long nextRunAt = task.nextRunAt;
        do {
            nextRunAt += interval;
        } while (nextRunAt <= now);
        return nextRunAt;
    }

    synchronized void cancel(String id) throws IOException {
        database().delete("schedules", "id=?", new String[]{id});
    }

    private SQLiteDatabase database() throws IOException {
        return store.database.database();
    }

    private static Task task(Cursor cursor) {
        Task task = new Task();
        task.id = cursor.getString(0);
        task.title = cursor.getString(1);
        task.brief = cursor.getString(2);
        task.kind = cursor.getString(3);
        task.runAt = cursor.getLong(4);
        task.nextRunAt = cursor.getLong(5);
        task.intervalMinutes = cursor.getInt(6);
        task.intervalValue = cursor.getInt(7);
        task.intervalUnit = cursor.getString(8);
        task.enabled = cursor.getInt(9) == 1;
        task.createdAt = cursor.getLong(10);
        task.lastRunAt = cursor.getLong(11);
        task.lastResult = cursor.getString(12);
        task.lastError = cursor.getString(13);
        return task;
    }
}
