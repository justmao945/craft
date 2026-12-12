package app.craft.android;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.util.Collections;
import java.util.Set;
import java.util.TreeSet;

import org.eclipse.jgit.api.Git;
import org.eclipse.jgit.api.Status;
import org.eclipse.jgit.api.errors.GitAPIException;
import org.eclipse.jgit.lib.Constants;
import org.eclipse.jgit.lib.FileMode;
import org.eclipse.jgit.lib.ObjectId;
import org.eclipse.jgit.lib.ObjectLoader;
import org.eclipse.jgit.lib.ObjectReader;
import org.eclipse.jgit.lib.PersonIdent;
import org.eclipse.jgit.lib.Ref;
import org.eclipse.jgit.lib.Repository;
import org.eclipse.jgit.revwalk.RevCommit;
import org.eclipse.jgit.revwalk.RevWalk;
import org.eclipse.jgit.transport.RefSpec;
import org.eclipse.jgit.transport.URIish;
import org.eclipse.jgit.transport.UsernamePasswordCredentialsProvider;
import org.eclipse.jgit.treewalk.CanonicalTreeParser;
import org.eclipse.jgit.treewalk.TreeWalk;
import org.eclipse.jgit.treewalk.filter.PathFilter;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The one source repository, {@code Documents/Craft/apps/}: every App's workspace is its
 * {@code <appId>/} subdirectory, sources flat inside it (entry {@code main.tsx}). Snapshots are
 * commits that stage only their App's path, so several Apps share the repo without sharing
 * history; builds and pointers live outside the repo in the per-App artifact directories.
 *
 * Remotes: {@code upstream} is the official Craft monorepo, cloned on first sync and only
 * fetched afterwards; local main and the worktree are never merged or rewritten. Apps live under
 * its top-level {@code apps/} directory. {@code origin} is the backup repository selected on the
 * GitHub page, written on push only. App Store catalog and source reads come from {@code
 * upstream/master}, so a fetch refreshes the App Store catalog without touching any workspace. Methods are
 * serialized on this SourceRepo, independently of the CraftStore lock.
 */
final class SourceRepo {
    static final String OFFICIAL_URL = "https://github.com/justmao945/craft.git";
    static final String UPSTREAM = "upstream";
    static final String ORIGIN = "origin";
    /** Linear local snapshots stay on main; Craft's official remote currently defaults to master. */
    static final String BRANCH = "main";
    private static final String UPSTREAM_BRANCH = "master";
    private static final String UPSTREAM_HEAD = "refs/remotes/" + UPSTREAM + "/" + UPSTREAM_BRANCH;
    /** Seconds; a stuck network must never hold the store lock (and the app) indefinitely. */
    private static final int NETWORK_TIMEOUT_SECONDS = 30;

    private final CraftStore store;

    SourceRepo(CraftStore store) {
        this.store = store;
    }

    File repoDir() {
        return new File(store.rootDir, "apps");
    }

    /** Every App lives under the repo's apps/ directory, exactly as upstream does. */
    static String appPath(String appId) {
        if (!appId.matches(CraftStore.APP_ID_PATTERN)) {
            throw new IllegalArgumentException("Invalid app id: " + appId);
        }
        return "apps/" + appId;
    }

    File appDir(String appId) {
        return new File(repoDir(), appPath(appId));
    }

    Git open() throws IOException {
        try {
            if (new File(repoDir(), CraftStore.GIT_DIR).isDirectory()) {
                return Git.open(repoDir());
            }
            // An empty local repo is valid before the first online sync; the user's own Apps
            // can be developed offline and backed up to a repository later.
            return Git.init().setDirectory(repoDir()).setInitialBranch(BRANCH).call();
        } catch (GitAPIException e) {
            throw new IOException("Could not open source repository", e);
        }
    }

    /** A file at the fetched {@code upstream/master}, e.g. apps/catalog.json or a work's source. */
    synchronized String readRepoFile(String path) throws IOException {
        try (Git git = open()) {
            Repository repository = git.getRepository();
            ObjectId upstream = upstreamHead(repository);
            try (RevWalk walk = new RevWalk(repository);
                 TreeWalk tree = TreeWalk.forPath(repository, path, walk.parseCommit(upstream).getTree())) {
                if (tree == null || tree.getFileMode(0).getObjectType() != Constants.OBJ_BLOB) {
                    throw new IOException("File not found in upstream/master: " + path);
                }
                ObjectLoader loader = repository.open(tree.getObjectId(0));
                return new String(loader.getBytes(), StandardCharsets.UTF_8);
            }
        }
    }

