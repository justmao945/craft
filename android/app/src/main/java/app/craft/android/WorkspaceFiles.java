package app.craft.android;

import java.io.File;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

import org.eclipse.jgit.api.Git;
import org.eclipse.jgit.api.errors.GitAPIException;

import org.json.JSONException;
import org.json.JSONObject;

/** Live workspace source files (general and per Gift) and the embedded git repository. */
final class WorkspaceFiles {
    private final CraftStore store;

    WorkspaceFiles(CraftStore store) {
        this.store = store;
    }

    public JSONObject workspaceFiles(String giftId) throws IOException, JSONException {
        store.registry.requireGift(giftId);
        JSONObject files = new JSONObject();
        File workspace = workspaceDir(giftId);
        StoreIo.collectFiles(workspace, "", files);
        return files;
    }

    public List<String> listWorkspaceFiles(String giftId) throws IOException {
        store.registry.requireGift(giftId);
        return listFilesIn(workspaceDir(giftId));
    }

    public String readFile(String giftId, String path) throws IOException {
        store.registry.requireGift(giftId);
        return readFileIn(workspaceDir(giftId), path);
    }

    public void writeFile(String giftId, String path, String content) throws IOException {
        store.registry.requireGift(giftId);
        writeFileIn(workspaceDir(giftId), path, content);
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

    File workspaceDir(String giftId) {
        return new File(store.giftDir(giftId), CraftStore.WORKSPACE_DIR);
    }

    private File generalWorkspaceDir() {
        return new File(store.generalDir(), CraftStore.WORKSPACE_DIR);
    }

    Git openWorkspaceGit(String giftId) throws IOException {
        File workspace = workspaceDir(giftId);
        try {
            if (!new File(workspace, CraftStore.GIT_DIR).isDirectory()) {
                // legacy gift created before git versioning: upgrade in place
                return Git.init().setDirectory(workspace).call();
            }
            return Git.open(workspace);
        } catch (GitAPIException | IOException e) {
            throw new IOException("Could not open gift workspace repository: " + giftId, e);
        }
    }
}
