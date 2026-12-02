package app.craft.android;

import java.io.File;
import java.io.IOException;
import java.security.GeneralSecurityException;
import java.util.Collections;

import org.eclipse.jgit.api.Git;
import org.eclipse.jgit.api.MergeCommand;
import org.eclipse.jgit.api.errors.GitAPIException;
import org.eclipse.jgit.lib.ObjectId;
import org.eclipse.jgit.lib.PersonIdent;
import org.eclipse.jgit.lib.Ref;
import org.eclipse.jgit.revwalk.RevCommit;
import org.eclipse.jgit.transport.RefSpec;
import org.eclipse.jgit.transport.URIish;
import org.eclipse.jgit.transport.UsernamePasswordCredentialsProvider;

import org.json.JSONException;
import org.json.JSONObject;

/**
 * The one source repository, {@code Documents/Craft/gifts/}: every Gift's workspace is its
 * {@code <giftId>/} subdirectory, sources flat inside it (entry {@code main.tsx}). Snapshots are
 * commits that stage only their Gift's path, so several Gifts share the repo without sharing
 * history; builds and pointers live outside the repo in the per-Gift artifact directories.
 *
 * Remotes: {@code upstream} is the official gifts repository (cloned from, fetched on sync);
 * {@code origin} is the user's own fork, configured on first push. A sync fast-forwards only —
 * local commits (a user's own Gifts) or a dirty tree leave the merge to the user, never a
 * silent conflict. All methods run under the CraftStore facade's lock.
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

    /** Clones the official repository on first use; afterwards fetches and fast-forwards. */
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
            ObjectId head = git.getRepository().resolve("HEAD");
            String result = "up-to-date";
            if (head == null) {
                // Local empty repo: adopt the upstream history wholesale.
                git.checkout().setName(BRANCH).setStartPoint(upstreamHead.getObjectId().getName())
                        .setUpstreamMode(org.eclipse.jgit.api.CreateBranchCommand.SetupUpstreamMode.TRACK)
                        .setForced(true).call();
                result = "updated";
            } else if (!head.equals(upstreamHead.getObjectId())) {
                try {
                    org.eclipse.jgit.api.MergeResult merged = git.merge().include(upstreamHead)
                            .setFastForward(MergeCommand.FastForwardMode.FF_ONLY).call();
                    result = merged.getMergeStatus() == org.eclipse.jgit.api.MergeResult.MergeStatus.ALREADY_UP_TO_DATE
                            ? "up-to-date" : merged.getMergeStatus().isSuccessful() ? "updated" : "diverged";
                } catch (GitAPIException e) {
                    // Local commits or a dirty tree: keep the user's work untouched.
                    result = "diverged";
                }
            }
            return status(result);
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

    /** Fetches the selected repository and fast-forwards local main; unrelated or dirty work is untouched. */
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
                ObjectId head = git.getRepository().resolve("HEAD");
                String result = "up-to-date";
                if (head == null) {
                    git.checkout().setName(BRANCH).setStartPoint(remoteHead.getName())
                            .setUpstreamMode(org.eclipse.jgit.api.CreateBranchCommand.SetupUpstreamMode.TRACK)
                            .setForced(true).call();
                    result = "updated";
                } else if (!head.equals(remoteHead)) {
                    org.eclipse.jgit.api.MergeResult merged = git.merge().include(remoteHead)
                            .setFastForward(MergeCommand.FastForwardMode.FF_ONLY).call();
                    result = merged.getMergeStatus() == org.eclipse.jgit.api.MergeResult.MergeStatus.ALREADY_UP_TO_DATE
                            ? "up-to-date" : merged.getMergeStatus().isSuccessful() ? "updated" : "diverged";
                }
                return status(result);
            } catch (GitAPIException | java.net.URISyntaxException e) {
                throw new IOException("Could not pull " + credentials.repository + ": " + e.getMessage(), e);
            }
        }
    }

    private static void setOrigin(Git git, URIish uri) throws GitAPIException {
        if (git.getRepository().getConfig().getString("remote", ORIGIN, "url") == null) {
            git.remoteAdd().setName(ORIGIN).setUri(uri).call();
        } else {
            git.remoteSetUrl().setRemoteName(ORIGIN).setRemoteUri(uri).call();
        }
    }

    synchronized JSONObject status(String syncResult) throws IOException, JSONException {
        JSONObject out = new JSONObject();
        try (Git git = open()) {
            ObjectId head = git.getRepository().resolve("HEAD");
            out.put("initialized", true);
            out.put("head", head == null ? JSONObject.NULL : head.getName());
            out.put("upstream", git.getRepository().getConfig().getString("remote", UPSTREAM, "url"));
            out.put("origin", git.getRepository().getConfig().getString("remote", ORIGIN, "url"));
            out.put("dirty", !git.status().call().isClean());
            if (syncResult != null) {
                out.put("sync", syncResult);
            }
            return out;
        } catch (GitAPIException e) {
            throw new IOException("Could not read repository status", e);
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
