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
import java.util.concurrent.atomic.AtomicBoolean;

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
    /** Live requests by id; removal is how cancel and completion stop further events. */
    private final Map<String, Stream> streams = new ConcurrentHashMap<>();
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ConnectionOpener opener;
    private final Dispatcher dispatcher;
    private final EventSink eventSink;

    /** Test seams; production uses URL.openConnection, the main looper and Capacitor events. */
    interface ConnectionOpener {
        HttpURLConnection open(String endpoint) throws Exception;
    }

    interface Dispatcher {
        void dispatch(Runnable task);
    }

    interface EventSink {
        void emit(JSObject event);
    }

    private static final class Stream {
        final String id;
        final AtomicBoolean cancelled = new AtomicBoolean();
        volatile HttpURLConnection connection;

        Stream(String id) {
            this.id = id;
        }
    }

    public CraftModelPlugin() {
        this.opener = endpoint -> (HttpURLConnection) new URL(endpoint).openConnection();
        this.dispatcher = task -> main.post(task);
        this.eventSink = event -> notifyListeners(EVENT, event);
    }

    CraftModelPlugin(ConnectionOpener opener, Dispatcher dispatcher, EventSink eventSink) {
        this.opener = opener;
        this.dispatcher = dispatcher;
        this.eventSink = eventSink;
    }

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
            startStream(id, endpoint, authorization, body, headers, connectTimeout, readTimeout);
            call.resolve();
        } catch (RuntimeException error) {
            call.reject("Could not start model stream: " + error.getMessage(), error);
        }
    }

    /** Registers the stream before dispatching so a failed open can still settle the page. */
    void startStream(String id, String endpoint, String authorization, String body, JSObject headers,
                     int connectTimeout, int readTimeout) {
        Stream stream = new Stream(id);
        if (streams.putIfAbsent(id, stream) != null) {
            throw new IllegalStateException("Model stream id is already active");
        }
        try {
            executor.execute(() -> run(stream, endpoint, authorization, body, headers, connectTimeout, readTimeout));
        } catch (RuntimeException error) {
            streams.remove(id, stream);
            throw error;
        }
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        cancelStream(call.getString("id"));
        call.resolve();
    }

    void cancelStream(String id) {
        if (id == null || id.isEmpty()) return;
        Stream stream = streams.get(id);
        if (stream == null) return;
        stream.cancelled.set(true);
        if (!streams.remove(id, stream)) return;
        HttpURLConnection connection = stream.connection;
        if (connection != null) connection.disconnect();
        Log.i(TAG, "model stream phase=cancel id=" + id);
    }

    private void run(Stream stream, String endpoint, String authorization, String body, JSObject headers,
                     int connectTimeout, int readTimeout) {
        String id = stream.id;
        HttpURLConnection connection = null;
        String phase = "connect";
        try {
            if (!isActive(stream)) return;
            Log.i(TAG, "model stream phase=connect id=" + id);
            connection = opener.open(endpoint);
            stream.connection = connection;
            if (!isActive(stream)) return;
            phase = "write-request";
            Log.i(TAG, "model stream phase=write-request id=" + id);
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

            phase = "response-headers";
            int status = connection.getResponseCode();
            Log.i(TAG, "model stream phase=response-headers id=" + id + " status=" + status);
            phase = "read-stream";
            Log.i(TAG, "model stream phase=read-stream id=" + id + " status=" + status);
            if (status < 200 || status >= 300) {
                emit(stream, new JSObject().put("id", id).put("kind", "open")
                        .put("status", status).put("body", read(connection.getErrorStream())));
            } else {
                emit(stream, new JSObject().put("id", id).put("kind", "open").put("status", status));
                try (BufferedReader reader = new BufferedReader(new InputStreamReader(
                        connection.getInputStream(), StandardCharsets.UTF_8))) {
                    String line;
                    while ((line = reader.readLine()) != null) {
                        emit(stream, new JSObject().put("id", id).put("kind", "data")
                                .put("data", line + "\n"));
                    }
                }
            }
            phase = "done";
            emit(stream, new JSObject().put("id", id).put("kind", "done"));
            Log.i(TAG, "model stream phase=done id=" + id + " status=" + status);
        } catch (Exception error) {
            String message = error.getMessage();
            if (isActive(stream)) {
                Log.i(TAG, "model stream phase=error id=" + id + " stage=" + phase
                        + " error=" + error.getClass().getSimpleName());
                // Keep the transport cause observable: only the message reaches the page and is
                // shown transiently, while the retry loop retries it as a NetworkError.
                Log.w(TAG, "model stream failed: " + error.getClass().getSimpleName()
                        + (message == null ? "" : ": " + message));
                emit(stream, new JSObject().put("id", id).put("kind", "error")
                        .put("message", message == null ? error.getClass().getSimpleName() : message));
            }
        } finally {
            if (connection != null) connection.disconnect();
            streams.remove(id, stream);
        }
    }

    private boolean isActive(Stream stream) {
        return !stream.cancelled.get() && streams.get(stream.id) == stream;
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

    /** A terminal event still reaches the page after the worker removes the stream; cancel suppresses it. */
    private void emit(Stream stream, JSObject event) {
        if (!isActive(stream)) return;
        dispatcher.dispatch(() -> {
            if (stream.cancelled.get()) return;
            eventSink.emit(event);
        });
    }

    @Override
    protected void handleOnDestroy() {
        for (Stream stream : streams.values()) {
            stream.cancelled.set(true);
            HttpURLConnection connection = stream.connection;
            if (connection != null) connection.disconnect();
        }
        streams.clear();
        executor.shutdownNow();
        main.removeCallbacksAndMessages(null);
        super.handleOnDestroy();
    }
}
