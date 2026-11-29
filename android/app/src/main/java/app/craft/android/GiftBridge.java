package app.craft.android;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;

import org.json.JSONObject;

import java.util.Iterator;
import java.util.List;

/** Gift, workspace, snapshot, build, publish and lifecycle plugin methods. */
final class GiftBridge {
    private GiftBridge() {
    }

    static void listGifts(CraftStore store, PluginCall call) {
        try {
            JSArray gifts = new JSArray();
            for (CraftStore.GiftInfo gift : store.listGifts()) {
                gifts.put(GiftBridgeSupport.giftJson(gift));
            }
            JSObject ret = new JSObject();
            ret.put("gifts", gifts);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not list gifts: " + e.getMessage(), e);
        }
    }

    static void createGift(CraftStore store, PluginCall call) {
        String name = call.getString("name");
        if (name == null || name.trim().isEmpty()) {
            call.reject("name is required");
            return;
        }
        try {
            CraftStore.GiftInfo gift = store.createGift(name, call.getString("squareId"));
            JSObject ret = new JSObject();
            ret.put("gift", GiftBridgeSupport.giftJson(gift));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not create gift: " + e.getMessage(), e);
        }
    }

    static void installSquareWork(CraftStore store, PluginCall call) {
        String squareId = GiftBridgeSupport.requiredString(call, "squareId", "squareId");
        String name = GiftBridgeSupport.requiredString(call, "name", "name");
        String js = call.getString("js");
        String css = call.getString("css");
        JSONObject files = call.getObject("files");
        if (squareId == null || name == null || js == null || css == null || files == null) {
            if (squareId != null && name != null) call.reject("files, js and css are required");
            return;
        }
        try {
            CraftStore.GiftInfo gift = store.installSquareWork(squareId, name, files, js, css, call.getString("message", ""));
            call.resolve(new JSObject().put("gift", GiftBridgeSupport.giftJson(gift)));
        } catch (Exception e) {
            call.reject("Could not install Square work: " + e.getMessage(), e);
        }
    }

    static void getWorkspace(CraftStore store, PluginCall call) {
        String giftId = GiftBridgeSupport.requiredString(call, "giftId", "giftId");
        if (giftId == null) {
            return;
        }
        try {
            CraftStore.GiftInfo gift = store.requireGift(giftId);
            JSONObject files = store.workspaceFiles(giftId);
            JSObject filesOut = new JSObject();
            Iterator<String> keys = files.keys();
            while (keys.hasNext()) {
                String key = keys.next();
                filesOut.put(key, files.getString(key));
            }
            JSObject ret = new JSObject();
            ret.put("gift", GiftBridgeSupport.giftJson(gift));
            ret.put("files", filesOut);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not read workspace: " + e.getMessage(), e);
        }
    }

