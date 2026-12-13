package app.craft.android.schedule;

import android.app.Activity;
import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.util.Log;

/** Exact alarms for scheduled tasks. setExactAndAllowWhileIdle fires through Doze and screen-off.
 *  SCHEDULE_EXACT_ALARM is denied by default to apps targeting 33+ on Android 14+, so
 *  requestAccess() opens the system's access page and the permission-state broadcast re-arms the
 *  alarms; until then they degrade to inexact-but-while-idle instead of failing. Short reminders
 *  finish in the receiver; longer agent work is enqueued as expedited work. Alarms die with
 *  force-stop — the boot receiver and app start re-sync from craft.db. */
public final class ScheduleAlarms {
    static final String ACTION = "app.craft.android.SCHEDULE_ALARM";
    static final String EXTRA_TASK_ID = "taskId";
    private static final String TAG = "CraftSchedule";

    private ScheduleAlarms() {}

    static void schedule(Context context, String id, long when) {
        AlarmManager manager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (manager == null) return;
        PendingIntent alarm = pendingIntent(context, id);
        try {
            if (Build.VERSION.SDK_INT >= 31 && !manager.canScheduleExactAlarms()) {
                Log.i(TAG, "exact alarms not granted; inexact alarm for " + id);
                manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, when, alarm);
            } else {
                manager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, when, alarm);
            }
        } catch (SecurityException error) {
            // The exact-alarm grant disappeared mid-flight; the inexact alarm still fires.
            manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, when, alarm);
            Log.w(TAG, "Exact alarm unavailable, using inexact", error);
        }
    }

    /** The grant is missing: open the system's "Alarms & reminders" page for this app. Nothing
     *  happens below Android 12, with the grant, or where the platform has no such page. */
    public static void requestAccess(Activity activity) {
        AlarmManager manager = (AlarmManager) activity.getSystemService(Context.ALARM_SERVICE);
        if (Build.VERSION.SDK_INT < 31 || manager.canScheduleExactAlarms()) return;
        Intent page = new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                Uri.parse("package:" + activity.getPackageName()));
        activity.runOnUiThread(() -> {
            try {
                activity.startActivity(page);
            } catch (ActivityNotFoundException error) {
                Log.w(TAG, "This device has no exact alarm access page", error);
            }
        });
    }

    static void cancel(Context context, String id) {
        AlarmManager manager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (manager != null) manager.cancel(pendingIntent(context, id));
    }

    private static PendingIntent pendingIntent(Context context, String id) {
        Intent intent = new Intent(ACTION)
                .setClass(context, ScheduleReceiver.class)
                .putExtra(EXTRA_TASK_ID, id);
        return PendingIntent.getBroadcast(context, id.hashCode(), intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}