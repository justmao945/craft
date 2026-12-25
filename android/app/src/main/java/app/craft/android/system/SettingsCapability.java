package app.craft.android.system;

import app.craft.android.MainActivity;
import app.craft.android.core.ModelProviders;
import app.craft.android.schedule.ScheduledAgentDefinitions;
import app.craft.android.store.CraftStore;

import android.Manifest;
import android.app.AlarmManager;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import android.util.Log;

import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/** Settings host capability, dispatched only for the Settings system App. */
final class SettingsCapability {
    private SettingsCapability() {
    }

    static String invoke(SystemAppBridge bridge, String action, String payload) throws Exception {
        if ("settings:data".equals(action)) return data(bridge.store());
        if ("settings:agents".equals(action)) return agents();
        if ("settings:saveConfig".equals(action)) return saveConfig(bridge, new JSONObject(payload));
        if ("settings:setWallpaper".equals(action)) return setWallpaper(bridge, payload);
        if ("settings:pickWallpaper".equals(action)) return pickWallpaper(bridge);
        if ("settings:openApiKeyPage".equals(action)) return openApiKeyPage(bridge, payload);
        if ("settings:permissions".equals(action)) return permissions(bridge.context());
        if ("settings:openPermission".equals(action)) return openPermission(bridge, new JSONObject(payload).optString("id", ""));
        if ("settings:usage".equals(action)) return usage(bridge, new JSONObject(payload));
        throw new IllegalArgumentException("Unknown settings action: " + action);
    }

    private static boolean granted(Context context, String permission) {
        return ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED;
    }

    private static JSONObject permissionItem(String id, boolean granted) throws JSONException {
        return new JSONObject()
                .put("id", id)
                .put("granted", granted)
                .put("state", granted ? "granted" : "denied");
    }

    private static boolean canScheduleExactAlarms(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true;
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        return alarms == null || alarms.canScheduleExactAlarms();
    }

    private static boolean ignoringBatteryOptimizations(Context context) {
        PowerManager power = context.getSystemService(PowerManager.class);
        return power != null && power.isIgnoringBatteryOptimizations(context.getPackageName());
    }

    private static String permissions(Context context) throws Exception {
        JSONArray items = new JSONArray();
        items.put(permissionItem("storage", CraftStore.hasStorageAccess(context)));
        items.put(permissionItem("notifications", NotificationManagerCompat.from(context).areNotificationsEnabled()));
        items.put(permissionItem("battery", ignoringBatteryOptimizations(context)));
        items.put(new JSONObject().put("id", "background").put("granted", false).put("state", "settings"));
        items.put(permissionItem("exactAlarm", canScheduleExactAlarms(context)));
        items.put(permissionItem("microphone", granted(context, Manifest.permission.RECORD_AUDIO)));
        items.put(permissionItem("calendar", granted(context, Manifest.permission.READ_CALENDAR)
                && granted(context, Manifest.permission.WRITE_CALENDAR)));
        items.put(permissionItem("contacts", granted(context, Manifest.permission.READ_CONTACTS)));
        items.put(permissionItem("location", granted(context, Manifest.permission.ACCESS_FINE_LOCATION)
                || granted(context, Manifest.permission.ACCESS_COARSE_LOCATION)));
        return items.toString();
    }

    private static String openPermission(SystemAppBridge bridge, String id) {
        Context context = bridge.context();
        MainActivity activity = context instanceof MainActivity ? (MainActivity) context : null;
        Runnable action = () -> {
            try {
                openPermissionOnUi(context, activity, id);
            } catch (Exception e) {
                Log.w("CraftChat", "Could not open permission setting: " + id, e);
                try {
                    openAppDetails(context, activity);
                } catch (Exception ignored) {
                    // Nothing else can open a system page.
                }
            }
        };
        if (activity != null) activity.runOnUiThread(action);
        else action.run();
        return "";
    }

