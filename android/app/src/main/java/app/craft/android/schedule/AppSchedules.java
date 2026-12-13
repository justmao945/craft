package app.craft.android.schedule;

import app.craft.android.preview.PreviewRenderer;
import app.craft.android.store.CraftStore;

import android.webkit.JavascriptInterface;

import org.json.JSONObject;

/**
 * Read-only schedule rows for the first-party schedules App. Every App page runs untrusted code,
 * so this bridge answers only that one App; any other id gets "not available" without touching the
 * database. Writes stay with the assistant's tools.
 */
public final class AppSchedules {
    /** The only App allowed to read the user's scheduled tasks. */
    static final String APP_ID = "schedules";

    private final PreviewRenderer renderer;
    private final CraftStore store;

    public AppSchedules(PreviewRenderer renderer, CraftStore store) {
        this.renderer = renderer;
        this.store = store;
    }

    @JavascriptInterface
    public String list() {
        if (!APP_ID.equals(renderer.appId)) return "{\"error\":\"Schedules are not available for this App\"}";
        try {
            return new JSONObject()
                    .put("now", System.currentTimeMillis())
                    .put("tasks", new ScheduleStore(store).list())
                    .toString();
        } catch (Exception error) {
            String message = error.getMessage() == null ? error.getClass().getSimpleName() : error.getMessage();
            return "{\"error\":" + JSONObject.quote(message) + "}";
        }
    }
}
