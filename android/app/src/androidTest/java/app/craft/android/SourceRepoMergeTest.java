package app.craft.android;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.content.Context;

import androidx.test.platform.app.InstrumentationRegistry;

import org.eclipse.jgit.api.Git;
import org.eclipse.jgit.lib.ObjectId;
import org.eclipse.jgit.lib.PersonIdent;
import org.eclipse.jgit.revwalk.RevCommit;
import org.eclipse.jgit.revwalk.RevWalk;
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
    public void conflictingMergeRestoresOriginalHeadAndFiles() throws Exception {
        try (Git remote = repository("remote"); Git local = clone(remote, "local")) {
            File localShared = new File(local.getRepository().getWorkTree(), "shared.txt");
            write(localShared, "local");
            commit(local, "local development");
            write(new File(remote.getRepository().getWorkTree(), "shared.txt"), "remote");
            commit(remote, "official update");
            ObjectId originalHead = local.getRepository().resolve("HEAD");

            assertEquals("diverged", fetchAndMerge(local));
            assertEquals(originalHead, local.getRepository().resolve("HEAD"));
            assertEquals("local", read(localShared));
            assertTrue(local.status().call().isClean());
        }
    }

    @Test
    public void dirtyTreeIsNotMergedOrChanged() throws Exception {
        try (Git remote = repository("remote"); Git local = clone(remote, "local")) {
            write(new File(local.getRepository().getWorkTree(), "local.txt"), "local");
            commit(local, "local development");
            File dirty = new File(local.getRepository().getWorkTree(), "dirty.txt");
            write(dirty, "not committed");
            write(new File(remote.getRepository().getWorkTree(), "remote.txt"), "remote");
            commit(remote, "official update");
            ObjectId originalHead = local.getRepository().resolve("HEAD");

            assertEquals("diverged", fetchAndMerge(local));
            assertEquals(originalHead, local.getRepository().resolve("HEAD"));
            assertEquals("not committed", read(dirty));
            assertFalse(new File(local.getRepository().getWorkTree(), "remote.txt").exists());
        }
    }

    private Git repository(String name) throws Exception {
        Git git = Git.init().setDirectory(new File(root, name)).setInitialBranch("main").call();
        write(new File(git.getRepository().getWorkTree(), "shared.txt"), "base");
        commit(git, "base");
        return git;
    }

    private Git clone(Git remote, String name) throws Exception {
        return Git.cloneRepository().setURI(remote.getRepository().getDirectory().toURI().toString())
                .setDirectory(new File(root, name)).setBranch("main").call();
    }

    private static String fetchAndMerge(Git local) throws Exception {
        local.fetch().setRemote("origin").call();
        ObjectId remoteHead = local.getRepository().resolve("refs/remotes/origin/main");
        return SourceRepo.mergeFetched(local, remoteHead);
    }

    private static void commit(Git git, String message) throws Exception {
        git.add().addFilepattern(".").call();
        git.add().setUpdate(true).addFilepattern(".").call();
        PersonIdent ident = new PersonIdent("Craft Test", "craft@localhost");
        git.commit().setAll(true).setMessage(message).setAuthor(ident).setCommitter(ident).call();
    }

    private static void write(File file, String text) throws Exception {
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
