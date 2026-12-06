package app.craft.android;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.GeneralSecurityException;
import java.util.Collections;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;

import org.eclipse.jgit.api.Git;
import org.eclipse.jgit.api.MergeCommand;
import org.eclipse.jgit.api.MergeResult;
import org.eclipse.jgit.api.ResetCommand;
import org.eclipse.jgit.api.Status;
import org.eclipse.jgit.api.errors.GitAPIException;
import org.eclipse.jgit.dircache.DirCache;
import org.eclipse.jgit.dircache.DirCacheEntry;
import org.eclipse.jgit.merge.MergeStrategy;
import org.eclipse.jgit.lib.Constants;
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
import org.eclipse.jgit.treewalk.filter.PathFilter;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The one source repository, {@code Documents/Craft/gifts/}: every Gift's workspace is its
 * {@code <giftId>/} subdirectory, sources flat inside it (entry {@code main.tsx}). Snapshots are
 * commits that stage only their Gift's path, so several Gifts share the repo without sharing
 * history; builds and pointers live outside the repo in the per-Gift artifact directories.
 *
 * Remotes: {@code upstream} is the official gifts repository (cloned from, fetched on sync);
 * {@code origin} is the user's own fork, configured on first push. A clean sync merges remote
 * history into local main, preserving local Gift commits. Dirty work is left untouched; merge
 * conflicts remain available for explicit resolution or abort. Methods are serialized on this
 * SourceRepo, independently of the CraftStore lock.
 */
final class SourceRepo {
    static final String OFFICIAL_URL = "https://github.com/justmao945/gifts.git";
    static final String UPSTREAM = "upstream";
    static final String ORIGIN = "origin";
    static final String BRANCH = "main";
    private static final String UPSTREAM_HEAD = "refs/remotes/" + UPSTREAM + "/" + BRANCH;
    /** Seconds; a stuck network must never hold the store lock (and the app) indefinitely. */
    private static final int NETWORK_TIMEOUT_SECONDS = 30;

    private final CraftStore store;

    SourceRepo(CraftStore store) {
        this.store = store;
    }

    File repoDir() {
        return new File(store.rootDir, "gifts");
    }

    /** Every Gift lives under the repo's gifts/ directory, exactly as upstream does. */
    static String giftPath(String giftId) {
        if (!giftId.matches(CraftStore.GIFT_ID_PATTERN)) {
            throw new IllegalArgumentException("Invalid gift id: " + giftId);
        }
        return "gifts/" + giftId;
    }

    File giftDir(String giftId) {
        return new File(repoDir(), giftPath(giftId));
    }

    Git open() throws IOException {
        try {
            if (new File(repoDir(), CraftStore.GIT_DIR).isDirectory()) {
                return Git.open(repoDir());
            }
            // An empty local repo is valid before the first online sync; the user's own Gifts
            // can be developed offline and pushed to a fork later.
            return Git.init().setDirectory(repoDir()).setInitialBranch(BRANCH).call();
        } catch (GitAPIException e) {
            throw new IOException("Could not open source repository", e);
        }
    }

    /** A file at the repo root or inside any directory (catalog.json, per-Gift sources). */
    synchronized String readRepoFile(String path) throws IOException {
        File file = StoreIo.resolveWorkspaceFile(repoDir(), path);
        if (!file.isFile()) {
            throw new IOException("File not found in source repository: " + path);
        }
        return StoreIo.readString(file);
    }

    /** Every file under one repo directory (usually a Square work's) as {path -> content}. */
    synchronized JSONObject filesIn(String directory) throws IOException, JSONException {
        JSONObject files = new JSONObject();
        StoreIo.collectFiles(StoreIo.resolveWorkspaceFile(repoDir(), directory), "", files);
        return files;
    }

