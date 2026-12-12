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
    /** Git network operations must not block Capacitor's single plugin thread during startup. */
    private final ExecutorService repoExecutor = Executors.newSingleThreadExecutor();
    private final ExecutorService scheduleExecutor = Executors.newSingleThreadExecutor();

    @Override
    public void load() {
        store = new CraftStore(getContext());
    }

    @Override
    protected void handleOnDestroy() {
        repoExecutor.shutdown();
        scheduleExecutor.shutdown();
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
    public void listApps(PluginCall call) {
        AppBridge.listApps(store, call);
    }

    @PluginMethod
    public void createApp(PluginCall call) {
        AppBridge.createApp(store, call);
    }

    @PluginMethod
    public void installStoreWork(PluginCall call) {
        AppBridge.installStoreWork(store, call);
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
    public void restoreStoreWorkspace(PluginCall call) {
        AppBridge.restoreStoreWorkspace(store, call);
    }

    @PluginMethod
    public void setAgentConfig(PluginCall call) {
        AssistantBridge.setAgentConfig(store, call);
    }

    @PluginMethod
    public void getAgentConfig(PluginCall call) {
        AssistantBridge.getAgentConfig(store, call);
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
    public void syncSourceRepo(PluginCall call) {
        repoExecutor.execute(() -> RepoBridge.sync(store, call));
    }

    @PluginMethod
    public void pushSourceRepo(PluginCall call) {
        repoExecutor.execute(() -> RepoBridge.push(store, call));
    }

    @PluginMethod
    public void adoptUpstreamSources(PluginCall call) {
        repoExecutor.execute(() -> RepoBridge.adoptUpstream(store, call));
    }

    @PluginMethod
    public void startGitHubAuth(PluginCall call) {
        repoExecutor.execute(() -> GitHubBridge.start(store, call));
    }

    @PluginMethod
    public void pollGitHubAuth(PluginCall call) {
        repoExecutor.execute(() -> GitHubBridge.poll(store, call));
    }

    @PluginMethod
    public void cancelGitHubAuth(PluginCall call) {
        repoExecutor.execute(() -> GitHubBridge.cancel(store, call));
    }

    @PluginMethod
    public void getGitHubAuthStatus(PluginCall call) {
        repoExecutor.execute(() -> GitHubBridge.status(store, call));
    }

    @PluginMethod
    public void listGitHubRepositories(PluginCall call) {
        repoExecutor.execute(() -> GitHubBridge.repositories(store, call));
    }

    @PluginMethod
    public void selectGitHubRepository(PluginCall call) {
        repoExecutor.execute(() -> GitHubBridge.select(store, call));
    }

    @PluginMethod
    public void disconnectGitHub(PluginCall call) {
        repoExecutor.execute(() -> GitHubBridge.disconnect(store, call));
    }

    @PluginMethod
    public void getSourceRepoStatus(PluginCall call) {
        RepoBridge.status(store, call);
    }

    @PluginMethod
    public void getSourceRepoAppChanged(PluginCall call) {
        repoExecutor.execute(() -> RepoBridge.appChanged(store, call));
    }

    @PluginMethod
    public void readSourceRepoFile(PluginCall call) {
        RepoBridge.readFile(store, call);
    }

    @PluginMethod
    public void getSourceRepoFiles(PluginCall call) {
        RepoBridge.files(store, call);
    }

    @PluginMethod
    public void listUpstreamFiles(PluginCall call) {
        repoExecutor.execute(() -> RepoBridge.listUpstreamFiles(store, call));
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
