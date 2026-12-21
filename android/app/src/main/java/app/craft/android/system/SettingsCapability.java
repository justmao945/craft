package app.craft.android.system;

import app.craft.android.MainActivity;
import app.craft.android.core.ModelProviders;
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

/** Settings host capability, dispatched only for the Settings system App. */
final class SettingsCapability {
    private SettingsCapability() {
    }

    static String invoke(SystemAppBridge bridge, String action, String payload) throws Exception {
        if ("settings:data".equals(action)) return data(bridge.store());
        if ("settings:saveConfig".equals(action)) return saveConfig(bridge, new JSONObject(payload));
        if ("settings:setWallpaper".equals(action)) return setWallpaper(bridge, payload);
        if ("settings:pickWallpaper".equals(action)) return pickWallpaper(bridge);
        if ("settings:openApiKeyPage".equals(action)) return openApiKeyPage(bridge, payload);
        if ("settings:permissions".equals(action)) return permissions(bridge.context());
        if ("settings:openPermission".equals(action)) return openPermission(bridge, new JSONObject(payload).optString("id", ""));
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

    private static String data(CraftStore store) throws Exception {
        JSONObject out = new JSONObject();
        JSONObject config = store.getAgentConfig();
        out.put("provider", config.optString("provider", ModelProviders.DEFAULT_PROVIDER));
        JSONObject keys = config.optJSONObject("apiKeys");
        out.put("apiKeys", keys == null ? new JSONObject() : keys);
        out.put("reasoningEffort", config.optString("reasoningEffort", "high"));
        out.put("compactionPercent", config.optDouble("compactionPercent", 50.0));
        out.put("wallpaper", WallpaperStore.read(store));
        return out.toString();
    }

    private static String saveConfig(SystemAppBridge bridge, JSONObject input) throws Exception {
        JSONObject current = bridge.store().getAgentConfig();
        String provider = ModelProviders.normalize(input.optString("provider", current.optString("provider", ModelProviders.DEFAULT_PROVIDER)));
        JSONObject apiKeys = input.optJSONObject("apiKeys");
        if (apiKeys == null) {
            apiKeys = new JSONObject();
            if (input.has("apiKey")) apiKeys.put(provider, input.optString("apiKey", ""));
        }
        String effort = input.optString("reasoningEffort", current.optString("reasoningEffort", "high"));
        double compaction = input.optDouble("compactionPercent", current.optDouble("compactionPercent", 50.0));
        bridge.store().setAgentConfig(provider, apiKeys, effort, compaction);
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
