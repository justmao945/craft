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
 * UI session, agent configuration, task plans, App model context and work mailboxes. All of it is
 * private agent state under the App's private files directory, never in the public Documents root.
 */
final class StateFiles {
    private static final String CONTEXTS_DIR = "contexts";
    private static final String WORK_DIR = "work";
    private static final String NEW_WORK_KEY = CraftStore.NEW_APP_WORK_KEY;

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

    /** Validates the id and registration before resolving a path under the private contexts dir. */
    private File appContextFile(String appId) throws IOException {
        store.requireApp(appId);
        return contextFileUnchecked(appId);
    }

    private File contextFileUnchecked(String appId) {
        return new File(new File(store.stateDir(), CONTEXTS_DIR), appId + ".jsonl");
    }

    /** Removes private state of an App that is being deleted. */
    void deleteAppState(String appId) {
        if (appId == null || !appId.matches(CraftStore.APP_ID_PATTERN)) return;
        //noinspection ResultOfMethodCallIgnored
        contextFileUnchecked(appId).delete();
        //noinspection ResultOfMethodCallIgnored
        workFileUnchecked(appId).delete();
    }

    public String readSession() throws IOException {
        File file = store.stateFile(CraftStore.SESSION_FILE);
        return file.isFile() ? StoreIo.readString(file) : "";
    }

    public void writeSession(String json) throws IOException, JSONException {
        new JSONObject(json);
        StoreIo.atomicWriteString(store.stateFile(CraftStore.SESSION_FILE), json);
    }

    /** The shared plan of one assistant or App conversation; absent plans read empty. */
    public JSONArray readTodo(String key) throws IOException, JSONException {
        File file = store.stateFile(CraftStore.TODO_FILE);
        if (!file.isFile()) return new JSONArray();
        JSONArray items = new JSONObject(StoreIo.readString(file)).optJSONArray(key);
        return items == null ? new JSONArray() : items;
    }

    /** Atomically replaces one conversation's plan without touching the other plans. */
    public void writeTodo(String key, JSONArray items) throws IOException, JSONException {
        File file = store.stateFile(CraftStore.TODO_FILE);
        JSONObject all = file.isFile() ? new JSONObject(StoreIo.readString(file)) : new JSONObject();
        all.put(key, items);
        StoreIo.atomicWriteString(file, all.toString());
    }

    /** Durable mailbox of an App work session, or the pre-App slot; empty when never saved. */
    public String readWorkState(String key) throws IOException {
        File file = workFile(key);
        return file.isFile() ? StoreIo.readString(file) : "";
    }

    /** Atomically replaces one App's mailbox JSON; the key must name an App or the pre-App slot. */
    public void writeWorkState(String key, String json) throws IOException, JSONException {
        new JSONObject(json);
        StoreIo.atomicWriteString(workFile(key), json);
    }

    private File workFile(String key) throws IOException {
        if (NEW_WORK_KEY.equals(key)) return workFileUnchecked(key);
        store.requireApp(key);
        return workFileUnchecked(key);
    }

    private File workFileUnchecked(String key) {
        String name = NEW_WORK_KEY.equals(key) ? "new" : key;
        return new File(new File(store.stateDir(), WORK_DIR), name + ".json");
    }

    /**
     * Stores agent configuration. The API key is AES/GCM encrypted with an Android Keystore key and
     * never logged; an empty string clears it, null keeps the previous key. Optional fields keep
     * their previous values when absent. The endpoint and model are fixed to DeepSeek.
     */
    public void setAgentConfig(String apiKey, String baseUrl, String model, String reasoningEffort, Long contextWindow, Double compactionPercent)
            throws IOException, GeneralSecurityException, JSONException {
        JSONObject config = readAgentConfig();
        if (apiKey != null) {
            if (apiKey.isEmpty()) config.remove("apiKey");
            else config.put("apiKey", AgentCrypto.encrypt(apiKey));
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
                // The ciphertext survives reinstall, but its Android Keystore key does not.
                apiKey = "";
            }
        }
        out.put("apiKey", apiKey);
        // DeepSeek is the only provider; stored endpoint/model are never trusted by native callers.
        out.put("baseUrl", CraftStore.DEFAULT_AGENT_BASE_URL);
        out.put("model", CraftStore.DEFAULT_AGENT_MODEL);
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
        return store.stateFile(CraftStore.AGENT_CONFIG_FILE);
    }
}
