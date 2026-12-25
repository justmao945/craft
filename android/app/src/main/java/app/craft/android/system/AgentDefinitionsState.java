package app.craft.android.system;

/** Latest read-only agent prompt/tool definitions published by the trusted host for Settings. */
public final class AgentDefinitionsState {
    private static final String DEFAULT_SNAPSHOT = "{\"agents\":[]}";
    private static String snapshot = DEFAULT_SNAPSHOT;

    private AgentDefinitionsState() {
    }

    public static synchronized String getSnapshot() {
        return snapshot;
    }

    public static synchronized void setSnapshot(String json) {
        snapshot = json == null || json.trim().isEmpty() ? DEFAULT_SNAPSHOT : json;
    }
}
