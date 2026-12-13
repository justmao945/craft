package app.craft.android.bridge;

import app.craft.android.agent.AssistantMemory;
import app.craft.android.agent.EventStore;
import app.craft.android.store.CraftStore;

import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/** Assistant conversation, model context and memory, App model context and session plugin methods. */
public final class AssistantBridge {
    private AssistantBridge() {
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

    static void getAppSetting(CraftStore store, PluginCall call) {
        try {
            String key = nonBlankString(call, "key", "key");
            String value = store.getAppSetting(key);
            JSObject ret = new JSObject();
            if (value != null) {
                ret.put("value", value);
            }
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not read app setting: " + e.getMessage(), e);
        }
    }

    static void setAppSetting(CraftStore store, PluginCall call) {
        try {
            String key = nonBlankString(call, "key", "key");
            String value = call.getString("value");
            if (value == null) {
                call.reject("value is required");
                return;
            }
            store.setAppSetting(key, value);
            call.resolve(new JSObject().put("ok", true));
        } catch (Exception e) {
            call.reject("Could not save app setting: " + e.getMessage(), e);
        }
    }

    static void appendConversationEvent(CraftStore store, PluginCall call) {
        try {
            String id = nonBlankString(call, "id", "id");
            Long createdAt = optionalLong(call, "createdAt", "createdAt", 1);
            if (createdAt == null) {
                throw new IllegalArgumentException("createdAt is required");
            }
            JSONObject ui = ui(call);
            String model = model(call);
            if (ui == null && model == null) {
                throw new IllegalArgumentException("ui or model is required");
            }
            AssistantMemory.Entry memory = memory(call);
            long seq = store.appendConversationEvent(id, createdAt, ui, model, memory);
            call.resolve(new JSObject().put("seq", seq));
        } catch (IllegalArgumentException e) {
            call.reject(e.getMessage());
        } catch (Exception e) {
            call.reject("Could not append conversation event: " + e.getMessage(), e);
        }
    }

    static void getConversationPage(CraftStore store, PluginCall call) {
        try {
            Long beforeSeq = optionalLong(call, "beforeSeq", "beforeSeq", 1);
            int limit = limit(call);
            EventStore.Page page = store.getConversationPage(beforeSeq, limit);
            JSONArray messages = new JSONArray();
            for (JSONObject message : page.messages) {
                messages.put(message);
            }
            JSObject ret = new JSObject();
            ret.put("messages", messages);
            ret.put("hasOlder", page.hasOlder);
            if (page.firstSeq != null) {
                ret.put("firstSeq", page.firstSeq.longValue());
            }
            call.resolve(ret);
        } catch (IllegalArgumentException e) {
            call.reject(e.getMessage());
        } catch (Exception e) {
            call.reject("Could not read conversation page: " + e.getMessage(), e);
        }
    }

    static void getModelContext(CraftStore store, PluginCall call) {
        try {
            EventStore.Context context = store.getModelContext();
            JSONArray tail = new JSONArray();
            for (String line : context.tail) {
                tail.put(line);
            }
            call.resolve(new JSObject()
                    .put("snapshot", context.snapshot)
                    .put("lastSeq", context.lastSeq)
                    .put("tail", tail));
        } catch (Exception e) {
            call.reject("Could not read model context: " + e.getMessage(), e);
        }
    }

    static void saveModelContext(CraftStore store, PluginCall call) {
        try {
            Long lastSeq = optionalLong(call, "lastSeq", "lastSeq", 0);
            if (lastSeq == null) {
                throw new IllegalArgumentException("lastSeq is required");
            }
            String jsonl = optionalString(call, "jsonl", "jsonl");
            if (jsonl == null) {
                throw new IllegalArgumentException("jsonl is required");
            }
            store.saveModelContext(lastSeq, jsonl);
            call.resolve(new JSObject().put("ok", true));
        } catch (IllegalArgumentException e) {
            call.reject(e.getMessage());
        } catch (Exception e) {
            call.reject("Could not save model context: " + e.getMessage(), e);
        }
    }

    static void getAppModelContext(CraftStore store, PluginCall call) {
        try {
            String appId = appId(call);
            call.resolve(new JSObject().put("jsonl", store.getAppModelContext(appId)));
        } catch (IllegalArgumentException e) {
            call.reject(e.getMessage());
        } catch (Exception e) {
            call.reject("Could not read App model context: " + e.getMessage(), e);
        }
    }

    static void saveAppModelContext(CraftStore store, PluginCall call) {
        try {
            String appId = appId(call);
            String jsonl = optionalString(call, "jsonl", "jsonl");
            if (jsonl == null) {
                throw new IllegalArgumentException("jsonl is required");
            }
            store.saveAppModelContext(appId, jsonl);
            call.resolve(new JSObject().put("ok", true));
        } catch (IllegalArgumentException e) {
            call.reject(e.getMessage());
        } catch (Exception e) {
            call.reject("Could not save App model context: " + e.getMessage(), e);
        }
    }

    static void searchGeneralMemory(CraftStore store, PluginCall call) {
        try {
            List<String> terms = terms(call);
            int limit = limit(call);
            JSONArray results = new JSONArray();
            for (AssistantMemory.Hit hit : store.searchGeneralMemory(terms, limit)) {
                JSONObject row = new JSONObject();
                row.put("kind", hit.kind);
                row.put("id", hit.id);
                if (hit.seq != null) {
                    row.put("seq", hit.seq.longValue());
                }
                row.put("role", hit.role);
                row.put("text", hit.text);
                row.put("score", hit.score);
                results.put(row);
            }
            call.resolve(new JSObject().put("results", results));
        } catch (IllegalArgumentException e) {
            call.reject(e.getMessage());
        } catch (Exception e) {
            call.reject("Could not search general memory: " + e.getMessage(), e);
        }
    }

    static void readGeneralMemory(CraftStore store, PluginCall call) {
        try {
            Long seq = optionalLong(call, "seq", "seq", 0);
            if (seq == null) {
                throw new IllegalArgumentException("seq is required");
            }
            int limit = limit(call);
            JSONArray events = new JSONArray();
            for (EventStore.Record record : store.readGeneralMemory(seq, limit)) {
                JSONObject row = new JSONObject();
                row.put("seq", record.seq);
                row.put("id", record.id);
                row.put("role", record.role);
                if (record.model != null) {
                    row.put("model", record.model);
                }
                if (record.ui != null) {
                    row.put("ui", record.ui);
                }
                events.put(row);
            }
            call.resolve(new JSObject().put("events", events));
        } catch (IllegalArgumentException e) {
            call.reject(e.getMessage());
        } catch (Exception e) {
            call.reject("Could not read general memory: " + e.getMessage(), e);
        }
    }

    static void writeGeneralMemory(CraftStore store, PluginCall call) {
        try {
            String text = nonBlankString(call, "text", "text");
            String id = optionalString(call, "id", "id");
            if (id != null) {
                id = id.trim();
                if (id.isEmpty()) {
                    throw new IllegalArgumentException("id must not be empty");
                }
            }
            AssistantMemory.NoteWrite result = store.writeGeneralMemory(id, text, terms(call));
            call.resolve(new JSObject()
                    .put("note", new JSObject()
                            .put("id", result.note.id)
                            .put("text", result.note.text))
                    .put("updated", result.updated));
        } catch (IllegalArgumentException e) {
            call.reject(e.getMessage());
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
        try {
            String id = nonBlankString(call, "id", "id").trim();
            call.resolve(new JSObject().put("ok", store.removeGeneralMemory(id)));
        } catch (IllegalArgumentException e) {
            call.reject(e.getMessage());
        } catch (Exception e) {
            call.reject("Could not remove general memory: " + e.getMessage(), e);
        }
    }

    static void readTodo(CraftStore store, PluginCall call) {
        try {
            String key = nonBlankString(call, "key", "key").trim();
            call.resolve(new JSObject().put("items", store.readTodo(key)));
        } catch (IllegalArgumentException e) {
            call.reject(e.getMessage());
        } catch (Exception e) {
            call.reject("Could not read todo plan: " + e.getMessage(), e);
        }
    }

    static void writeTodo(CraftStore store, PluginCall call) {
        try {
            String key = nonBlankString(call, "key", "key").trim();
            JSONArray items = call.getData().optJSONArray("items");
            if (items == null) throw new IllegalArgumentException("items is required");
            store.writeTodo(key, items);
            call.resolve(new JSObject().put("items", items));
        } catch (IllegalArgumentException e) {
            call.reject(e.getMessage());
        } catch (Exception e) {
            call.reject("Could not save todo plan: " + e.getMessage(), e);
        }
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

    /** A required App id for App-scoped methods; registration is validated by the store. */
    private static String appId(PluginCall call) {
        String appId = nonBlankString(call, "appId", "appId").trim();
        if (!appId.matches(CraftStore.APP_ID_PATTERN)) {
            throw new IllegalArgumentException("appId is invalid: " + appId);
        }
        return appId;
    }

    private static String optionalString(PluginCall call, String key, String label) {
        Object value = call.getData().opt(key);
        if (value == null || value == JSONObject.NULL) {
            return null;
        }
        if (!(value instanceof String)) {
            throw new IllegalArgumentException(label + " must be a string");
        }
        return (String) value;
    }

    private static String nonBlankString(PluginCall call, String key, String label) {
        String value = optionalString(call, key, label);
        if (value == null || value.trim().isEmpty()) {
            throw new IllegalArgumentException(label + " is required");
        }
        return value;
    }

    /** An absent optional number returns null; a present value must be an integral number >= min. */
    private static Long optionalLong(PluginCall call, String key, String label, long min) {
        Object value = call.getData().opt(key);
        if (value == null || value == JSONObject.NULL) {
            return null;
        }
        if (!(value instanceof Number)) {
            throw new IllegalArgumentException(label + " must be a number");
        }
        double number = ((Number) value).doubleValue();
        if (Double.isNaN(number) || Double.isInfinite(number) || number != Math.rint(number)) {
            throw new IllegalArgumentException(label + " must be an integer");
        }
        if (number < min || number > Long.MAX_VALUE) {
            throw new IllegalArgumentException(label + " must be at least " + min);
        }
        return ((Number) value).longValue();
    }

    private static int limit(PluginCall call) {
        Long limit = optionalLong(call, "limit", "limit", 1);
        if (limit == null) {
            throw new IllegalArgumentException("limit is required");
        }
        if (limit > Integer.MAX_VALUE) {
            throw new IllegalArgumentException("limit is too large");
        }
        return limit.intValue();
    }

    /** The complete ChatMessage object; stored and returned structured, never as a nested string. */
    private static JSONObject ui(PluginCall call) {
        Object value = call.getData().opt("ui");
        if (value == null || value == JSONObject.NULL) {
            return null;
        }
        if (!(value instanceof JSONObject)) {
            throw new IllegalArgumentException("ui must be an object");
        }
        JSONObject ui = (JSONObject) value;
        if (ui.optString("id", "").trim().isEmpty()) {
            throw new IllegalArgumentException("ui.id is required");
        }
        if (ui.optString("role", "").trim().isEmpty()) {
            throw new IllegalArgumentException("ui.role is required");
        }
        if (!(ui.opt("text") instanceof String)) {
            throw new IllegalArgumentException("ui.text must be a string");
        }
        if (!(ui.opt("createdAt") instanceof Number)) {
            throw new IllegalArgumentException("ui.createdAt must be a number");
        }
        return ui;
    }

    /** A ModelMessage[] JSON string; blank input is treated as no model line. */
    private static String model(PluginCall call) {
        String model = optionalString(call, "model", "model");
        if (model == null || model.trim().isEmpty()) {
            return null;
        }
        try {
            JSONArray messages = new JSONArray(model);
            for (int i = 0; i < messages.length(); i++) {
                if (!(messages.opt(i) instanceof JSONObject)) {
                    throw new IllegalArgumentException("model[" + i + "] must be an object");
                }
            }
        } catch (JSONException e) {
            throw new IllegalArgumentException("model must be a JSON array of messages");
        }
        return model;
    }

    private static AssistantMemory.Entry memory(PluginCall call) {
        Object value = call.getData().opt("memory");
        if (value == null || value == JSONObject.NULL) {
            return null;
        }
        if (!(value instanceof JSONObject)) {
            throw new IllegalArgumentException("memory must be an object");
        }
        JSONObject memory = (JSONObject) value;
        String role = memory.optString("role", "").trim();
        if (role.isEmpty()) {
            throw new IllegalArgumentException("memory.role is required");
        }
        Object text = memory.opt("text");
        if (!(text instanceof String) || ((String) text).trim().isEmpty()) {
            throw new IllegalArgumentException("memory.text is required");
        }
        Object rawTerms = memory.opt("terms");
        if (!(rawTerms instanceof JSONArray)) {
            throw new IllegalArgumentException("memory.terms must be an array");
        }
        return new AssistantMemory.Entry(role, (String) text, terms((JSONArray) rawTerms, "memory.terms"));
    }

    private static List<String> terms(PluginCall call) {
        Object value = call.getData().opt("terms");
        if (value == null || value == JSONObject.NULL) {
            throw new IllegalArgumentException("terms is required");
        }
        if (!(value instanceof JSONArray)) {
            throw new IllegalArgumentException("terms must be an array");
        }
        return terms((JSONArray) value, "terms");
    }

    /** Strings only, trimmed, blanks dropped, matching the tokenizer's index input. */
    private static List<String> terms(JSONArray raw, String label) {
        List<String> terms = new ArrayList<>();
        for (int i = 0; i < raw.length(); i++) {
            Object value = raw.opt(i);
            if (!(value instanceof String)) {
                throw new IllegalArgumentException(label + "[" + i + "] must be a string");
            }
            String term = ((String) value).trim();
            if (!term.isEmpty()) {
                terms.add(term);
            }
        }
        return terms;
    }
}
