package app.craft.android.bridge;

import app.craft.android.store.CraftStore;
import app.craft.android.system.AgentDefinitionsState;
import app.craft.android.system.DevelopmentState;

import android.content.Intent;
import android.net.Uri;
import android.os.Build;

import androidx.core.app.ActivityCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;


/**
 * Storage bridge for Apps and assistant state: workspaces, immutable source
 * snapshots, immutable builds, draft/release pointers, assistant conversation events and model
 * context, per-App model context, general memory and agent configuration.
 */
@CapacitorPlugin(name = "CraftStore")
public class CraftStorePlugin extends Plugin {

    private CraftStore store;
    private final ExecutorService scheduleExecutor = Executors.newSingleThreadExecutor();

    @Override
    public void load() {
        store = CraftStore.get(getContext());
    }

    @Override
    protected void handleOnDestroy() {
        scheduleExecutor.shutdown();
    }

    @PluginMethod
    public void getStorageStatus(PluginCall call) {
        boolean granted = CraftStore.hasStorageAccess(getContext());
        call.resolve(new JSObject()
                .put("granted", granted)
                .put("path", store.rootPath()));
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
    public void listApps(PluginCall call) {
        AppBridge.listApps(store, call);
    }

    @PluginMethod
    public void createApp(PluginCall call) {
        AppBridge.createApp(store, call);
    }

    @PluginMethod
    public void getWorkspace(PluginCall call) {
        AppBridge.getWorkspace(store, call);
    }

    @PluginMethod
    public void listFiles(PluginCall call) {
        AppBridge.listFiles(store, call);
    }

    @PluginMethod
    public void readFile(PluginCall call) {
        AppBridge.readFile(store, call);
    }

    @PluginMethod
    public void writeFile(PluginCall call) {
        AppBridge.writeFile(store, call);
    }

    @PluginMethod
    public void listGeneralFiles(PluginCall call) {
        AppBridge.listGeneralFiles(store, call);
    }

    @PluginMethod
    public void readGeneralFile(PluginCall call) {
        AppBridge.readGeneralFile(store, call);
    }

    @PluginMethod
    public void writeGeneralFile(PluginCall call) {
        AppBridge.writeGeneralFile(store, call);
    }

    @PluginMethod
    public void createSnapshot(PluginCall call) {
        AppBridge.createSnapshot(store, call);
    }

    @PluginMethod
    public void listSnapshots(PluginCall call) {
        AppBridge.listSnapshots(store, call);
    }

    @PluginMethod
    public void saveBuild(PluginCall call) {
        AppBridge.saveBuild(store, call);
    }

    @PluginMethod
    public void publish(PluginCall call) {
        AppBridge.publish(store, call);
    }

    @PluginMethod
    public void rollback(PluginCall call) {
        AppBridge.rollback(store, call);
    }

    @PluginMethod
    public void uninstallApp(PluginCall call) {
        AppBridge.uninstallApp(store, call);
    }

    @PluginMethod
    public void deleteWorkspace(PluginCall call) {
        AppBridge.deleteWorkspace(store, call);
    }

    @PluginMethod
    public void getAgentConfig(PluginCall call) {
        AssistantBridge.getAgentConfig(store, call);
    }

    @PluginMethod
    public void setAgentDefinitionsSnapshot(PluginCall call) {
        String json = call.getString("json");
        if (json == null) {
            call.reject("json is required");
            return;
        }
        AgentDefinitionsState.setSnapshot(json);
        call.resolve(new JSObject().put("ok", true));
    }

    @PluginMethod
    public void setDevelopmentSnapshot(PluginCall call) {
        String json = call.getString("json");
        if (json == null) {
            call.reject("json is required");
            return;
        }
        DevelopmentState.setSnapshot(json);
        call.resolve(new JSObject().put("ok", true));
    }

    @PluginMethod
    public void createScheduledTask(PluginCall call) {
        scheduleExecutor.execute(() -> ScheduleBridge.create(store, call, getActivity()));
    }

    @PluginMethod
    public void listScheduledTasks(PluginCall call) {
        scheduleExecutor.execute(() -> ScheduleBridge.list(store, call));
    }

    @PluginMethod
    public void cancelScheduledTask(PluginCall call) {
        scheduleExecutor.execute(() -> ScheduleBridge.cancel(store, call));
    }

    @PluginMethod
    public void getAppSetting(PluginCall call) {
        AssistantBridge.getAppSetting(store, call);
    }

    @PluginMethod
    public void setAppSetting(PluginCall call) {
        AssistantBridge.setAppSetting(store, call);
    }

    @PluginMethod
    public void appendConversationEvent(PluginCall call) {
        AssistantBridge.appendConversationEvent(store, call);
    }

    @PluginMethod
    public void getConversationPage(PluginCall call) {
        AssistantBridge.getConversationPage(store, call);
    }

    @PluginMethod
    public void getModelContext(PluginCall call) {
        AssistantBridge.getModelContext(store, call);
    }

    @PluginMethod
    public void saveModelContext(PluginCall call) {
        AssistantBridge.saveModelContext(store, call);
    }

    @PluginMethod
    public void getAppModelContext(PluginCall call) {
        AssistantBridge.getAppModelContext(store, call);
    }

    @PluginMethod
    public void saveAppModelContext(PluginCall call) {
        AssistantBridge.saveAppModelContext(store, call);
    }

    @PluginMethod
    public void getWorkState(PluginCall call) {
        AppBridge.getWorkState(store, call);
    }

    @PluginMethod
    public void saveWorkState(PluginCall call) {
        AppBridge.saveWorkState(store, call);
    }

    @PluginMethod
    public void searchGeneralMemory(PluginCall call) {
        AssistantBridge.searchGeneralMemory(store, call);
    }

    @PluginMethod
    public void readGeneralMemory(PluginCall call) {
        AssistantBridge.readGeneralMemory(store, call);
    }

    @PluginMethod
    public void writeGeneralMemory(PluginCall call) {
        AssistantBridge.writeGeneralMemory(store, call);
    }

    @PluginMethod
    public void listGeneralMemoryNotes(PluginCall call) {
        AssistantBridge.listGeneralMemoryNotes(store, call);
    }

    @PluginMethod
    public void removeGeneralMemory(PluginCall call) {
        AssistantBridge.removeGeneralMemory(store, call);
    }

    @PluginMethod
    public void readTodo(PluginCall call) {
        AssistantBridge.readTodo(store, call);
    }

    @PluginMethod
    public void writeTodo(PluginCall call) {
        AssistantBridge.writeTodo(store, call);
    }

    @PluginMethod
    public void getSession(PluginCall call) {
        AssistantBridge.getSession(store, call);
    }

    @PluginMethod
    public void saveSession(PluginCall call) {
        AssistantBridge.saveSession(store, call);
    }
}
