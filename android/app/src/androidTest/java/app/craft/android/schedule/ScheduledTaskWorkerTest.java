package app.craft.android.schedule;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.junit.Test;

import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.List;

/** Scheduled model calls use explicit device time, the saved routes and guarded delegation. */
public final class ScheduledTaskWorkerTest {
    @Test
    public void promptContainsLocalDateTimeAndTimezone() {
        ZonedDateTime now = ZonedDateTime.of(2026, 12, 8, 9, 30, 0, 0,
                ZoneId.of("Asia/Shanghai"));
        String prompt = ScheduledAgentProtocol.agentSystemPrompt(now);

        assertTrue(prompt.contains("2026-12-08T09:30"));
        assertTrue(prompt.contains("Asia/Shanghai"));
        assertTrue(prompt.contains("today, tomorrow"));
        assertTrue(prompt.contains("delegate"));
        assertTrue(prompt.contains("answer directly"));
        assertTrue(prompt.contains("work"));
    }

    @Test
    public void subagentPromptContainsDeviceTimeAndForbidsNestedTools() {
        ZonedDateTime now = ZonedDateTime.of(2026, 12, 8, 9, 30, 0, 0,
                ZoneId.of("Asia/Shanghai"));
        String prompt = ScheduledAgentProtocol.subagentSystemPrompt(now);

        assertTrue(prompt.contains("2026-12-08T09:30"));
        assertTrue(prompt.contains("Asia/Shanghai"));
        assertTrue(prompt.contains("today, tomorrow"));
        assertTrue(prompt.contains("no tools"));
        assertTrue(prompt.contains("delegate"));
        assertTrue(prompt.contains("work"));
    }

    @Test
    public void agentRequestUsesTasksRouteProviderKeyWireModelAndEffort() throws Exception {
        JSONObject config = configWithRoutesAndKeys();
        ZonedDateTime now = ZonedDateTime.of(2026, 12, 8, 9, 30, 0, 0,
                ZoneId.of("Asia/Shanghai"));

        JSONObject agent = ScheduledAgentProtocol.agentRequest(config, "Summarize the day", now);
        assertEquals("kimi-code", agent.getString("provider"));
        assertEquals("https://api.kimi.com/coding/v1/chat/completions", agent.getString("endpoint"));
        assertEquals("kimi-key", agent.getString("apiKey"));
        JSONObject body = agent.getJSONObject("body");
        assertEquals("k3.2-flash", body.getString("model"));
        assertEquals("max", body.getString("reasoning_effort"));
        assertEquals("Summarize the day", body.getJSONArray("messages").getJSONObject(1).getString("content"));
        assertFalse(body.getBoolean("stream"));
    }

    @Test
    public void parentRequestOffersOnlyDelegateWithOneTaskString() throws Exception {
        JSONObject config = configWithRoutesAndKeys();
        JSONObject body = ScheduledAgentProtocol.agentRequest(config, "Brief", ZonedDateTime.now())
                .getJSONObject("body");
        JSONArray tools = body.getJSONArray("tools");

        assertEquals(1, tools.length());
        JSONObject function = tools.getJSONObject(0).getJSONObject("function");
        assertEquals("delegate", function.getString("name"));
        JSONObject parameters = function.getJSONObject("parameters");
        assertEquals("object", parameters.getString("type"));
        JSONObject properties = parameters.getJSONObject("properties");
        assertEquals(1, properties.length());
        assertEquals("string", properties.getJSONObject("task").getString("type"));
        assertEquals(1, parameters.getJSONArray("required").length());
        assertEquals("task", parameters.getJSONArray("required").getString(0));
        for (String forbidden : new String[]{"work", "app", "file", "device", "schedule", "web", "publish"}) {
            assertFalse(properties.has(forbidden));
            assertFalse(function.getString("name").equals(forbidden));
        }
    }

    @Test
    public void agentRequestNormalizesUnsupportedTasksEffortToModelDefault() throws Exception {
        JSONObject config = new JSONObject()
                .put("routes", new JSONObject()
                        .put("tasks", route("kimi-code", "k3.1-pro", "none")))
                .put("apiKeys", new JSONObject().put("kimi-code", "kimi-key"));
        JSONObject body = ScheduledAgentProtocol.agentRequest(config, "Brief", ZonedDateTime.now())
                .getJSONObject("body");
        assertEquals("k3.1-pro", body.getString("model"));
        assertEquals("high", body.getString("reasoning_effort"));
    }

