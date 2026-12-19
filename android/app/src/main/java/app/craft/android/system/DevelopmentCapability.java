package app.craft.android.system;

/** Development host capability, dispatched only for the Development system App. */
final class DevelopmentCapability {
    private DevelopmentCapability() {
    }

    static String invoke(SystemAppBridge bridge, String action, String payload) throws Exception {
        if ("development:snapshot".equals(action)) return DevelopmentState.getSnapshot();
        throw new IllegalArgumentException("Unknown development action: " + action);
    }
}
