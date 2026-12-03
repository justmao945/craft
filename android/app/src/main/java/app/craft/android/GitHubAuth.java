package app.craft.android;

import java.io.BufferedReader;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.util.LinkedHashMap;
import java.util.Map;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** GitHub App device authorization and encrypted user credentials. Tokens never cross the JS bridge. */
final class GitHubAuth {
    private static final String CLIENT_ID = "Iv23liIBhkVgYHJxFPes";
    private static final String DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";
    private static final int TIMEOUT_MS = 30_000;

    static final class Credentials {
        final String repository;
        final String url;
        final String branch;
        final String token;

        Credentials(String repository, String url, String branch, String token) {
            this.repository = repository;
            this.url = url;
            this.branch = branch;
            this.token = token;
        }
    }

    private static final class Pending {
        final String deviceCode;
        final long expiresAt;

        Pending(String deviceCode, long expiresAt) {
            this.deviceCode = deviceCode;
            this.expiresAt = expiresAt;
        }
    }

    private static final class Response {
        final int status;
        final String body;

        Response(int status, String body) {
            this.status = status;
            this.body = body;
        }
    }

    private final CraftStore store;
    private Pending pending;

    GitHubAuth(CraftStore store) {
        this.store = store;
    }

    private File authFile() {
        return new File(store.rootDir, "github-auth.json");
    }

    private JSONObject readAuth() throws IOException, GeneralSecurityException, JSONException {
        File file = authFile();
        if (!file.isFile()) return new JSONObject();
        return new JSONObject(AgentCrypto.decrypt(StoreIo.readString(file)));
    }

    private void writeAuth(JSONObject auth) throws IOException, GeneralSecurityException {
        StoreIo.atomicWriteString(authFile(), AgentCrypto.encrypt(auth.toString()));
    }

    synchronized JSONObject start() throws IOException, JSONException {
        Map<String, String> form = new LinkedHashMap<>();
        form.put("client_id", CLIENT_ID);
        Response response = request("POST", "https://github.com/login/device/code", form, null);
        JSONObject body = object(response);
        long expiresIn = body.getLong("expires_in");
        pending = new Pending(body.getString("device_code"), System.currentTimeMillis() + expiresIn * 1000);
        String userCode = body.getString("user_code");
        String verificationUri = body.getString("verification_uri");
        return new JSONObject()
                .put("userCode", userCode)
                .put("verificationUri", verificationUri)
                .put("verificationUriComplete", verificationUri + "?user_code=" + URLEncoder.encode(userCode, "UTF-8"))
                .put("expiresIn", expiresIn)
                .put("interval", body.optLong("interval", 5));
    }

    synchronized JSONObject poll() throws IOException, GeneralSecurityException, JSONException {
        if (pending == null) throw new IOException("GitHub authorization has not started");
        if (System.currentTimeMillis() >= pending.expiresAt) {
            pending = null;
            throw new IOException("GitHub authorization code expired");
        }
        Map<String, String> form = new LinkedHashMap<>();
        form.put("client_id", CLIENT_ID);
        form.put("device_code", pending.deviceCode);
        form.put("grant_type", DEVICE_GRANT);
        Response response = request("POST", "https://github.com/login/oauth/access_token", form, null);
        JSONObject body = response.body.isEmpty() ? new JSONObject() : new JSONObject(response.body);
        String error = body.optString("error");
        if (error.equals("authorization_pending") || error.equals("slow_down")) {
            return new JSONObject().put("status", error);
        }
        if (!error.isEmpty()) {
            pending = null;
            throw new IOException("GitHub authorization failed: " + error);
        }
        if (response.status < 200 || response.status >= 300) {
            throw new IOException("GitHub authorization failed with HTTP " + response.status);
        }
        JSONObject auth = new JSONObject();
        saveTokens(auth, body);
        JSONObject user = object(request("GET", "https://api.github.com/user", null,
                auth.getString("accessToken")));
        auth.put("login", user.getString("login"));
        auth.put("avatarUrl", user.optString("avatar_url"));
        writeAuth(auth);
        pending = null;
        return status();
    }

    synchronized void cancel() {
        pending = null;
    }

    synchronized JSONObject status() throws IOException, GeneralSecurityException, JSONException {
        JSONObject auth = readAuth();
        JSONObject out = new JSONObject().put("connected", auth.has("accessToken"));
        if (auth.has("login")) out.put("login", auth.getString("login"));
        if (auth.has("avatarUrl")) out.put("avatarUrl", auth.getString("avatarUrl"));
        if (auth.has("repository")) out.put("repository", auth.getString("repository"));
        if (auth.has("branch")) out.put("branch", auth.getString("branch"));
        return out;
    }

    synchronized void disconnect() throws IOException {
        pending = null;
        File file = authFile();
        if (file.exists() && !file.delete()) throw new IOException("Could not remove GitHub authorization");
    }

    synchronized JSONArray repositories() throws IOException, GeneralSecurityException, JSONException {
        JSONObject auth = readAuth();
        String token = accessToken(auth);
        String selected = auth.optString("repository");
        JSONArray out = new JSONArray();
        JSONArray installations = paginated("https://api.github.com/user/installations?per_page=100", "installations", token);
        for (int i = 0; i < installations.length(); i++) {
            long id = installations.getJSONObject(i).getLong("id");
            JSONArray repositories = paginated(
                    "https://api.github.com/user/installations/" + id + "/repositories?per_page=100", "repositories", token);
            for (int j = 0; j < repositories.length(); j++) {
                JSONObject repository = repositories.getJSONObject(j);
                String fullName = repository.getString("full_name");
                out.put(new JSONObject()
                        .put("fullName", fullName)
                        .put("url", repository.getString("clone_url"))
                        .put("private", repository.getBoolean("private"))
                        .put("defaultBranch", repository.getString("default_branch"))
                        .put("selected", fullName.equals(selected)));
            }
        }
        return out;
    }