    /** Clones the official repository on first use; afterwards fetches and merges it. */
    synchronized JSONObject sync() throws IOException, JSONException {
        if (!new File(repoDir(), CraftStore.GIT_DIR).isDirectory()) {
            try (Git git = Git.cloneRepository()
                    .setURI(OFFICIAL_URL).setRemote(UPSTREAM).setBranch(BRANCH)
                    .setTimeout(NETWORK_TIMEOUT_SECONDS)
                    .setDirectory(repoDir()).call()) {
                return status("cloned");
            } catch (GitAPIException e) {
                throw new IOException("Could not clone gifts repository: " + e.getMessage(), e);
            }
        }
        try (Git git = open()) {
            if (git.getRepository().getConfig().getString("remote", UPSTREAM, "url") == null) {
                // A locally initialized (offline-created) repo learns the official remote here.
                git.remoteAdd().setName(UPSTREAM).setUri(new URIish(OFFICIAL_URL)).call();
            }
            git.fetch().setRemote(UPSTREAM).setTimeout(NETWORK_TIMEOUT_SECONDS).call();
            Ref upstreamHead = git.getRepository().findRef(UPSTREAM_HEAD);
            if (upstreamHead == null) {
                return status("up-to-date");
            }
            ObjectId upstreamId = upstreamHead.getObjectId();
            return status(mergeFetched(git, upstreamId));
        } catch (GitAPIException | java.net.URISyntaxException e) {
            throw new IOException("Could not sync gifts repository: " + e.getMessage(), e);
        }
    }

