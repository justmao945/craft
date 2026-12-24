package app.craft.android.store;

import app.craft.android.core.ModelProviders;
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
     * Stores per-purpose model routes (provider, model and effort) plus settings. Each provider's
     * API key is AES/GCM encrypted with an Android Keystore key and never logged; an empty string
     * clears that key, absent keeps it. Endpoints, wire models and context windows are resolved
     * from the allowlist catalog at read time, never stored or trusted.
     */
    public void setAgentConfig(JSONObject input) throws IOException, GeneralSecurityException, JSONException {
        JSONObject payload = input == null ? new JSONObject() : input;
        JSONObject config = readAgentConfig();
        JSONObject storedKeys = config.optJSONObject("apiKeys");
        if (storedKeys == null) {
            storedKeys = new JSONObject();
            // Keep a pre-provider DeepSeek key when upgrading the config shape.
            String legacy = config.optString("apiKey", "");
            if (!legacy.isEmpty()) storedKeys.put(ModelProviders.DEEPSEEK, legacy);
        }
        JSONObject apiKeys = payload.optJSONObject("apiKeys");
        if (apiKeys == null && payload.has("apiKey")) {
            String legacyProvider = payload.has("provider")
                    ? ModelProviders.normalize(payload.optString("provider", ModelProviders.DEFAULT_PROVIDER))
                    : ModelProviders.normalize(config.optString("provider", ModelProviders.DEFAULT_PROVIDER));
            apiKeys = new JSONObject().put(legacyProvider, payload.optString("apiKey", ""));
        }
        if (apiKeys != null) {
            for (String id : ModelProviders.ids()) {
                if (!apiKeys.has(id)) continue;
                String plain = apiKeys.isNull(id) ? "" : apiKeys.optString(id, "");
                if (plain.isEmpty()) storedKeys.remove(id);
                else storedKeys.put(id, AgentCrypto.encrypt(plain));
            }
        }
        config.put("apiKeys", storedKeys);
        config.remove("apiKey");
        config.remove("baseUrl");
        config.remove("model");
        config.remove("contextWindow");

        String storedEffort = hasValue(config, "reasoningEffort") ? config.optString("reasoningEffort", "") : null;
        String legacyEffort = hasValue(payload, "reasoningEffort")
                ? payload.optString("reasoningEffort", "") : storedEffort;
        JSONObject routes = normalizeRoutes(config);
        JSONObject inputRoutes = payload.optJSONObject("routes");
        if (inputRoutes != null) {
            for (String purpose : ModelProviders.purposes()) {
                routes.put(purpose, normalizeRoute(
                        inputRoutes.optJSONObject(purpose), routes.optJSONObject(purpose), legacyEffort));
            }
        } else if (payload.has("provider")) {
            // Legacy single-provider save payload: apply that provider's default to every purpose.
            String provider = ModelProviders.normalize(payload.optString("provider", ModelProviders.DEFAULT_PROVIDER));
            for (String purpose : ModelProviders.purposes()) {
                routes.put(purpose, defaultRoute(provider, legacyEffort));
            }
        }
        config.put("routes", routes);
        config.remove("provider");
        config.remove("reasoningEffort");
        if (payload.has("compactionPercent")) {
            double compaction = payload.optDouble("compactionPercent", 0d);
            if (compaction > 0 && compaction <= 100) config.put("compactionPercent", compaction);
        }
        Object concurrency = payload.has("subagentConcurrency")
                ? payload.opt("subagentConcurrency") : config.opt("subagentConcurrency");
        config.put("subagentConcurrency", ModelProviders.normalizeSubagentConcurrency(concurrency));
        StoreIo.atomicWriteString(agentConfigFile(), config.toString());
    }

    public JSONObject getAgentConfig() throws IOException, GeneralSecurityException, JSONException {
        JSONObject config = readAgentConfig();
        JSONObject out = new JSONObject();
        JSONObject storedKeys = config.optJSONObject("apiKeys");
        JSONObject keys = new JSONObject();
        for (String id : ModelProviders.ids()) {
            String encrypted = storedKeys == null ? "" : storedKeys.optString(id, "");
            // Pre-provider layout: a single root key belonged to DeepSeek; keep reading it until the
            // next save migrates the ciphertext into apiKeys.
            if (ModelProviders.DEEPSEEK.equals(id) && (storedKeys == null || encrypted.isEmpty())) {
                String legacy = config.optString("apiKey", "");
                if (!legacy.isEmpty()) encrypted = legacy;
            }
            keys.put(id, decryptKey(encrypted));
        }
        out.put("routes", normalizeRoutes(config));
        out.put("apiKeys", keys);
        double compaction = config.optDouble("compactionPercent", 0d);
        if (!(compaction > 0 && compaction <= 100)) compaction = 50d;
        out.put("compactionPercent", compaction);
        out.put("subagentConcurrency", ModelProviders.subagentConcurrency(config));
        return out;
    }

    /** Normalizes stored routes, migrating a legacy provider-only config and old global effort.
     *  A missing tasks route copies the old chat route so scheduled tasks keep their behavior. */
    private static JSONObject normalizeRoutes(JSONObject config) throws JSONException {
        String legacyProvider = config.optString("provider", ModelProviders.DEFAULT_PROVIDER);
        String legacyEffort = hasValue(config, "reasoningEffort") ? config.optString("reasoningEffort", "") : null;
        JSONObject fallback = defaultRoute(legacyProvider, legacyEffort);
        JSONObject stored = config.optJSONObject("routes");
        JSONObject routes = new JSONObject();
        for (String purpose : ModelProviders.purposes()) {
            boolean tasksMissing = ModelProviders.PURPOSE_TASKS.equals(purpose)
                    && (stored == null || !stored.has(purpose) || stored.isNull(purpose));
            if (tasksMissing) {
                routes.put(purpose, normalizeRoute(
                        routes.optJSONObject(ModelProviders.PURPOSE_CHAT), fallback, legacyEffort));
                continue;
            }
            JSONObject entry = stored == null ? null : stored.optJSONObject(purpose);
            routes.put(purpose, normalizeRoute(entry, fallback, legacyEffort));
        }
        return routes;
    }

    /** A valid provider/model from the allowlist is kept; a missing/invalid entry falls back.
     *  A route without its own effort uses the legacy global effort only when the model accepts it. */
    private static JSONObject normalizeRoute(JSONObject route, JSONObject fallback, String legacyEffort) throws JSONException {
        if (route != null) {
            String provider = route.optString("provider", "");
            if (isProvider(provider)) {
                String effort = hasValue(route, "effort")
                        ? route.optString("effort", "") : (legacyEffort == null ? "" : legacyEffort);
                return route(provider, route.optString("model", ""), effort);
            }
        }
        if (fallback != null) {
            String provider = fallback.optString("provider", ModelProviders.DEFAULT_PROVIDER);
            if (isProvider(provider)) {
                return route(provider, fallback.optString("model", ""), fallback.optString("effort", ""));
            }
        }
        return defaultRoute(ModelProviders.DEFAULT_PROVIDER, legacyEffort);
    }

    private static JSONObject route(String provider, String model, String effort) throws JSONException {
        String normalizedProvider = ModelProviders.normalize(provider);
        String normalizedModel = ModelProviders.normalizeModel(normalizedProvider, model);
        return new JSONObject()
                .put("provider", normalizedProvider)
                .put("model", normalizedModel)
                .put("effort", ModelProviders.normalizeEffort(normalizedProvider, normalizedModel, effort));
    }

    private static JSONObject defaultRoute(String provider, String legacyEffort) throws JSONException {
        String normalized = ModelProviders.normalize(provider);
        return route(normalized, ModelProviders.defaultModel(normalized), legacyEffort == null ? "" : legacyEffort);
    }

    private static boolean hasValue(JSONObject object, String key) {
        return object != null && object.has(key) && !object.isNull(key);
    }

    private static boolean isProvider(String id) {
        for (String known : ModelProviders.ids()) {
            if (known.equals(id)) return true;
        }
        return false;
    }

    private static String decryptKey(String encrypted) {
        if (encrypted == null || encrypted.isEmpty()) return "";
        try {
            return AgentCrypto.decrypt(encrypted);
        } catch (GeneralSecurityException error) {
            // The ciphertext survives reinstall, but its Android Keystore key does not.
            return "";
        }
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
