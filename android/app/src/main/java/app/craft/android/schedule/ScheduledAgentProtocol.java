package app.craft.android.schedule;

import app.craft.android.core.ModelProviders;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.time.ZonedDateTime;
import java.util.ArrayList;
import java.util.List;

/** Wire protocol and pure tool rules for native scheduled agents: route requests, prompts,
 *  delegate schema, tool-call parsing, role gating and tool-result formatting. */
final class ScheduledAgentProtocol {
    static final String ROLE_PARENT = "parent";
    static final String ROLE_SUBAGENT = "subagent";
    static final String DELEGATE_TOOL = "delegate";
    static final String WORK_TOOL = "work";
    /** Model requests allowed for the scheduled parent loop, including its tool-call rounds. */
    static final int MAX_PARENT_ROUNDS = 8;
    static final int MAX_SUBAGENT_REPORT_CHARS = 2000;
    /** Placeholders filled with the device time when a scheduled prompt is sent. */
    static final String DATE_TIME_PLACEHOLDER = "{deviceDateTime}";
    static final String TIME_ZONE_PLACEHOLDER = "{timeZone}";
    private static final String AGENT_SYSTEM_PROMPT = "You are running a scheduled Kaiwu Craft task. Complete the request now in the user's language. "
            + "The current device local date and time is " + DATE_TIME_PLACEHOLDER + ", timezone "
            + TIME_ZONE_PLACEHOLDER + ". Use this device time for today, tomorrow and every relative date. "
            + "You have one tool, delegate: you may call it one or more times for focused, independent "
            + "research, analysis or writing subtasks. Each subagent has no tools, cannot delegate or use work, "
            + "and returns a report. Do not delegate the whole request. If no subtask is needed, answer directly "
            + "and concisely. No other tools or follow-up questions are available; if required information is "
            + "unavailable, state that plainly.";
    private static final String SUBAGENT_SYSTEM_PROMPT = "You are a scheduled Kaiwu Craft subagent. Complete the focused subtask delegated by the main scheduled agent "
            + "now in the user's language. The current device local date and time is " + DATE_TIME_PLACEHOLDER + ", timezone "
            + TIME_ZONE_PLACEHOLDER + ". Use this device time for today, tomorrow and every relative date. "
            + "You have no tools available: no file, web, device, schedule, work or delegate tools exist. "
            + "Do not call delegate or work and do not delegate further. Work independently using reasoning and text only; "
            + "do not pretend to use unavailable tools. Return a concise report of your findings or result.";

    private ScheduledAgentProtocol() {
    }

    /** Builds the parent model request from its saved tasks route only. */
    static JSONObject agentRequest(JSONObject config, String brief, ZonedDateTime now) throws JSONException {
        return routeRequest(config, ModelProviders.PURPOSE_TASKS, agentSystemPrompt(now), brief, true);
    }

    /** Builds a scheduled subagent request from its saved subagent route only; it has no tools. */
    static JSONObject subagentRequest(JSONObject config, String task, ZonedDateTime now) throws JSONException {
        return routeRequest(config, ModelProviders.PURPOSE_SUBAGENT, subagentSystemPrompt(now), task, false);
    }

    private static JSONObject routeRequest(JSONObject config, String purpose, String systemPrompt,
            String userPrompt, boolean withTools) throws JSONException {
        // Native scheduled agents resolve provider/model/key/effort from the saved route and allowlist.
        JSONObject routes = config.optJSONObject("routes");
        JSONObject route = routes == null ? null : routes.optJSONObject(purpose);
        String provider = ModelProviders.normalize(stringValue(route, "provider"));
        String model = ModelProviders.normalizeModel(provider, stringValue(route, "model"));
        JSONObject apiKeys = config.optJSONObject("apiKeys");
        String apiKey = stringValue(apiKeys, provider);
        if (apiKey.isEmpty()) throw new IllegalStateException("Configure the model API key before running scheduled AI tasks");
        // Resolve endpoint and wire model from the allowlisted provider catalog; never read them from disk.
        String endpoint = ModelProviders.baseUrl(provider);
        String wireModel = ModelProviders.wireModel(provider, model);
        String effort = ModelProviders.normalizeEffort(provider, model, stringValue(route, "effort"));
        JSONArray tools = withTools ? new JSONArray().put(delegateTool()) : null;
        JSONObject body = requestBody(wireModel, effort, systemPrompt, userPrompt, tools);
        return new JSONObject()
                .put("provider", provider)
                .put("endpoint", endpoint)
                .put("apiKey", apiKey)
                .put("body", body);
    }