    synchronized JSONObject select(String fullName) throws IOException, GeneralSecurityException, JSONException {
        if (fullName == null || !fullName.matches("[^/\\s]+/[^/\\s]+")) {
            throw new IOException("Choose a GitHub repository");
        }
        JSONObject auth = readAuth();
        String token = accessToken(auth);
        JSONObject repository = object(request("GET", "https://api.github.com/repos/" + fullName, null, token));
        auth.put("repository", repository.getString("full_name"));
        auth.put("url", repository.getString("clone_url"));
        auth.put("branch", repository.getString("default_branch"));
        writeAuth(auth);
        return status();
    }

    synchronized Credentials credentials() throws IOException, GeneralSecurityException, JSONException {
        JSONObject auth = readAuth();
        if (!auth.has("repository") || !auth.has("url") || !auth.has("branch")) {
            throw new IOException("Connect GitHub and select a repository first");
        }
        String token = accessToken(auth);
        return new Credentials(auth.getString("repository"), auth.getString("url"),
                auth.getString("branch"), token);
    }

    private String accessToken(JSONObject auth) throws IOException, GeneralSecurityException, JSONException {
        if (!auth.has("accessToken")) throw new IOException("Connect GitHub first");
        long expiresAt = auth.optLong("expiresAt", 0);
        if (expiresAt == 0 || System.currentTimeMillis() + 60_000 < expiresAt) {
            return auth.getString("accessToken");
        }
        if (!auth.has("refreshToken") || System.currentTimeMillis() >= auth.optLong("refreshExpiresAt", 0)) {
            throw new IOException("GitHub authorization expired; connect again");
        }
        Map<String, String> form = new LinkedHashMap<>();
        form.put("client_id", CLIENT_ID);
        form.put("grant_type", "refresh_token");
        form.put("refresh_token", auth.getString("refreshToken"));
        JSONObject body = object(request("POST", "https://github.com/login/oauth/access_token", form, null));
        saveTokens(auth, body);
        writeAuth(auth);
        return auth.getString("accessToken");
    }

    private static void saveTokens(JSONObject auth, JSONObject body) throws JSONException {
        auth.put("accessToken", body.getString("access_token"));
        long now = System.currentTimeMillis();
        if (body.has("refresh_token")) auth.put("refreshToken", body.getString("refresh_token"));
        if (body.has("expires_in")) auth.put("expiresAt", now + body.getLong("expires_in") * 1000);
        if (body.has("refresh_token_expires_in")) {
            auth.put("refreshExpiresAt", now + body.getLong("refresh_token_expires_in") * 1000);
        }
    }

    private static JSONObject object(Response response) throws IOException, JSONException {
        if (response.status < 200 || response.status >= 300) {
            String message = response.body;
            try {
                message = new JSONObject(response.body).optString("message", response.body);
            } catch (JSONException ignored) {
                // Keep the provider's plain-text error.
            }
            throw new IOException("GitHub request failed (" + response.status + "): " + message);
        }
        return new JSONObject(response.body);
    }

    private static JSONArray paginated(String url, String key, String token) throws IOException, JSONException {
        JSONArray out = new JSONArray();
        int page = 1;
        while (true) {
            Response response = request("GET", url + "&page=" + page, null, token);
            if (response.status < 200 || response.status >= 300) object(response);
            JSONArray items = new JSONObject(response.body).getJSONArray(key);
            for (int i = 0; i < items.length(); i++) out.put(items.get(i));
            if (items.length() < 100) return out;
            page++;
        }
    }

    private static Response request(String method, String url, Map<String, String> form, String token)
            throws IOException {
        HttpURLConnection connection = (HttpURLConnection) new java.net.URL(url).openConnection();
        try {
            connection.setRequestMethod(method);
            connection.setConnectTimeout(TIMEOUT_MS);
            connection.setReadTimeout(TIMEOUT_MS);
            connection.setRequestProperty("Accept", "application/vnd.github+json");
            connection.setRequestProperty("X-GitHub-Api-Version", "2022-11-28");
            connection.setRequestProperty("User-Agent", "Craft-Android");
            if (token != null) connection.setRequestProperty("Authorization", "Bearer " + token);
            if (form != null) {
                StringBuilder encoded = new StringBuilder();
                for (Map.Entry<String, String> entry : form.entrySet()) {
                    if (encoded.length() > 0) encoded.append('&');
                    encoded.append(URLEncoder.encode(entry.getKey(), "UTF-8")).append('=')
                            .append(URLEncoder.encode(entry.getValue(), "UTF-8"));
                }
                byte[] bytes = encoded.toString().getBytes(StandardCharsets.UTF_8);
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
                connection.setFixedLengthStreamingMode(bytes.length);
                try (OutputStream output = connection.getOutputStream()) {
                    output.write(bytes);
                }
            }
            int status = connection.getResponseCode();
            InputStream stream = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
            StringBuilder body = new StringBuilder();
            if (stream != null) {
                try (BufferedReader reader = new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8))) {
                    String line;
                    while ((line = reader.readLine()) != null) body.append(line);
                }
            }
            return new Response(status, body.toString());
        } finally {
            connection.disconnect();
        }
    }
}
