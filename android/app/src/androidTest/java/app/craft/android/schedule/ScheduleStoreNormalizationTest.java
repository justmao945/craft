package app.craft.android.schedule;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotEquals;

import android.content.ContentValues;
import android.content.Context;

import app.craft.android.store.CraftStore;

import androidx.test.platform.app.InstrumentationRegistry;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Before;
import org.junit.Test;

import java.util.Calendar;

/** Persisted rows written by the old algorithm are corrected on their first read. */
public final class ScheduleStoreNormalizationTest {
    @Before
    public void grantStorage() throws Exception {
        InstrumentationRegistry.getInstrumentation().getUiAutomation()
                .executeShellCommand("appops set app.craft.android MANAGE_EXTERNAL_STORAGE allow").close();
    }

    @Test
    public void staleFutureDailyRowIsCorrectedOnGetAndList() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        CraftStore store = new CraftStore(context);
        Calendar anchor = Calendar.getInstance();
        anchor.add(Calendar.DAY_OF_YEAR, 1);
        anchor.set(Calendar.HOUR_OF_DAY, 9);
        anchor.set(Calendar.MINUTE, 0);
        anchor.set(Calendar.SECOND, 0);
        anchor.set(Calendar.MILLISECOND, 0);
        ScheduleStore.Task created = store.schedules.create("Daily normalization test", "test",
                ScheduleStore.REMINDER, anchor.getTimeInMillis(), 1, "days");
        long stale = System.currentTimeMillis() + 60_000L;
        ContentValues values = new ContentValues();
        values.put("next_run_at", stale);
        values.put("interval_minutes", 1440);
        values.put("interval_value", 0);
        values.put("interval_unit", "");
        store.database.database().update("schedules", values, "id=?", new String[]{created.id});
        try {
            ScheduleStore.Task loaded = store.schedules.get(created.id);
            long expected = ScheduleStore.nextRunAt(loaded, System.currentTimeMillis());
            assertNotEquals(stale, loaded.nextRunAt);
            assertEquals(expected, loaded.nextRunAt);

            JSONArray tasks = store.schedules.list();
            JSONObject listed = null;
            for (int i = 0; i < tasks.length(); i++) {
                JSONObject candidate = tasks.getJSONObject(i);
                if (created.id.equals(candidate.getString("id"))) listed = candidate;
            }
            assertEquals(expected, listed.getLong("nextRunAt"));
        } finally {
            store.schedules.cancel(created.id);
        }
    }
}
