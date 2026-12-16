package app.craft.android.schedule;

import app.craft.android.MainActivity;
import app.craft.android.R;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.work.ForegroundInfo;

/** One-shot reminder/result notifications and the temporary foreground notification shown while
 *  a scheduled agent call is running (including WorkManager's pre-Android 12 compatibility path). */
final class ScheduleNotifications {
    private static final String CHANNEL = "schedules";
    private static final String WORK_CHANNEL = "schedules-work";
    /** The task UUID is the notification tag, so results never collide with runs or other tasks. */
    private static final int RESULT_NOTIFICATION = 20_000;

    private ScheduleNotifications() {}

    /** Required by WorkManager when expedited work uses a foreground service before Android 12. */
    static ForegroundInfo foreground(Context context, ScheduleStore.Task task) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(WORK_CHANNEL,
                context.getString(R.string.agent_channel), NotificationManager.IMPORTANCE_LOW));
        NotificationCompat.Builder notification = new NotificationCompat.Builder(context, WORK_CHANNEL)
                .setSmallIcon(R.drawable.ic_notification)
                .setContentTitle(task.title)
                .setContentText(context.getString(R.string.agent_working))
                .setContentIntent(openTask(context, task))
                .setOngoing(true)
                .setOnlyAlertOnce(true);
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                ? new ForegroundInfo(notificationId(task), notification.build(),
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
                : new ForegroundInfo(notificationId(task), notification.build());
    }

    static void show(Context context, ScheduleStore.Task task, String result, String error) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL,
                context.getString(R.string.schedule_channel), NotificationManager.IMPORTANCE_DEFAULT));
        PendingIntent pending = openTask(context, task);
        String text = error == null || error.isEmpty() ? result : context.getString(R.string.schedule_failed) + "\n" + error;
        NotificationCompat.Builder notification = new NotificationCompat.Builder(context, CHANNEL)
                .setSmallIcon(R.drawable.ic_notification)
                .setContentTitle(task.title)
                .setContentText(text)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
                .setContentIntent(pending)
                .setAutoCancel(true);
        try {
            NotificationManagerCompat.from(context).notify(task.id, RESULT_NOTIFICATION, notification.build());
        } catch (SecurityException ignored) {
            // The result remains in craft.db when notification permission is denied.
        }
    }

    private static PendingIntent openTask(Context context, ScheduleStore.Task task) {
        Intent open = MainActivity.scheduleNotificationIntent(context, task.id);
        return PendingIntent.getActivity(context, task.id.hashCode(), open,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private static int notificationId(ScheduleStore.Task task) {
        return 10_000 + (task.id.hashCode() & 0x7fff);
    }
}
