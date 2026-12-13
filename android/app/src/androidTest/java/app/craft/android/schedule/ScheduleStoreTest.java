package app.craft.android.schedule;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

import java.util.Calendar;
import java.util.TimeZone;

/** Recurrence timing regressions: late runs and old drifted rows must not move daily wall time. */
public final class ScheduleStoreTest {
    @Test
    public void dailyTaskReturnsToOriginalNineAmAfterLateExecution() {
        ScheduleStore.Task task = new ScheduleStore.Task();
        task.intervalMinutes = 1440;
        task.runAt = at(2026, Calendar.JANUARY, 10, 9, 0);
        task.nextRunAt = at(2026, Calendar.JANUARY, 10, 15, 0);

        assertEquals(at(2026, Calendar.JANUARY, 11, 9, 0),
                ScheduleStore.nextRunAt(task, at(2026, Calendar.JANUARY, 10, 15, 0)));
        assertEquals(at(2026, Calendar.JANUARY, 11, 9, 0),
                ScheduleStore.nextRunAt(task, at(2026, Calendar.JANUARY, 11, 8, 0)));
    }

    @Test
    public void fixedIntervalKeepsItsOwnAnchorAndSkipsMissedRuns() {
        ScheduleStore.Task task = new ScheduleStore.Task();
        task.intervalMinutes = 15;
        task.nextRunAt = at(2026, Calendar.JANUARY, 10, 9, 0);

        assertEquals(at(2026, Calendar.JANUARY, 10, 9, 15),
                ScheduleStore.nextRunAt(task, at(2026, Calendar.JANUARY, 10, 9, 7)));
        assertEquals(at(2026, Calendar.JANUARY, 10, 10, 15),
                ScheduleStore.nextRunAt(task, at(2026, Calendar.JANUARY, 10, 10, 0)));
    }

    @Test
    public void dailyTaskUsesLocalCalendarAcrossDstChange() {
        TimeZone original = TimeZone.getDefault();
        try {
            TimeZone.setDefault(TimeZone.getTimeZone("America/New_York"));
            ScheduleStore.Task task = new ScheduleStore.Task();
            task.intervalMinutes = 1440;
            task.runAt = at(2026, Calendar.MARCH, 7, 9, 0);
            task.nextRunAt = task.runAt;
            long now = at(2026, Calendar.MARCH, 7, 10, 0);
            long next = ScheduleStore.nextRunAt(task, now);

            assertEquals(at(2026, Calendar.MARCH, 8, 9, 0), next);
            assertEquals(22L * 60 * 60 * 1000, next - now);
        } finally {
            TimeZone.setDefault(original);
        }
    }

    @Test
    public void monthlyTaskUsesRealMonthLengthsWithoutDayDrift() {
        ScheduleStore.Task task = new ScheduleStore.Task();
        task.intervalValue = 1;
        task.intervalUnit = "months";
        task.runAt = at(2026, Calendar.JANUARY, 31, 9, 0);
        task.nextRunAt = task.runAt;

        assertEquals(at(2026, Calendar.FEBRUARY, 28, 9, 0),
                ScheduleStore.nextRunAt(task, at(2026, Calendar.FEBRUARY, 1, 0, 0)));
        assertEquals(at(2026, Calendar.MARCH, 31, 9, 0),
                ScheduleStore.nextRunAt(task, at(2026, Calendar.MARCH, 1, 0, 0)));
    }

    private static long at(int year, int month, int day, int hour, int minute) {
        Calendar time = Calendar.getInstance();
        time.clear();
        time.set(year, month, day, hour, minute, 0);
        return time.getTimeInMillis();
    }
}
