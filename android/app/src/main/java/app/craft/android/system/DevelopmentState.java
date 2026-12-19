package app.craft.android.system;

/** Latest development snapshot held in process memory for the Development system App. */
public final class DevelopmentState {
    private static final String DEFAULT_SNAPSHOT = "{\"projects\":[]}";
    private static String snapshot = DEFAULT_SNAPSHOT;

    private DevelopmentState() {
    }

    public static synchronized String getSnapshot() {
        return snapshot;
    }

    public static synchronized void setSnapshot(String json) {
        snapshot = json == null ? DEFAULT_SNAPSHOT : json;
    }
}
