package app.craft.android.system;

import app.craft.android.MainActivity;
import app.craft.android.store.CraftStore;

import android.content.Context;
import android.webkit.JavascriptInterface;

/** Generic bridge for system Apps: checks the App's manifest permission, then dispatches to that
 *  App's own capability module. Ordinary Apps get no CraftSystem object at all. */
public final class SystemAppBridge {
    /** Read-only view of the page that owns this bridge; no dependency on the preview package. */
    public interface Host {
        Context previewContext();
        String previewAppId();
        /** Runs a script in the App page; safe from any thread and a no-op once destroyed. */
        void notifyPage(String script);
    }

    private final Host host;
    private final CraftStore store;

    public SystemAppBridge(Host host, CraftStore store) {
        this.host = host;
        this.store = store;
    }

    @JavascriptInterface
    public String invoke(String action, String payload) throws Exception {
        if (action == null || action.isEmpty()) throw new IllegalArgumentException("Missing action");
        int colon = action.indexOf(':');
        String capability = colon < 0 ? action : action.substring(0, colon);
        if (!SystemAppManifest.allows(host.previewContext(), host.previewAppId(), capability)) {
            throw new SecurityException("CraftSystem capability denied: " + capability);
        }
        String body = payload == null ? "" : payload;
        if ("settings".equals(capability)) return SettingsCapability.invoke(this, action, body);
        if ("development".equals(capability)) return DevelopmentCapability.invoke(this, action, body);
        if ("schedules".equals(capability)) return SchedulesCapability.invoke(this, action);
        throw new IllegalArgumentException("Unknown capability: " + capability);
    }

    CraftStore store() {
        return store;
    }

    Context context() {
        return host.previewContext();
    }

    /** Sends a host action to the React shell; only this system App can trigger its own events. */
    void emit(String action, String payloadJson) {
        Context context = host.previewContext();
        if (!(context instanceof MainActivity)) return;
        ((MainActivity) context).emitSystemAction(action, payloadJson);
    }

    void notifyPage(String script) {
        host.notifyPage(script);
    }
}