    @Test
    public void subagentRequestUsesSubagentRouteAndNoTools() throws Exception {
        JSONObject config = configWithRoutesAndKeys();
        ZonedDateTime now = ZonedDateTime.of(2026, 12, 8, 9, 30, 0, 0,
                ZoneId.of("Asia/Shanghai"));

        JSONObject child = ScheduledAgentProtocol.subagentRequest(config, "Compare two plans", now);
        assertEquals("opencode-go", child.getString("provider"));
        assertEquals("https://opencode.ai/inference/go/openai/v1/chat/completions", child.getString("endpoint"));
        assertEquals("oc-key", child.getString("apiKey"));
        JSONObject body = child.getJSONObject("body");
        assertEquals("deepseek-v4.1-flash", body.getString("model"));
        assertEquals("high", body.getString("reasoning_effort"));
        assertFalse(body.has("tools"));
        JSONArray messages = body.getJSONArray("messages");
        assertTrue(messages.getJSONObject(0).getString("content").contains("subagent"));
        assertEquals("Compare two plans", messages.getJSONObject(1).getString("content"));
    }

    @Test
    public void subagentRequestRequiresItsOwnRouteKeyAndCannotRedirectEndpoint() throws Exception {
        JSONObject config = new JSONObject()
                .put("routes", new JSONObject()
                        .put("tasks", route("kimi-code", "k3.2-flash", "high"))
                        .put("subagent", route("not-a-provider", "evil-model", "max")
                                .put("endpoint", "https://evil.example/v1/chat/completions")
                                .put("baseUrl", "https://evil.example")
                                .put("apiKey", "route-key")))
                .put("apiKeys", new JSONObject()
                        .put("deepseek", "ds-key")
                        .put("kimi-code", "kimi-key")
                        .put("not-a-provider", "evil-key"))
                .put("apiKey", "legacy-root-key")
                .put("endpoint", "https://evil.example/v1/chat/completions");

        JSONObject child = ScheduledAgentProtocol.subagentRequest(config, "Task", ZonedDateTime.now());
        assertEquals("deepseek", child.getString("provider"));
        assertEquals("https://api.deepseek.com/chat/completions", child.getString("endpoint"));
        assertEquals("ds-key", child.getString("apiKey"));
        JSONObject body = child.getJSONObject("body");
        assertEquals("deepseek-flash", body.getString("model"));
        assertEquals("max", body.getString("reasoning_effort"));

        JSONObject missingChildKey = new JSONObject()
                .put("routes", new JSONObject()
                        .put("tasks", route("deepseek", "deepseek-flash", "high"))
                        .put("subagent", route("kimi-code", "k3.2-flash", "high")))
                .put("apiKeys", new JSONObject().put("deepseek", "ds-key"));
        try {
            ScheduledAgentProtocol.subagentRequest(missingChildKey, "Task", ZonedDateTime.now());
            fail("subagent request must not inherit the tasks key");
        } catch (IllegalStateException expected) {
            assertTrue(expected.getMessage().contains("API key"));
        }
    }

    @Test
    public void subagentConcurrencyDefaultsToThreeAndClampsOneToSix() {
        assertEquals(3, ScheduledAgentRunner.subagentConcurrency(new JSONObject()));
        assertEquals(3, concurrency(JSONObject.NULL));
        assertEquals(3, concurrency("5"));
        assertEquals(3, concurrency(true));
        assertEquals(1, concurrency(0));
        assertEquals(1, concurrency(-4));
        assertEquals(1, concurrency(1));
        assertEquals(3, concurrency(3));
        assertEquals(6, concurrency(6));
        assertEquals(6, concurrency(99));
        assertEquals(6, concurrency(6.4));
        assertEquals(2, concurrency(2.4));
        assertEquals(3, concurrency(2.6));
    }