    /** Every file under one upstream directory (usually an App Store work) as {path -> content}. */
    synchronized JSONObject filesIn(String directory) throws IOException, JSONException {
        String prefix = directory.endsWith("/") ? directory.substring(0, directory.length() - 1) : directory;
        String pathPrefix = prefix + "/";
        try (Git git = open()) {
            Repository repository = git.getRepository();
            ObjectId upstream = upstreamHead(repository);
            JSONObject files = new JSONObject();
            try (RevWalk walk = new RevWalk(repository);
                 ObjectReader reader = repository.newObjectReader();
                 TreeWalk tree = new TreeWalk(repository)) {
                tree.addTree(walk.parseCommit(upstream).getTree());
                tree.setRecursive(true);
                tree.setFilter(PathFilter.create(prefix));
                while (tree.next()) {
                    if (tree.isSubtree()) continue;
                    FileMode mode = tree.getFileMode(0);
                    if (mode.getObjectType() != Constants.OBJ_BLOB) continue;
                    String path = tree.getPathString();
                    if (!path.startsWith(pathPrefix)) continue;
                    ObjectLoader loader = reader.open(tree.getObjectId(0));
                    files.put(path.substring(pathPrefix.length()),
                            new String(loader.getBytes(), StandardCharsets.UTF_8));
                }
            }
            if (files.length() == 0) {
                throw new IOException("No files in upstream/master: " + directory);
            }
            return files;
        }
    }

    /**
     * Every file path under one {@code upstream/master} directory, repo-relative and sorted, capped
     * at 500 entries. A null or empty directory lists the whole upstream tree.
     */
    synchronized JSONArray listUpstreamFiles(String directory, int limit) throws IOException {
        String prefix = directory == null ? "" : directory.trim();
        while (prefix.startsWith("/")) prefix = prefix.substring(1);
        while (prefix.endsWith("/")) prefix = prefix.substring(0, prefix.length() - 1);
        int cap = limit <= 0 ? 500 : Math.min(limit, 500);
        try (Git git = open()) {
            Repository repository = git.getRepository();
            ObjectId upstream = upstreamHead(repository);
            JSONArray out = new JSONArray();
            try (RevWalk walk = new RevWalk(repository); TreeWalk tree = new TreeWalk(repository)) {
                tree.addTree(walk.parseCommit(upstream).getTree());
                tree.setRecursive(true);
                if (!prefix.isEmpty()) tree.setFilter(PathFilter.create(prefix));
                while (out.length() < cap && tree.next()) {
                    if (tree.isSubtree()) continue;
                    if (tree.getFileMode(0).getObjectType() != Constants.OBJ_BLOB) continue;
                    String path = tree.getPathString();
                    if (!prefix.isEmpty() && !path.startsWith(prefix + "/")) continue;
                    out.put(path);
                }
            }
            return out;
        }
    }

    private static ObjectId upstreamHead(Repository repository) throws IOException {
        Ref ref = repository.findRef(UPSTREAM_HEAD);
        if (ref == null) throw new IOException("No upstream history yet; sync the source repository first");
        return ref.getObjectId();
    }

