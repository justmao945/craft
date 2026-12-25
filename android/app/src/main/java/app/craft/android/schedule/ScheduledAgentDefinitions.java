package app.craft.android.schedule;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Read-only prompt/tool definitions for scheduled native agents, derived from ScheduledAgentProtocol. */
public final class ScheduledAgentDefinitions {
    private ScheduledAgentDefinitions() {
    }

    public static JSONObject tasksAgent() throws JSONException {
        return new JSONObject()
                .put("purpose", "tasks")
                .put("variants", new JSONArray().put(new JSONObject()
                        .put("id", "scheduled")
                        .put("prompt", ScheduledAgentProtocol.agentSystemPromptTemplate())
                        .put("notes", new JSONArray().put("scheduleTime").put("scheduleBrief"))
                        .put("tools", new JSONArray().put(toolInfo(ScheduledAgentProtocol.delegateTool())))));
    }

    public static JSONObject scheduledSubagentVariant() throws JSONException {
        return new JSONObject()
                .put("id", "scheduled")
                .put("prompt", ScheduledAgentProtocol.subagentSystemPromptTemplate())
                .put("notes", new JSONArray().put("scheduleTime"))
                .put("tools", new JSONArray());
    }

    private static JSONObject toolInfo(JSONObject tool) throws JSONException {
        JSONObject function = tool.getJSONObject("function");
        return new JSONObject()
                .put("name", function.getString("name"))
                .put("description", concise(function.optString("description", "")));
    }

    /** Same concise rule as the host definitions: first sentence, or two when it is very short. */
    private static String concise(String description) {
        String text = description == null ? "" : description.trim().replaceAll("\\s+", " ");
        if (text.isEmpty()) return text;
        int first = sentenceEnd(text, 0);
        String summary = text.substring(0, first).trim();
        if (summary.length() < 32) {
            int second = sentenceEnd(text, first);
            if (second > first) summary = text.substring(0, second).trim();
        }
        return summary;
    }

    private static int sentenceEnd(String text, int start) {
        for (int i = start; i < text.length(); i++) {
            char c = text.charAt(i);
            if ((c == '.' || c == '!' || c == '?') && (i + 1 == text.length() || text.charAt(i + 1) == ' ')) {
                return i + 1;
            }
        }
        return text.length();
    }
}
