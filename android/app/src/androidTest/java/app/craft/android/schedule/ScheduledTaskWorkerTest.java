package app.craft.android.schedule;

import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.time.ZoneId;
import java.time.ZonedDateTime;

/** Scheduled model calls receive explicit device time because they have no chat device tool. */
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
}
