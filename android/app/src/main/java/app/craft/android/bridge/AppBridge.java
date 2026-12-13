package app.craft.android.bridge;

import app.craft.android.store.CraftStore;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;

import org.json.JSONObject;

import java.util.Iterator;
import java.util.List;

/** App, workspace, snapshot, build, publish and lifecycle plugin methods. */
public final class AppBridge {
    private AppBridge() {
    }

    static void listApps(CraftStore store, PluginCall call) {
        try {
            JSArray apps = new JSArray();
            for (CraftStore.AppInfo app : store.listApps()) {
                apps.put(AppBridgeSupport.appJson(app));
            }
            JSObject ret = new JSObject();
            ret.put("apps", apps);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not list apps: " + e.getMessage(), e);
        }
    }

    static void createApp(CraftStore store, PluginCall call) {
        String name = call.getString("name");
        if (name == null || name.trim().isEmpty()) {
            call.reject("name is required");
            return;
        }
        try {
            CraftStore.AppInfo app = store.createApp(name, call.getString("storeId"));
            JSObject ret = new JSObject();
            ret.put("app", AppBridgeSupport.appJson(app));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not create app: " + e.getMessage(), e);
        }
    }

    static void installStoreWork(CraftStore store, PluginCall call) {
        String storeId = AppBridgeSupport.requiredString(call, "storeId", "storeId");
        String name = AppBridgeSupport.requiredString(call, "name", "name");
        String js = call.getString("js");
        String css = call.getString("css");
        JSONObject files = call.getObject("files");
        if (storeId == null || name == null || js == null || css == null || files == null) {
            if (storeId != null && name != null) call.reject("files, js and css are required");
            return;
        }
        try {
            CraftStore.AppInfo app = store.installStoreWork(storeId, name, files, js, css, call.getString("message", ""));
            call.resolve(new JSObject().put("app", AppBridgeSupport.appJson(app)));
        } catch (Exception e) {
            call.reject("Could not install App Store work: " + e.getMessage(), e);
        }
    }

    static void getWorkspace(CraftStore store, PluginCall call) {
        String appId = AppBridgeSupport.requiredString(call, "appId", "appId");
        if (appId == null) {
            return;
        }
        try {
            CraftStore.AppInfo app = store.requireApp(appId);
            JSONObject files = store.workspaceFiles(appId);
            JSObject filesOut = new JSObject();
            Iterator<String> keys = files.keys();
            while (keys.hasNext()) {
                String key = keys.next();
                filesOut.put(key, files.getString(key));
            }
            JSObject ret = new JSObject();
            ret.put("app", AppBridgeSupport.appJson(app));
            ret.put("files", filesOut);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not read workspace: " + e.getMessage(), e);
        }
    }

    static void listFiles(CraftStore store, PluginCall call) {
        String appId = AppBridgeSupport.requiredString(call, "appId", "appId");
        if (appId == null) {
            return;
        }
        try {
            List<String> files = store.listWorkspaceFiles(appId);
            JSArray arr = new JSArray();
            for (String path : files) {
                arr.put(path);
            }
            JSObject ret = new JSObject();
            ret.put("files", arr);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not list files: " + e.getMessage(), e);
        }
    }

    static void readFile(CraftStore store, PluginCall call) {
        String appId = AppBridgeSupport.requiredString(call, "appId", "appId");
        String path = AppBridgeSupport.requiredString(call, "path", "path");
        if (appId == null || path == null) {
            return;
        }
        try {
            String content = store.readFile(appId, path);
            JSObject ret = new JSObject();
            ret.put("content", content);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not read file: " + e.getMessage(), e);
        }
    }

    static void writeFile(CraftStore store, PluginCall call) {
        String appId = AppBridgeSupport.requiredString(call, "appId", "appId");
        String path = AppBridgeSupport.requiredString(call, "path", "path");
        String content = call.getString("content");
        if (appId == null || path == null || content == null) {
            if (content == null && appId != null && path != null) {
                call.reject("content is required");
            }
            return;
        }
        try {
            store.writeFile(appId, path, content);
            call.resolve(new JSObject().put("ok", true));
        } catch (Exception e) {
            call.reject("Could not write file: " + e.getMessage(), e);
        }
    }

    static void listGeneralFiles(CraftStore store, PluginCall call) {
        try {
            JSArray files = new JSArray();
            for (String path : store.listGeneralFiles()) files.put(path);
            call.resolve(new JSObject().put("files", files));
        } catch (Exception e) {
            call.reject("Could not list general workspace files: " + e.getMessage(), e);
        }
    }

    static void readGeneralFile(CraftStore store, PluginCall call) {
        String path = AppBridgeSupport.requiredString(call, "path", "path");
        if (path == null) return;
        try {
            call.resolve(new JSObject().put("content", store.readGeneralFile(path)));
        } catch (Exception e) {
            call.reject("Could not read general workspace file: " + e.getMessage(), e);
        }
    }

