package app.craft.android;

import java.io.File;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** gifts.json: registry CRUD, dating and GiftInfo mapping. */
final class GiftRegistry {
    private final CraftStore store;

    GiftRegistry(CraftStore store) {
        this.store = store;
    }

    public List<CraftStore.GiftInfo> listGifts() throws IOException {
        JSONObject registry = readRegistry();
        JSONArray gifts = registry.optJSONArray("gifts");
        List<CraftStore.GiftInfo> out = new ArrayList<>();
        if (gifts == null) {
            return out;
        }
        boolean dated = false;
        for (int i = 0; i < gifts.length(); i++) {
            JSONObject entry = gifts.optJSONObject(i);
            if (entry != null) {
                dated |= fillDates(entry);
                out.add(giftFromEntry(entry));
            }
        }
        if (dated) {
            StoreIo.atomicWriteString(registryFile(), registry.toString());
        }
        return out;
    }

    public CraftStore.GiftInfo requireGift(String giftId) throws IOException {
        if (giftId == null || !giftId.matches(CraftStore.GIFT_ID_PATTERN)) {
            throw new IllegalArgumentException("Invalid gift id: " + (giftId == null ? "(null)" : giftId));
        }
        JSONArray gifts = readRegistry().optJSONArray("gifts");
        if (gifts != null) {
            for (int i = 0; i < gifts.length(); i++) {
                JSONObject entry = gifts.optJSONObject(i);
                if (entry != null && giftId.equals(entry.optString("id"))) {
                    return giftFromEntry(entry);
                }
            }
        }
        throw new IllegalArgumentException("Unknown gift: " + giftId);
    }

    public CraftStore.GiftInfo createGift(String name, String squareId) throws IOException {
        if (name == null || name.trim().isEmpty()) {
            throw new IllegalArgumentException("Gift name is required");
        }
        String trimmed = name.trim();
        JSONObject registry = readRegistry();
        JSONArray gifts = registry.optJSONArray("gifts");
        if (gifts == null) {
            gifts = new JSONArray();
        }
        String slug = slugify(trimmed);
        String giftId;
        if (squareId != null && !squareId.isEmpty()) {
            // A Square work keeps its catalog id: its directory already exists in the clone.
            giftId = squareId;
            if (!giftId.matches(CraftStore.GIFT_ID_PATTERN) || containsGift(gifts, giftId)) {
                throw new IllegalArgumentException("Square work id unavailable: " + giftId);
            }
        } else {
            do {
                giftId = slug + "-" + UUID.randomUUID().toString().substring(0, 8);
            } while (containsGift(gifts, giftId) || store.workspaceFiles.workspaceDir(giftId).isDirectory());
        }

        JSONObject entry = new JSONObject();
        try {
            entry.put("id", giftId);
            entry.put("name", trimmed);
            if (squareId != null && !squareId.isEmpty()) {
                entry.put("squareId", squareId);
            }
            long now = System.currentTimeMillis();
            entry.put("createdAt", now);
            entry.put("updatedAt", now);
            gifts.put(entry);
            registry.put("gifts", gifts);
        } catch (JSONException e) {
            throw new IOException("Could not build gift registry entry", e);
        }
        StoreIo.atomicWriteString(registryFile(), registry.toString());

        File giftDir = store.giftDir(giftId);
        //noinspection ResultOfMethodCallIgnored
        store.workspaceFiles.workspaceDir(giftId).mkdirs();
        //noinspection ResultOfMethodCallIgnored
        new File(giftDir, CraftStore.SNAPSHOTS_DIR).mkdirs();
        //noinspection ResultOfMethodCallIgnored
        new File(giftDir, CraftStore.BUILDS_DIR).mkdirs();
        return giftFromEntry(entry);
    }

    CraftStore.GiftInfo updateGiftRelease(String giftId, String snapshotId) throws IOException {
        JSONObject registry = readRegistry();
        JSONArray gifts = registry.optJSONArray("gifts");
        if (gifts != null) {
            for (int i = 0; i < gifts.length(); i++) {
                JSONObject entry = gifts.optJSONObject(i);
                if (entry != null && giftId.equals(entry.optString("id"))) {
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
                        throw new IOException("Could not update gift entry", e);
                    }
                    StoreIo.atomicWriteString(registryFile(), registry.toString());
                    return giftFromEntry(entry);
                }
            }
        }
        throw new IllegalArgumentException("Unknown gift: " + giftId);
    }

    private CraftStore.GiftInfo giftFromEntry(JSONObject entry) throws IOException {
        String releaseSnapshotId = entry.has("releaseSnapshotId") && !entry.isNull("releaseSnapshotId")
                ? entry.optString("releaseSnapshotId")
                : null;
        String squareId = entry.optString("squareId", "");
        String id = entry.optString("id");
        String draftBuild = store.artifacts.pointerBuildId(id, "draft");
        boolean hasDraft = draftBuild != null && !draftBuild.equals(store.artifacts.pointerBuildId(id, "release"));
        return new CraftStore.GiftInfo(id, entry.optString("name"), releaseSnapshotId, entry.optLong("createdAt"),
                entry.optLong("publishedAt"), entry.optLong("updatedAt"), squareId.isEmpty() ? null : squareId, hasDraft,
                store.workspaceFiles.workspaceDir(id).isDirectory());
    }

    /**
     * Entries saved before the registry kept dates get them once, and the registry is written back.
     * A published Gift was created no later than its first snapshot and released at the snapshot the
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
                    throw new IOException("Could not date gift " + id, e);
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
            throw new IOException("Could not date gift entry", e);
        }
        return filled;
    }

    private static boolean containsGift(JSONArray gifts, String giftId) {
        for (int i = 0; i < gifts.length(); i++) {
            JSONObject entry = gifts.optJSONObject(i);
            if (entry != null && giftId.equals(entry.optString("id"))) {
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
            throw new IOException("Corrupted gift registry: " + CraftStore.REGISTRY_FILE, e);
        }
    }

    private File registryFile() {
        return new File(store.rootDir, CraftStore.REGISTRY_FILE);
    }

    public void deleteGift(String giftId) throws IOException {
        requireGift(giftId);
        JSONObject registry = readRegistry();
        JSONArray gifts = registry.optJSONArray("gifts");
        JSONArray kept = new JSONArray();
        if (gifts != null) {
            for (int i = 0; i < gifts.length(); i++) {
                JSONObject entry = gifts.optJSONObject(i);
                if (entry != null && !giftId.equals(entry.optString("id"))) {
                    kept.put(entry);
                }
            }
        }
        try {
            registry.put("gifts", kept);
        } catch (JSONException e) {
            throw new IOException("Could not update gift registry", e);
        }
        StoreIo.atomicWriteString(registryFile(), registry.toString());
        StoreIo.deleteRecursively(store.giftDir(giftId));
        StoreIo.deleteRecursively(store.workspaceFiles.workspaceDir(giftId));
    }
}
