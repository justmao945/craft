package app.craft.android.store;

import android.content.Context;

import app.craft.android.core.StoreIo;

import java.io.File;
import java.io.IOException;

/** One-way, retry-safe relocation of legacy workspace data and internal state into private storage. */
final class StateMigration {
    private StateMigration() {
    }

    static void migrate(CraftStore store, Context context) throws IOException {
        File legacyRoot = new File(context.getFilesDir(), "craft");
        if (legacyRoot.isDirectory()) {
            if (!store.rootDir.exists() && !store.rootDir.mkdirs() && !store.rootDir.isDirectory()) {
                throw new IOException("Could not create shared storage directory: " + store.rootDir);
            }
            StoreIo.copyMissing(legacyRoot, store.rootDir);
        }
        migrateShared(store);
    }

    /** Moves database, config, plans, session and App model contexts out of the public Documents root. */
    static void migrateShared(CraftStore store) throws IOException {
        if (!store.rootDir.isDirectory()) return;
        String[] names = {"craft.db", "craft.db-wal", "craft.db-shm",
                CraftStore.AGENT_CONFIG_FILE, CraftStore.SESSION_FILE, CraftStore.TODO_FILE};
        for (String name : names) {
            moveFile(new File(store.rootDir, name), new File(store.stateDir(), name));
        }
        File[] dirs = store.rootDir.listFiles();
        if (dirs == null) return;
        File contexts = new File(store.stateDir(), "contexts");
        for (File dir : dirs) {
            if (!dir.isDirectory() || !dir.getName().matches(CraftStore.APP_ID_PATTERN)) continue;
            moveFile(new File(dir, CraftStore.MODEL_CONTEXT_FILE),
                    new File(contexts, dir.getName() + ".jsonl"));
        }
    }

    private static void moveFile(File source, File target) throws IOException {
        if (!source.isFile()) return;
        StoreIo.copyMissing(source, target);
        if (!target.isFile()) throw new IOException("Could not migrate " + source.getName());
        //noinspection ResultOfMethodCallIgnored
        source.delete();
    }
}
