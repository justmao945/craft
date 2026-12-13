package app.craft.android.schedule;

import android.app.AlarmManager;
import android.content.Context;
import android.os.Build;

import androidx.core.app.NotificationManagerCompat;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.util.Locale;

/** What decides whether a scheduled task fires on time and is seen: the exact-alarm grant,
 *  notifications, the phone's maker and whether alarms have yet proven they can start Craft. */
public final class ScheduleHealth {
    private ScheduleHealth() {}

    public static JSONObject json(Context context, ScheduleStore schedules) throws IOException, JSONException {
        AlarmManager manager = context.getSystemService(AlarmManager.class);
        return new JSONObject()
                .put("exactAlarms", Build.VERSION.SDK_INT < 31 || manager.canScheduleExactAlarms())
                .put("notifications", NotificationManagerCompat.from(context).areNotificationsEnabled())
                .put("vendor", vendor())
                .put("background", schedules.wakeState());
    }

    /** vivo (iQOO included) keeps an alarm from starting an app the user has not allowed to start
     *  itself; elsewhere the log alone says whether alarms arrive. */
    private static String vendor() {
        String maker = (Build.MANUFACTURER + " " + Build.BRAND).toLowerCase(Locale.ROOT);
        return maker.contains("vivo") || maker.contains("iqoo") ? "vivo" : "";
    }
}
