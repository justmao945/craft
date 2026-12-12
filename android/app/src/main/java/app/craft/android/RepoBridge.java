package app.craft.android;

import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;

import org.json.JSONObject;

/** Source repository plugin methods: fetch upstream, adopt upstream sources, back up, read files. */
final class RepoBridge {
    private RepoBridge() {
    }

    static void sync(CraftStore store, PluginCall call) {
        try {
            call.resolve(new JSObject().put("status", store.syncSourceRepo().toString()));
        } catch (Exception e) {
            call.reject("Could not sync source repository: " + e.getMessage(), e);
        }
    }

    static void push(CraftStore store, PluginCall call) {
        try {
            call.resolve(new JSObject().put("status", store.pushSourceRepo().toString()));
        } catch (Exception e) {
            call.reject("Could not push source repository: " + e.getMessage(), e);
        }
    }

    static void adoptUpstream(CraftStore store, PluginCall call) {
        String appId = call.getString("appId");
        if (appId == null || appId.trim().isEmpty()) {
            call.reject("appId is required");
            return;
        }
        try {
            CraftStore.SnapshotInfo snapshot = store.adoptUpstreamSources(appId, call.getString("message"));
            call.resolve(new JSObject().put("snapshot", AppBridgeSupport.snapshotJson(snapshot)));
        } catch (Exception e) {
            call.reject("Could not adopt upstream sources: " + e.getMessage(), e);
        }
    }

    static void status(CraftStore store, PluginCall call) {
        try {
            call.resolve(new JSObject().put("status", store.sourceRepoStatus().toString()));
        } catch (Exception e) {
            call.reject("Could not read source repository: " + e.getMessage(), e);
        }
    }

    static void appChanged(CraftStore store, PluginCall call) {
        String appId = call.getString("appId");
        if (appId == null || appId.trim().isEmpty()) {
            call.reject("appId is required");
            return;
        }
        try {
            boolean changed = store.sourceRepoAppChanged(appId, call.getString("since"));
            call.resolve(new JSObject().put("changed", changed));
        } catch (Exception e) {
            call.reject("Could not compare App changes: " + e.getMessage(), e);
        }
    }

    static void readFile(CraftStore store, PluginCall call) {
        String path = call.getString("path");
        if (path == null || path.trim().isEmpty()) {
            call.reject("path is required");
            return;
        }
        try {
            call.resolve(new JSObject().put("content", store.readSourceRepoFile(path)));
        } catch (Exception e) {
            call.reject("Could not read repository file: " + e.getMessage(), e);
        }
    }

    static void listUpstreamFiles(CraftStore store, PluginCall call) {
        int limit = call.getInt("limit", 500);
        try {
            call.resolve(new JSObject().put("files", store.listUpstreamFiles(call.getString("path", ""), limit)));
        } catch (Exception e) {
            call.reject("Could not list upstream files: " + e.getMessage(), e);
        }
    }

    static void files(CraftStore store, PluginCall call) {
        String directory = call.getString("directory");
        if (directory == null || directory.trim().isEmpty()) {
            call.reject("directory is required");
            return;
        }
        try {
            JSONObject files = store.sourceRepoFiles(directory);
            call.resolve(new JSObject().put("files", files.toString()));
        } catch (Exception e) {
            call.reject("Could not list repository files: " + e.getMessage(), e);
        }
    }
}
