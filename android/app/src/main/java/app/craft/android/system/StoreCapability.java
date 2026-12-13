package app.craft.android.system;

import app.craft.android.store.CraftStore;

import org.json.JSONArray;
import org.json.JSONObject;
import org.json.JSONTokener;

import java.util.HashSet;
import java.util.List;
import java.util.Set;

/** App Store host capability, dispatched only for the Store system App. */
final class StoreCapability {
    private StoreCapability() {
    }

    static String invoke(SystemAppBridge bridge, String action, String payload) throws Exception {
        if ("store:data".equals(action)) return data(bridge);
        if ("store:select".equals(action)) {
            Object value = new JSONTokener(payload).nextValue();
            String storeId = value instanceof String ? (String) value : "";
            bridge.emit("store:select", JSONObject.quote(storeId));
            return "";
        }
        throw new IllegalArgumentException("Unknown store action: " + action);
    }

    private static String data(SystemAppBridge bridge) throws Exception {
        JSONObject bundle = new JSONObject(SystemAppManifest.readAssetText(
                bridge.context(), "public/builtin-apps/bundle.json"));
        JSONArray works = bundle.getJSONObject("catalog").getJSONArray("works");
        List<CraftStore.AppInfo> installedApps = bridge.store().listApps();
        Set<String> installedStoreIds = new HashSet<>();
        for (CraftStore.AppInfo app : installedApps) {
            if (app != null && app.releaseSnapshotId != null && !app.releaseSnapshotId.isEmpty()
                    && app.storeId != null && !app.storeId.isEmpty()) {
                installedStoreIds.add(app.storeId);
            }
        }
        for (int i = 0; i < works.length(); i++) {
            JSONObject work = works.getJSONObject(i);
            work.put("installed", installedStoreIds.contains(work.optString("id", "")));
        }
        return works.toString();
    }
}