    /** Clones the official Craft monorepo on first use; afterwards only fetches it. */
    synchronized JSONObject sync() throws IOException, JSONException {
        if (!new File(repoDir(), CraftStore.GIT_DIR).isDirectory()) {
            try (Git git = Git.cloneRepository()
                    .setURI(OFFICIAL_URL).setRemote(UPSTREAM).setBranch(UPSTREAM_BRANCH)
                    .setTimeout(NETWORK_TIMEOUT_SECONDS)
                    .setDirectory(repoDir()).call()) {
                // Official history is read-only; local snapshots keep the existing linear main.
                git.branchRename().setNewName(BRANCH).call();
                return status(git, "cloned");
            } catch (GitAPIException e) {
                throw new IOException("Could not clone source repository: " + e.getMessage(), e);
            }
        }
        try (Git git = open()) {
            String upstreamUrl = git.getRepository().getConfig().getString("remote", UPSTREAM, "url");
            if (upstreamUrl == null) {
                // A locally initialized (offline-created) repo learns the official remote here.
                git.remoteAdd().setName(UPSTREAM).setUri(new URIish(OFFICIAL_URL)).call();
            } else if (!OFFICIAL_URL.equals(upstreamUrl)) {
                // An install that predates the Craft monorepo still points at the old apps repo.
                git.remoteSetUrl().setRemoteName(UPSTREAM).setRemoteUri(new URIish(OFFICIAL_URL)).call();
            }
            Ref before = git.getRepository().findRef(UPSTREAM_HEAD);
            ObjectId beforeId = before == null ? null : before.getObjectId();
            git.fetch().setRemote(UPSTREAM).setTimeout(NETWORK_TIMEOUT_SECONDS).call();
            Ref after = git.getRepository().findRef(UPSTREAM_HEAD);
            String result = after != null && after.getObjectId().equals(beforeId) ? "up-to-date" : "updated";
            return status(git, result);
        } catch (GitAPIException | java.net.URISyntaxException e) {
            throw new IOException("Could not sync source repository: " + e.getMessage(), e);
        }
    }

    /** Pushes local main to the selected backup repository, never force-pushing. */
    synchronized JSONObject pushSelected() throws IOException, GeneralSecurityException, JSONException {
        GitHubAuth.Credentials credentials = store.gitHubAuth.credentials();
        try (Git git = open()) {
            try {
                if (git.getRepository().resolve("HEAD") == null) throw new IOException("Nothing to push yet");
                setOrigin(git, new URIish(credentials.url));
                git.push().setRemote(ORIGIN).setRefSpecs(new RefSpec(BRANCH + ":" + credentials.branch))
                        .setTimeout(NETWORK_TIMEOUT_SECONDS)
                        .setCredentialsProvider(new UsernamePasswordCredentialsProvider("x-access-token", credentials.token))
                        .call();
                return status(git, "pushed");
            } catch (GitAPIException | java.net.URISyntaxException e) {
                throw new IOException("Could not push to " + credentials.repository + ": " + e.getMessage(), e);
            }
        }
    }

    /** Whether this App's {@code upstream/master} sources differ from a previous commit. */
    synchronized boolean appChangedFromUpstream(String appId, String since) throws IOException {
        if (since == null || since.trim().isEmpty()) return true;
        try (Git git = open()) {
            Repository repository = git.getRepository();
            ObjectId upstreamId = upstreamHead(repository);
            ObjectId sinceId = repository.resolve(since.trim() + "^{commit}");
            if (sinceId == null) throw new IOException("Unknown source repository commit: " + since);
            if (upstreamId.equals(sinceId)) return false;
            try (RevWalk walk = new RevWalk(repository); ObjectReader reader = repository.newObjectReader()) {
                CanonicalTreeParser oldTree = new CanonicalTreeParser();
                oldTree.reset(reader, walk.parseCommit(sinceId).getTree());
                CanonicalTreeParser newTree = new CanonicalTreeParser();
                newTree.reset(reader, walk.parseCommit(upstreamId).getTree());
                return !git.diff().setOldTree(oldTree).setNewTree(newTree)
                        .setPathFilter(PathFilter.create(appPath(appId))).call().isEmpty();
            } catch (GitAPIException e) {
                throw new IOException("Could not compare App changes", e);
            }
        }
    }

    synchronized JSONObject status(String syncResult) throws IOException, JSONException {
        try (Git git = open()) {
            return status(git, syncResult);
        }
    }

    static JSONObject status(Git git, String syncResult) throws IOException, JSONException {
        JSONObject out = new JSONObject();
        try {
            Repository repository = git.getRepository();
            ObjectId head = repository.resolve("HEAD");
            Status gitStatus = git.status().call();
            Set<String> changed = new TreeSet<>(gitStatus.getUncommittedChanges());
            changed.addAll(gitStatus.getUntracked());
            out.put("initialized", true);
            out.put("head", head == null ? JSONObject.NULL : head.getName());
            out.put("upstream", repository.getConfig().getString("remote", UPSTREAM, "url"));
            out.put("origin", repository.getConfig().getString("remote", ORIGIN, "url"));
            out.put("dirty", !gitStatus.isClean());
            out.put("changes", new JSONArray(changed));
            Ref upstreamHead = repository.findRef(UPSTREAM_HEAD);
            ObjectId upstreamId = upstreamHead == null ? null : upstreamHead.getObjectId();
            out.put("ahead", countCommits(repository, head, upstreamId));
            out.put("behind", countCommits(repository, upstreamId, head));
            if (syncResult != null) {
                out.put("sync", syncResult);
            }
            return out;
        } catch (GitAPIException e) {
            throw new IOException("Could not read repository status", e);
        }
    }

