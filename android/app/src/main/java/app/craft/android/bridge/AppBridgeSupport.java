package app.craft.android.bridge;

import app.craft.android.store.CraftStore;

import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;

/** Argument validation and JSON shapes used by the AppBridge dispatcher. */
public final class AppBridgeSupport {
    private AppBridgeSupport() {
    }

    static String requiredString(PluginCall call, String key, String label) {
        String value = call.getString(key);
        if (value == null || value.isEmpty()) {
            call.reject(label + " is required");
            return null;
        }
        return value;
    }

    static JSObject appJson(CraftStore.AppInfo app) {
        JSObject obj = new JSObject();
        obj.put("id", app.id);
        obj.put("name", app.name);
        obj.put("createdAt", app.createdAt);
        obj.put("updatedAt", app.updatedAt);
        if (app.publishedAt > 0) {
            obj.put("publishedAt", app.publishedAt);
        }
        obj.put("hasDraft", app.hasDraft);
        obj.put("hasWorkspace", app.hasWorkspace);
        obj.put("system", app.system);
        if (app.releaseSnapshotId != null) {
            obj.put("releaseSnapshotId", app.releaseSnapshotId);
        }
        if (app.icon != null) {
            String svg = app.icon.optString("svg", "");
            String background = app.icon.optString("background", "");
            if (!svg.isEmpty() && !background.isEmpty()) {
                JSObject icon = new JSObject();
                icon.put("svg", svg);
                icon.put("background", background);
                obj.put("icon", icon);
            }
        }
        return obj;
    }

    static JSObject snapshotJson(CraftStore.SnapshotInfo snapshot) {
        JSObject obj = new JSObject();
        obj.put("id", snapshot.id);
        obj.put("message", snapshot.message);
        obj.put("createdAt", snapshot.createdAt);
        if (snapshot.buildId != null) {
            obj.put("buildId", snapshot.buildId);
        }
        return obj;
    }
}