    /** The non-stream Chat Completions body used by both scheduled parents and subagents. */
    static JSONObject requestBody(String wireModel, String effort, String systemPrompt, String userPrompt,
            JSONArray tools) throws JSONException {
        JSONArray messages = new JSONArray()
                .put(new JSONObject().put("role", "system").put("content", systemPrompt))
                .put(new JSONObject().put("role", "user").put("content", userPrompt));
        JSONObject body = new JSONObject()
                .put("model", wireModel)
                .put("reasoning_effort", effort)
                .put("messages", messages)
                .put("stream", false);
        if (tools != null && tools.length() > 0) body.put("tools", tools);
        return body;
    }

    /** The only tool offered to a scheduled parent: one focused subtask per call. */
    static JSONObject delegateTool() throws JSONException {
        return new JSONObject()
                .put("type", "function")
                .put("function", new JSONObject()
                        .put("name", DELEGATE_TOOL)
                        .put("description", "Delegate one focused independent research, analysis or writing subtask. "
                                + "The subagent has no tools and cannot delegate or use work; it returns a report. "
                                + "Do not delegate the whole request.")
                        .put("parameters", new JSONObject()
                                .put("type", "object")
                                .put("properties", new JSONObject()
                                        .put("task", new JSONObject()
                                                .put("type", "string")
                                                .put("description", "The self-contained subtask for the subagent")))
                                .put("required", new JSONArray().put("task"))));
    }

    static String agentSystemPromptTemplate() {
        return AGENT_SYSTEM_PROMPT;
    }

    static String subagentSystemPromptTemplate() {
        return SUBAGENT_SYSTEM_PROMPT;
    }

    static String agentSystemPrompt(ZonedDateTime now) {
        return fillPromptTime(AGENT_SYSTEM_PROMPT, now);
    }

    static String subagentSystemPrompt(ZonedDateTime now) {
        return fillPromptTime(SUBAGENT_SYSTEM_PROMPT, now);
    }

    private static String fillPromptTime(String template, ZonedDateTime now) {
        return template.replace(DATE_TIME_PLACEHOLDER, now.toString())
                .replace(TIME_ZONE_PLACEHOLDER, now.getZone().getId());
    }

    static String sessionId(String taskId) {
        return "craft-schedule-" + taskId;
    }

    /** Parses an OpenAI-style tool_call list; malformed elements still yield an error-able call. */
    static List<ToolCall> parseToolCalls(JSONObject message) {
        List<ToolCall> calls = new ArrayList<>();
        if (message == null) return calls;
        JSONArray raw = message.optJSONArray("tool_calls");
        if (raw == null) return calls;
        for (int i = 0; i < raw.length(); i++) {
            JSONObject call = raw.optJSONObject(i);
            if (call == null) {
                calls.add(new ToolCall("scheduled_call_" + i, "", ""));
                continue;
            }
            String id = stringValue(call, "id");
            if (id.isEmpty()) id = "scheduled_call_" + i;
            JSONObject function = call.optJSONObject("function");
            String name = stringValue(function, "name");
            String arguments = "";
            if (function != null && !function.isNull("arguments")) {
                Object rawArguments = function.opt("arguments");
                arguments = rawArguments instanceof String ? (String) rawArguments : rawArguments.toString();
            }
            calls.add(new ToolCall(id, name, arguments));
        }
        return calls;
    }

    /** Extracts the single task string from a delegate call's JSON arguments. */
    static String delegateTask(String arguments) throws JSONException {
        if (arguments == null || arguments.trim().isEmpty()) {
            throw new JSONException("delegate requires a JSON arguments object with a task string");
        }
        JSONObject args = new JSONObject(arguments);
        Object raw = args.opt("task");
        if (!(raw instanceof String)) throw new JSONException("delegate requires a non-empty task string");
        String task = ((String) raw).trim();
        if (task.isEmpty()) throw new JSONException("delegate requires a non-empty task string");
        return task;
    }

    /** Hard role gate: parents may only execute delegate; subagents execute no tools at all. */
    static ToolDispatch dispatchDecision(String role, String name) {
        if (ROLE_SUBAGENT.equals(role)) {
            return new ToolDispatch(false, "Scheduled subagents have no tools and cannot use delegate or work");
        }
        if (!ROLE_PARENT.equals(role)) {
            return new ToolDispatch(false, "Unknown scheduled role");
        }
        if (name == null || name.isEmpty()) {
            return new ToolDispatch(false, "Unknown tool call");
        }
        if (WORK_TOOL.equals(name)) {
            return new ToolDispatch(false, "work is not available in scheduled tasks");
        }
        if (DELEGATE_TOOL.equals(name)) {
            return new ToolDispatch(true, null);
        }
        return new ToolDispatch(false, "Tool '" + name + "' is not available in scheduled tasks; only delegate is allowed");
    }