    /** Pushes local main to the selected GitHub repository's default branch, never force-pushing. */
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
                return status("pushed");
            } catch (GitAPIException | java.net.URISyntaxException e) {
                throw new IOException("Could not push to " + credentials.repository + ": " + e.getMessage(), e);
            }
        }
    }

    /** Fetches the selected repository and merges local main; unrelated or dirty work is untouched. */
    synchronized JSONObject pullSelected() throws IOException, GeneralSecurityException, JSONException {
        GitHubAuth.Credentials credentials = store.gitHubAuth.credentials();
        try (Git git = open()) {
            try {
                setOrigin(git, new URIish(credentials.url));
                git.fetch().setRemote(ORIGIN).setTimeout(NETWORK_TIMEOUT_SECONDS)
                        .setCredentialsProvider(new UsernamePasswordCredentialsProvider("x-access-token", credentials.token))
                        .call();
                ObjectId remoteHead = git.getRepository().resolve("FETCH_HEAD");
                if (remoteHead == null) return status("up-to-date");
                return status(mergeFetched(git, remoteHead));
            } catch (GitAPIException | java.net.URISyntaxException e) {
                throw new IOException("Could not pull " + credentials.repository + ": " + e.getMessage(), e);
            }
        }
    }

    /** Fast-forwards when possible and creates a merge commit for clean divergent histories.
     *  A non-merging dirty tree is untouched; content conflicts remain staged for resolution. */
    static String mergeFetched(Git git, ObjectId remoteHead) throws IOException, GitAPIException {
        Repository repository = git.getRepository();
        ObjectId head = repository.resolve("HEAD");
        if (isMerging(git)) return "conflicted";
        if (!git.status().call().isClean()) return "dirty";
        if (head == null) {
            git.checkout().setName(BRANCH).setStartPoint(remoteHead.getName())
                    .setUpstreamMode(org.eclipse.jgit.api.CreateBranchCommand.SetupUpstreamMode.TRACK)
                    .setForced(true).call();
            return "updated";
        }
        if (head.equals(remoteHead)) return "up-to-date";
        try {
            repository.writeOrigHead(head);
            MergeResult merged = git.merge().include(remoteHead)
                    .setStrategy(MergeStrategy.RECURSIVE)
                    .setFastForward(MergeCommand.FastForwardMode.FF).call();
            if (merged.getMergeStatus() == MergeResult.MergeStatus.ALREADY_UP_TO_DATE) {
                return "up-to-date";
            }
            if (merged.getMergeStatus().isSuccessful()) return "updated";
            if (merged.getConflicts() != null && !merged.getConflicts().isEmpty()) {
                return "conflicted";
            }
            git.reset().setMode(ResetCommand.ResetType.HARD).setRef(head.getName()).call();
            return "diverged";
        } catch (GitAPIException mergeError) {
            try {
                git.reset().setMode(ResetCommand.ResetType.HARD).setRef(head.getName()).call();
            } catch (GitAPIException resetError) {
                mergeError.addSuppressed(resetError);
                throw new IOException("Could not roll back a failed gifts merge", mergeError);
            }
            return "diverged";
        }
    }

    private static boolean isMerging(Git git) throws IOException {
        return git.getRepository().resolve(Constants.MERGE_HEAD) != null;
    }

    /** Returns stage 1 (base), stage 2 (local) and stage 3 (upstream) for every conflict. */
    static JSONObject conflictDetails(Git git) throws IOException, JSONException {
        JSONArray conflicts = new JSONArray();
        for (Map.Entry<String, String[]> entry : conflictStages(git).entrySet()) {
            String[] stages = entry.getValue();
            conflicts.put(new JSONObject()
                    .put("path", entry.getKey())
                    .put("base", stages[0] == null ? JSONObject.NULL : stages[0])
                    .put("local", stages[1] == null ? JSONObject.NULL : stages[1])
                    .put("upstream", stages[2] == null ? JSONObject.NULL : stages[2]));
        }
        return new JSONObject().put("conflicts", conflicts);
    }

    private static Map<String, String[]> conflictStages(Git git) throws IOException {
        Repository repository = git.getRepository();
        DirCache index = repository.readDirCache();
        Map<String, String[]> conflicts = new TreeMap<>();
        for (int i = 0; i < index.getEntryCount(); i++) {
            DirCacheEntry entry = index.getEntry(i);
            int stage = entry.getStage();
            if (stage < DirCacheEntry.STAGE_1 || stage > DirCacheEntry.STAGE_3) continue;
            String[] stages = conflicts.get(entry.getPathString());
            if (stages == null) {
                stages = new String[3];
                conflicts.put(entry.getPathString(), stages);
            }
            ObjectLoader loader = repository.open(entry.getObjectId());
            stages[stage - 1] = new String(loader.getBytes(), StandardCharsets.UTF_8);
        }
        return conflicts;
    }

    /** Aborts only an active merge, restoring the exact pre-merge HEAD, index and tracked files. */
    static void abortMerge(Git git) throws IOException, GitAPIException {
        if (!isMerging(git)) throw new IOException("No source repository merge is active");
        ObjectId originalHead = git.getRepository().resolve(Constants.ORIG_HEAD);
        // JGit versions that did not persist ORIG_HEAD still keep HEAD at the pre-merge commit
        // until the conflict is resolved and committed.
        if (originalHead == null) originalHead = git.getRepository().resolve("HEAD");
        if (originalHead == null) throw new IOException("The original HEAD is unavailable");
        git.reset().setMode(ResetCommand.ResetType.HARD).setRef(originalHead.getName()).call();
    }

    /** Writes and stages only conflict paths, then commits the resolved two-parent merge. */
    static void resolveMerge(Git git, File repoDir, JSONObject files, String message)
            throws IOException, GitAPIException, JSONException {
        if (!isMerging(git)) throw new IOException("No source repository merge is active");
        if (files == null) throw new IOException("A resolution is required for every conflict");
        Map<String, String[]> conflicts = conflictStages(git);
        if (files.length() != conflicts.size()) {
            throw new IOException("Resolutions must exactly match the conflicted paths");
        }
        for (String path : conflicts.keySet()) {
            if (!files.has(path)) throw new IOException("Missing resolution for " + path);
            Object resolution = files.get(path);
            if (resolution != JSONObject.NULL && !(resolution instanceof String)) {
                throw new IOException("Resolution for " + path + " must be text or null");
            }
        }
        for (String path : conflicts.keySet()) {
            File file = StoreIo.resolveWorkspaceFile(repoDir, path);
            Object resolution = files.get(path);
            if (resolution == JSONObject.NULL) {
                Files.deleteIfExists(file.toPath());
            } else {
                StoreIo.atomicWriteString(file, (String) resolution);
            }
        }
        for (String path : conflicts.keySet()) {
            if (files.get(path) == JSONObject.NULL) {
                git.rm().setCached(true).addFilepattern(path).call();
            } else {
                git.add().addFilepattern(path).call();
            }
        }
        if (!git.status().call().getConflicting().isEmpty()) {
            throw new IOException("Source repository conflicts remain after resolution");
        }
        PersonIdent ident = new PersonIdent("Craft", "craft@localhost");
        git.commit().setMessage(message == null ? "Merge source repository changes" : message)
                .setAuthor(ident).setCommitter(ident).call();
    }

    synchronized JSONObject conflicts() throws IOException, JSONException {
        try (Git git = open()) {
            return conflictDetails(git);
        }
    }

    synchronized JSONObject abort() throws IOException, JSONException {
        try (Git git = open()) {
            abortMerge(git);
            return status(git, "aborted");
        } catch (GitAPIException e) {
            throw new IOException("Could not abort source repository merge", e);
        }
    }

    synchronized JSONObject resolve(JSONObject files, String message) throws IOException, JSONException {
        try (Git git = open()) {
            resolveMerge(git, repoDir(), files, message);
            return status(git, "updated");
        } catch (GitAPIException e) {
            throw new IOException("Could not resolve source repository merge", e);
        }
    }

    /** Whether this Gift's path differs between a previous commit and HEAD. */
    synchronized boolean giftChanged(String giftId, String since) throws IOException {
        try (Git git = open()) {
            return giftChanged(git, giftId, since);
        }
    }

    static boolean giftChanged(Git git, String giftId, String since) throws IOException {
        String path = giftPath(giftId);
        if (since == null || since.trim().isEmpty()) return true;
        Repository repository = git.getRepository();
        ObjectId headId = repository.resolve("HEAD");
        if (headId == null) return true;
        ObjectId sinceId = repository.resolve(since.trim() + "^{commit}");
        if (sinceId == null) throw new IOException("Unknown source repository commit: " + since);
        if (headId.equals(sinceId)) return false;
        try (RevWalk walk = new RevWalk(repository); ObjectReader reader = repository.newObjectReader()) {
            CanonicalTreeParser oldTree = new CanonicalTreeParser();
            oldTree.reset(reader, walk.parseCommit(sinceId).getTree());
            CanonicalTreeParser newTree = new CanonicalTreeParser();
            newTree.reset(reader, walk.parseCommit(headId).getTree());
            return !git.diff().setOldTree(oldTree).setNewTree(newTree)
                    .setPathFilter(PathFilter.create(path)).call().isEmpty();
        } catch (GitAPIException e) {
            throw new IOException("Could not compare Gift changes", e);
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
            Set<String> conflicts = new TreeSet<>(gitStatus.getConflicting());
            out.put("initialized", true);
            out.put("head", head == null ? JSONObject.NULL : head.getName());
            out.put("upstream", repository.getConfig().getString("remote", UPSTREAM, "url"));
            out.put("origin", repository.getConfig().getString("remote", ORIGIN, "url"));
            out.put("dirty", !gitStatus.isClean());
            out.put("changes", new JSONArray(changed));
            out.put("conflicts", new JSONArray(conflicts));
            out.put("merging", isMerging(git));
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

    /** Stages exactly this Gift's directory (including deletions) and commits it. */
    synchronized RevCommit commitGift(String giftId, String message) throws IOException {
        try (Git git = open()) {
            String path = giftPath(giftId) + "/";
            git.add().addFilepattern(path).call();
            git.add().setUpdate(true).addFilepattern(path).call();
            PersonIdent ident = new PersonIdent("Craft", "craft@localhost");
            return git.commit().setMessage(message == null ? "" : message)
                    .setAuthor(ident).setCommitter(ident).setAllowEmpty(true).call();
        } catch (GitAPIException e) {
            throw new IOException("Could not create snapshot", e);
        }
    }

    /** Restores the Gift's directory to a snapshot without touching any other Gift. */
    synchronized void checkoutGift(String giftId, String commit) throws IOException {
        try (Git git = open()) {
            git.checkout().setStartPoint(commit).addPath(giftPath(giftId) + "/").call();
            git.clean().setCleanDirectories(true).setPaths(Collections.singleton(giftPath(giftId) + "/")).call();
        } catch (GitAPIException e) {
            throw new IOException("Could not restore snapshot " + commit, e);
        }
    }

    /** Deletes a Gift's sources as a commit, so history stays recoverable in the shared repo. */
    synchronized void deleteGiftSources(String giftId, String name) throws IOException {
        StoreIo.deleteRecursively(giftDir(giftId));
        commitGift(giftId, "Remove " + (name == null ? giftId : name));
    }

    /** Restores a Square work's directory from the fetched upstream history (offline-friendly). */
    synchronized void restoreFromUpstream(String squareId) throws IOException {
        try (Git git = open()) {
            if (git.getRepository().findRef(UPSTREAM_HEAD) == null) {
                throw new IOException("No upstream history yet; sync the gifts repository first");
            }
            git.checkout().setStartPoint(UPSTREAM_HEAD).addPath(giftPath(squareId) + "/").call();
        } catch (GitAPIException e) {
            throw new IOException("Could not restore Square sources: " + squareId, e);
        }
    }
}
