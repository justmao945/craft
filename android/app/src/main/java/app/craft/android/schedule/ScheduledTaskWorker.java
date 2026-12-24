package app.craft.android.schedule;

import app.craft.android.R;
import app.craft.android.core.ModelProviders;
import app.craft.android.store.CraftStore;

import android.content.Context;
import android.util.Log;

import androidx.annotation.NonNull;
import androidx.work.ForegroundInfo;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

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

/** Executes a durable reminder or an independent model prompt without a live WebView. */
public final class ScheduledTaskWorker extends Worker {
    static final String TASK_ID = "taskId";
    /** What started the run (a CraftScheduler source) and whether the process was young when it was queued. */
    static final String SOURCE = "source";
    static final String COLD = "cold";
    private static final int CONNECT_TIMEOUT_MS = 30_000;
    private static final int READ_TIMEOUT_MS = 180_000;

    public ScheduledTaskWorker(@NonNull Context context, @NonNull WorkerParameters parameters) {
        super(context, parameters);
    }

    @NonNull
    @Override
    public ForegroundInfo getForegroundInfo() {
        String id = getInputData().getString(TASK_ID);
        ScheduleStore.Task task = null;
        if (id != null) {
            try {
                task = CraftStore.get(getApplicationContext()).schedules.get(id);
            } catch (IOException ignored) {
                // The worker still reports its storage error from doWork().
            }
        }
        if (task == null) {
            task = new ScheduleStore.Task();
            task.id = id == null ? "scheduled-task" : id;
            task.title = getApplicationContext().getString(R.string.schedule_channel);
        }
        return ScheduleNotifications.foreground(getApplicationContext(), task);
    }

    @NonNull
    @Override
    public Result doWork() {
        String id = getInputData().getString(TASK_ID);
        if (id == null) return Result.failure();
        CraftStore store = CraftStore.get(getApplicationContext());
        ScheduleStore.Task task;
        try {
            task = store.schedules.get(id);
        } catch (IOException error) {
            return Result.failure();
        }
        if (task == null || !task.enabled) return Result.success();
        if (getRunAttemptCount() == 0) {
            try {
                store.schedules.log(task, getInputData().getString(SOURCE), getInputData().getBoolean(COLD, false));
            } catch (IOException error) {
                // The run still counts; only the record of how it started is lost.
                Log.w("CraftSchedule", "could not record the start of " + id, error);
            }
        }
        if (ScheduleStore.AGENT.equals(task.kind)) {
            try {
                // Only the active model call needs foreground execution. The exact alarm still
                // determines the start time; this keeps the process/network alive until it ends.
                setForegroundAsync(getForegroundInfo()).get();
            } catch (InterruptedException error) {
                Thread.currentThread().interrupt();
                return Result.failure();
            } catch (java.util.concurrent.ExecutionException | RuntimeException error) {
                // A fallback job may not be eligible to start a foreground service. It can still
                // run normally; the exact-alarm path is allowed by Android's FGS exemption.
                Log.w("CraftSchedule", "Could not start scheduled foreground work", error);
            }
        }
        try {
            String result = ScheduleStore.AGENT.equals(task.kind) ? runAgent(store, task.brief, id) : task.brief;
            return complete(store, task, id, result, "");
        } catch (Exception error) {
            if (getRunAttemptCount() < 2 && retryable(error)) return Result.retry();
            String message = error.getMessage() == null ? error.getClass().getSimpleName() : error.getMessage();
            try {
                return complete(store, task, id, "", message);
            } catch (IOException storageError) {
                return Result.failure();
            }
        }
    }

    /** Records the outcome, notifies, and arms a recurring task's next run — after a failure too,
     *  else one bad run silences the series until the next app start or boot. */
    private Result complete(CraftStore store, ScheduleStore.Task task, String id, String result, String error)
            throws IOException {
        if (store.schedules.finish(id, result, error)) {
            ScheduleNotifications.show(getApplicationContext(), task, result, error);
        }
        CraftScheduler.armNextRun(getApplicationContext(), store.schedules.get(id));
        return Result.success();
    }

