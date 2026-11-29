package app.craft.android;

import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/** Agent configuration, conversation, model context, memory search and session plugin methods. */
final class SessionBridge {
    private SessionBridge() {
    }

    static void setAgentConfig(CraftStore store, PluginCall call) {
        String apiKey = call.getString("apiKey");
        if (apiKey == null || apiKey.isEmpty()) {
            call.reject("apiKey is required");
            return;
        }
        String baseUrl = call.getString("baseUrl");
        String model = call.getString("model");
        String reasoningEffort = call.getString("reasoningEffort");
        Integer contextWindow = call.getInt("contextWindow");
        Double compactionPercent = call.getDouble("compactionPercent");
        try {
            store.setAgentConfig(apiKey, baseUrl, model, reasoningEffort, contextWindow == null ? null : contextWindow.longValue(), compactionPercent);
            call.resolve(new JSObject().put("ok", true));
        } catch (Exception e) {
            call.reject("Could not save agent config: " + e.getMessage(), e);
        }
    }

    static void getAgentConfig(CraftStore store, PluginCall call) {
        try {
            JSONObject config = store.getAgentConfig();
            JSObject ret = new JSObject();
            ret.put("apiKey", config.optString("apiKey", ""));
            ret.put("baseUrl", config.optString("baseUrl"));
            ret.put("model", config.optString("model"));
            ret.put("reasoningEffort", config.optString("reasoningEffort", "high"));
            ret.put("contextWindow", config.optLong("contextWindow", 0L));
            ret.put("compactionPercent", config.optDouble("compactionPercent", 0d));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not read agent config: " + e.getMessage(), e);
        }
    }

    static void getConversation(CraftStore store, PluginCall call) {
        String giftId = Bridge.requiredString(call, "giftId", "giftId");
        if (giftId == null) {
            return;
        }
        try {
            call.resolve(new JSObject().put("json", store.readConversation(giftId)));
        } catch (Exception e) {
            call.reject("Could not read conversation: " + e.getMessage(), e);
        }
    }

    static void saveConversation(CraftStore store, PluginCall call) {
        String giftId = Bridge.requiredString(call, "giftId", "giftId");
        if (giftId == null) {
            return;
        }
        String json = call.getString("json");
        if (json == null) {
            call.reject("json is required");
            return;
        }
        try {
            store.writeConversation(giftId, json);
            call.resolve(new JSObject().put("ok", true));
        } catch (Exception e) {
            call.reject("Could not save conversation: " + e.getMessage(), e);
        }
    }

    static void getGeneralConversation(CraftStore store, PluginCall call) {
        try {
            call.resolve(new JSObject().put("json", store.readGeneralConversation()));
        } catch (Exception e) {
            call.reject("Could not read general conversation: " + e.getMessage(), e);
        }
    }

    static void saveGeneralConversation(CraftStore store, PluginCall call) {
        String json = call.getString("json");
        if (json == null) {
            call.reject("json is required");
            return;
        }
        try {
            store.writeGeneralConversation(json);
            call.resolve(new JSObject().put("ok", true));
        } catch (Exception e) {
            call.reject("Could not save general conversation: " + e.getMessage(), e);
        }
    }

    static void getModelContext(CraftStore store, PluginCall call) {
        String giftId = Bridge.requiredString(call, "giftId", "giftId");
        if (giftId == null) return;
        try {
            call.resolve(new JSObject().put("jsonl", store.readModelContext(giftId)));
        } catch (Exception e) {
            call.reject("Could not read model context: " + e.getMessage(), e);
        }
    }

    static void saveModelContext(CraftStore store, PluginCall call) {
        String giftId = Bridge.requiredString(call, "giftId", "giftId");
        if (giftId == null) return;
        try {
            store.writeModelContext(giftId, call.getString("jsonl"));
            call.resolve(new JSObject().put("ok", true));
        } catch (Exception e) {
            call.reject("Could not save model context: " + e.getMessage(), e);
        }
    }

    static void archiveModelContext(CraftStore store, PluginCall call) {
        String giftId = Bridge.requiredString(call, "giftId", "giftId");
        if (giftId == null) return;
        try {
            call.resolve(new JSObject().put("file", store.archiveModelContext(giftId, call.getString("jsonl"))));
        } catch (Exception e) {
            call.reject("Could not archive model context: " + e.getMessage(), e);
        }
    }

