package app.craft.android;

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
        Intent open = new Intent(context, MainActivity.class)
                .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pending = PendingIntent.getActivity(context, task.id.hashCode(), open,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        String text = error == null || error.isEmpty() ? result : context.getString(R.string.schedule_failed) + "\n" + error;
        NotificationCompat.Builder notification = new NotificationCompat.Builder(context, CHANNEL)
                .setSmallIcon(R.drawable.ic_notification)
                .setContentTitle(task.title)
                .setContentText(text)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
                .setContentIntent(pending)
                .setAutoCancel(true)
                .setOnlyAlertOnce(true);
        try {
            NotificationManagerCompat.from(context).notify(notificationId(task), notification.build());
        } catch (SecurityException ignored) {
            // The result remains in craft.db when notification permission is denied.
        }
    }

    private static int notificationId(ScheduleStore.Task task) {
        return 10_000 + (task.id.hashCode() & 0x7fff);
    }
}
