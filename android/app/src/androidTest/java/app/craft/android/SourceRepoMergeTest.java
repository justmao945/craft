package app.craft.android;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.content.Context;

import androidx.test.platform.app.InstrumentationRegistry;

import org.eclipse.jgit.api.Git;
import org.eclipse.jgit.lib.Constants;
import org.eclipse.jgit.lib.ObjectId;
import org.eclipse.jgit.lib.PersonIdent;
import org.eclipse.jgit.revwalk.RevCommit;
import org.eclipse.jgit.revwalk.RevWalk;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.UUID;

/** Local-only checks for pulling official updates into a repository with user development. */
public final class SourceRepoMergeTest {
    private File root;

    @Before
    public void setUp() {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        root = new File(context.getCacheDir(), "source-repo-merge-" + UUID.randomUUID());
        assertTrue(root.mkdirs());
    }

    @After
    public void tearDown() {
        delete(root);
    }

    @Test
    public void divergedCleanHistoriesMergeAndKeepBothChanges() throws Exception {
        try (Git remote = repository("remote"); Git local = clone(remote, "local")) {
            write(new File(local.getRepository().getWorkTree(), "local.txt"), "local");
            commit(local, "local development");
            write(new File(remote.getRepository().getWorkTree(), "remote.txt"), "remote");
            commit(remote, "official update");

            assertEquals("updated", fetchAndMerge(local));
            assertEquals("local", read(new File(local.getRepository().getWorkTree(), "local.txt")));
            assertEquals("remote", read(new File(local.getRepository().getWorkTree(), "remote.txt")));
            assertTrue(local.status().call().isClean());
            try (RevWalk walk = new RevWalk(local.getRepository())) {
                RevCommit head = walk.parseCommit(local.getRepository().resolve("HEAD"));
                assertEquals(2, head.getParentCount());
            }
        }
    }

    @Test
    public void conflictingMergePreservesStateAndExposesThreeStages() throws Exception {
        try (Git remote = repository("remote"); Git local = clone(remote, "local")) {
            File localShared = new File(local.getRepository().getWorkTree(), "shared.txt");
            write(localShared, "local");
            commit(local, "local development");
            write(new File(remote.getRepository().getWorkTree(), "shared.txt"), "remote");
            commit(remote, "official update");
            ObjectId originalHead = local.getRepository().resolve("HEAD");

            assertEquals("conflicted", fetchAndMerge(local));
            assertEquals(originalHead, local.getRepository().resolve("HEAD"));
            assertTrue(read(localShared).contains("<<<<<<< HEAD"));
            assertFalse(local.status().call().isClean());

            JSONArray conflicts = SourceRepo.conflictDetails(local).getJSONArray("conflicts");
            assertEquals(1, conflicts.length());
            JSONObject conflict = conflicts.getJSONObject(0);
            assertEquals("shared.txt", conflict.getString("path"));
            assertEquals("base", conflict.getString("base"));
            assertEquals("local", conflict.getString("local"));
            assertEquals("remote", conflict.getString("upstream"));

            JSONObject status = SourceRepo.status(local, "conflicted");
            assertTrue(status.getBoolean("merging"));
            assertEquals("shared.txt", status.getJSONArray("conflicts").getString(0));
            assertEquals("shared.txt", status.getJSONArray("changes").getString(0));
            assertEquals(1, status.getInt("ahead"));
            assertEquals(1, status.getInt("behind"));
        }
    }

    @Test
    public void resolvingConflictsCreatesTwoParentMergeAndSupportsDeletion() throws Exception {
        try (Git remote = repository("remote"); Git local = clone(remote, "local")) {
            File tree = local.getRepository().getWorkTree();
            write(new File(tree, "shared.txt"), "local");
            assertTrue(new File(tree, "remove.txt").delete());
            commit(local, "local development");
            File remoteTree = remote.getRepository().getWorkTree();
            write(new File(remoteTree, "shared.txt"), "remote");
            write(new File(remoteTree, "remove.txt"), "remote removal");
            commit(remote, "official update");
            ObjectId originalHead = local.getRepository().resolve("HEAD");
            ObjectId remoteHead = remote.getRepository().resolve("HEAD");

            assertEquals("conflicted", fetchAndMerge(local));
            JSONObject resolutions = new JSONObject()
                    .put("shared.txt", "resolved")
                    .put("remove.txt", JSONObject.NULL);
            SourceRepo.resolveMerge(local, tree, resolutions, "Resolve official update");

            assertEquals("resolved", read(new File(tree, "shared.txt")));
            assertFalse(new File(tree, "remove.txt").exists());
            assertTrue(local.status().call().isClean());
            assertNull(local.getRepository().resolve(Constants.MERGE_HEAD));
            try (RevWalk walk = new RevWalk(local.getRepository())) {
                RevCommit head = walk.parseCommit(local.getRepository().resolve("HEAD"));
                assertEquals(2, head.getParentCount());
                assertEquals(originalHead, head.getParent(0).getId());
                assertEquals(remoteHead, head.getParent(1).getId());
            }
        }
    }

