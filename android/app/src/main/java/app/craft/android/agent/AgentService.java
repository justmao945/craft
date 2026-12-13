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
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.text.format.DateFormat;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.ServiceCompat;

import java.util.Date;

/**
 * Keeps the process alive while an agent works. A cached app is frozen or killed shortly after it
 * leaves the screen, which stops the WebView's JavaScript with it; a foreground service is not
 * cached, and its notification shows the user why. The notification names the step the page last
 * reported and refreshes its time every 15s, so a stale time is the honest sign of a frozen
 * process. A partial wake lock keeps the CPU, and with it the model stream, running with the
 * screen off. The page starts, updates and stops the service through CraftForegroundPlugin. It
 * does not outlive the task being swiped away: the WebView it serves goes with that.
 */
public class AgentService extends Service {

    static final String ACTION_STOP = "app.craft.android.agent.STOP";
    static final String EXTRA_TEXT = "text";
    /** Runs when the user stops the agents from the notification; the plugin sets it. */
    static volatile Runnable stopAction;

    private static final String CHANNEL = "agent";
    private static final String DONE_CHANNEL = "agent_done";
    private static final int WORKING_NOTIFICATION = 1;
    /** Refreshes the working notification; the embedded time shows whether the process still runs. */
    private static final long HEARTBEAT_MS = 15_000;
    /** The running service; the page pushes live steps through it. */
    private static volatile AgentService active;
    /** The latest step, including one reported before onStartCommand has made the service active. */
    private static volatile String pendingStatus = "";
    private final Handler handler = new Handler(Looper.getMainLooper());
    /** The step the page last reported; the heartbeat repeats it with the current time. */
    private String status = "";
    /** While work is under way here; a late page update must not resurrect the notification. */
    private boolean foreground;
    private PowerManager.WakeLock wakeLock;

    private final Runnable heartbeat = new Runnable() {
        @Override
        public void run() {
            if (!foreground) return;
            postWorking();
            handler.postDelayed(this, HEARTBEAT_MS);
        }
    };

    /** Creates both channels: the silent working one and the result one the plugin posts after release. */
    static void createChannels(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL, context.getString(R.string.agent_channel), NotificationManager.IMPORTANCE_LOW));
        manager.createNotificationChannel(new NotificationChannel(DONE_CHANNEL, context.getString(R.string.agent_done_channel), NotificationManager.IMPORTANCE_DEFAULT));
    }

    /** A step reported by the page; ignored once the work it belongs to has ended. */
    static void setStatus(String text) {
        pendingStatus = text == null ? "" : text;
        AgentService service = active;
        if (service == null || !service.foreground) return;
        service.status = pendingStatus;
        service.postWorking();
    }

    /** Work is over: remove the live step now, while the plugin's short service grace still runs. */
    static void finish() {
        pendingStatus = "";
        AgentService service = active;
        if (service == null) return;
        service.foreground = false;
        service.status = "";
        service.handler.removeCallbacks(service.heartbeat);
        ServiceCompat.stopForeground(service, ServiceCompat.STOP_FOREGROUND_REMOVE);
        NotificationManagerCompat.from(service).cancel(WORKING_NOTIFICATION);
        if (service.wakeLock != null && service.wakeLock.isHeld()) service.wakeLock.release();
    }

    /** {@code HH:mm · step}: the heartbeat keeps the time fresh, so a frozen process shows a stale one. */
    private String workingText() {
        String step = status.isEmpty() ? getString(R.string.agent_working) : status;
        return DateFormat.getTimeFormat(this).format(new Date()) + " · " + step;
    }

    private void postWorking() {
        if (!foreground) return;
        NotificationManagerCompat.from(this).notify(WORKING_NOTIFICATION, notification(this, workingText(), true));
    }

    @Override
    public void onCreate() {
        super.onCreate();
        createChannels(this);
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
        if (text != null) status = text;
        // JS posts its first real step immediately after starting the service, often before this
        // callback. The buffered step must win over the generic launch text.
        if (!pendingStatus.isEmpty()) status = pendingStatus;
        // Nothing restarts the service on its own: the agents it serves live in the WebView, and
        // if the process went, so did they.
        int type = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ? ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC : 0;
        active = this;
        ServiceCompat.startForeground(this, WORKING_NOTIFICATION, notification(this, workingText(), true), type);
        foreground = true;
        handler.removeCallbacks(heartbeat);
        handler.postDelayed(heartbeat, HEARTBEAT_MS);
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
        foreground = false;
        if (active == this) active = null;
        handler.removeCallbacksAndMessages(null);
        NotificationManagerCompat.from(this).cancel(WORKING_NOTIFICATION);
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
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
