package app.craft.android.schedule;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Alarm, boot or exact-alarm grant broadcast: durable work leaves the main thread immediately,
 *  and goAsync() keeps the process at broadcast priority until that thread is done. */
public final class ScheduleReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        Context app = context.getApplicationContext();
        String id = intent == null ? null : intent.getStringExtra(ScheduleAlarms.EXTRA_TASK_ID);
        PendingResult pending = goAsync();
        new Thread(() -> {
            try {
                if (id == null) CraftScheduler.sync(app);
                else CraftScheduler.trigger(app, id);
            } finally {
                if (pending != null) pending.finish();
            }
        }, "craft-schedule").start();
    }
}