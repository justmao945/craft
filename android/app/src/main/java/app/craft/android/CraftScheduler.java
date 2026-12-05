package app.craft.android;

import android.content.Context;

import androidx.work.BackoffPolicy;
import androidx.work.Data;
import androidx.work.ExistingWorkPolicy;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkInfo;
import androidx.work.WorkManager;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.IOException;
import java.util.List;
import java.util.concurrent.TimeUnit;

/** Schedules durable tasks: craft.db owns the rows, an exact alarm is the primary trigger and a
 *  delayed WorkManager job is the late fallback. WorkManager alone deferred tasks under Doze and
 *  battery management (tasks fired hours late or never), and its CONNECTED constraint never
 *  cleared while the app's background network was blocked — both are gone. The alarm only pulls
 *  the work forward; the worker still owns execution, retries and notifications. Alarms do not
 *  survive force-stop; the boot receiver and app start re-sync them. */
final class CraftScheduler {
    private CraftScheduler() {}

    static ScheduleStore.Task create(Context context, CraftStore store, String title, String brief, String kind,
            long runAt, int intervalMinutes) throws IOException {
        ScheduleStore.Task task = store.schedules.create(title, brief, kind, runAt, intervalMinutes);
        try {
            enqueueDelayed(context, task.id, task.runAt);
            ScheduleAlarms.schedule(context, task.id, task.runAt);
            return task;
        } catch (RuntimeException error) {
            store.schedules.cancel(task.id);
            throw error;
        }
    }

    static void cancel(Context context, CraftStore store, String id) throws IOException {
        WorkManager.getInstance(context).cancelUniqueWork(workName(id));
        ScheduleAlarms.cancel(context, id);
        store.schedules.cancel(id);
    }

    /** Alarm fire: pull the due task forward, unless its fallback job is already running. */
    static void trigger(Context context, String id) {
        try {
            CraftStore store = new CraftStore(context);
            ScheduleStore.Task task = store.schedules.get(id);
            if (task == null || !task.enabled || running(context, id)) return;
            runNow(context, id);
        } catch (Exception error) {
            Log.w("CraftSchedule", "trigger failed for " + id, error);
        }
    }

    /** Boot, app start or an exact-alarm grant change: catch up tasks whose time passed while
     *  nothing could fire, and arm the rest. Idempotent; safe on every start. */
    static void sync(Context context) {
        try {
            CraftStore store = new CraftStore(context);
            JSONArray tasks = store.schedules.list();
            Log.i("CraftSchedule", "syncing " + tasks.length() + " tasks");
            long now = System.currentTimeMillis();
            for (int i = 0; i < tasks.length(); i++) {
                JSONObject row = tasks.getJSONObject(i);
                if (!row.optBoolean("enabled", false)) continue;
                String id = row.getString("id");
                if (running(context, id)) continue;
                long nextRunAt = row.optLong("nextRunAt");
                if (nextRunAt <= now) runNow(context, id);
                else ScheduleAlarms.schedule(context, id, nextRunAt);
            }
        } catch (Exception error) {
            // Scheduling is best-effort here; the next start or boot tries again.
            Log.w("CraftSchedule", "sync failed", error);
        }
    }

    /** After a run finished: recurring tasks arm their next alarm (the worker owns the row update,
     *  finish() moved nextRunAt forward). */
    static void armNextRun(Context context, ScheduleStore.Task task) {
        if (task != null && task.enabled && task.nextRunAt > 0) {
            ScheduleAlarms.schedule(context, task.id, task.nextRunAt);
        }
    }

    private static void runNow(Context context, String id) {
        Log.i("CraftSchedule", "running now: " + id);
        OneTimeWorkRequest request = new OneTimeWorkRequest.Builder(ScheduledTaskWorker.class)
                .setInputData(input(id))
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
                .build();
        WorkManager.getInstance(context).enqueueUniqueWork(workName(id), ExistingWorkPolicy.REPLACE, request);
    }

    /** The delayed fallback: if the alarm is missed the job still fires, late. REPLACE keeps one
     *  job per task; the alarm trigger replaces this one with an immediate run. */
    private static void enqueueDelayed(Context context, String id, long runAt) {
        long delay = Math.max(0, runAt - System.currentTimeMillis());
        OneTimeWorkRequest request = new OneTimeWorkRequest.Builder(ScheduledTaskWorker.class)
                .setInputData(input(id))
                .setInitialDelay(delay, TimeUnit.MILLISECONDS)
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
                .build();
        WorkManager.getInstance(context).enqueueUniqueWork(workName(id), ExistingWorkPolicy.REPLACE, request);
    }

    /** A worker is mid-run for this task: replacing it would run the brief twice and notify twice. */
    private static boolean running(Context context, String id) {
        try {
            List<WorkInfo> infos = WorkManager.getInstance(context).getWorkInfosForUniqueWork(workName(id)).get();
            for (WorkInfo info : infos) {
                if (info.getState() == WorkInfo.State.RUNNING) return true;
            }
        } catch (Exception error) {
            Log.w("CraftSchedule", "could not read the work state of " + id, error);
        }
        return false;
    }

    private static Data input(String id) {
        return new Data.Builder().putString(ScheduledTaskWorker.TASK_ID, id).build();
    }

    private static String workName(String id) {
        return "craft-schedule-" + id;
    }
}