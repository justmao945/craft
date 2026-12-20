package app.craft.android.system;

import org.json.JSONObject;

/** Read-only scheduled-task rows, dispatched only for the Tasks system App. */
final class SchedulesCapability {
    private SchedulesCapability() {
    }

    static String invoke(SystemAppBridge bridge, String action) throws Exception {
        if ("schedules:list".equals(action)) {
            return new JSONObject()
                    .put("now", System.currentTimeMillis())
                    .put("tasks", bridge.store().schedules.list())
                    .toString();
        }
        throw new IllegalArgumentException("Unknown schedules action: " + action);
    }
}
