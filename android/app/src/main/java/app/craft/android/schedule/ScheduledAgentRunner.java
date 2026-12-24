package app.craft.android.schedule;

import app.craft.android.core.ModelProviders;
import app.craft.android.store.CraftStore;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.time.ZonedDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.concurrent.CancellationException;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicBoolean;

/** Executes a scheduled parent's model/tool loop and its bounded parallel subagents over native
 *  HTTP, tracking live connections and worker threads for WorkManager cancellation. */
final class ScheduledAgentRunner {
    private static final int CONNECT_TIMEOUT_MS = 30_000;
    private static final int READ_TIMEOUT_MS = 180_000;

    private ScheduledAgentRunner() {
    }

    static int subagentConcurrency(JSONObject config) {
        return ModelProviders.subagentConcurrency(config);
    }

    static String runAgent(CraftStore store, String brief, String taskId, RunControl run) throws Exception {
        JSONObject config = store.getAgentConfig();
        ZonedDateTime now = ZonedDateTime.now();
        JSONObject parent = ScheduledAgentProtocol.agentRequest(config, brief, now);
        String provider = parent.getString("provider");
        String endpoint = parent.getString("endpoint");
        String apiKey = parent.getString("apiKey");
        JSONObject body = parent.getJSONObject("body");
        JSONArray messages = body.getJSONArray("messages");
        java.util.Map<String, String> headers = ModelProviders.requestHeaders(
                provider, ScheduledAgentProtocol.sessionId(taskId));

        for (int round = 0; round < ScheduledAgentProtocol.MAX_PARENT_ROUNDS; round++) {
            run.check();
            JSONObject response = request(endpoint, apiKey, body, headers, run);
            JSONObject message = ScheduledAgentProtocol.responseMessage(response);
            List<ScheduledAgentProtocol.ToolCall> calls = ScheduledAgentProtocol.parseToolCalls(message);
            if (calls.isEmpty()) {
                String content = ScheduledAgentProtocol.messageContent(message).trim();
                if (content.isEmpty()) throw new JSONException("Model returned an empty response");
                return content;
            }
            messages.put(ScheduledAgentProtocol.assistantToolCallMessage(message, calls, provider));
            List<String> results = runDelegateBatch(config, calls, now, taskId, run);
            for (int i = 0; i < calls.size(); i++) {
                ScheduledAgentProtocol.ToolCall call = calls.get(i);
                messages.put(new JSONObject()
                        .put("role", "tool")
                        .put("tool_call_id", call.id)
                        .put("content", results.get(i)));
            }
        }
        throw new IllegalStateException("Scheduled agent exceeded "
                + ScheduledAgentProtocol.MAX_PARENT_ROUNDS + " model rounds");
    }

