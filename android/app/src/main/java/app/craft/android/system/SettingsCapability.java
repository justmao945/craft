package app.craft.android.system;

import app.craft.android.MainActivity;
import app.craft.android.store.CraftStore;

import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.util.Log;

import org.json.JSONException;
import org.json.JSONObject;

/** Settings host capability, dispatched only for the Settings system App. */
final class SettingsCapability {
    private SettingsCapability() {
    }

    static String invoke(SystemAppBridge bridge, String action, String payload) throws Exception {
        if ("settings:data".equals(action)) return data(bridge.store());
        if ("settings:saveConfig".equals(action)) return saveConfig(bridge, new JSONObject(payload));
        if ("settings:setWallpaper".equals(action)) return setWallpaper(bridge, payload);
        if ("settings:pickWallpaper".equals(action)) return pickWallpaper(bridge);
        if ("settings:openApiKeyPage".equals(action)) return openApiKeyPage(bridge);
        throw new IllegalArgumentException("Unknown settings action: " + action);
    }

    private static String data(CraftStore store) throws Exception {
        JSONObject out = new JSONObject();
        JSONObject config = store.getAgentConfig();
        out.put("apiKey", config.optString("apiKey", ""));
        out.put("reasoningEffort", config.optString("reasoningEffort", "high"));
        out.put("compactionPercent", config.optInt("compactionPercent", 50));
        out.put("wallpaper", WallpaperStore.read(store));
        return out.toString();
    }

    private static String saveConfig(SystemAppBridge bridge, JSONObject input) throws Exception {
        JSONObject current = bridge.store().getAgentConfig();
        String apiKey = input.optString("apiKey", current.optString("apiKey", ""));
        String baseUrl = current.optString("baseUrl", "");
        String model = current.optString("model", "");
        String effort = input.optString("reasoningEffort", current.optString("reasoningEffort", "high"));
        long contextWindow = current.optLong("contextWindow", 0L);
        if (contextWindow <= 0) contextWindow = 1_000_000L;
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
        Object parsed;
        try {
            parsed = WallpaperStore.parseJson(payload);
        } catch (JSONException e) {
            throw new IllegalArgumentException("Invalid wallpaper payload");
        }
        String encoded;
        try {
            encoded = WallpaperStore.saveBuiltIn(bridge.store(), parsed);
        } catch (IllegalArgumentException e) {
            throw new IllegalArgumentException("Invalid wallpaper");
        }
        bridge.emit("settings:wallpaper", encoded);
        return "";
    }

    private static String openApiKeyPage(SystemAppBridge bridge) {
        Context context = bridge.context();
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse("https://platform.deepseek.com/api_keys"));
        if (!(context instanceof MainActivity)) intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            context.startActivity(intent);
        } catch (ActivityNotFoundException e) {
            throw new IllegalStateException("No browser is available");
        }
        return "";
    }

    private static String pickWallpaper(SystemAppBridge bridge) {
        if (!(bridge.context() instanceof MainActivity)) {
            Log.w("CraftChat", "Wallpaper pick failed: Photo picker is unavailable");
            throw new IllegalStateException("Photo picker is unavailable");
        }
        ((MainActivity) bridge.context()).requestWallpaperPick();
        return "";
    }
}
