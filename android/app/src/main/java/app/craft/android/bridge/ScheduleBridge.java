package app.craft.android.bridge;

import app.craft.android.schedule.CraftScheduler;
import app.craft.android.schedule.ScheduleAlarms;
import app.craft.android.schedule.ScheduleHealth;
import app.craft.android.schedule.ScheduleStore;
import app.craft.android.store.CraftStore;

import android.app.Activity;

import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;

/** JSON bridge for native scheduled tasks. */
public final class ScheduleBridge {
    private ScheduleBridge() {}

    static void create(CraftStore store, PluginCall call, Activity activity) {
        try {
            Long runAt = call.getLong("runAt");
            Integer intervalValue = call.getInt("intervalValue");
            String intervalUnit = call.getString("intervalUnit", "");
            if (runAt == null) throw new IllegalArgumentException("runAt is required");
            ScheduleStore.Task task = CraftScheduler.create(store.context(), store, call.getString("title"),
                    call.getString("brief"), call.getString("kind", ScheduleStore.REMINDER),
                    runAt, intervalValue == null ? 0 : intervalValue, intervalUnit);
            call.resolve(new JSObject()
                    .put("task", task.toJson().toString())
                    .put("health", ScheduleHealth.json(store.context(), store.schedules).toString()));
            if (activity != null) ScheduleAlarms.requestAccess(activity);
        } catch (Exception error) {
            call.reject("Could not create scheduled task: " + error.getMessage(), error);
        }
    }

    static void list(CraftStore store, PluginCall call) {
        try {
            call.resolve(new JSObject()
                    .put("tasks", store.schedules.list().toString())
                    .put("health", ScheduleHealth.json(store.context(), store.schedules).toString())
                    .put("recent", store.schedules.recent().toString()));
        } catch (Exception error) {
            call.reject("Could not list scheduled tasks: " + error.getMessage(), error);
        }
    }

    static void cancel(CraftStore store, PluginCall call) {
        try {
            String id = call.getString("id");
            if (id == null || id.isEmpty()) throw new IllegalArgumentException("Task id is required");
            CraftScheduler.cancel(store.context(), store, id);
            call.resolve(new JSObject().put("ok", true));
        } catch (Exception error) {
            call.reject("Could not cancel scheduled task: " + error.getMessage(), error);
        }
    }
}