    static void listContextArchives(CraftStore store, PluginCall call) {
        String giftId = Bridge.requiredString(call, "giftId", "giftId");
        if (giftId == null) return;
        try {
            call.resolve(new JSObject().put("files", new JSONArray(store.listContextArchives(giftId))));
        } catch (Exception e) {
            call.reject("Could not list context archives: " + e.getMessage(), e);
        }
    }

    static void readContextArchive(CraftStore store, PluginCall call) {
        String giftId = Bridge.requiredString(call, "giftId", "giftId");
        String file = Bridge.requiredString(call, "file", "file");
        if (giftId == null || file == null) return;
        try {
            call.resolve(new JSObject().put("jsonl", store.readContextArchive(giftId, file)));
        } catch (Exception e) {
            call.reject("Could not read context archive: " + e.getMessage(), e);
        }
    }

    static void getGeneralModelContext(CraftStore store, PluginCall call) {
        try {
            call.resolve(new JSObject().put("jsonl", store.readGeneralModelContext()));
        } catch (Exception e) {
            call.reject("Could not read general model context: " + e.getMessage(), e);
        }
    }

    static void saveGeneralModelContext(CraftStore store, PluginCall call) {
        try {
            store.writeGeneralModelContext(call.getString("jsonl"));
            call.resolve(new JSObject().put("ok", true));
        } catch (Exception e) {
            call.reject("Could not save general model context: " + e.getMessage(), e);
        }
    }

    static void archiveGeneralModelContext(CraftStore store, PluginCall call) {
        try {
            call.resolve(new JSObject().put("file", store.archiveGeneralModelContext(call.getString("jsonl"))));
        } catch (Exception e) {
            call.reject("Could not archive general model context: " + e.getMessage(), e);
        }
    }

    static void listGeneralContextArchives(CraftStore store, PluginCall call) {
        try {
            call.resolve(new JSObject().put("files", new JSONArray(store.listGeneralContextArchives())));
        } catch (Exception e) {
            call.reject("Could not list general context archives: " + e.getMessage(), e);
        }
    }

    static void readGeneralContextArchive(CraftStore store, PluginCall call) {
        String file = Bridge.requiredString(call, "file", "file");
        if (file == null) return;
        try {
            call.resolve(new JSObject().put("jsonl", store.readGeneralContextArchive(file)));
        } catch (Exception e) {
            call.reject("Could not read general context archive: " + e.getMessage(), e);
        }
    }

    static void indexGeneralMemory(CraftStore store, PluginCall call) {
        String file = Bridge.requiredString(call, "file", "file");
        if (file == null) return;
        JSONArray rawEntries = call.getArray("entries");
        if (rawEntries == null) {
            call.reject("entries is required");
            return;
        }
        List<AssistantMemory.Entry> entries = new ArrayList<>();
        try {
            for (int i = 0; i < rawEntries.length(); i++) {
                JSONObject raw = rawEntries.optJSONObject(i);
                if (raw == null) {
                    call.reject("entries[" + i + "] must be an object");
                    return;
                }
                if (!raw.has("line") || raw.isNull("line")) {
                    call.reject("entries[" + i + "].line is required");
                    return;
                }
                int line = raw.getInt("line");
                if (line < 1) {
                    call.reject("entries[" + i + "].line must be positive");
                    return;
                }
                String role = raw.has("role") && !raw.isNull("role") ? raw.getString("role") : null;
                if (role == null || role.isEmpty()) {
                    call.reject("entries[" + i + "].role is required");
                    return;
                }
                String text = raw.has("text") && !raw.isNull("text") ? raw.getString("text") : null;
                if (text == null) {
                    call.reject("entries[" + i + "].text is required");
                    return;
                }
                JSONArray rawTerms = raw.optJSONArray("terms");
                if (rawTerms == null) {
                    call.reject("entries[" + i + "].terms must be an array");
                    return;
                }
                List<String> terms = parseTerms(rawTerms, "entries[" + i + "].terms", call);
                if (terms == null) return;
                entries.add(new AssistantMemory.Entry(line, role, text, terms));
            }
        } catch (JSONException e) {
            call.reject("Invalid memory entry: " + e.getMessage(), e);
            return;
        }
        try {
            store.indexGeneralMemory(file, entries);
            call.resolve(new JSObject().put("ok", true));
        } catch (Exception e) {
            call.reject("Could not index general memory: " + e.getMessage(), e);
        }
    }

