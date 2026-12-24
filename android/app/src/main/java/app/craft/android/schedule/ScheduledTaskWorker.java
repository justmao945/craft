package app.craft.android.schedule;

import app.craft.android.R;
import app.craft.android.store.CraftStore;

import android.content.Context;
import android.util.Log;

import androidx.annotation.NonNull;
import androidx.work.ForegroundInfo;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

import java.io.IOException;

/** Executes a durable reminder or schedules an independent model prompt without a live WebView. */
public final class ScheduledTaskWorker extends Worker {
    static final String TASK_ID = "taskId";
    /** What started the run (a CraftScheduler source) and whether the process was young when it was queued. */
    static final String SOURCE = "source";
    static final String COLD = "cold";
    private static final String TAG = "CraftSchedule";

    private volatile ScheduledAgentRunner.RunControl control;

    public ScheduledTaskWorker(@NonNull Context context, @NonNull WorkerParameters parameters) {
        super(context, parameters);
    }

    @Override
    public void onStopped() {
        ScheduledAgentRunner.RunControl current = control;
        if (current != null) current.cancel();
        super.onStopped();
    }

    @NonNull
    @Override
    public ForegroundInfo getForegroundInfo() {
        String id = getInputData().getString(TASK_ID);
        ScheduleStore.Task task = null;
        if (id != null) {
            try {
                task = CraftStore.get(getApplicationContext()).schedules.get(id);
            } catch (IOException ignored) {
                // The worker still reports its storage error from doWork().
            }
        }
        if (task == null) {
            task = new ScheduleStore.Task();
            task.id = id == null ? "scheduled-task" : id;
            task.title = getApplicationContext().getString(R.string.schedule_channel);
        }
        return ScheduleNotifications.foreground(getApplicationContext(), task);
    }

    @NonNull
    @Override
    public Result doWork() {
        String id = getInputData().getString(TASK_ID);
        if (id == null) return Result.failure();
        CraftStore store = CraftStore.get(getApplicationContext());
        ScheduleStore.Task task;
        try {
            task = store.schedules.get(id);
        } catch (IOException error) {
            return Result.failure();
        }
        if (task == null || !task.enabled) return Result.success();

        ScheduledAgentRunner.RunControl run = new ScheduledAgentRunner.RunControl();
        run.bindThread(Thread.currentThread());
        control = run;
        try {
            if (isStopped()) {
                run.cancel();
                return Result.failure();
            }
            if (getRunAttemptCount() == 0) {
                try {
                    store.schedules.log(task, getInputData().getString(SOURCE), getInputData().getBoolean(COLD, false));
                } catch (IOException error) {
                    // The run still counts; only the record of how it started is lost.
                    Log.w(TAG, "could not record the start of " + id, error);
                }
            }
            if (ScheduleStore.AGENT.equals(task.kind)) {
                try {
                    // Only the active model call needs foreground execution. The exact alarm still
                    // determines the start time; this keeps the process/network alive until it ends.
                    setForegroundAsync(getForegroundInfo()).get();
                } catch (InterruptedException error) {
                    Thread.currentThread().interrupt();
                    return Result.failure();
                } catch (java.util.concurrent.ExecutionException | RuntimeException error) {
                    // A fallback job may not be eligible to start a foreground service. It can still
                    // run normally; the exact-alarm path is allowed by Android's FGS exemption.
                    Log.w(TAG, "Could not start scheduled foreground work", error);
                }
            }
            try {
                String result = ScheduleStore.AGENT.equals(task.kind)
                        ? ScheduledAgentRunner.runAgent(store, task.brief, id, run) : task.brief;
                return complete(store, task, id, result, "");
            } catch (Exception error) {
                if (run.isCancelled() || ScheduledAgentRunner.isCancellation(error)) return Result.failure();
                if (getRunAttemptCount() < 2 && ScheduledAgentRunner.retryable(error)) return Result.retry();
                String message = ScheduledAgentProtocol.errorMessage(error);
                try {
                    return complete(store, task, id, "", message);
                } catch (IOException storageError) {
                    return Result.failure();
                }
            }
        } finally {
            run.shutdown();
            if (control == run) control = null;
            if (run.isCancelled()) Thread.interrupted();
        }
    }

    /** Records the outcome, notifies, and arms a recurring task's next run — after a failure too,
     *  else one bad run silences the series until the next app start or boot. */
    private Result complete(CraftStore store, ScheduleStore.Task task, String id, String result, String error)
            throws IOException {
        if (store.schedules.finish(id, result, error)) {
            ScheduleNotifications.show(getApplicationContext(), task, result, error);
        }
        CraftScheduler.armNextRun(getApplicationContext(), store.schedules.get(id));
        return Result.success();
    }
}