    static void listFiles(CraftStore store, PluginCall call) {
        String giftId = GiftBridgeSupport.requiredString(call, "giftId", "giftId");
        if (giftId == null) {
            return;
        }
        try {
            List<String> files = store.listWorkspaceFiles(giftId);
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
        String giftId = GiftBridgeSupport.requiredString(call, "giftId", "giftId");
        String path = GiftBridgeSupport.requiredString(call, "path", "path");
        if (giftId == null || path == null) {
            return;
        }
        try {
            String content = store.readFile(giftId, path);
            JSObject ret = new JSObject();
            ret.put("content", content);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not read file: " + e.getMessage(), e);
        }
    }

    static void writeFile(CraftStore store, PluginCall call) {
        String giftId = GiftBridgeSupport.requiredString(call, "giftId", "giftId");
        String path = GiftBridgeSupport.requiredString(call, "path", "path");
        String content = call.getString("content");
        if (giftId == null || path == null || content == null) {
            if (content == null && giftId != null && path != null) {
                call.reject("content is required");
            }
            return;
        }
        try {
            store.writeFile(giftId, path, content);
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
        String path = GiftBridgeSupport.requiredString(call, "path", "path");
        if (path == null) return;
        try {
            call.resolve(new JSObject().put("content", store.readGeneralFile(path)));
        } catch (Exception e) {
            call.reject("Could not read general workspace file: " + e.getMessage(), e);
        }
    }

    static void writeGeneralFile(CraftStore store, PluginCall call) {
        String path = GiftBridgeSupport.requiredString(call, "path", "path");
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
        String giftId = GiftBridgeSupport.requiredString(call, "giftId", "giftId");
        if (giftId == null) {
            return;
        }
        String message = call.getString("message", "");
        try {
            CraftStore.SnapshotInfo snapshot = store.createSnapshot(giftId, message, null);
            JSObject ret = new JSObject();
            ret.put("snapshot", GiftBridgeSupport.snapshotJson(snapshot));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not create snapshot: " + e.getMessage(), e);
        }
    }

    static void listSnapshots(CraftStore store, PluginCall call) {
        String giftId = GiftBridgeSupport.requiredString(call, "giftId", "giftId");
        if (giftId == null) {
            return;
        }
        try {
            JSArray arr = new JSArray();
            for (CraftStore.SnapshotInfo snapshot : store.listSnapshots(giftId)) {
                arr.put(GiftBridgeSupport.snapshotJson(snapshot));
            }
            JSObject ret = new JSObject();
            ret.put("snapshots", arr);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not list snapshots: " + e.getMessage(), e);
        }
    }

    static void saveBuild(CraftStore store, PluginCall call) {
        String giftId = GiftBridgeSupport.requiredString(call, "giftId", "giftId");
        String js = call.getString("js");
        String css = call.getString("css");
        if (giftId == null || js == null || css == null) {
            if (giftId != null) {
                call.reject(js == null ? "js is required" : "css is required");
            }
            return;
        }
        String snapshotId = call.getString("snapshotId");
        boolean draft = call.getBoolean("draft", Boolean.FALSE);
        try {
            String buildId = store.saveBuild(giftId, snapshotId, js, css, draft);
            JSObject ret = new JSObject();
            ret.put("buildId", buildId);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not save build: " + e.getMessage(), e);
        }
    }

    static void publish(CraftStore store, PluginCall call) {
        String giftId = GiftBridgeSupport.requiredString(call, "giftId", "giftId");
        String snapshotId = GiftBridgeSupport.requiredString(call, "snapshotId", "snapshotId");
        if (giftId == null || snapshotId == null) {
            return;
        }
        try {
            CraftStore.GiftInfo gift = store.publish(giftId, snapshotId);
            JSObject ret = new JSObject();
            ret.put("gift", GiftBridgeSupport.giftJson(gift));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not publish: " + e.getMessage(), e);
        }
    }

    static void rollback(CraftStore store, PluginCall call) {
        String giftId = GiftBridgeSupport.requiredString(call, "giftId", "giftId");
        String snapshotId = GiftBridgeSupport.requiredString(call, "snapshotId", "snapshotId");
        if (giftId == null || snapshotId == null) {
            return;
        }
        try {
            CraftStore.RollbackResult result = store.rollback(giftId, snapshotId);
            JSObject ret = new JSObject();
            ret.put("gift", GiftBridgeSupport.giftJson(result.gift));
            ret.put("snapshot", GiftBridgeSupport.snapshotJson(result.snapshot));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not roll back: " + e.getMessage(), e);
        }
    }

    static void uninstallGift(CraftStore store, PluginCall call) {
        String giftId = GiftBridgeSupport.requiredString(call, "giftId", "giftId");
        if (giftId == null) return;
        try {
            store.uninstallGift(giftId);
            call.resolve(new JSObject().put("ok", true));
        } catch (Exception e) {
            call.reject("Could not uninstall gift: " + e.getMessage(), e);
        }
    }

    static void deleteWorkspace(CraftStore store, PluginCall call) {
        String giftId = GiftBridgeSupport.requiredString(call, "giftId", "giftId");
        if (giftId == null) return;
        try {
            store.deleteWorkspace(giftId);
            call.resolve(new JSObject().put("ok", true));
        } catch (Exception e) {
            call.reject("Could not delete workspace: " + e.getMessage(), e);
        }
    }

    static void restoreSquareWorkspace(CraftStore store, PluginCall call) {
        String giftId = GiftBridgeSupport.requiredString(call, "giftId", "giftId");
        if (giftId == null) return;
        try {
            CraftStore.GiftInfo gift = store.restoreSquareWorkspace(giftId, call.getObject("files"), call.getString("message", ""));
            call.resolve(new JSObject().put("gift", GiftBridgeSupport.giftJson(gift)));
        } catch (Exception e) {
            call.reject("Could not restore workspace: " + e.getMessage(), e);
        }
    }
}