    /** Runs every tool call of one parent round, executing only delegate calls. Valid tasks run in
     *  parallel up to the saved subagent concurrency while extra tasks queue; results are returned
     *  in tool_call order. Invalid, denied or failed calls become tool errors for the parent. */
    private static List<String> runDelegateBatch(JSONObject config,
            List<ScheduledAgentProtocol.ToolCall> calls, ZonedDateTime now, String taskId, RunControl run)
            throws Exception {
        int count = calls.size();
        List<String> tasks = new ArrayList<>(count);
        List<String> immediate = new ArrayList<>(count);
        int valid = 0;
        for (ScheduledAgentProtocol.ToolCall call : calls) {
            ScheduledAgentProtocol.ToolDispatch decision = ScheduledAgentProtocol.dispatchDecision(
                    ScheduledAgentProtocol.ROLE_PARENT, call.name);
            if (!decision.execute) {
                tasks.add(null);
                immediate.add(ScheduledAgentProtocol.toolErrorContent(decision.error));
                continue;
            }
            String task;
            try {
                task = ScheduledAgentProtocol.delegateTask(call.arguments);
            } catch (JSONException error) {
                tasks.add(null);
                immediate.add(ScheduledAgentProtocol.toolErrorContent(
                        ScheduledAgentProtocol.errorMessage(error)));
                continue;
            }
            tasks.add(task);
            immediate.add(null);
            valid++;
        }

        List<String> out = new ArrayList<>(count);
        if (valid == 0) {
            for (int i = 0; i < count; i++) out.add(immediate.get(i));
            return out;
        }

        int limit = subagentConcurrency(config);
        int threads = Math.min(limit, valid);
        ExecutorService pool = Executors.newFixedThreadPool(threads, runnable -> {
            Thread thread = new Thread(runnable, "craft-schedule-subagent");
            thread.setDaemon(true);
            return thread;
        });
        List<Future<String>> submitted = new ArrayList<>(valid);
        try {
            run.registerExecutor(pool);
            List<Future<String>> futures = new ArrayList<>(count);
            for (int i = 0; i < count; i++) {
                String task = tasks.get(i);
                if (task == null) {
                    futures.add(null);
                    continue;
                }
                Future<String> future = pool.submit(() -> {
                    run.check();
                    try {
                        String report = runSubagentTask(config, task, now, taskId, run);
                        return ScheduledAgentProtocol.toolSuccessContent(report);
                    } catch (CancelledException error) {
                        throw error;
                    } catch (InterruptedException error) {
                        Thread.currentThread().interrupt();
                        throw new CancelledException();
                    } catch (Exception error) {
                        if (run.isCancelled() || Thread.currentThread().isInterrupted()) {
                            throw new CancelledException();
                        }
                        return ScheduledAgentProtocol.toolErrorContent(
                                ScheduledAgentProtocol.errorMessage(error));
                    }
                });
                futures.add(future);
                submitted.add(future);
            }
            for (int i = 0; i < count; i++) {
                Future<String> future = futures.get(i);
                if (future == null) {
                    out.add(immediate.get(i));
                    continue;
                }
                try {
                    out.add(future.get());
                } catch (ExecutionException error) {
                    Throwable cause = error.getCause();
                    if (run.isCancelled() || cause instanceof CancelledException) throw new CancelledException();
                    out.add(ScheduledAgentProtocol.toolErrorContent(
                            ScheduledAgentProtocol.errorMessage(cause == null ? error : cause)));
                } catch (InterruptedException error) {
                    Thread.currentThread().interrupt();
                    throw new CancelledException();
                } catch (CancellationException error) {
                    throw new CancelledException();
                }
            }
            return out;
        } finally {
            for (Future<String> future : submitted) future.cancel(true);
            pool.shutdownNow();
            run.unregisterExecutor(pool);
        }
    }

    private static String runSubagentTask(JSONObject config, String task, ZonedDateTime now,
            String taskId, RunControl run) throws Exception {
        JSONObject child = ScheduledAgentProtocol.subagentRequest(config, task, now);
        run.check();
        JSONObject response = request(
                child.getString("endpoint"),
                child.getString("apiKey"),
                child.getJSONObject("body"),
                ModelProviders.requestHeaders(child.getString("provider"),
                        ScheduledAgentProtocol.sessionId(taskId)),
                run);
        JSONObject message = ScheduledAgentProtocol.responseMessage(response);
        String content = ScheduledAgentProtocol.messageContent(message).trim();
        List<ScheduledAgentProtocol.ToolCall> calls = ScheduledAgentProtocol.parseToolCalls(message);
        // Scheduled subagents have no tools. Never execute a hallucinated call (and never recurse).
        if (!calls.isEmpty() && content.isEmpty()) {
            throw new JSONException("Scheduled subagent tried to use a tool but has no tools available");
        }
        if (content.isEmpty()) throw new JSONException("Subagent returned an empty response");
        return content;
    }

    static boolean isCancellation(Throwable error) {
        return error instanceof CancelledException;
    }

    static boolean retryable(Exception error) {
        if (error instanceof CancelledException) return false;
        if (error instanceof ModelHttpException) return ((ModelHttpException) error).retryable;
        return error instanceof IOException;
    }

