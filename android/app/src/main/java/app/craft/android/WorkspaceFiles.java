package app.craft.android;

import java.io.File;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

import org.json.JSONException;
import org.json.JSONObject;

/** Live workspace source files: the general workspace, and each App's directory in SourceRepo. */
final class WorkspaceFiles {
    private final CraftStore store;

    WorkspaceFiles(CraftStore store) {
        this.store = store;
    }

    public JSONObject workspaceFiles(String appId) throws IOException, JSONException {
        store.registry.requireApp(appId);
        JSONObject files = new JSONObject();
        File workspace = workspaceDir(appId);
        StoreIo.collectFiles(workspace, "", files);
        return files;
    }

    public List<String> listWorkspaceFiles(String appId) throws IOException {
        store.registry.requireApp(appId);
        return listFilesIn(workspaceDir(appId));
    }

    public String readFile(String appId, String path) throws IOException {
        store.registry.requireApp(appId);
        return readFileIn(workspaceDir(appId), path);
    }

    public void writeFile(String appId, String path, String content) throws IOException {
        store.registry.requireApp(appId);
        writeFileIn(workspaceDir(appId), path, content);
    }

    public List<String> listGeneralFiles() throws IOException {
        return listFilesIn(generalWorkspaceDir());
    }

    public String readGeneralFile(String path) throws IOException {
        return readFileIn(generalWorkspaceDir(), path);
    }

    public void writeGeneralFile(String path, String content) throws IOException {
        writeFileIn(generalWorkspaceDir(), path, content);
    }

    private List<String> listFilesIn(File workspace) {
        List<String> out = new ArrayList<>();
        StoreIo.collectPaths(workspace, "", out);
        String[] arr = out.toArray(new String[0]);
        Arrays.sort(arr);
        return Arrays.asList(arr);
    }

    private String readFileIn(File workspace, String path) throws IOException {
        File file = StoreIo.resolveWorkspaceFile(workspace, path);
        if (!file.isFile()) {
            throw new IOException("File not found: " + path);
        }
        return StoreIo.readString(file);
    }

    void writeFileIn(File workspace, String path, String content) throws IOException {
        StoreIo.atomicWriteString(StoreIo.resolveWorkspaceFile(workspace, path), content == null ? "" : content);
    }

    File workspaceDir(String appId) {
        return store.sourceRepo.appDir(appId);
    }

    private File generalWorkspaceDir() {
        return new File(store.generalDir(), CraftStore.WORKSPACE_DIR);
    }
}