    static void listGeneralMemoryFiles(CraftStore store, PluginCall call) {
        try {
            call.resolve(new JSObject().put("files", new JSONArray(store.listGeneralMemoryFiles())));
        } catch (Exception e) {
            call.reject("Could not list general memory files: " + e.getMessage(), e);
        }
    }

    static void searchGeneralMemory(CraftStore store, PluginCall call) {
        JSONArray rawTerms = call.getArray("terms");
        if (rawTerms == null) {
            call.reject("terms is required");
            return;
        }
        Integer limit = call.getInt("limit");
        if (limit == null || limit <= 0) {
            call.reject("limit must be a positive integer");
            return;
        }
        List<String> terms = parseTerms(rawTerms, "terms", call);
        if (terms == null) return;
        try {
            List<AssistantMemory.Hit> hits = store.searchGeneralMemory(terms, limit);
            JSONArray results = new JSONArray();
            for (AssistantMemory.Hit hit : hits) {
                results.put(new JSONObject()
                        .put("file", hit.file)
                        .put("line", hit.line)
                        .put("role", hit.role)
                        .put("text", hit.text)
                        .put("score", hit.score));
            }
            call.resolve(new JSObject().put("results", results));
        } catch (Exception e) {
            call.reject("Could not search general memory: " + e.getMessage(), e);
        }
    }

    static void writeGeneralMemory(CraftStore store, PluginCall call) {
        String text = call.getString("text");
        if (text == null || text.trim().isEmpty()) {
            call.reject("text is required");
            return;
        }
        String id = call.getString("id");
        if (id != null) {
            id = id.trim();
            if (id.isEmpty()) {
                call.reject("id must not be empty");
                return;
            }
        }
        JSONArray rawTerms = call.getArray("terms");
        if (rawTerms == null) {
            call.reject("terms is required");
            return;
        }
        List<String> terms = parseTerms(rawTerms, "terms", call);
        if (terms == null) return;
        try {
            AssistantMemory.NoteWrite result = store.writeGeneralMemory(id, text, terms);
            call.resolve(new JSObject()
                    .put("note", new JSObject()
                            .put("id", result.note.id)
                            .put("text", result.note.text))
                    .put("updated", result.updated));
        } catch (Exception e) {
            call.reject("Could not write general memory: " + e.getMessage(), e);
        }
    }

    static void listGeneralMemoryNotes(CraftStore store, PluginCall call) {
        try {
            JSONArray notes = new JSONArray();
            for (AssistantMemory.Note note : store.listGeneralMemoryNotes()) {
                notes.put(new JSONObject().put("id", note.id).put("text", note.text));
            }
            call.resolve(new JSObject().put("notes", notes));
        } catch (Exception e) {
            call.reject("Could not list general memory notes: " + e.getMessage(), e);
        }
    }

    static void removeGeneralMemory(CraftStore store, PluginCall call) {
        String id = Bridge.requiredString(call, "id", "id");
        if (id == null) return;
        try {
            call.resolve(new JSObject().put("ok", store.removeGeneralMemory(id.trim())));
        } catch (Exception e) {
            call.reject("Could not remove general memory: " + e.getMessage(), e);
        }
    }

    /** Normalizes a term array like indexing and search: strings only, trimmed, blanks dropped. */
    private static List<String> parseTerms(JSONArray rawTerms, String label, PluginCall call) {
        List<String> terms = new ArrayList<>();
        for (int i = 0; i < rawTerms.length(); i++) {
            Object value = rawTerms.opt(i);
            if (!(value instanceof String)) {
                call.reject(label + "[" + i + "] must be a string");
                return null;
            }
            String term = ((String) value).trim();
            if (!term.isEmpty()) terms.add(term);
        }
        return terms;
    }

    static void getSession(CraftStore store, PluginCall call) {
        try {
            call.resolve(new JSObject().put("json", store.readSession()));
        } catch (Exception e) {
            call.reject("Could not read session: " + e.getMessage(), e);
        }
    }

    static void saveSession(CraftStore store, PluginCall call) {
        String json = call.getString("json");
        if (json == null) {
            call.reject("json is required");
            return;
        }
        try {
            store.writeSession(json);
            call.resolve(new JSObject().put("ok", true));
        } catch (Exception e) {
            call.reject("Could not save session: " + e.getMessage(), e);
        }
    }
}
