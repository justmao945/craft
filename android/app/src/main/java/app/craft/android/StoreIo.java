package app.craft.android;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.Arrays;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;

import org.json.JSONException;
import org.json.JSONObject;

/** File IO, path safety and recursive traversal shared by the Craft store collaborators. */
final class StoreIo {
    private StoreIo() {
    }

    static File resolveWorkspaceFile(File workspace, String relPath) throws IOException {
        if (relPath == null || relPath.trim().isEmpty()) {
            throw new IllegalArgumentException("Path must not be empty");
        }
        if (relPath.indexOf('\u0000') >= 0) {
            throw new IllegalArgumentException("Invalid path: " + relPath);
        }
        if (relPath.startsWith("/") || relPath.indexOf('\\') >= 0) {
            throw new IllegalArgumentException("Invalid path: " + relPath);
        }
        File target = new File(workspace, relPath);
        String canonical = target.getCanonicalPath();
        String base = workspace.getCanonicalPath() + File.separator;
        if (!canonical.equals(workspace.getCanonicalPath()) && !canonical.startsWith(base)) {
            throw new IllegalArgumentException("Path escapes the selected workspace: " + relPath);
        }
        return target;
    }

    static void collectFiles(File dir, String prefix, JSONObject files) throws IOException, JSONException {
        File[] kids = dir.listFiles();
        if (kids == null) {
            return;
        }
        Arrays.sort(kids, BY_NAME);
        for (File kid : kids) {
            if (CraftStore.GIT_DIR.equals(kid.getName())) {
                continue; // never expose git internals to agent tooling
            }
            String rel = prefix.isEmpty() ? kid.getName() : prefix + "/" + kid.getName();
            if (kid.isDirectory()) {
                collectFiles(kid, rel, files);
            } else if (kid.isFile()) {
                files.put(rel, readString(kid));
            }
        }
    }

    static void collectPaths(File dir, String prefix, List<String> out) {
        File[] kids = dir.listFiles();
        if (kids == null) {
            return;
        }
        Arrays.sort(kids, BY_NAME);
        for (File kid : kids) {
            if (CraftStore.GIT_DIR.equals(kid.getName())) {
                continue; // never expose git internals to agent tooling
            }
            String rel = prefix.isEmpty() ? kid.getName() : prefix + "/" + kid.getName();
            if (kid.isDirectory()) {
                collectPaths(kid, rel, out);
            } else if (kid.isFile()) {
                out.add(rel);
            }
        }
    }

    static void copyMissing(File source, File target) throws IOException {
        if (source.isDirectory()) {
            if (!target.exists()) {
                File temp = new File(target.getParentFile(), target.getName() + ".migrate-" + UUID.randomUUID());
                try {
                    copyTree(source, temp);
                    if (!temp.renameTo(target)) throw new IOException("Could not move migrated data into " + target);
                } finally {
                    if (temp.exists()) deleteRecursively(temp);
                }
                return;
            }
            if (!target.isDirectory()) return; // Never replace an existing shared file.
            File[] children = source.listFiles();
            if (children != null) {
                for (File child : children) copyMissing(child, new File(target, child.getName()));
            }
            return;
        }
        if (target.exists()) return;
        File parent = target.getParentFile();
        if (parent != null && !parent.exists() && !parent.mkdirs()) {
            throw new IOException("Could not create migration directory: " + parent);
        }
        File temp = new File(parent, target.getName() + ".migrate-" + UUID.randomUUID());
        try (FileInputStream input = new FileInputStream(source); FileOutputStream output = new FileOutputStream(temp)) {
            byte[] buffer = new byte[8192];
            int count;
            while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
            output.getFD().sync();
            if (!temp.renameTo(target)) throw new IOException("Could not move migrated file into " + target);
        } finally {
            if (temp.exists()) //noinspection ResultOfMethodCallIgnored
                temp.delete();
        }
    }

    static void copyTree(File source, File target) throws IOException {
        if (source.isDirectory()) {
            if (!target.mkdirs()) throw new IOException("Could not create migration directory: " + target);
            File[] children = source.listFiles();
            if (children != null) {
                for (File child : children) copyTree(child, new File(target, child.getName()));
            }
            return;
        }
        try (FileInputStream input = new FileInputStream(source); FileOutputStream output = new FileOutputStream(target)) {
            byte[] buffer = new byte[8192];
            int count;
            while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
            output.getFD().sync();
        }
    }

    static void atomicWriteString(File target, String content) throws IOException {
        File parent = target.getParentFile();
        if (parent != null && !parent.exists() && !parent.mkdirs()) {
            throw new IOException("Could not create directory: " + parent);
        }
        File temp = new File(parent, target.getName() + ".tmp-" + UUID.randomUUID());
        FileOutputStream fos = new FileOutputStream(temp);
        try {
            fos.write(content.getBytes(StandardCharsets.UTF_8));
            fos.getFD().sync();
        } finally {
            fos.close();
        }
        Path tempPath = temp.toPath();
        Path targetPath = target.toPath();
        try {
            try {
                Files.move(tempPath, targetPath,
                        StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
            } catch (AtomicMoveNotSupportedException e) {
                Files.move(tempPath, targetPath, StandardCopyOption.REPLACE_EXISTING);
            }
        } catch (IOException e) {
            throw new IOException("Could not finalize write: " + target, e);
        } finally {
            // The temp file is gone after a successful move; only failed paths leave it behind.
            if (temp.exists()) {
                //noinspection ResultOfMethodCallIgnored
                temp.delete();
            }
        }
    }

    static String readString(File file) throws IOException {
        FileInputStream fis = new FileInputStream(file);
        try {
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            int read;
            while ((read = fis.read(buffer)) != -1) {
                bos.write(buffer, 0, read);
            }
            return new String(bos.toByteArray(), StandardCharsets.UTF_8);
        } finally {
            fis.close();
        }
    }

    static void deleteRecursively(File file) {
        File[] kids = file.listFiles();
        if (kids != null) {
            for (File kid : kids) {
                deleteRecursively(kid);
            }
        }
        //noinspection ResultOfMethodCallIgnored
        file.delete();
    }

    static final Comparator<File> BY_NAME = new Comparator<File>() {
        @Override
        public int compare(File a, File b) {
            return a.getName().compareTo(b.getName());
        }
    };
}