    static void writeGeneralFile(CraftStore store, PluginCall call) {
        String path = AppBridgeSupport.requiredString(call, "path", "path");
        String content = call.getString("content");
        if (path == null) return;
        if (content == null) {
            call.reject("content is required");
            return;
        }
        try {
            store.writeGeneralFile(path, content);
            call.resolve(new JSObject().put("ok", true));
        } catch (Exception e) {
            call.reject("Could not write general workspace file: " + e.getMessage(), e);
        }
    }

    static void createSnapshot(CraftStore store, PluginCall call) {
        String appId = AppBridgeSupport.requiredString(call, "appId", "appId");
        if (appId == null) {
            return;
        }
        String message = call.getString("message", "");
        try {
            CraftStore.SnapshotInfo snapshot = store.createSnapshot(appId, message, null);
            JSObject ret = new JSObject();
            ret.put("snapshot", AppBridgeSupport.snapshotJson(snapshot));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not create snapshot: " + e.getMessage(), e);
        }
    }

    static void listSnapshots(CraftStore store, PluginCall call) {
        String appId = AppBridgeSupport.requiredString(call, "appId", "appId");
        if (appId == null) {
            return;
        }
        try {
            JSArray arr = new JSArray();
            for (CraftStore.SnapshotInfo snapshot : store.listSnapshots(appId)) {
                arr.put(AppBridgeSupport.snapshotJson(snapshot));
            }
            JSObject ret = new JSObject();
            ret.put("snapshots", arr);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not list snapshots: " + e.getMessage(), e);
        }
    }

    static void saveBuild(CraftStore store, PluginCall call) {
        String appId = AppBridgeSupport.requiredString(call, "appId", "appId");
        String js = call.getString("js");
        String css = call.getString("css");
        if (appId == null || js == null || css == null) {
            if (appId != null) {
                call.reject(js == null ? "js is required" : "css is required");
            }
            return;
        }
        String snapshotId = call.getString("snapshotId");
        boolean draft = call.getBoolean("draft", Boolean.FALSE);
        try {
            String buildId = store.saveBuild(appId, snapshotId, js, css, draft);
            JSObject ret = new JSObject();
            ret.put("buildId", buildId);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not save build: " + e.getMessage(), e);
        }
    }

    static void publish(CraftStore store, PluginCall call) {
        String appId = AppBridgeSupport.requiredString(call, "appId", "appId");
        String snapshotId = AppBridgeSupport.requiredString(call, "snapshotId", "snapshotId");
        if (appId == null || snapshotId == null) {
            return;
        }
        try {
            CraftStore.AppInfo app = store.publish(appId, snapshotId);
            JSObject ret = new JSObject();
            ret.put("app", AppBridgeSupport.appJson(app));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not publish: " + e.getMessage(), e);
        }
    }

    static void rollback(CraftStore store, PluginCall call) {
        String appId = AppBridgeSupport.requiredString(call, "appId", "appId");
        String snapshotId = AppBridgeSupport.requiredString(call, "snapshotId", "snapshotId");
        if (appId == null || snapshotId == null) {
            return;
        }
        try {
            CraftStore.RollbackResult result = store.rollback(appId, snapshotId);
            JSObject ret = new JSObject();
            ret.put("app", AppBridgeSupport.appJson(result.app));
            ret.put("snapshot", AppBridgeSupport.snapshotJson(result.snapshot));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not roll back: " + e.getMessage(), e);
        }
    }

    static void uninstallApp(CraftStore store, PluginCall call) {
        String appId = AppBridgeSupport.requiredString(call, "appId", "appId");
        if (appId == null) return;
        try {
            store.uninstallApp(appId);
            call.resolve(new JSObject().put("ok", true));
        } catch (Exception e) {
            call.reject("Could not uninstall app: " + e.getMessage(), e);
        }
    }

    static void deleteWorkspace(CraftStore store, PluginCall call) {
        String appId = AppBridgeSupport.requiredString(call, "appId", "appId");
        if (appId == null) return;
        try {
            store.deleteWorkspace(appId);
            call.resolve(new JSObject().put("ok", true));
        } catch (Exception e) {
            call.reject("Could not delete workspace: " + e.getMessage(), e);
        }
    }

    static void restoreStoreWorkspace(CraftStore store, PluginCall call) {
        String appId = AppBridgeSupport.requiredString(call, "appId", "appId");
        if (appId == null) return;
        try {
            CraftStore.AppInfo app = store.restoreStoreWorkspace(appId, call.getObject("files"), call.getString("message", ""));
            call.resolve(new JSObject().put("app", AppBridgeSupport.appJson(app)));
        } catch (Exception e) {
            call.reject("Could not restore workspace: " + e.getMessage(), e);
        }
    }
}
