package app.craft.android.store;

import app.craft.android.core.StoreIo;
import app.craft.android.system.SystemAppManifest;

import java.io.File;
import java.io.IOException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** apps.json: registry CRUD, dating and AppInfo mapping. */
public final class AppRegistry {
    private final CraftStore store;

    AppRegistry(CraftStore store) {
        this.store = store;
    }

    private CraftStore.AppInfo systemApp(JSONObject manifest) {
        JSONObject names = manifest.optJSONObject("name");
        boolean zh = Locale.getDefault().getLanguage().startsWith("zh");
        String id = manifest.optString("id");
        String name = names == null ? id : names.optString(zh ? "zh" : "en", id);
        return new CraftStore.AppInfo(id, name, CraftStore.SYSTEM_RELEASE, 0L, 0L, 0L, false, false, true, null);
    }

    private static JSONObject findManifest(JSONArray manifests, String id) {
        for (int i = 0; i < manifests.length(); i++) {
            JSONObject manifest = manifests.optJSONObject(i);
            if (manifest != null && manifest.optString("id").equals(id)) return manifest;
        }
        return null;
    }

    public List<CraftStore.AppInfo> listApps() throws IOException {
        JSONObject registry = readRegistry();
        JSONArray apps = registry.optJSONArray("apps");
        JSONArray manifests;
        try {
            manifests = SystemAppManifest.all(store.context());
        } catch (Exception e) {
            throw new IOException("Could not read system App manifest", e);
        }
        Set<String> systemIds = new HashSet<>();
        for (int i = 0; i < manifests.length(); i++) {
            JSONObject manifest = manifests.optJSONObject(i);
            if (manifest != null) systemIds.add(manifest.optString("id"));
        }
        List<CraftStore.AppInfo> out = new ArrayList<>();
        if (apps != null) {
            for (int i = 0; i < apps.length(); i++) {
                JSONObject entry = apps.optJSONObject(i);
                if (entry == null) continue;
                String id = entry.optString("id");
                if (systemIds.contains(id)) continue;
                out.add(appFromEntry(entry));
            }
        }
        for (int i = 0; i < manifests.length(); i++) {
            JSONObject manifest = manifests.optJSONObject(i);
            if (manifest != null) out.add(systemApp(manifest));
        }
        return out;
    }

    public CraftStore.AppInfo requireApp(String appId) throws IOException {
        if (appId == null || !appId.matches(CraftStore.APP_ID_PATTERN)) {
            throw new IllegalArgumentException("Invalid app id: " + (appId == null ? "(null)" : appId));
        }
        JSONArray manifests;
        try {
            manifests = SystemAppManifest.all(store.context());
        } catch (Exception e) {
            throw new IOException("Could not read system App manifest", e);
        }
        JSONObject direct = findManifest(manifests, appId);
        if (direct != null) return systemApp(direct);
        JSONArray apps = readRegistry().optJSONArray("apps");
        if (apps != null) {
            for (int i = 0; i < apps.length(); i++) {
                JSONObject entry = apps.optJSONObject(i);
                if (entry != null && appId.equals(entry.optString("id"))) {
                    return appFromEntry(entry);
                }
            }
        }
        throw new IllegalArgumentException("Unknown app: " + appId);
    }

    public CraftStore.AppInfo createApp(String name) throws IOException {
        if (name == null || name.trim().isEmpty()) {
            throw new IllegalArgumentException("App name is required");
        }
        String trimmed = name.trim();
        JSONObject registry = readRegistry();
        JSONArray apps = registry.optJSONArray("apps");
        if (apps == null) {
            apps = new JSONArray();
        }
        String slug = slugify(trimmed);
        String appId;
        do {
            appId = slug + "-" + UUID.randomUUID().toString().substring(0, 8);
        } while (containsApp(apps, appId) || store.workspaceFiles.workspaceDir(appId).isDirectory());

        try {
            if (SystemAppManifest.find(store.context(), appId) != null) {
                throw new IllegalArgumentException("App id is reserved by a system App: " + appId);
            }
        } catch (Exception e) {
            if (e instanceof IllegalArgumentException) throw (IllegalArgumentException) e;
            throw new IOException("Could not read system App manifest", e);
        }

        JSONObject entry = new JSONObject();
        try {
            entry.put("id", appId);
            entry.put("name", trimmed);
            long now = System.currentTimeMillis();
            entry.put("createdAt", now);
            entry.put("updatedAt", now);
            apps.put(entry);
            registry.put("apps", apps);
        } catch (JSONException e) {
            throw new IOException("Could not build app registry entry", e);
        }
        StoreIo.atomicWriteString(registryFile(), registry.toString());

        File appDir = store.appDir(appId);
        //noinspection ResultOfMethodCallIgnored
        store.workspaceFiles.workspaceDir(appId).mkdirs();
        //noinspection ResultOfMethodCallIgnored
        new File(appDir, CraftStore.SNAPSHOTS_DIR).mkdirs();
        //noinspection ResultOfMethodCallIgnored
        new File(appDir, CraftStore.BUILDS_DIR).mkdirs();
        return appFromEntry(entry);
    }

