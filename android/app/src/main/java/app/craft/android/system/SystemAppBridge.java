package app.craft.android.system;

import app.craft.android.MainActivity;
import app.craft.android.preview.PreviewRenderer;
import app.craft.android.store.CraftStore;

import android.webkit.JavascriptInterface;

import org.json.JSONObject;

/** Generic bridge for system Apps: checks the App's manifest permission, then dispatches to that
 *  App's own capability module. Ordinary Apps get no CraftSystem object at all. */
public final class SystemAppBridge {
    private final PreviewRenderer renderer;
    private final CraftStore store;

    public SystemAppBridge(PreviewRenderer renderer, CraftStore store) {
        this.renderer = renderer;
        this.store = store;
    }

    @JavascriptInterface
    public String invoke(String action, String payload) throws Exception {
        if (action == null || action.isEmpty()) throw new IllegalArgumentException("Missing action");
        int colon = action.indexOf(':');
        String capability = colon < 0 ? action : action.substring(0, colon);
        if (!SystemAppManifest.allows(renderer.context, renderer.appId, capability)) {
            throw new SecurityException("CraftSystem capability denied: " + capability);
        }
        String body = payload == null ? "" : payload;
        if ("settings".equals(capability)) return SettingsCapability.invoke(this, action, body);
        if ("development".equals(capability)) return DevelopmentCapability.invoke(this, action, body);
        throw new IllegalArgumentException("Unknown capability: " + capability);
    }

    CraftStore store() {
        return store;
    }

    android.content.Context context() {
        return renderer.context;
    }

    /** Sends a host action to the React shell; only this system App can trigger its own events. */
    void emit(String action, String payloadJson) {
        if (!(renderer.context instanceof MainActivity)) return;
        MainActivity activity = (MainActivity) renderer.context;
        String js = "window.dispatchEvent(new CustomEvent('craft:system-action',{detail:{action:"
                + JSONObject.quote(action) + ",payload:"
                + (payloadJson == null ? "null" : payloadJson) + "}}))";
        activity.runOnUiThread(() -> {
            if (activity.getBridge() != null && activity.getBridge().getWebView() != null) {
                activity.getBridge().getWebView().evaluateJavascript(js, null);
            }
        });
    }
}
