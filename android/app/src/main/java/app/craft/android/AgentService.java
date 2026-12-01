package app.craft.android;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;

/**
 * Keeps the process alive while an agent works. A cached app is frozen or killed shortly after it
 * leaves the screen, which stops the WebView's JavaScript with it; a foreground service is not
 * cached, and its notification shows the user why. A partial wake lock keeps the CPU, and with it
 * the model stream, running with the screen off. The page starts and stops the service through
 * CraftForegroundPlugin. It does not outlive the task being swiped away: the WebView it serves
 * goes with that.
 */
public class AgentService extends Service {

    static final String ACTION_STOP = "app.craft.android.agent.STOP";
    static final String EXTRA_TEXT = "text";
    /** Runs when the user stops the agents from the notification; the plugin sets it. */
    static volatile Runnable stopAction;

    private static final String CHANNEL = "agent";
    private static final int WORKING_NOTIFICATION = 1;
    private PowerManager.WakeLock wakeLock;

    @Override
    public void onCreate() {
        super.onCreate();
        NotificationChannel channel = new NotificationChannel(CHANNEL, getString(R.string.agent_channel), NotificationManager.IMPORTANCE_LOW);
        getSystemService(NotificationManager.class).createNotificationChannel(channel);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            Runnable stop = stopAction;
            if (stop != null) stop.run();
            stopSelf();
            return START_NOT_STICKY;
        }
        String text = intent == null ? null : intent.getStringExtra(EXTRA_TEXT);
        // Nothing restarts the service on its own: the agents it serves live in the WebView, and
        // if the process went, so did they.
        int type = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ? ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC : 0;
        ServiceCompat.startForeground(this, WORKING_NOTIFICATION, notification(this, text != null ? text : getString(R.string.agent_working), true), type);
        if (wakeLock == null) {
            wakeLock = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Craft:agent");
            wakeLock.setReferenceCounted(false);
        }
        if (!wakeLock.isHeld()) wakeLock.acquire();
        return START_NOT_STICKY;
    }

    /** Android 15 ends a data-sync service after six hours in a day; nothing here can keep it past that. */
    @Override
    public void onTimeout(int startId) {
        stopSelf();
    }

    @Override
    public void onDestroy() {
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        super.onDestroy();
    }

    /** A Craft notification with `text` that opens the app; one for work under way also offers Stop. */
    static Notification notification(Context context, String text, boolean working) {
        PendingIntent open = PendingIntent.getActivity(context, 0, new Intent(context, MainActivity.class),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL)
                .setSmallIcon(R.drawable.ic_notification)
                .setContentTitle(context.getString(R.string.app_name))
                .setContentText(text)
                .setContentIntent(open)
                .setOnlyAlertOnce(true)
                .setSilent(true)
                .setShowWhen(false);
        if (working) {
            PendingIntent stop = PendingIntent.getService(context, 1, new Intent(context, AgentService.class).setAction(ACTION_STOP),
                    PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            builder.setOngoing(true).addAction(0, context.getString(R.string.agent_stop), stop);
        } else {
            builder.setAutoCancel(true);
        }
        return builder.build();
    }

    @Override
    public @Nullable IBinder onBind(Intent intent) {
        return null;
    }
}