    CraftStore.AppInfo updateAppRelease(String appId, String snapshotId) throws IOException {
        JSONObject registry = readRegistry();
        JSONArray apps = registry.optJSONArray("apps");
        if (apps != null) {
            for (int i = 0; i < apps.length(); i++) {
                JSONObject entry = apps.optJSONObject(i);
                if (entry != null && appId.equals(entry.optString("id"))) {
                    try {
                        if (snapshotId != null) {
                            entry.put("releaseSnapshotId", snapshotId);
                            entry.put("publishedAt", System.currentTimeMillis());
                        } else {
                            entry.remove("releaseSnapshotId");
                            entry.remove("publishedAt");
                        }
                        entry.put("updatedAt", System.currentTimeMillis());
                    } catch (JSONException e) {
                        throw new IOException("Could not update app entry", e);
                    }
                    StoreIo.atomicWriteString(registryFile(), registry.toString());
                    return appFromEntry(entry);
                }
            }
        }
        throw new IllegalArgumentException("Unknown app: " + appId);
    }

    private CraftStore.AppInfo appFromEntry(JSONObject entry) throws IOException {
        String releaseSnapshotId = entry.has("releaseSnapshotId") && !entry.isNull("releaseSnapshotId")
                ? entry.optString("releaseSnapshotId")
                : null;
        String id = entry.optString("id");
        String releaseBuild = store.artifacts.pointerBuildId(id, "release");
        String draftBuild = store.artifacts.pointerBuildId(id, "draft");
        boolean hasDraft = draftBuild != null && !draftBuild.equals(releaseBuild);
        boolean system = entry.optBoolean("system", false);
        // Released Apps use the release build's icon; an unreleased App uses its draft build.
        // The live workspace is never consulted.
        JSONObject icon = system ? null
                : store.artifacts.iconForBuild(id, releaseSnapshotId != null ? releaseBuild : draftBuild);
        return new CraftStore.AppInfo(id, entry.optString("name"), releaseSnapshotId, entry.optLong("createdAt"),
                entry.optLong("publishedAt"), entry.optLong("updatedAt"), hasDraft,
                store.workspaceFiles.workspaceDir(id).isDirectory(), system, icon);
    }

    private static boolean containsApp(JSONArray apps, String appId) {
        for (int i = 0; i < apps.length(); i++) {
            JSONObject entry = apps.optJSONObject(i);
            if (entry != null && appId.equals(entry.optString("id"))) {
                return true;
            }
        }
        return false;
    }

    private static String slugify(String name) {
        String slug = name.toLowerCase(Locale.US).replaceAll("[^a-z0-9]+", "-").replaceAll("^-+|-+$", "");
        if (slug.isEmpty()) {
            slug = "app";
        }
        if (slug.length() > 40) {
            slug = slug.substring(0, 40).replaceAll("-+$", "");
        }
        return slug;
    }

    private JSONObject readRegistry() throws IOException {
        File file = registryFile();
        if (!file.isFile()) {
            return new JSONObject();
        }
        try {
            return new JSONObject(StoreIo.readString(file));
        } catch (JSONException e) {
            throw new IOException("Corrupted app registry: " + CraftStore.REGISTRY_FILE, e);
        }
    }

    private File registryFile() {
        return new File(store.rootDir, CraftStore.REGISTRY_FILE);
    }

    public void deleteApp(String appId) throws IOException {
        requireApp(appId);
        JSONObject registry = readRegistry();
        JSONArray apps = registry.optJSONArray("apps");
        JSONArray kept = new JSONArray();
        if (apps != null) {
            for (int i = 0; i < apps.length(); i++) {
                JSONObject entry = apps.optJSONObject(i);
                if (entry != null && !appId.equals(entry.optString("id"))) {
                    kept.put(entry);
                }
            }
        }
        try {
            registry.put("apps", kept);
        } catch (JSONException e) {
            throw new IOException("Could not update app registry", e);
        }
        StoreIo.atomicWriteString(registryFile(), registry.toString());
        StoreIo.deleteRecursively(store.appDir(appId));
        StoreIo.deleteRecursively(store.workspaceFiles.workspaceDir(appId));
    }
}
