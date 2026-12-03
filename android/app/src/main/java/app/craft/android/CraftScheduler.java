package app.craft.android;

import android.content.Context;

import androidx.work.BackoffPolicy;
import androidx.work.Constraints;
import androidx.work.Data;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import androidx.work.WorkRequest;

import java.io.IOException;
import java.util.concurrent.TimeUnit;

/** Registers durable rows with Android's persistent WorkManager scheduler. */
final class CraftScheduler {
    private CraftScheduler() {}

    static ScheduleStore.Task create(Context context, CraftStore store, String title, String brief, String kind,
            long runAt, int intervalMinutes) throws IOException {
        ScheduleStore.Task task = store.schedules.create(title, brief, kind, runAt, intervalMinutes);
        try {
            enqueue(context, task);
            return task;
        } catch (RuntimeException error) {
            store.schedules.cancel(task.id);
            throw error;
        }
    }

    static void cancel(Context context, CraftStore store, String id) throws IOException {
        WorkManager.getInstance(context).cancelUniqueWork(workName(id));
        store.schedules.cancel(id);
    }

    private static void enqueue(Context context, ScheduleStore.Task task) {
        Data input = new Data.Builder().putString(ScheduledTaskWorker.TASK_ID, task.id).build();
        Constraints constraints = new Constraints.Builder()
                .setRequiredNetworkType(ScheduleStore.AGENT.equals(task.kind) ? NetworkType.CONNECTED : NetworkType.NOT_REQUIRED)
                .build();
        long delay = Math.max(0, task.runAt - System.currentTimeMillis());
        WorkManager manager = WorkManager.getInstance(context);
        if (task.intervalMinutes > 0) {
            PeriodicWorkRequest request = new PeriodicWorkRequest.Builder(ScheduledTaskWorker.class,
                    task.intervalMinutes, TimeUnit.MINUTES)
                    .setInputData(input)
                    .setConstraints(constraints)
                    .setInitialDelay(delay, TimeUnit.MILLISECONDS)
                    .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
                    .build();
            manager.enqueueUniquePeriodicWork(workName(task.id), ExistingPeriodicWorkPolicy.REPLACE, request);
        } else {
            OneTimeWorkRequest request = new OneTimeWorkRequest.Builder(ScheduledTaskWorker.class)
                    .setInputData(input)
                    .setConstraints(constraints)
                    .setInitialDelay(delay, TimeUnit.MILLISECONDS)
                    .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
                    .build();
            manager.enqueueUniqueWork(workName(task.id), ExistingWorkPolicy.REPLACE, request);
        }
    }

    private static String workName(String id) {
        return "craft-schedule-" + id;
    }
}
