package app.craft.android;

import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;

/** Argument validation and JSON shapes used by the GiftBridge dispatcher. */
final class GiftBridgeSupport {
    private GiftBridgeSupport() {
    }

    static String requiredString(PluginCall call, String key, String label) {
        String value = call.getString(key);
        if (value == null || value.isEmpty()) {
            call.reject(label + " is required");
            return null;
        }
        return value;
    }

    static JSObject giftJson(CraftStore.GiftInfo gift) {
        JSObject obj = new JSObject();
        obj.put("id", gift.id);
        obj.put("name", gift.name);
        obj.put("createdAt", gift.createdAt);
        obj.put("updatedAt", gift.updatedAt);
        if (gift.publishedAt > 0) {
            obj.put("publishedAt", gift.publishedAt);
        }
        obj.put("hasDraft", gift.hasDraft);
        obj.put("hasWorkspace", gift.hasWorkspace);
        if (gift.squareId != null) {
            obj.put("squareId", gift.squareId);
        }
        if (gift.releaseSnapshotId != null) {
            obj.put("releaseSnapshotId", gift.releaseSnapshotId);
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
