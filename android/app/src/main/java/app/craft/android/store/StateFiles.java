package app.craft.android.store;

import app.craft.android.core.AgentCrypto;
import app.craft.android.core.StoreIo;

import java.io.File;
import java.io.IOException;
import java.security.GeneralSecurityException;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * UI session, agent configuration and per-App model context, stored as JSON files in the Craft
 * root. App model context lives at {@code <appId>/context.jsonl} and never enters craft.db.
 */
final class StateFiles {
    private final CraftStore store;

    StateFiles(CraftStore store) {
        this.store = store;
    }

    /** A registered App's development model context; a missing file reads as empty. */
    public String readAppContext(String appId) throws IOException {
        File file = appContextFile(appId);
        return file.isFile() ? StoreIo.readString(file) : "";
    }

    /** Atomically replaces a registered App's development model context. */
    public void writeAppContext(String appId, String jsonl) throws IOException {
        StoreIo.atomicWriteString(appContextFile(appId), jsonl);
    }

    /** Validates the id and registration before resolving a path under the App directory. */
    private File appContextFile(String appId) throws IOException {
        store.requireApp(appId);
        return new File(store.appDir(appId), CraftStore.MODEL_CONTEXT_FILE);
    }

    public String readSession() throws IOException {
        File file = new File(store.rootDir, CraftStore.SESSION_FILE);
        return file.isFile() ? StoreIo.readString(file) : "";
    }

    public void writeSession(String json) throws IOException, JSONException {
        new JSONObject(json);
        StoreIo.atomicWriteString(new File(store.rootDir, CraftStore.SESSION_FILE), json);
    }

    /** The shared plan of one assistant or App conversation; absent plans read empty. */
    public JSONArray readTodo(String key) throws IOException, JSONException {
        File file = new File(store.rootDir, CraftStore.TODO_FILE);
        if (!file.isFile()) return new JSONArray();
        JSONArray items = new JSONObject(StoreIo.readString(file)).optJSONArray(key);
        return items == null ? new JSONArray() : items;
    }

    /** Atomically replaces one conversation's plan without touching the other plans. */
    public void writeTodo(String key, JSONArray items) throws IOException, JSONException {
        File file = new File(store.rootDir, CraftStore.TODO_FILE);
        JSONObject all = file.isFile() ? new JSONObject(StoreIo.readString(file)) : new JSONObject();
        all.put(key, items);
        StoreIo.atomicWriteString(file, all.toString());
    }

    /**
     * Stores agent configuration. baseUrl/model/reasoningEffort are stored as plaintext; the API key is
     * AES/GCM encrypted with an Android Keystore key and never logged. Missing optional
     * fields keep their previous values.
     */
    public void setAgentConfig(String apiKey, String baseUrl, String model, String reasoningEffort, Long contextWindow, Double compactionPercent)
            throws IOException, GeneralSecurityException, JSONException {
        JSONObject config = readAgentConfig();
        if (apiKey != null && !apiKey.isEmpty()) {
            config.put("apiKey", AgentCrypto.encrypt(apiKey));
        }
        if (baseUrl != null && !baseUrl.isEmpty()) {
            config.put("baseUrl", baseUrl);
        }
        if (model != null && !model.isEmpty()) {
            config.put("model", model);
        }
        if (reasoningEffort != null && !reasoningEffort.isEmpty()) {
            config.put("reasoningEffort", reasoningEffort);
        }
        if (contextWindow != null && contextWindow > 0) {
            config.put("contextWindow", contextWindow.longValue());
        }
        if (compactionPercent != null && compactionPercent > 0 && compactionPercent <= 100) {
            config.put("compactionPercent", compactionPercent);
        }
        StoreIo.atomicWriteString(agentConfigFile(), config.toString());
    }

    public JSONObject getAgentConfig() throws IOException, GeneralSecurityException, JSONException {
        JSONObject config = readAgentConfig();
        JSONObject out = new JSONObject();

        String encrypted = config.optString("apiKey", "");
        String apiKey = "";
        if (!encrypted.isEmpty()) {
            try {
                apiKey = AgentCrypto.decrypt(encrypted);
            } catch (GeneralSecurityException error) {
                // The shared ciphertext survives uninstall, but its Android Keystore key does not.
                apiKey = "";
            }
        }
        out.put("apiKey", apiKey);

        String baseUrl = config.optString("baseUrl", "");
        out.put("baseUrl", baseUrl.isEmpty() ? CraftStore.DEFAULT_AGENT_BASE_URL : baseUrl);

        String model = config.optString("model", "");
        out.put("model", model.isEmpty() ? CraftStore.DEFAULT_AGENT_MODEL : model);
        out.put("reasoningEffort", config.optString("reasoningEffort", "high"));
        out.put("contextWindow", config.optLong("contextWindow", 0L));
        out.put("compactionPercent", config.optDouble("compactionPercent", 0d));
        return out;
    }

    private JSONObject readAgentConfig() throws IOException {
        File file = agentConfigFile();
        if (!file.isFile()) {
            return new JSONObject();
        }
        try {
            return new JSONObject(StoreIo.readString(file));
        } catch (JSONException e) {
            throw new IOException("Corrupted agent config: " + CraftStore.AGENT_CONFIG_FILE, e);
        }
    }

    private File agentConfigFile() {
        return new File(store.rootDir, CraftStore.AGENT_CONFIG_FILE);
    }
}
