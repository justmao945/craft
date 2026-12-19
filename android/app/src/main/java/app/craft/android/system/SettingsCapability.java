package app.craft.android.system;

import app.craft.android.store.CraftStore;

import org.json.JSONException;
import org.json.JSONObject;
import org.json.JSONTokener;

/** Settings host capability, dispatched only for the Settings system App. */
final class SettingsCapability {
    private static final String WALLPAPER_KEY = "chatWallpaper.v1";

    private SettingsCapability() {
    }

    static String invoke(SystemAppBridge bridge, String action, String payload) throws Exception {
        if ("settings:data".equals(action)) return data(bridge.store());
        if ("settings:saveConfig".equals(action)) return saveConfig(bridge, new JSONObject(payload));
        if ("settings:setWallpaper".equals(action)) return setWallpaper(bridge, payload);
        throw new IllegalArgumentException("Unknown settings action: " + action);
    }

    private static String data(CraftStore store) throws Exception {
        JSONObject out = new JSONObject();
        JSONObject config = store.getAgentConfig();
        out.put("apiKey", config.optString("apiKey", ""));
        out.put("reasoningEffort", config.optString("reasoningEffort", "high"));
        out.put("compactionPercent", config.optInt("compactionPercent", 50));
        out.put("wallpaper", readWallpaper(store));
        return out.toString();
    }

    private static String saveConfig(SystemAppBridge bridge, JSONObject input) throws Exception {
        JSONObject current = bridge.store().getAgentConfig();
        String apiKey = input.optString("apiKey", current.optString("apiKey", ""));
        String baseUrl = current.optString("baseUrl", "");
        String model = current.optString("model", "");
        String effort = input.optString("reasoningEffort", current.optString("reasoningEffort", "high"));
        long contextWindow = current.optLong("contextWindow", 1000000L);
        double compaction = input.optDouble("compactionPercent", current.optDouble("compactionPercent", 50.0));
        bridge.store().setAgentConfig(apiKey, baseUrl, model, effort, contextWindow, compaction);
        current.put("apiKey", apiKey);
        current.put("reasoningEffort", effort);
        current.put("compactionPercent", compaction);
        String json = current.toString();
        bridge.emit("settings:config", json);
        return "";
    }

    private static String setWallpaper(SystemAppBridge bridge, String payload) throws Exception {
        String wallpaper;
        try {
            wallpaper = parseJsonString(payload);
        } catch (JSONException e) {
            throw new IllegalArgumentException("Invalid wallpaper payload");
        }
        if (!validWallpaper(wallpaper)) {
            throw new IllegalArgumentException("Invalid wallpaper: " + wallpaper);
        }
        String encoded = JSONObject.quote(wallpaper);
        bridge.store().setAppSetting(WALLPAPER_KEY, encoded);
        bridge.emit("settings:wallpaper", encoded);
        return "";
    }

    private static String readWallpaper(CraftStore store) {
        try {
            String stored = store.getAppSetting(WALLPAPER_KEY);
            if (stored == null) return "default";
            String wallpaper = parseJsonString(stored);
            return validWallpaper(wallpaper) ? wallpaper : "default";
        } catch (Exception e) {
            return "default";
        }
    }

    private static boolean validWallpaper(String value) {
        return "default".equals(value) || "mist".equals(value)
                || "sunset".equals(value) || "forest".equals(value);
    }

    private static String parseJsonString(String payload) throws JSONException {
        JSONTokener tokener = new JSONTokener(payload);
        Object value = tokener.nextValue();
        if (!(value instanceof String) || tokener.nextClean() != 0) {
            throw new JSONException("Expected a JSON string");
        }
        return (String) value;
    }
}
