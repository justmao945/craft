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
        String id = manifest.optString("id");
        JSONObject names = manifest.optJSONObject("name");
        boolean zh = Locale.getDefault().getLanguage().startsWith("zh");
        String name = names == null ? id : names.optString(zh ? "zh" : "en", id);
        return new CraftStore.AppInfo(id, name, CraftStore.SYSTEM_RELEASE, 0L, 0L, 0L, null, false, false, true);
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
        boolean dated = false;
        if (apps != null) {
            for (int i = 0; i < apps.length(); i++) {
                JSONObject entry = apps.optJSONObject(i);
                if (entry != null) {
                    // A system App owns its id: stale registry rows from before it shipped
                    // system must not hide the precompiled App or make it uninstallable.
                    if (systemIds.contains(entry.optString("id"))) continue;
                    dated |= fillDates(entry);
                    out.add(appFromEntry(entry));
                }
            }
        }
        for (int i = 0; i < manifests.length(); i++) {
            JSONObject manifest = manifests.optJSONObject(i);
            if (manifest != null) out.add(systemApp(manifest));
        }
        if (dated) {
            StoreIo.atomicWriteString(registryFile(), registry.toString());
        }
        return out;
    }

    public CraftStore.AppInfo requireApp(String appId) throws IOException {
        if (appId == null || !appId.matches(CraftStore.APP_ID_PATTERN)) {
            throw new IllegalArgumentException("Invalid app id: " + (appId == null ? "(null)" : appId));
        }
        try {
            JSONObject manifest = SystemAppManifest.find(store.context(), appId);
            if (manifest != null) return systemApp(manifest);
        } catch (Exception e) {
            throw new IOException("Could not read system App manifest", e);
        }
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

    public CraftStore.AppInfo createApp(String name, String storeId) throws IOException {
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
        if (storeId != null && !storeId.isEmpty()) {
            // An App Store work keeps its catalog id: its directory already exists in the clone.
            appId = storeId;
            if (!appId.matches(CraftStore.APP_ID_PATTERN) || containsApp(apps, appId)) {
                throw new IllegalArgumentException("App Store work id unavailable: " + appId);
            }
        } else {
            do {
                appId = slug + "-" + UUID.randomUUID().toString().substring(0, 8);
            } while (containsApp(apps, appId) || store.workspaceFiles.workspaceDir(appId).isDirectory());
        }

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
            if (storeId != null && !storeId.isEmpty()) {
                entry.put("storeId", storeId);
            }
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
        String storeId = entry.optString("storeId", "");
        String id = entry.optString("id");
        String draftBuild = store.artifacts.pointerBuildId(id, "draft");
        boolean hasDraft = draftBuild != null && !draftBuild.equals(store.artifacts.pointerBuildId(id, "release"));
        return new CraftStore.AppInfo(id, entry.optString("name"), releaseSnapshotId, entry.optLong("createdAt"),
                entry.optLong("publishedAt"), entry.optLong("updatedAt"), storeId.isEmpty() ? null : storeId, hasDraft,
                store.workspaceFiles.workspaceDir(id).isDirectory(), entry.optBoolean("system", false));
    }

    /**
     * Entries saved before the registry kept dates get them once, and the registry is written back.
     * A published App was created no later than its first snapshot and released at the snapshot the
     * release points at; one in development keeps the creation time in updatedAt, which nothing
     * changes before the first release.
     */
    private boolean fillDates(JSONObject entry) throws IOException {
        boolean filled = false;
        try {
            String id = entry.optString("id");
            if (!entry.has("createdAt")) {
                long createdAt = entry.optLong("updatedAt");
                try {
                    List<CraftStore.SnapshotInfo> snapshots = store.artifacts.listSnapshots(id);
                    if (!snapshots.isEmpty()) {
                        createdAt = snapshots.get(snapshots.size() - 1).createdAt;
                    }
                } catch (JSONException e) {
                    throw new IOException("Could not date app " + id, e);
                }
                entry.put("createdAt", createdAt);
                filled = true;
            }
            boolean published = entry.has("releaseSnapshotId") && !entry.isNull("releaseSnapshotId");
            if (published && !entry.has("publishedAt")) {
                long publishedAt = 0;
                try {
                    publishedAt = store.artifacts.readSnapshotMeta(id, entry.optString("releaseSnapshotId")).optLong("createdAt");
                } catch (IllegalArgumentException | IOException e) {
                    // a release pointer without its snapshot file: the last change is the closest date
                }
                entry.put("publishedAt", publishedAt > 0 ? publishedAt : entry.optLong("updatedAt"));
                filled = true;
            }
        } catch (JSONException e) {
            throw new IOException("Could not date app entry", e);
        }
        return filled;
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