    @Test
    public void abortingConflictRestoresOriginalHeadAndFiles() throws Exception {
        try (Git remote = repository("remote"); Git local = clone(remote, "local")) {
            File localShared = new File(local.getRepository().getWorkTree(), "shared.txt");
            write(localShared, "local");
            commit(local, "local development");
            write(new File(remote.getRepository().getWorkTree(), "shared.txt"), "remote");
            commit(remote, "official update");
            ObjectId originalHead = local.getRepository().resolve("HEAD");

            assertEquals("conflicted", fetchAndMerge(local));
            SourceRepo.abortMerge(local);

            assertEquals(originalHead, local.getRepository().resolve("HEAD"));
            assertEquals("local", read(localShared));
            assertTrue(local.status().call().isClean());
            assertNull(local.getRepository().resolve(Constants.MERGE_HEAD));
            assertEquals("aborted", SourceRepo.status(local, "aborted").getString("sync"));
        }
    }

    @Test
    public void dirtyTreeIsNotMergedOrChanged() throws Exception {
        try (Git remote = repository("remote"); Git local = clone(remote, "local")) {
            write(new File(local.getRepository().getWorkTree(), "local.txt"), "local");
            commit(local, "local development");
            File dirty = new File(local.getRepository().getWorkTree(), "dirty.txt");
            write(dirty, "not committed");
            write(new File(local.getRepository().getWorkTree(), "aaa.txt"), "also dirty");
            write(new File(remote.getRepository().getWorkTree(), "remote.txt"), "remote");
            commit(remote, "official update");
            ObjectId originalHead = local.getRepository().resolve("HEAD");

            assertEquals("dirty", fetchAndMerge(local));
            assertEquals(originalHead, local.getRepository().resolve("HEAD"));
            assertEquals("not committed", read(dirty));
            assertFalse(new File(local.getRepository().getWorkTree(), "remote.txt").exists());
            JSONObject status = SourceRepo.status(local, "dirty");
            assertFalse(status.getBoolean("merging"));
            assertEquals(0, status.getJSONArray("conflicts").length());
            JSONArray changes = status.getJSONArray("changes");
            assertEquals(2, changes.length());
            assertEquals("aaa.txt", changes.getString(0));
            assertEquals("dirty.txt", changes.getString(1));
            assertEquals(1, status.getInt("ahead"));
            assertEquals(1, status.getInt("behind"));
        }
    }

    @Test
    public void giftChangedComparesOnlyItsOwnPath() throws Exception {
        try (Git git = repository("history")) {
            ObjectId since = git.getRepository().resolve("HEAD");
            assertTrue(SourceRepo.giftChanged(git, "target", null));
            assertTrue(SourceRepo.giftChanged(git, "target", ""));
            assertFalse(SourceRepo.giftChanged(git, "target", since.getName()));

            write(new File(git.getRepository().getWorkTree(), "gifts/other/main.tsx"), "other");
            commit(git, "another Gift");
            assertFalse(SourceRepo.giftChanged(git, "target", since.getName()));

            write(new File(git.getRepository().getWorkTree(), "gifts/target/main.tsx"), "target");
            commit(git, "target Gift");
            assertTrue(SourceRepo.giftChanged(git, "target", since.getName()));
        }
    }

    private Git repository(String name) throws Exception {
        Git git = Git.init().setDirectory(new File(root, name)).setInitialBranch("main").call();
        write(new File(git.getRepository().getWorkTree(), "shared.txt"), "base");
        write(new File(git.getRepository().getWorkTree(), "remove.txt"), "base removal");
        commit(git, "base");
        return git;
    }

    private Git clone(Git remote, String name) throws Exception {
        return Git.cloneRepository().setURI(remote.getRepository().getDirectory().toURI().toString())
                .setRemote(SourceRepo.UPSTREAM)
                .setDirectory(new File(root, name)).setBranch("main").call();
    }

    private static String fetchAndMerge(Git local) throws Exception {
        local.fetch().setRemote(SourceRepo.UPSTREAM).call();
        ObjectId remoteHead = local.getRepository().resolve("refs/remotes/upstream/main");
        return SourceRepo.mergeFetched(local, remoteHead);
    }

    private static void commit(Git git, String message) throws Exception {
        git.add().addFilepattern(".").call();
        git.add().setUpdate(true).addFilepattern(".").call();
        PersonIdent ident = new PersonIdent("Craft Test", "craft@localhost");
        git.commit().setAll(true).setMessage(message).setAuthor(ident).setCommitter(ident).call();
    }

    private static void write(File file, String text) throws Exception {
        File parent = file.getParentFile();
        if (parent != null && !parent.exists()) assertTrue(parent.mkdirs());
        try (FileOutputStream output = new FileOutputStream(file)) {
            output.write(text.getBytes(StandardCharsets.UTF_8));
        }
    }

    private static String read(File file) throws Exception {
        return new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8);
    }

    private static void delete(File file) {
        File[] children = file.listFiles();
        if (children != null) for (File child : children) delete(child);
        //noinspection ResultOfMethodCallIgnored
        file.delete();
    }
}
