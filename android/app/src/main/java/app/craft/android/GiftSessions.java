package app.craft.android;

import java.io.File;
import java.io.IOException;
import java.security.GeneralSecurityException;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Conversation, model context and archive files, UI session and agent configuration. */
final class GiftSessions {
    private final CraftStore store;

    GiftSessions(CraftStore store) {
        this.store = store;
    }

    public String readConversation(String giftId) throws IOException {
        store.registry.requireGift(giftId);
        return readConversationIn(store.giftDir(giftId));
    }

    public void writeConversation(String giftId, String json) throws IOException, JSONException {
        store.registry.requireGift(giftId);
        writeConversationIn(store.giftDir(giftId), json);
    }

    public String readGeneralConversation() throws IOException {
        return readConversationIn(store.generalDir());
    }

    public void writeGeneralConversation(String json) throws IOException, JSONException {
        writeConversationIn(store.generalDir(), json);
    }

    private String readConversationIn(File dir) throws IOException {
        File file = new File(dir, CraftStore.CONVERSATION_FILE);
        return file.isFile() ? StoreIo.readString(file) : "[]";
    }

    private void writeConversationIn(File dir, String json) throws IOException, JSONException {
        new JSONArray(json); // reject malformed payloads before they corrupt the saved history
        StoreIo.atomicWriteString(new File(dir, CraftStore.CONVERSATION_FILE), json);
    }

    public String readModelContext(String giftId) throws IOException {
        store.registry.requireGift(giftId);
        return readModelContextIn(store.giftDir(giftId));
    }

    public void writeModelContext(String giftId, String jsonl) throws IOException {
        store.registry.requireGift(giftId);
        writeModelContextIn(store.giftDir(giftId), jsonl);
    }

    public String readGeneralModelContext() throws IOException {
        return readModelContextIn(store.generalDir());
    }

    public void writeGeneralModelContext(String jsonl) throws IOException {
        writeModelContextIn(store.generalDir(), jsonl);
    }

    private String readModelContextIn(File dir) throws IOException {
        File file = new File(dir, CraftStore.CONTEXT_FILE);
        return file.isFile() ? StoreIo.readString(file) : "";
    }

    private void writeModelContextIn(File dir, String jsonl) throws IOException {
        StoreIo.atomicWriteString(new File(dir, CraftStore.CONTEXT_FILE), jsonl == null ? "" : jsonl);
    }

    public String archiveModelContext(String giftId, String jsonl) throws IOException {
        store.registry.requireGift(giftId);
        return archiveModelContextIn(store.giftDir(giftId), jsonl);
    }

    public String archiveGeneralModelContext(String jsonl) throws IOException {
        return archiveModelContextIn(store.generalDir(), jsonl);
    }

    private String archiveModelContextIn(File dir, String jsonl) throws IOException {
        File file = new File(dir, "context-archive-" + System.currentTimeMillis() + ".jsonl");
        StoreIo.atomicWriteString(file, jsonl == null ? "" : jsonl);
        return file.getName();
    }

    public List<String> listContextArchives(String giftId) throws IOException {
        store.registry.requireGift(giftId);
        return listContextArchivesIn(store.giftDir(giftId));
    }

    public List<String> listGeneralContextArchives() throws IOException {
        return listContextArchivesIn(store.generalDir());
    }

    private List<String> listContextArchivesIn(File dir) {
        List<String> out = new ArrayList<>();
        File[] kids = dir.listFiles();
        if (kids != null) {
            for (File kid : kids) {
                if (kid.isFile() && kid.getName().matches(CraftStore.ARCHIVE_FILE_PATTERN)) {
                    out.add(kid.getName());
                }
            }
        }
        out.sort(Comparator.naturalOrder());
        return out;
    }

    public String readContextArchive(String giftId, String name) throws IOException {
        store.registry.requireGift(giftId);
        return readContextArchiveIn(store.giftDir(giftId), name);
    }

    public String readGeneralContextArchive(String name) throws IOException {
        return readContextArchiveIn(store.generalDir(), name);
    }

    private String readContextArchiveIn(File dir, String name) throws IOException {
        if (name == null || !name.matches(CraftStore.ARCHIVE_FILE_PATTERN)) {
            throw new IllegalArgumentException("Invalid archive file name");
        }
        File file = new File(dir, name);
        if (!file.isFile()) {
            throw new IOException("Archive not found: " + name);
        }
        return StoreIo.readString(file);
    }

    public String readSession() throws IOException {
        File file = new File(store.rootDir, CraftStore.SESSION_FILE);
        return file.isFile() ? StoreIo.readString(file) : "";
    }

    public void writeSession(String json) throws IOException, JSONException {
        new JSONObject(json);
        StoreIo.atomicWriteString(new File(store.rootDir, CraftStore.SESSION_FILE), json);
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