    private static JSONObject request(String endpoint, String apiKey, JSONObject body,
            java.util.Map<String, String> headers, RunControl run)
            throws IOException, JSONException, CancelledException {
        run.check();
        HttpURLConnection connection = (HttpURLConnection) new URL(endpoint).openConnection();
        try {
            run.registerConnection(connection);
            connection.setRequestMethod("POST");
            connection.setConnectTimeout(CONNECT_TIMEOUT_MS);
            connection.setReadTimeout(READ_TIMEOUT_MS);
            connection.setDoOutput(true);
            connection.setRequestProperty("Accept", "application/json");
            connection.setRequestProperty("Authorization", "Bearer " + apiKey);
            connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            for (java.util.Map.Entry<String, String> header : headers.entrySet()) {
                connection.setRequestProperty(header.getKey(), header.getValue());
            }
            byte[] payload = body.toString().getBytes(StandardCharsets.UTF_8);
            connection.setFixedLengthStreamingMode(payload.length);
            try (OutputStream output = connection.getOutputStream()) {
                output.write(payload);
            }
            run.check();
            int status = connection.getResponseCode();
            String text = read(status >= 400 ? connection.getErrorStream() : connection.getInputStream());
            run.check();
            if (status < 200 || status >= 300) {
                throw new ModelHttpException(ScheduledAgentProtocol.httpErrorMessage(status, text),
                        status == 429 || status >= 500);
            }
            return new JSONObject(text);
        } catch (IOException error) {
            if (run.isCancelled() || Thread.currentThread().isInterrupted()) throw new CancelledException();
            throw error;
        } finally {
            run.unregisterConnection(connection);
            connection.disconnect();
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

    private static final class CancelledException extends Exception {
        CancelledException() {
            super("Scheduled task cancelled");
        }
    }

    /** Tracks the parent thread, subagent pool and live HTTP connections so WorkManager stop
     *  can interrupt work and disconnect requests promptly. */
    static final class RunControl {
        private final AtomicBoolean cancelled = new AtomicBoolean(false);
        private final Set<HttpURLConnection> connections = ConcurrentHashMap.newKeySet();
        private final Set<ExecutorService> executors = ConcurrentHashMap.newKeySet();
        private volatile Thread thread;

        void bindThread(Thread value) {
            thread = value;
            if (cancelled.get()) value.interrupt();
        }

        boolean isCancelled() {
            return cancelled.get();
        }

        void check() throws CancelledException {
            if (cancelled.get() || Thread.currentThread().isInterrupted()) throw new CancelledException();
        }

        void registerConnection(HttpURLConnection connection) throws CancelledException {
            connections.add(connection);
            if (cancelled.get()) {
                connection.disconnect();
                connections.remove(connection);
                throw new CancelledException();
            }
        }

        void unregisterConnection(HttpURLConnection connection) {
            connections.remove(connection);
        }

        void registerExecutor(ExecutorService executor) throws CancelledException {
            executors.add(executor);
            if (cancelled.get()) {
                executor.shutdownNow();
                executors.remove(executor);
                throw new CancelledException();
            }
        }

        void unregisterExecutor(ExecutorService executor) {
            executors.remove(executor);
            executor.shutdownNow();
        }

        void cancel() {
            cancelled.set(true);
            for (ExecutorService executor : executors) {
                try {
                    executor.shutdownNow();
                } catch (RuntimeException ignored) {
                    // Best effort on cancellation.
                }
            }
            for (HttpURLConnection connection : connections) {
                try {
                    connection.disconnect();
                } catch (RuntimeException ignored) {
                    // Best effort on cancellation.
                }
            }
            Thread current = thread;
            if (current != null && current != Thread.currentThread()) current.interrupt();
        }

        void shutdown() {
            for (ExecutorService executor : executors) {
                try {
                    executor.shutdownNow();
                } catch (RuntimeException ignored) {
                    // Already shutting down.
                }
            }
            executors.clear();
            for (HttpURLConnection connection : connections) {
                try {
                    connection.disconnect();
                } catch (RuntimeException ignored) {
                    // Already disconnected.
                }
            }
            connections.clear();
            thread = null;
        }
    }

    private static final class ModelHttpException extends IOException {
        final boolean retryable;

        ModelHttpException(String message, boolean retryable) {
            super(message);
            this.retryable = retryable;
        }
    }
}
