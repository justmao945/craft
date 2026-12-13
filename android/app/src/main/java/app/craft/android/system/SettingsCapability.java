package app.craft.android.system;

import app.craft.android.store.CraftStore;

import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

/** Settings host capability, dispatched only for the Settings system App. */
final class SettingsCapability {
    private SettingsCapability() {
    }

    static String invoke(SystemAppBridge bridge, String action, String payload) throws Exception {
        if ("settings:data".equals(action)) return data(bridge.store());
        if ("settings:saveConfig".equals(action)) return saveConfig(bridge, new JSONObject(payload));
        if ("settings:saveWallpaper".equals(action)) return saveWallpaper(bridge, payload);
        throw new IllegalArgumentException("Unknown settings action: " + action);
    }

    private static String data(CraftStore store) throws Exception {
        JSONObject out = new JSONObject();
        JSONObject config = store.getAgentConfig();
        out.put("apiKey", config.optString("apiKey", ""));
        out.put("reasoningEffort", config.optString("reasoningEffort", "high"));
        out.put("compactionPercent", config.optInt("compactionPercent", 30));
        String raw = store.getAppSetting("wallpaper.v1");
        JSONArray wallpapers = new JSONArray();
        String[] files = store.context().getAssets().list("public/wallpapers");
        if (files != null) {
            java.util.Arrays.sort(files);
            for (String file : files) {
                if (!file.endsWith("-thumb.webp")) continue;
                String id = file.substring(0, file.length() - "-thumb.webp".length());
                byte[] bytes = SystemAppManifest.readAssetBytes(store.context(), "public/wallpapers/" + file);
                JSONObject thumb = new JSONObject();
                thumb.put("id", id);
                thumb.put("thumb", "data:image/webp;base64," + Base64.encodeToString(bytes, Base64.NO_WRAP));
                wallpapers.put(thumb);
            }
        }
        out.put("wallpapers", wallpapers);
        if (raw != null && !raw.isEmpty()) {
            out.put("wallpaper", new JSONObject(raw));
        } else {
            JSONObject wallpaper = new JSONObject();
            wallpaper.put("unified", true);
            wallpaper.put("desktop", "starlight");
            wallpaper.put("chat", "starlight");
            wallpaper.put("tasks", "starlight");
            out.put("wallpaper", wallpaper);
        }
        return out.toString();
    }

    private static String saveConfig(SystemAppBridge bridge, JSONObject input) throws Exception {
        JSONObject current = bridge.store().getAgentConfig();
        String apiKey = input.optString("apiKey", current.optString("apiKey", ""));
        String baseUrl = current.optString("baseUrl", "");
        String model = current.optString("model", "");
        String effort = input.optString("reasoningEffort", current.optString("reasoningEffort", "high"));
        long contextWindow = current.optLong("contextWindow", 1000000L);
        double compaction = input.optDouble("compactionPercent", current.optDouble("compactionPercent", 30.0));
        bridge.store().setAgentConfig(apiKey, baseUrl, model, effort, contextWindow, compaction);
        current.put("apiKey", apiKey);
        current.put("reasoningEffort", effort);
        current.put("compactionPercent", compaction);
        String json = current.toString();
        bridge.emit("settings:config", json);
        return "";
    }

    private static String saveWallpaper(SystemAppBridge bridge, String payload) throws Exception {
        new JSONObject(payload);
        bridge.store().setAppSetting("wallpaper.v1", payload);
        bridge.emit("settings:wallpaper", payload);
        return "";
    }
}
