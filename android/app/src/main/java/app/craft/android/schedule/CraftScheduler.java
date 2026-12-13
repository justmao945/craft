package app.craft.android.schedule;

import app.craft.android.store.CraftStore;

import android.content.Context;

import androidx.work.BackoffPolicy;
import androidx.work.Data;
import androidx.work.ExistingWorkPolicy;
import androidx.work.OneTimeWorkRequest;
import androidx.work.OutOfQuotaPolicy;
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
 *  cleared while the app's background network was blocked — both are gone. Short reminders finish
 *  directly in the alarm receiver; agent work uses expedited WorkManager execution. The worker
 *  owns model retries and result notifications. Alarms do not survive force-stop; the boot receiver
 *  and app start re-sync them. */
public final class CraftScheduler {
    /** What started a run: the alarm is on time; the others explain a late one. */
    static final String SOURCE_ALARM = "alarm";
    static final String SOURCE_FALLBACK = "fallback";
    /** App start, boot or a grant change, catching up a task whose alarm never arrived. */
    static final String SOURCE_STARTUP = "startup";
    /** The fallback waits this long past the due time. Due together with the alarm, it could start
     *  an agent run first, as plain work that cannot get the foreground service an alarm-started
     *  run gets; now the alarm starts the run and the fallback steps in only when it did not. */
    private static final long FALLBACK_GRACE_MS = 60_000L;

    private CraftScheduler() {}

    public static ScheduleStore.Task create(Context context, CraftStore store, String title, String brief, String kind,
            long runAt, int intervalValue, String intervalUnit) throws IOException {
        ScheduleStore.Task task = store.schedules.create(title, brief, kind, runAt, intervalValue, intervalUnit);
        try {
            enqueueDelayed(context, task.id, task.runAt, ExistingWorkPolicy.REPLACE);
            ScheduleAlarms.schedule(context, task.id, task.runAt);
            return task;
        } catch (RuntimeException error) {
            store.schedules.cancel(task.id);
            throw error;
        }
    }

    public static void cancel(Context context, CraftStore store, String id) throws IOException {
        WorkManager.getInstance(context).cancelUniqueWork(workName(id));
        ScheduleAlarms.cancel(context, id);
        store.schedules.cancel(id);
    }

    /** Alarm fire: reminders complete inside the broadcast's temporary execution window. Agent
     *  work becomes expedited; a stale alarm must not run a recurrence whose next time is armed. */
    public static void trigger(Context context, String id) {
        try {
            CraftStore store = new CraftStore(context);
            ScheduleStore.Task task = store.schedules.get(id);
            if (task == null || !task.enabled || task.nextRunAt > System.currentTimeMillis()
                    || running(context, id)) return;
            if (ScheduleStore.REMINDER.equals(task.kind)) {
                WorkManager.getInstance(context).cancelUniqueWork(workName(id));
                if (store.schedules.finish(id, task.brief, "")) {
                    store.schedules.log(task, SOURCE_ALARM, ScheduleStore.coldProcess());
                    ScheduleNotifications.show(context, task, task.brief, "");
                }
                armNextRun(context, store.schedules.get(id));
            } else {
                runNow(context, id, SOURCE_ALARM);
            }
        } catch (Exception error) {
            Log.w("CraftSchedule", "trigger failed for " + id, error);
        }
    }

    /** Boot, app start or an exact-alarm grant change: catch up tasks whose time passed while
     *  nothing could fire, and arm the rest. Idempotent; safe on every start. */
    public static void sync(Context context) {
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
                if (nextRunAt <= now) {
                    runNow(context, id, SOURCE_STARTUP);
                } else {
                    ScheduleAlarms.schedule(context, id, nextRunAt);
                    enqueueDelayed(context, id, nextRunAt, ExistingWorkPolicy.REPLACE);
                }
            }
        } catch (Exception error) {
            // Scheduling is best-effort here; the next start or boot tries again.
            Log.w("CraftSchedule", "sync failed", error);
        }
    }

    /** After a run finished: recurring tasks arm their next alarm and delayed fallback. Appending
     *  keeps the currently finishing worker alive instead of replacing it with its successor. */
    public static void armNextRun(Context context, ScheduleStore.Task task) {
        if (task != null && task.enabled && task.nextRunAt > 0) {
            ScheduleAlarms.schedule(context, task.id, task.nextRunAt);
            enqueueDelayed(context, task.id, task.nextRunAt, ExistingWorkPolicy.APPEND_OR_REPLACE);
        }
    }

    private static void runNow(Context context, String id, String source) {
        Log.i("CraftSchedule", "running now (" + source + "): " + id);
        OneTimeWorkRequest request = new OneTimeWorkRequest.Builder(ScheduledTaskWorker.class)
                .setInputData(input(id, source, ScheduleStore.coldProcess()))
                .setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
                .build();
        WorkManager.getInstance(context).enqueueUniqueWork(workName(id), ExistingWorkPolicy.REPLACE, request);
    }

    /** The delayed fallback: when the alarm is not delivered the job still fires, a grace period
     *  late. The alarm replaces it with immediate work; recurrence appends the next fallback
     *  after the current worker. */
    private static void enqueueDelayed(Context context, String id, long runAt, ExistingWorkPolicy policy) {
        long delay = Math.max(0, runAt + FALLBACK_GRACE_MS - System.currentTimeMillis());
        OneTimeWorkRequest request = new OneTimeWorkRequest.Builder(ScheduledTaskWorker.class)
                .setInputData(input(id, SOURCE_FALLBACK, false))
                .setInitialDelay(delay, TimeUnit.MILLISECONDS)
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
                .build();
        WorkManager.getInstance(context).enqueueUniqueWork(workName(id), policy, request);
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

    private static Data input(String id, String source, boolean cold) {
        return new Data.Builder()
                .putString(ScheduledTaskWorker.TASK_ID, id)
                .putString(ScheduledTaskWorker.SOURCE, source)
                .putBoolean(ScheduledTaskWorker.COLD, cold)
                .build();
    }

    private static String workName(String id) {
        return "craft-schedule-" + id;
    }
}