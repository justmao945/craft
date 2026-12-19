package app.craft.android.system;

import app.craft.android.store.CraftStore;

import org.json.JSONObject;

/** Settings host capability, dispatched only for the Settings system App. */
final class SettingsCapability {
    private SettingsCapability() {
    }

    static String invoke(SystemAppBridge bridge, String action, String payload) throws Exception {
        if ("settings:data".equals(action)) return data(bridge.store());
        if ("settings:saveConfig".equals(action)) return saveConfig(bridge, new JSONObject(payload));
        throw new IllegalArgumentException("Unknown settings action: " + action);
    }

    private static String data(CraftStore store) throws Exception {
        JSONObject out = new JSONObject();
        JSONObject config = store.getAgentConfig();
        out.put("apiKey", config.optString("apiKey", ""));
        out.put("reasoningEffort", config.optString("reasoningEffort", "high"));
        out.put("compactionPercent", config.optInt("compactionPercent", 50));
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
}