    private static String runAgent(CraftStore store, String brief, String taskId) throws Exception {
        JSONObject agent = agentRequest(store.getAgentConfig(), brief, ZonedDateTime.now());
        JSONObject response = request(
                agent.getString("endpoint"),
                agent.getString("apiKey"),
                agent.getJSONObject("body"),
                ModelProviders.requestHeaders(agent.getString("provider"), "craft-schedule-" + taskId));
        String content = response.getJSONArray("choices").getJSONObject(0).getJSONObject("message").getString("content");
        if (content.trim().isEmpty()) throw new JSONException("Model returned an empty response");
        return content;
    }

    /** Builds the model request for a scheduled agent task from its saved tasks route only. */
    static JSONObject agentRequest(JSONObject config, String brief, ZonedDateTime now) throws JSONException {
        // Native scheduled agents use the tasks route; resolve provider/model/key/effort from the allowlist.
        JSONObject routes = config.getJSONObject("routes");
        JSONObject route = routes.optJSONObject(ModelProviders.PURPOSE_TASKS);
        String provider = ModelProviders.normalize(route == null
                ? ModelProviders.DEFAULT_PROVIDER : route.optString("provider", ModelProviders.DEFAULT_PROVIDER));
        String model = ModelProviders.normalizeModel(provider, route == null ? "" : route.optString("model", ""));
        JSONObject apiKeys = config.getJSONObject("apiKeys");
        String apiKey = apiKeys.optString(provider, "");
        if (apiKey.isEmpty()) throw new IllegalStateException("Configure the model API key before running scheduled AI tasks");
        // Resolve the endpoint/wire model from the allowlisted provider catalog; never read them from disk.
        String endpoint = ModelProviders.baseUrl(provider);
        String wireModel = ModelProviders.wireModel(provider, model);
        String effort = ModelProviders.normalizeEffort(provider, model, route == null ? "" : route.optString("effort", ""));
        JSONArray messages = new JSONArray()
                .put(new JSONObject().put("role", "system").put("content", agentSystemPrompt(now)))
                .put(new JSONObject().put("role", "user").put("content", brief));
        JSONObject body = new JSONObject()
                .put("model", wireModel)
                .put("reasoning_effort", effort)
                .put("messages", messages)
                .put("stream", false);
        return new JSONObject()
                .put("provider", provider)
                .put("endpoint", endpoint)
                .put("apiKey", apiKey)
                .put("body", body);
    }

    static String agentSystemPrompt(ZonedDateTime now) {
        return "You are running a scheduled Kaiwu Craft task. Complete the request now in the user's language. "
                + "The current device local date and time is " + now + ", timezone "
                + now.getZone().getId() + ". Use this device time for today, tomorrow and every relative date. "
                + "No tools or follow-up questions are available. Answer directly and concisely; "
                + "if required information is unavailable, state that plainly.";
    }

    private static JSONObject request(String endpoint, String apiKey, JSONObject body, java.util.Map<String, String> headers) throws IOException, JSONException {
        HttpURLConnection connection = (HttpURLConnection) new URL(endpoint).openConnection();
        try {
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
            int status = connection.getResponseCode();
            String text = read(status >= 400 ? connection.getErrorStream() : connection.getInputStream());
            if (status < 200 || status >= 300) {
                String message = "Model request failed (" + status + ")";
                if (!text.isEmpty()) {
                    message = new JSONObject(text).optJSONObject("error") == null
                            ? message : new JSONObject(text).getJSONObject("error").optString("message", message);
                }
                throw new ModelHttpException(message, status == 429 || status >= 500);
            }
            return new JSONObject(text);
        } finally {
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

    private static boolean retryable(Exception error) {
        if (error instanceof ModelHttpException) return ((ModelHttpException) error).retryable;
        return error instanceof IOException;
    }

    private static final class ModelHttpException extends IOException {
        final boolean retryable;

        ModelHttpException(String message, boolean retryable) {
            super(message);
            this.retryable = retryable;
        }
    }
}