    @Test
    public void parseToolCallsKeepsOrderAndMalformedCallsBecomeErrors() throws Exception {
        JSONObject message = new JSONObject().put("tool_calls", new JSONArray()
                .put(new JSONObject()
                        .put("id", "call_1")
                        .put("type", "function")
                        .put("function", new JSONObject()
                                .put("name", "delegate")
                                .put("arguments", "{\"task\":\"first\"}")))
                .put(new JSONObject()
                        .put("id", "call_2")
                        .put("function", new JSONObject()
                                .put("name", "work")
                                .put("arguments", "{\"action\":\"start\"}")))
                .put("not-an-object")
                .put(new JSONObject()
                        .put("function", new JSONObject()
                                .put("name", "delegate")
                                .put("arguments", "{\"task\":\" third \"}"))));

        List<ScheduledAgentProtocol.ToolCall> calls = ScheduledAgentProtocol.parseToolCalls(message);
        assertEquals(4, calls.size());
        assertEquals("call_1", calls.get(0).id);
        assertEquals("delegate", calls.get(0).name);
        assertEquals("{\"task\":\"first\"}", calls.get(0).arguments);
        assertEquals("work", calls.get(1).name);
        assertEquals("scheduled_call_2", calls.get(2).id);
        assertEquals("", calls.get(2).name);
        assertEquals("scheduled_call_3", calls.get(3).id);
        assertEquals("delegate", calls.get(3).name);
        assertEquals("third", ScheduledAgentProtocol.delegateTask(calls.get(3).arguments));
        assertTrue(ScheduledAgentProtocol.parseToolCalls(new JSONObject()).isEmpty());
    }

    @Test
    public void delegateTaskRequiresOneNonEmptyString() throws Exception {
        assertEquals("Research the topic", ScheduledAgentProtocol.delegateTask("{\"task\":\" Research the topic \"}"));
        assertInvalidDelegate("");
        assertInvalidDelegate("not json");
        assertInvalidDelegate("{}");
        assertInvalidDelegate("{\"task\":\"\"}");
        assertInvalidDelegate("{\"task\":\"   \"}");
        assertInvalidDelegate("{\"task\":42}");
        assertInvalidDelegate("{\"task\":null}");
    }

    @Test
    public void dispatchDecisionAllowsOnlyParentDelegateAndNeverWorkOrChildTools() {
        ScheduledAgentProtocol.ToolDispatch parent = ScheduledAgentProtocol.dispatchDecision(
                ScheduledAgentProtocol.ROLE_PARENT, ScheduledAgentProtocol.DELEGATE_TOOL);
        assertTrue(parent.execute);
        assertNull(parent.error);

        for (String forbidden : new String[]{"work", "app", "file", "build", "preview", "device", "schedule", "web", "publish"}) {
            ScheduledAgentProtocol.ToolDispatch denied = ScheduledAgentProtocol.dispatchDecision(
                    ScheduledAgentProtocol.ROLE_PARENT, forbidden);
            assertFalse(forbidden, denied.execute);
            assertTrue(forbidden, denied.error.contains(forbidden));
        }
        for (String name : new String[]{"delegate", "work", "file", "web"}) {
            ScheduledAgentProtocol.ToolDispatch child = ScheduledAgentProtocol.dispatchDecision(
                    ScheduledAgentProtocol.ROLE_SUBAGENT, name);
            assertFalse(name, child.execute);
            assertFalse(child.error.isEmpty());
        }
        assertFalse(ScheduledAgentProtocol.dispatchDecision("other", "delegate").execute);
        assertFalse(ScheduledAgentProtocol.dispatchDecision(
                ScheduledAgentProtocol.ROLE_PARENT, "").execute);
    }

    @Test
    public void assistantToolCallMessageKeepsProviderWireCompatibility() throws Exception {
        JSONObject message = new JSONObject()
                .put("content", "")
                .put("reasoning_content", "thinking");
        List<ScheduledAgentProtocol.ToolCall> calls = ScheduledAgentProtocol.parseToolCalls(new JSONObject()
                .put("tool_calls", new JSONArray().put(new JSONObject()
                        .put("id", "call_1")
                        .put("function", new JSONObject()
                                .put("name", "delegate")
                                .put("arguments", "{\"task\":\"x\"}")))));

        JSONObject deepseek = ScheduledAgentProtocol.assistantToolCallMessage(message, calls, "deepseek");
        assertEquals("assistant", deepseek.getString("role"));
        assertEquals(".", deepseek.getString("content"));
        assertEquals("thinking", deepseek.getString("reasoning_content"));
        assertEquals(1, deepseek.getJSONArray("tool_calls").length());
        assertEquals("call_1", deepseek.getJSONArray("tool_calls").getJSONObject(0).getString("id"));

        JSONObject kimi = ScheduledAgentProtocol.assistantToolCallMessage(message, calls, "kimi-code");
        assertTrue(kimi.isNull("content"));

        message.put("content", "Working on it");
        assertEquals("Working on it",
                ScheduledAgentProtocol.assistantToolCallMessage(message, calls, "deepseek").getString("content"));
    }

