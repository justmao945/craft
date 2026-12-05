package app.craft.android;

import android.webkit.JavascriptInterface;

import org.json.JSONObject;

/**
 * Read-only schedule rows for the first-party schedules Gift. Every Gift page runs untrusted code,
 * so this bridge answers only that one Gift; any other id gets "not available" without touching the
 * database. Writes stay with the assistant's tools.
 */
final class GiftSchedules {
    /** The only Gift allowed to read the user's scheduled tasks. */
    static final String GIFT_ID = "schedules";

    private final PreviewRenderer renderer;
    private final CraftStore store;

    GiftSchedules(PreviewRenderer renderer, CraftStore store) {
        this.renderer = renderer;
        this.store = store;
    }

    @JavascriptInterface
    public String list() {
        if (!GIFT_ID.equals(renderer.giftId)) return "{\"error\":\"Schedules are not available for this Gift\"}";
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
