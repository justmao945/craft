package app.craft.android.agent;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import android.os.Handler;
import android.os.Looper;
import android.util.Log;

/** Native Server-Sent Events for model rounds. Unlike WebView fetch, its callbacks do not depend
 *  on the chat document staying visible; Capacitor delivers each event to the suspended page. */
@CapacitorPlugin(name = "CraftModel")
public final class CraftModelPlugin extends Plugin {
    private static final String EVENT = "modelStream";
    private static final String TAG = "CraftModel";
    private final ExecutorService executor = Executors.newCachedThreadPool();
    private final Map<String, HttpURLConnection> connections = new ConcurrentHashMap<>();
    private final Handler main = new Handler(Looper.getMainLooper());

    @PluginMethod
    public void start(PluginCall call) {
        String id = call.getString("id");
        String endpoint = call.getString("url");
        String authorization = call.getString("authorization");
        String body = call.getString("body");
        JSObject headers = call.getObject("headers");
        if (id == null || id.isEmpty() || endpoint == null || authorization == null || body == null) {
            call.reject("Missing model stream parameters");
            return;
        }
        if (!endpoint.startsWith("https://")) {
            call.reject("Model endpoint must use HTTPS");
            return;
        }
        int connectTimeout = call.getInt("connectTimeout", 30_000);
        int readTimeout = call.getInt("readTimeout", 120_000);
        try {
            executor.execute(() -> run(id, endpoint, authorization, body, headers, connectTimeout, readTimeout));
            call.resolve();
        } catch (RuntimeException error) {
            call.reject("Could not start model stream: " + error.getMessage(), error);
        }
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        String id = call.getString("id");
        HttpURLConnection connection = id == null ? null : connections.remove(id);
        if (connection != null) connection.disconnect();
        call.resolve();
    }

    private void run(String id, String endpoint, String authorization, String body, JSObject headers,
                     int connectTimeout, int readTimeout) {
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(endpoint).openConnection();
            if (connections.putIfAbsent(id, connection) != null) return;
            connection.setRequestMethod("POST");
            connection.setConnectTimeout(connectTimeout);
            connection.setReadTimeout(readTimeout);
            connection.setDoOutput(true);
            connection.setRequestProperty("Accept", "text/event-stream");
            connection.setRequestProperty("Authorization", authorization);
            connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            if (headers != null) {
                java.util.Iterator<String> keys = headers.keys();
                while (keys.hasNext()) {
                    String key = keys.next();
                    String value = headers.optString(key, null);
                    if (value != null) connection.setRequestProperty(key, value);
                }
            }
            byte[] payload = body.getBytes(StandardCharsets.UTF_8);
            connection.setFixedLengthStreamingMode(payload.length);
            try (OutputStream output = connection.getOutputStream()) {
                output.write(payload);
            }

            int status = connection.getResponseCode();
            if (status < 200 || status >= 300) {
                emit(new JSObject().put("id", id).put("kind", "open")
                        .put("status", status).put("body", read(connection.getErrorStream())));
            } else {
                emit(new JSObject().put("id", id).put("kind", "open").put("status", status));
                try (BufferedReader reader = new BufferedReader(new InputStreamReader(
                        connection.getInputStream(), StandardCharsets.UTF_8))) {
                    String line;
                    while ((line = reader.readLine()) != null) {
                        emit(new JSObject().put("id", id).put("kind", "data")
                                .put("data", line + "\n"));
                    }
                }
            }
            emit(new JSObject().put("id", id).put("kind", "done"));
        } catch (Exception error) {
            String message = error.getMessage();
            // Keep the transport cause observable: only the message reaches the page and is
            // shown transiently, while the retry loop retries it as a NetworkError.
            if (connections.containsKey(id)) {
                Log.w(TAG, "model stream failed: " + error.getClass().getSimpleName()
                        + (message == null ? "" : ": " + message));
            }
            emit(new JSObject().put("id", id).put("kind", "error")
                    .put("message", message == null ? error.getClass().getSimpleName() : message));
        } finally {
            if (connection != null) {
                connections.remove(id, connection);
                connection.disconnect();
            }
        }
    }

    private static String read(InputStream input) throws IOException {
        if (input == null) return "";
        StringBuilder out = new StringBuilder();
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(input, StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) out.append(line).append('\n');
        }
        return out.toString();
    }

    private void emit(JSObject event) {
        String id = event.getString("id");
        if (id == null || !connections.containsKey(id)) return;
        main.post(() -> notifyListeners(EVENT, event));
    }

    @Override
    protected void handleOnDestroy() {
        for (HttpURLConnection connection : connections.values()) connection.disconnect();
        connections.clear();
        executor.shutdownNow();
        main.removeCallbacksAndMessages(null);
        super.handleOnDestroy();
    }
}
