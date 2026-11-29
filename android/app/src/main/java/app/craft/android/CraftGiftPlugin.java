package app.craft.android;

import android.content.Intent;
import android.net.Uri;
import android.os.Build;

import androidx.core.app.ActivityCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;


/**
 * Source control + storage bridge for Craft gifts: workspaces, immutable source
 * snapshots, immutable builds, draft/release pointers and agent configuration.
 */
@CapacitorPlugin(name = "CraftGift")
public class CraftGiftPlugin extends Plugin {

    private CraftStore store;

    @Override
    public void load() {
        store = new CraftStore(getContext());
    }

    @PluginMethod
    public void getStorageStatus(PluginCall call) {
        boolean granted = CraftStore.hasStorageAccess(getContext());
        try {
            if (granted) store.migrateLegacyData(getContext());
            call.resolve(new JSObject()
                    .put("granted", granted)
                    .put("path", store.rootPath()));
        } catch (Exception e) {
            call.reject("Could not migrate Craft data to shared storage: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void requestStorageAccess(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (CraftStore.hasStorageAccess(getContext())) {
                call.resolve(new JSObject().put("ok", true));
                return;
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                try {
                    Intent intent = new Intent(android.provider.Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION);
                    intent.setData(Uri.parse("package:" + getContext().getPackageName()));
                    getActivity().startActivity(intent);
                } catch (Exception e) {
                    getActivity().startActivity(new Intent(android.provider.Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION));
                }
            } else {
                ActivityCompat.requestPermissions(getActivity(), new String[]{
                        android.Manifest.permission.READ_EXTERNAL_STORAGE,
                        android.Manifest.permission.WRITE_EXTERNAL_STORAGE,
                }, 410);
            }
            call.resolve(new JSObject().put("ok", true));
        });
    }

    @PluginMethod
    public void listGifts(PluginCall call) {
        GiftBridge.listGifts(store, call);
    }

    @PluginMethod
    public void createGift(PluginCall call) {
        GiftBridge.createGift(store, call);
    }

    @PluginMethod
    public void installSquareWork(PluginCall call) {
        GiftBridge.installSquareWork(store, call);
    }

    @PluginMethod
    public void getWorkspace(PluginCall call) {
        GiftBridge.getWorkspace(store, call);
    }

    @PluginMethod
    public void listFiles(PluginCall call) {
        GiftBridge.listFiles(store, call);
    }

    @PluginMethod
    public void readFile(PluginCall call) {
        GiftBridge.readFile(store, call);
    }

    @PluginMethod
    public void writeFile(PluginCall call) {
        GiftBridge.writeFile(store, call);
    }

    @PluginMethod
    public void listGeneralFiles(PluginCall call) {
        GiftBridge.listGeneralFiles(store, call);
    }

    @PluginMethod
    public void readGeneralFile(PluginCall call) {
        GiftBridge.readGeneralFile(store, call);
    }

    @PluginMethod
    public void writeGeneralFile(PluginCall call) {
        GiftBridge.writeGeneralFile(store, call);
    }

    @PluginMethod
    public void createSnapshot(PluginCall call) {
        GiftBridge.createSnapshot(store, call);
    }

    @PluginMethod
    public void listSnapshots(PluginCall call) {
        GiftBridge.listSnapshots(store, call);
    }

    @PluginMethod
    public void saveBuild(PluginCall call) {
        GiftBridge.saveBuild(store, call);
    }

    @PluginMethod
    public void publish(PluginCall call) {
        GiftBridge.publish(store, call);
    }

    @PluginMethod
    public void rollback(PluginCall call) {
        GiftBridge.rollback(store, call);
    }

    @PluginMethod
    public void uninstallGift(PluginCall call) {
        GiftBridge.uninstallGift(store, call);
    }

    @PluginMethod
    public void deleteWorkspace(PluginCall call) {
        GiftBridge.deleteWorkspace(store, call);
    }

    @PluginMethod
    public void restoreSquareWorkspace(PluginCall call) {
        GiftBridge.restoreSquareWorkspace(store, call);
    }

    @PluginMethod
    public void setAgentConfig(PluginCall call) {
        SessionBridge.setAgentConfig(store, call);
    }

    @PluginMethod
    public void getAgentConfig(PluginCall call) {
        SessionBridge.getAgentConfig(store, call);
    }

    @PluginMethod
    public void getConversation(PluginCall call) {
        SessionBridge.getConversation(store, call);
    }

    @PluginMethod
    public void saveConversation(PluginCall call) {
        SessionBridge.saveConversation(store, call);
    }

    @PluginMethod
    public void getGeneralConversation(PluginCall call) {
        SessionBridge.getGeneralConversation(store, call);
    }

    @PluginMethod
    public void saveGeneralConversation(PluginCall call) {
        SessionBridge.saveGeneralConversation(store, call);
    }

    @PluginMethod
    public void getModelContext(PluginCall call) {
        SessionBridge.getModelContext(store, call);
    }

    @PluginMethod
    public void saveModelContext(PluginCall call) {
        SessionBridge.saveModelContext(store, call);
    }

    @PluginMethod
    public void archiveModelContext(PluginCall call) {
        SessionBridge.archiveModelContext(store, call);
    }

    @PluginMethod
    public void listContextArchives(PluginCall call) {
        SessionBridge.listContextArchives(store, call);
    }

    @PluginMethod
    public void readContextArchive(PluginCall call) {
        SessionBridge.readContextArchive(store, call);
    }

    @PluginMethod
    public void getGeneralModelContext(PluginCall call) {
        SessionBridge.getGeneralModelContext(store, call);
    }

    @PluginMethod
    public void saveGeneralModelContext(PluginCall call) {
        SessionBridge.saveGeneralModelContext(store, call);
    }

    @PluginMethod
    public void archiveGeneralModelContext(PluginCall call) {
        SessionBridge.archiveGeneralModelContext(store, call);
    }

    @PluginMethod
    public void listGeneralContextArchives(PluginCall call) {
        SessionBridge.listGeneralContextArchives(store, call);
    }

    @PluginMethod
    public void readGeneralContextArchive(PluginCall call) {
        SessionBridge.readGeneralContextArchive(store, call);
    }

    @PluginMethod
    public void indexGeneralMemory(PluginCall call) {
        SessionBridge.indexGeneralMemory(store, call);
    }

    @PluginMethod
    public void listGeneralMemoryFiles(PluginCall call) {
        SessionBridge.listGeneralMemoryFiles(store, call);
    }

    @PluginMethod
    public void searchGeneralMemory(PluginCall call) {
        SessionBridge.searchGeneralMemory(store, call);
    }

    @PluginMethod
    public void writeGeneralMemory(PluginCall call) {
        SessionBridge.writeGeneralMemory(store, call);
    }

    @PluginMethod
    public void listGeneralMemoryNotes(PluginCall call) {
        SessionBridge.listGeneralMemoryNotes(store, call);
    }

    @PluginMethod
    public void removeGeneralMemory(PluginCall call) {
        SessionBridge.removeGeneralMemory(store, call);
    }

    @PluginMethod
    public void getSession(PluginCall call) {
        SessionBridge.getSession(store, call);
    }

    @PluginMethod
    public void saveSession(PluginCall call) {
        SessionBridge.saveSession(store, call);
    }
}
