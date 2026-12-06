package app.craft.android;

import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;

import org.json.JSONObject;

/** Source repository plugin methods: sync with upstream, push to the user's fork, read files. */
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

    static void pull(CraftStore store, PluginCall call) {
        try {
            call.resolve(new JSObject().put("status", store.pullSourceRepo().toString()));
        } catch (Exception e) {
            call.reject("Could not pull source repository: " + e.getMessage(), e);
        }
    }

    static void status(CraftStore store, PluginCall call) {
        try {
            call.resolve(new JSObject().put("status", store.sourceRepoStatus().toString()));
        } catch (Exception e) {
            call.reject("Could not read source repository: " + e.getMessage(), e);
        }
    }

    static void conflicts(CraftStore store, PluginCall call) {
        try {
            call.resolve(new JSObject().put("status", store.sourceRepoConflicts().toString()));
        } catch (Exception e) {
            call.reject("Could not read source repository conflicts: " + e.getMessage(), e);
        }
    }

    static void abortMerge(CraftStore store, PluginCall call) {
        try {
            call.resolve(new JSObject().put("status", store.abortSourceRepoMerge().toString()));
        } catch (Exception e) {
            call.reject("Could not abort source repository merge: " + e.getMessage(), e);
        }
    }

    static void resolveMerge(CraftStore store, PluginCall call) {
        JSONObject files = call.getObject("files");
        if (files == null) {
            call.reject("files is required");
            return;
        }
        try {
            JSONObject status = store.resolveSourceRepoMerge(files, call.getString("message"));
            call.resolve(new JSObject().put("status", status.toString()));
        } catch (Exception e) {
            call.reject("Could not resolve source repository merge: " + e.getMessage(), e);
        }
    }

    static void giftChanged(CraftStore store, PluginCall call) {
        String giftId = call.getString("giftId");
        if (giftId == null || giftId.trim().isEmpty()) {
            call.reject("giftId is required");
            return;
        }
        try {
            boolean changed = store.sourceRepoGiftChanged(giftId, call.getString("since"));
            call.resolve(new JSObject().put("changed", changed));
        } catch (Exception e) {
            call.reject("Could not compare Gift changes: " + e.getMessage(), e);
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
