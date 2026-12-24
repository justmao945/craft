package app.craft.android.schedule;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import org.json.JSONObject;
import org.junit.Test;

import java.time.ZoneId;
import java.time.ZonedDateTime;

/** Scheduled model calls use explicit device time and the saved tasks route. */
public final class ScheduledTaskWorkerTest {
    @Test
    public void promptContainsLocalDateTimeAndTimezone() {
        ZonedDateTime now = ZonedDateTime.of(2026, 12, 8, 9, 30, 0, 0,
                ZoneId.of("Asia/Shanghai"));
        String prompt = ScheduledTaskWorker.agentSystemPrompt(now);

        assertTrue(prompt.contains("2026-12-08T09:30"));
        assertTrue(prompt.contains("Asia/Shanghai"));
        assertTrue(prompt.contains("today, tomorrow"));
    }

    @Test
    public void agentRequestUsesTasksRouteProviderKeyWireModelAndEffort() throws Exception {
        JSONObject config = new JSONObject()
                .put("routes", new JSONObject()
                        .put("chat", route("deepseek", "deepseek-flash", "none"))
                        .put("development", route("kimi-code", "k3.1-pro", "low"))
                        .put("tasks", route("kimi-code", "k3.2-flash", "max"))
                        .put("subagent", route("opencode-go", "deepseek-v4.1-flash", "high")))
                .put("apiKeys", new JSONObject()
                        .put("deepseek", "ds-key")
                        .put("kimi-code", "kimi-key")
                        .put("opencode-go", "oc-key"));
        ZonedDateTime now = ZonedDateTime.of(2026, 12, 8, 9, 30, 0, 0,
                ZoneId.of("Asia/Shanghai"));

        JSONObject agent = ScheduledTaskWorker.agentRequest(config, "Summarize the day", now);
        assertEquals("kimi-code", agent.getString("provider"));
        assertEquals("https://api.kimi.com/coding/v1/chat/completions", agent.getString("endpoint"));
        assertEquals("kimi-key", agent.getString("apiKey"));
        JSONObject body = agent.getJSONObject("body");
        assertEquals("k3.2-flash", body.getString("model"));
        assertEquals("max", body.getString("reasoning_effort"));
        assertEquals("Summarize the day", body.getJSONArray("messages").getJSONObject(1).getString("content"));
    }

    @Test
    public void agentRequestNormalizesUnsupportedTasksEffortToModelDefault() throws Exception {
        JSONObject config = new JSONObject()
                .put("routes", new JSONObject()
                        .put("tasks", route("kimi-code", "k3.1-pro", "none")))
                .put("apiKeys", new JSONObject().put("kimi-code", "kimi-key"));
        JSONObject body = ScheduledTaskWorker.agentRequest(config, "Brief", ZonedDateTime.now())
                .getJSONObject("body");
        assertEquals("k3.1-pro", body.getString("model"));
        assertEquals("high", body.getString("reasoning_effort"));
    }

    private static JSONObject route(String provider, String model, String effort) throws Exception {
        return new JSONObject()
                .put("provider", provider)
                .put("model", model)
                .put("effort", effort);
    }
}
