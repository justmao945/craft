package app.craft.android.agent;

import app.craft.android.MainActivity;
import app.craft.android.R;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.ServiceCompat;

/**
 * Keeps the process alive while an agent works. A cached app is frozen or killed shortly after it
 * leaves the screen, which stops the WebView's JavaScript with it; a foreground service is not
 *  cached, and its notification shows only that work is running. A partial wake lock keeps the CPU,
 *  and with it the model stream, running with the screen off. The page starts and stops the service
 *  through CraftForegroundPlugin. It
 * does not outlive the task being swiped away: the WebView it serves goes with that.
 */
public class AgentService extends Service {

    static final String ACTION_STOP = "app.craft.android.agent.STOP";
    /** Runs when the user stops the agents from the notification; the plugin sets it. */
    static volatile Runnable stopAction;

    private static final String CHANNEL = "agent";
    private static final String DONE_CHANNEL = "agent_done";
    private static final int WORKING_NOTIFICATION = 1;
    /** The running service, used to release its notification and wake lock when work ends. */
    private static volatile AgentService active;
    private PowerManager.WakeLock wakeLock;
    private WifiManager.WifiLock wifiLock;

    /** Creates both channels: the silent working one and the result one the plugin posts after release. */
    static void createChannels(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL, context.getString(R.string.agent_channel), NotificationManager.IMPORTANCE_LOW));
        manager.createNotificationChannel(new NotificationChannel(DONE_CHANNEL, context.getString(R.string.agent_done_channel), NotificationManager.IMPORTANCE_DEFAULT));
    }

    /** Work is over: remove the running notice now, while the plugin's short service grace still runs. */
    static void finish() {
        AgentService service = active;
        if (service == null) return;
        ServiceCompat.stopForeground(service, ServiceCompat.STOP_FOREGROUND_REMOVE);
        NotificationManagerCompat.from(service).cancel(WORKING_NOTIFICATION);
        if (service.wakeLock != null && service.wakeLock.isHeld()) service.wakeLock.release();
        if (service.wifiLock != null && service.wifiLock.isHeld()) service.wifiLock.release();
    }

    @Override
    public void onCreate() {
        super.onCreate();
        createChannels(this);
    }

    @SuppressWarnings("deprecation")
    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            Runnable stop = stopAction;
            if (stop != null) stop.run();
            stopSelf();
            return START_NOT_STICKY;
        }
        // Nothing restarts the service on its own: the agents it serves live in the WebView, and
        // if the process went, so did they.
        int type = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ? ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC : 0;
        active = this;
        ServiceCompat.startForeground(this, WORKING_NOTIFICATION,
                notification(this, getString(R.string.agent_working), true), type);
        if (wakeLock == null) {
            wakeLock = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Craft:agent");
            wakeLock.setReferenceCounted(false);
        }
        if (!wakeLock.isHeld()) wakeLock.acquire();
        WifiManager wifi = getApplicationContext().getSystemService(WifiManager.class);
        if (wifi != null) {
            if (wifiLock == null) {
                wifiLock = wifi.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "Craft:agent-wifi");
                wifiLock.setReferenceCounted(false);
            }
            if (!wifiLock.isHeld()) wifiLock.acquire();
        }
        return START_NOT_STICKY;
    }

    /** Android 15 ends a data-sync service after six hours in a day; nothing here can keep it past that. */
    @Override
    public void onTimeout(int startId) {
        stopSelf();
    }

    @Override
    public void onDestroy() {
        if (active == this) active = null;
        NotificationManagerCompat.from(this).cancel(WORKING_NOTIFICATION);
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        if (wifiLock != null && wifiLock.isHeld()) wifiLock.release();
        super.onDestroy();
    }

    /** A Craft notification with `text` that opens the app; one for work under way also offers Stop. */
    static Notification notification(Context context, String text, boolean working) {
        Intent openApp = MainActivity.notificationIntent(context);
        PendingIntent open = PendingIntent.getActivity(context, 0, openApp,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, working ? CHANNEL : DONE_CHANNEL)
                .setSmallIcon(R.drawable.ic_notification)
                .setContentTitle(context.getString(R.string.app_name))
                .setContentText(text)
                .setContentIntent(open)
                .setOnlyAlertOnce(working)
                .setSilent(working)
                .setShowWhen(!working);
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