    private static int countCommits(Repository repository, ObjectId start, ObjectId excluded)
            throws IOException {
        if (start == null) return 0;
        int count = 0;
        try (RevWalk walk = new RevWalk(repository)) {
            walk.markStart(walk.parseCommit(start));
            if (excluded != null) walk.markUninteresting(walk.parseCommit(excluded));
            for (RevCommit ignored : walk) count++;
        }
        return count;
    }

    private static void setOrigin(Git git, URIish uri) throws GitAPIException {
        if (git.getRepository().getConfig().getString("remote", ORIGIN, "url") == null) {
            git.remoteAdd().setName(ORIGIN).setUri(uri).call();
        } else {
            git.remoteSetUrl().setRemoteName(ORIGIN).setRemoteUri(uri).call();
        }
    }

    /** Stages exactly this App's directory (including deletions) and commits it. */
    synchronized RevCommit commitApp(String appId, String message) throws IOException {
        try (Git git = open()) {
            String path = appPath(appId) + "/";
            git.add().addFilepattern(path).call();
            git.add().setUpdate(true).addFilepattern(path).call();
            PersonIdent ident = new PersonIdent("Craft", "craft@localhost");
            return git.commit().setMessage(message == null ? "" : message)
                    .setAuthor(ident).setCommitter(ident).setAllowEmpty(true).call();
        } catch (GitAPIException e) {
            throw new IOException("Could not create snapshot", e);
        }
    }

    /** Restores the App's directory to a snapshot without touching any other App. */
    synchronized void checkoutApp(String appId, String commit) throws IOException {
        try (Git git = open()) {
            git.checkout().setStartPoint(commit).addPath(appPath(appId) + "/").call();
            git.clean().setCleanDirectories(true).setPaths(Collections.singleton(appPath(appId) + "/")).call();
        } catch (GitAPIException e) {
            throw new IOException("Could not restore snapshot " + commit, e);
        }
    }

    /** Deletes an App's sources as a commit, so history stays recoverable in the shared repo. */
    synchronized void deleteAppSources(String appId, String name) throws IOException {
        StoreIo.deleteRecursively(appDir(appId));
        commitApp(appId, "Remove " + (name == null ? appId : name));
    }

    /**
     * Replaces an App's workspace with its fetched {@code upstream/master} directory. The caller
     * checkpoints dirty sources first; a snapshot records the adopted files.
     */
    synchronized void adoptFromUpstream(String appId) throws IOException {
        try (Git git = open()) {
            Repository repository = git.getRepository();
            ObjectId upstream = upstreamHead(repository);
            File workspace = appDir(appId);
            StoreIo.deleteRecursively(workspace);
            String prefix = appPath(appId) + "/";
            boolean copied = false;
            try (RevWalk walk = new RevWalk(repository);
                 ObjectReader reader = repository.newObjectReader();
                 TreeWalk tree = new TreeWalk(repository)) {
                tree.addTree(walk.parseCommit(upstream).getTree());
                tree.setRecursive(true);
                tree.setFilter(PathFilter.create(appPath(appId)));
                while (tree.next()) {
                    if (tree.isSubtree()) continue;
                    String path = tree.getPathString();
                    if (!path.startsWith(prefix)) continue;
                    if (tree.getFileMode(0).getObjectType() != Constants.OBJ_BLOB) continue;
                    ObjectLoader loader = reader.open(tree.getObjectId(0));
                    StoreIo.atomicWriteString(
                            StoreIo.resolveWorkspaceFile(workspace, path.substring(prefix.length())),
                            new String(loader.getBytes(), StandardCharsets.UTF_8));
                    copied = true;
                }
            }
            if (!copied) throw new IOException("No upstream sources: " + appId);
        }
    }
}