    @Test
    public void toolResultsAndHttpErrorsAreStructuredAndBounded() throws Exception {
        JSONObject success = new JSONObject(ScheduledAgentProtocol.toolSuccessContent("report"));
        assertTrue(success.getBoolean("ok"));
        assertEquals("report", success.getString("report"));

        StringBuilder longReport = new StringBuilder();
        for (int i = 0; i < 2500; i++) longReport.append('a');
        String capped = ScheduledAgentProtocol.toolSuccessContent(longReport.toString());
        JSONObject cappedJson = new JSONObject(capped);
        assertEquals(ScheduledAgentProtocol.MAX_SUBAGENT_REPORT_CHARS + "…[truncated 500 chars]".length(),
                cappedJson.getString("report").length());
        assertTrue(cappedJson.getString("report").endsWith("…[truncated 500 chars]"));

        JSONObject failure = new JSONObject(ScheduledAgentProtocol.toolErrorContent(""));
        assertFalse(failure.getBoolean("ok"));
        assertEquals("Subagent failed", failure.getString("error"));

        assertEquals("server down",
                ScheduledAgentProtocol.httpErrorMessage(500, "{\"error\":{\"message\":\"server down\"}}"));
        assertEquals("Model request failed (502)",
                ScheduledAgentProtocol.httpErrorMessage(502, "<html>bad gateway</html>"));
        assertEquals("Model request failed (429)",
                ScheduledAgentProtocol.httpErrorMessage(429, ""));
    }

    @Test
    public void responseMessageAcceptsAssistantAndReportsProviderErrors() throws Exception {
        JSONObject response = new JSONObject().put("choices", new JSONArray().put(
                new JSONObject().put("message", new JSONObject()
                        .put("role", "assistant")
                        .put("content", "Done"))));
        JSONObject message = ScheduledAgentProtocol.responseMessage(response);
        assertEquals("Done", ScheduledAgentProtocol.messageContent(message));

        try {
            ScheduledAgentProtocol.responseMessage(new JSONObject()
                    .put("error", new JSONObject().put("message", "limit reached")));
            fail("provider error payload must fail");
        } catch (JSONException expected) {
            assertEquals("limit reached", expected.getMessage());
        }
        try {
            ScheduledAgentProtocol.responseMessage(new JSONObject().put("choices", new JSONArray()));
            fail("empty choices must fail");
        } catch (JSONException expected) {
            assertTrue(expected.getMessage().contains("choices"));
        }
    }

    @Test
    public void parentRoundsAreFiniteAndSessionIdIsStable() {
        assertTrue(ScheduledAgentProtocol.MAX_PARENT_ROUNDS > 0 && ScheduledAgentProtocol.MAX_PARENT_ROUNDS <= 16);
        assertEquals("craft-schedule-task-1", ScheduledAgentProtocol.sessionId("task-1"));
    }

    private static JSONObject configWithRoutesAndKeys() throws Exception {
        return new JSONObject()
                .put("routes", new JSONObject()
                        .put("chat", route("deepseek", "deepseek-flash", "none"))
                        .put("development", route("kimi-code", "k3.1-pro", "low"))
                        .put("tasks", route("kimi-code", "k3.2-flash", "max"))
                        .put("subagent", route("opencode-go", "deepseek-v4.1-flash", "high")))
                .put("apiKeys", new JSONObject()
                        .put("deepseek", "ds-key")
                        .put("kimi-code", "kimi-key")
                        .put("opencode-go", "oc-key"));
    }

    private static int concurrency(Object value) {
        try {
            return ScheduledAgentRunner.subagentConcurrency(
                    new JSONObject().put("subagentConcurrency", value));
        } catch (JSONException error) {
            throw new AssertionError(error);
        }
    }

    private static void assertInvalidDelegate(String arguments) {
        try {
            ScheduledAgentProtocol.delegateTask(arguments);
            fail("expected invalid delegate arguments: " + arguments);
        } catch (JSONException expected) {
            // Expected tool error result, never a whole-batch failure.
        }
    }

    private static JSONObject route(String provider, String model, String effort) throws Exception {
        return new JSONObject()
                .put("provider", provider)
                .put("model", model)
                .put("effort", effort);
    }
}
