package app.craft.android;

import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;

/** JS-safe GitHub authorization facade: responses contain status and repository metadata, never tokens. */
final class GitHubBridge {
    private GitHubBridge() {
    }

    static void start(CraftStore store, PluginCall call) {
        try {
            call.resolve(new JSObject().put("session", store.gitHubAuth.start().toString()));
        } catch (Exception e) {
            call.reject("Could not start GitHub authorization: " + e.getMessage(), e);
        }
    }

    static void poll(CraftStore store, PluginCall call) {
        try {
            call.resolve(new JSObject().put("result", store.gitHubAuth.poll().toString()));
        } catch (Exception e) {
            call.reject("Could not complete GitHub authorization: " + e.getMessage(), e);
        }
    }

    static void cancel(CraftStore store, PluginCall call) {
        store.gitHubAuth.cancel();
        call.resolve(new JSObject().put("ok", true));
    }

    static void status(CraftStore store, PluginCall call) {
        try {
            call.resolve(new JSObject().put("status", store.gitHubAuth.status().toString()));
        } catch (Exception e) {
            call.reject("Could not read GitHub authorization: " + e.getMessage(), e);
        }
    }

    static void repositories(CraftStore store, PluginCall call) {
        try {
            call.resolve(new JSObject().put("repositories", store.gitHubAuth.repositories().toString()));
        } catch (Exception e) {
            call.reject("Could not list GitHub repositories: " + e.getMessage(), e);
        }
    }

    static void select(CraftStore store, PluginCall call) {
        try {
            call.resolve(new JSObject().put("status", store.gitHubAuth.select(call.getString("repository")).toString()));
        } catch (Exception e) {
            call.reject("Could not select GitHub repository: " + e.getMessage(), e);
        }
    }

    static void disconnect(CraftStore store, PluginCall call) {
        try {
            store.gitHubAuth.disconnect();
            call.resolve(new JSObject().put("ok", true));
        } catch (Exception e) {
            call.reject("Could not disconnect GitHub: " + e.getMessage(), e);
        }
    }
}