    /** Assistant tool-call turn replayed to the model, matching each provider's wire requirements. */
    static JSONObject assistantToolCallMessage(JSONObject message, List<ToolCall> calls, String provider)
            throws JSONException {
        String content = messageContent(message);
        Object wireContent;
        if (!content.isEmpty()) {
            wireContent = content;
        } else if (ModelProviders.KIMI_CODE.equals(ModelProviders.normalize(provider))) {
            wireContent = JSONObject.NULL;
        } else {
            // DeepSeek and OpenCode gateways require non-empty content on tool-call turns.
            wireContent = ".";
        }
        JSONArray wireCalls = new JSONArray();
        for (ToolCall call : calls) {
            wireCalls.put(new JSONObject()
                    .put("id", call.id)
                    .put("type", "function")
                    .put("function", new JSONObject()
                            .put("name", call.name)
                            .put("arguments", call.arguments)));
        }
        return new JSONObject()
                .put("role", "assistant")
                .put("content", wireContent)
                .put("reasoning_content", stringValue(message, "reasoning_content"))
                .put("tool_calls", wireCalls);
    }

    static String toolSuccessContent(String report) throws JSONException {
        return new JSONObject()
                .put("ok", true)
                .put("report", capReport(report == null ? "" : report.trim()))
                .toString();
    }

    static String toolErrorContent(String error) throws JSONException {
        String message = error == null ? "" : error.trim();
        if (message.isEmpty()) message = "Subagent failed";
        return new JSONObject()
                .put("ok", false)
                .put("error", message)
                .toString();
    }

    static String capReport(String text) {
        if (text == null) return "";
        if (text.length() <= MAX_SUBAGENT_REPORT_CHARS) return text;
        int over = text.length() - MAX_SUBAGENT_REPORT_CHARS;
        return text.substring(0, MAX_SUBAGENT_REPORT_CHARS) + "…[truncated " + over + " chars]";
    }

    static JSONObject responseMessage(JSONObject response) throws JSONException {
        JSONObject error = response.optJSONObject("error");
        if (error != null) {
            String message = stringValue(error, "message");
            if (!message.isEmpty()) throw new JSONException(message);
        }
        JSONArray choices = response.optJSONArray("choices");
        if (choices == null || choices.length() == 0) throw new JSONException("Model returned no choices");
        JSONObject choice = choices.optJSONObject(0);
        if (choice == null) throw new JSONException("Model returned no choices");
        JSONObject message = choice.optJSONObject("message");
        if (message == null) throw new JSONException("Model returned no message");
        return message;
    }

    static String messageContent(JSONObject message) {
        return stringValue(message, "content");
    }

    static String stringValue(JSONObject object, String key) {
        if (object == null || key == null || !object.has(key) || object.isNull(key)) return "";
        return object.optString(key, "");
    }

    static String httpErrorMessage(int status, String body) {
        String fallback = "Model request failed (" + status + ")";
        if (body == null || body.trim().isEmpty()) return fallback;
        try {
            JSONObject payload = new JSONObject(body);
            JSONObject error = payload.optJSONObject("error");
            if (error != null) {
                String message = stringValue(error, "message");
                if (!message.trim().isEmpty()) return message;
            }
            String message = stringValue(payload, "message");
            if (!message.trim().isEmpty()) return message;
        } catch (JSONException ignored) {
            // Plain-text or truncated error bodies fall back to the status.
        }
        return fallback;
    }

    static String errorMessage(Throwable error) {
        if (error == null) return "Unknown error";
        String message = error.getMessage();
        return message == null || message.trim().isEmpty() ? error.getClass().getSimpleName() : message;
    }

    static final class ToolCall {
        final String id;
        final String name;
        final String arguments;

        ToolCall(String id, String name, String arguments) {
            this.id = id;
            this.name = name;
            this.arguments = arguments;
        }
    }

    static final class ToolDispatch {
        final boolean execute;
        final String error;

        ToolDispatch(boolean execute, String error) {
            this.execute = execute;
            this.error = error;
        }
    }
}