    private static void openPermissionOnUi(Context context, MainActivity activity, String id) throws Exception {
        String pkg = context.getPackageName();
        switch (id) {
            case "storage":
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    Intent manage = new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:" + pkg));
                    if (!launch(context, activity, manage)) {
                        launch(context, activity, new Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION));
                    }
                } else if (activity != null) {
                    ActivityCompat.requestPermissions(activity, new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE}, 4301);
                } else {
                    openAppDetails(context, activity);
                }
                return;
            case "notifications":
                if (Build.VERSION.SDK_INT >= 33 && !granted(context, Manifest.permission.POST_NOTIFICATIONS) && activity != null) {
                    ActivityCompat.requestPermissions(activity, new String[]{Manifest.permission.POST_NOTIFICATIONS}, 4302);
                    return;
                }
                Intent notifications = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                        .putExtra(Settings.EXTRA_APP_PACKAGE, pkg);
                if (!launch(context, activity, notifications)) openAppDetails(context, activity);
                return;
            case "battery":
                if (!ignoringBatteryOptimizations(context)) {
                    Intent request = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + pkg));
                    if (launch(context, activity, request)) return;
                    if (launch(context, activity, new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))) return;
                }
                openAppDetails(context, activity);
                return;
            case "background":
                openAppDetails(context, activity);
                return;
            case "exactAlarm":
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !canScheduleExactAlarms(context)) {
                    Intent exact = new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.parse("package:" + pkg));
                    if (launch(context, activity, exact)) return;
                }
                openAppDetails(context, activity);
                return;
            case "microphone":
                requestRuntimeOrAppDetails(context, activity, new String[]{Manifest.permission.RECORD_AUDIO}, 4303);
                return;
            case "calendar":
                requestRuntimeOrAppDetails(context, activity, new String[]{Manifest.permission.READ_CALENDAR, Manifest.permission.WRITE_CALENDAR}, 4304);
                return;
            case "contacts":
                requestRuntimeOrAppDetails(context, activity, new String[]{Manifest.permission.READ_CONTACTS}, 4305);
                return;
            case "location":
                requestRuntimeOrAppDetails(context, activity, new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}, 4306);
                return;
            default:
                openAppDetails(context, activity);
        }
    }

    private static void requestRuntimeOrAppDetails(Context context, MainActivity activity, String[] permissions, int requestCode) throws Exception {
        if (activity == null) {
            openAppDetails(context, activity);
            return;
        }
        boolean alreadyGranted = true;
        for (String permission : permissions) alreadyGranted &= granted(context, permission);
        if (alreadyGranted) {
            openAppDetails(context, activity);
            return;
        }
        ActivityCompat.requestPermissions(activity, permissions, requestCode);
    }

    private static boolean launch(Context context, MainActivity activity, Intent intent) {
        try {
            if (activity != null) activity.startActivity(intent);
            else {
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(intent);
            }
            return true;
        } catch (ActivityNotFoundException | SecurityException e) {
            return false;
        }
    }

    private static void openAppDetails(Context context, MainActivity activity) throws Exception {
        Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + context.getPackageName()));
        if (!launch(context, activity, intent)) throw new ActivityNotFoundException("App details are unavailable");
    }

    private static final int USAGE_CONNECT_TIMEOUT_MS = 10_000;
    private static final int USAGE_READ_TIMEOUT_MS = 15_000;

    private static final class UsageHttpException extends IOException {
        final int status;

        UsageHttpException(int status, String message) {
            super(message);
            this.status = status;
        }
    }

    /** Starts a manifest-gated native usage request; the result returns as a craft:usage-result event. */
    private static String usage(SystemAppBridge bridge, JSONObject input) throws Exception {
        String requestId = input.optString("requestId", "");
        if (requestId.isEmpty() || requestId.length() > 80) {
            throw new IllegalArgumentException("Missing usage request id");
        }
        String provider = input.optString("provider", "");
        String url = ModelProviders.usageUrl(provider);
        if (url == null) throw new IllegalArgumentException("This provider does not report usage limits");
        JSONObject keys = bridge.store().getAgentConfig().optJSONObject("apiKeys");
        String apiKey = keys == null ? "" : keys.optString(provider, "");
        if (apiKey.isEmpty()) {
            bridge.notifyPage(usageEvent(usageError(requestId, "Add an API key to see usage limits", 0)));
            return "";
        }
        new Thread(() -> bridge.notifyPage(usageRequestScript(requestId, url, apiKey)), "craft-usage").start();
        return "";
    }

    private static String usageRequestScript(String requestId, String url, String apiKey) {
        JSONObject result;
        try {
            JSONObject payload = requestUsage(url, apiKey);
            result = new JSONObject().put("requestId", requestId).put("ok", true).put("payload", payload);
        } catch (UsageHttpException e) {
            result = usageError(requestId, e.getMessage(), e.status);
        } catch (SocketTimeoutException e) {
            result = usageError(requestId, "Usage request timed out", 0);
        } catch (Exception e) {
            String detail = e.getMessage();
            String message = "Usage request failed"
                    + (detail == null || detail.trim().isEmpty() ? "" : ": " + detail.trim());
            result = usageError(requestId, message, 0);
        }
        return usageEvent(result);
    }

    private static JSONObject usageError(String requestId, String message, int status) {
        JSONObject result = new JSONObject();
        try {
            result.put("requestId", requestId);
            result.put("ok", false);
            result.put("message", message);
            if (status > 0) result.put("status", status);
        } catch (JSONException ignored) {
            // String and integer fields cannot fail to encode.
        }
        return result;
    }

    private static String usageEvent(JSONObject result) {
        return "window.dispatchEvent(new CustomEvent('craft:usage-result',{detail:" + result + "}))";
    }

    private static JSONObject requestUsage(String url, String apiKey) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        try {
            connection.setRequestMethod("GET");
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(USAGE_CONNECT_TIMEOUT_MS);
            connection.setReadTimeout(USAGE_READ_TIMEOUT_MS);
            connection.setRequestProperty("Accept", "application/json");
            connection.setRequestProperty("Authorization", "Bearer " + apiKey);
            connection.setRequestProperty("User-Agent", ModelProviders.USER_AGENT);
            int status = connection.getResponseCode();
            boolean success = status >= 200 && status < 300;
            String body = readResponse(success ? connection.getInputStream() : connection.getErrorStream());
            if (!success) throw new UsageHttpException(status, usageErrorMessage(body, status));
            if (body.isEmpty()) throw new IOException("Usage response was empty");
            try {
                return new JSONObject(body);
            } catch (JSONException e) {
                throw new IOException("Usage response was not JSON", e);
            }
        } finally {
            connection.disconnect();
        }
    }

    private static String usageErrorMessage(String body, int status) {
        if (body != null && !body.trim().isEmpty()) {
            try {
                JSONObject parsed = new JSONObject(body);
                JSONObject error = parsed.optJSONObject("error");
                String message = error == null ? "" : error.optString("message", "");
                if (message.trim().isEmpty()) message = parsed.optString("message", "");
                if (!message.trim().isEmpty()) return message.trim();
            } catch (JSONException ignored) {
                // Use the status line when the provider body is not JSON.
            }
        }
        return "Usage request failed (" + status + ")";
    }

    private static String readResponse(InputStream input) throws IOException {
        if (input == null) return "";
        StringBuilder out = new StringBuilder();
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(input, StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) out.append(line).append('\n');
        }
        return out.toString().trim();
    }

    private static String data(CraftStore store) throws Exception {
        JSONObject out = new JSONObject();
        JSONObject config = store.getAgentConfig();
        JSONObject routes = config.optJSONObject("routes");
        JSONObject keys = config.optJSONObject("apiKeys");
        out.put("routes", routes == null ? new JSONObject() : routes);
        out.put("apiKeys", keys == null ? new JSONObject() : keys);
        out.put("compactionPercent", config.optDouble("compactionPercent", 50.0));
        out.put("subagentConcurrency", ModelProviders.subagentConcurrency(config));
        out.put("wallpaper", WallpaperStore.read(store));
        return out.toString();
    }

    private static String agents() throws Exception {
        JSONArray hostAgents = new JSONArray();
        try {
            JSONObject host = new JSONObject(AgentDefinitionsState.getSnapshot());
            JSONArray stored = host.optJSONArray("agents");
            if (stored != null) hostAgents = stored;
        } catch (JSONException ignored) {
            // An unpublished or malformed host snapshot is reported as missing, never invented.
        }
        JSONArray agents = new JSONArray();
        for (int i = 0; i < hostAgents.length(); i++) {
            JSONObject agent = hostAgents.optJSONObject(i);
            if (agent == null) continue;
            String purpose = agent.optString("purpose", "");
            if ("tasks".equals(purpose)) continue;
            if ("subagent".equals(purpose)) {
                JSONObject copy = new JSONObject(agent.toString());
                JSONArray variants = copy.optJSONArray("variants");
                variants = variants == null ? new JSONArray() : new JSONArray(variants.toString());
                variants.put(ScheduledAgentDefinitions.scheduledSubagentVariant());
                copy.put("variants", variants);
                agent = copy;
            }
            agents.put(agent);
        }
        agents.put(ScheduledAgentDefinitions.tasksAgent());
        return new JSONObject().put("agents", agents).toString();
    }

    private static String saveConfig(SystemAppBridge bridge, JSONObject input) throws Exception {
        // State storage normalizes routes against the allowlist and encrypts each provider key;
        // payloads can never carry endpoints, wire model ids or context windows.
        bridge.store().setAgentConfig(input);
        JSONObject updated = bridge.store().getAgentConfig();
        bridge.emit("settings:config", updated.toString());
        return "";
    }

    private static String setWallpaper(SystemAppBridge bridge, String payload) throws Exception {
        Object parsed;
        try {
            parsed = WallpaperStore.parseJson(payload);
        } catch (JSONException e) {
            throw new IllegalArgumentException("Invalid wallpaper payload");
        }
        String encoded;
        try {
            encoded = WallpaperStore.saveBuiltIn(bridge.store(), parsed);
        } catch (IllegalArgumentException e) {
            throw new IllegalArgumentException("Invalid wallpaper");
        }
        bridge.emit("settings:wallpaper", encoded);
        return "";
    }

    private static String openApiKeyPage(SystemAppBridge bridge, String payload) {
        String provider = ModelProviders.DEFAULT_PROVIDER;
        if (!payload.isEmpty()) {
            try {
                provider = new JSONObject(payload).optString("provider", provider);
            } catch (JSONException ignored) {
                // A malformed payload opens the default provider's page.
            }
        }
        Context context = bridge.context();
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(ModelProviders.apiKeyUrl(provider)));
        if (!(context instanceof MainActivity)) intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            context.startActivity(intent);
        } catch (ActivityNotFoundException e) {
            throw new IllegalStateException("No browser is available");
        }
        return "";
    }

    private static String pickWallpaper(SystemAppBridge bridge) {
        if (!(bridge.context() instanceof MainActivity)) {
            Log.w("CraftChat", "Wallpaper pick failed: Photo picker is unavailable");
            throw new IllegalStateException("Photo picker is unavailable");
        }
        ((MainActivity) bridge.context()).requestWallpaperPick();
        return "";
    }
}
