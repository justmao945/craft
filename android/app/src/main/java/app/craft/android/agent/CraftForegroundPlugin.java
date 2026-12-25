package app.craft.android.agent;

import app.craft.android.MainActivity;
import app.craft.android.R;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;

import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * The page's hold on background execution: while an agent works the process must stay unfrozen
 * and the CPU awake, which AgentService provides. Work ending is followed by a short grace period
 * before the service stops, so rounds that follow each other keep it; when the user is away by
 *  then, a result notification tells them so, worded by the page (a finished reply, or bare end).
 *  The working notification only says that work is running. Its Stop action reaches the page as
 *  the `agentStop` event.
 */
@CapacitorPlugin(name = "CraftForeground")
public class CraftForegroundPlugin extends Plugin {

    private static final String STOP_EVENT = "agentStop";
    private static final int DONE_NOTIFICATION = 2;
    private static final int NOTIFICATION_PERMISSION_REQUEST = 0x4352;
    /** The WebView's live hold on background work, independent of Android service callbacks. */
    private static volatile boolean workActive;
    /** The service stops this long after work ends, unless a new round starts within it. */
    private static final long GRACE_MS = 15_000;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private boolean resumed;
    /** The user stopped the agents from the notification: the end of that work is no news. */
    private boolean stoppedFromNotification;
    /** A run holds the service: only then is its end worth a result notification. */
    private boolean started;
    /** What that notification says about the end; the page words it in the user's language. */
    private String doneText;
    private final Runnable release = () -> {
        doneText = null;
        getContext().stopService(new Intent(getContext(), AgentService.class));
    };

    private void postDone() {
        if (resumed || stoppedFromNotification) return;
        String text = doneText != null ? doneText : getContext().getString(R.string.agent_done);
        AgentService.createChannels(getContext());
        NotificationManagerCompat.from(getContext()).notify(DONE_NOTIFICATION, AgentService.notification(getContext(), text, false));
    }

    /** Chat recovery must never destroy the WebView that owns an active AgentRuntime. */
    public static boolean isWorkActive() {
        return workActive;
    }

    /** Lets the chat WebView follow the work hold without waiting for a lifecycle callback. */
    private static void notifyWorkVisibility() {
        MainActivity activity = MainActivity.peek();
        if (activity != null) activity.syncChatWorkVisibility();
    }

    @Override
    public void load() {
        AgentService.stopAction = () -> {
            stoppedFromNotification = true;
            notifyListeners(STOP_EVENT, new JSObject());
        };
    }

    @Override
    protected void handleOnResume() {
        resumed = true;
        // The user is back and sees the result; the notice about it is no longer wanted.
        NotificationManagerCompat.from(getContext()).cancel(DONE_NOTIFICATION);
    }

    @Override
    protected void handleOnPause() {
        resumed = false;
    }

    @Override
    protected void handleOnDestroy() {
        workActive = false;
        handler.removeCallbacksAndMessages(null);
        AgentService.stopAction = null;
        getContext().stopService(new Intent(getContext(), AgentService.class));
    }

    @PluginMethod
    public void setActive(PluginCall call) {
        boolean active = call.getBoolean("active", false);
        handler.removeCallbacks(release);
        if (!active) {
            workActive = false;
            notifyWorkVisibility();
            // A second "inactive" with no run behind it must not announce a stale completion.
            if (!started) {
                call.resolve();
                return;
            }
            started = false;
            doneText = call.getString("done");
            AgentService.finish();
            postDone();
            handler.postDelayed(release, GRACE_MS);
            call.resolve();
            return;
        }
        stoppedFromNotification = false;
        NotificationManagerCompat.from(getContext()).cancel(DONE_NOTIFICATION);
        try {
            ContextCompat.startForegroundService(getContext(), new Intent(getContext(), AgentService.class));
        } catch (IllegalStateException e) {
            // Android 12 refuses a foreground service started while the app is in the background.
            // The run goes on without it; the page hears why.
            call.reject(e.getMessage());
            return;
        }
        started = true;
        workActive = true;
        notifyWorkVisibility();
        doneText = null;
        askForNotifications();
        call.resolve();
    }

    /** Android 13 shows no notification without the runtime grant; the service runs either way. */
    private void askForNotifications() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                && ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            ActivityCompat.requestPermissions(getActivity(), new String[] { Manifest.permission.POST_NOTIFICATIONS }, NOTIFICATION_PERMISSION_REQUEST);
        }
    }
}
