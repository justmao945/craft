package app.craft.android.system;

import android.content.Context;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

/** The system-App manifest every system App ships in its own apps/<id>/app.json. */
public final class SystemAppManifest {
    private SystemAppManifest() {
    }

    public static byte[] readAssetBytes(Context context, String assetPath) throws Exception {
        try (InputStream in = context.getAssets().open(assetPath);
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) >= 0) out.write(buf, 0, n);
            return out.toByteArray();
        }
    }

    public static String readAssetText(Context context, String assetPath) throws Exception {
        try (InputStream in = context.getAssets().open(assetPath);
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) >= 0) out.write(buf, 0, n);
            return out.toString(StandardCharsets.UTF_8.name());
        }
    }

    public static JSONArray all(Context context) throws Exception {
        JSONObject manifest = new JSONObject(readAssetText(context, "public/system-apps/manifest.json"));
        JSONArray apps = manifest.optJSONArray("apps");
        return apps == null ? new JSONArray() : apps;
    }

    public static JSONObject find(Context context, String appId) throws Exception {
        JSONArray apps = all(context);
        for (int i = 0; i < apps.length(); i++) {
            JSONObject app = apps.optJSONObject(i);
            if (app != null && appId.equals(app.optString("id"))) return app;
        }
        return null;
    }

    public static boolean isSystemApp(Context context, String appId) {
        try {
            JSONObject app = find(context, appId);
            return app != null && app.optBoolean("system", false);
        } catch (Exception e) {
            return false;
        }
    }

    /** The manifest's localized one-line description, or empty for an App without one. */
    public static String localizedDescription(Context context, String appId) {
        try {
            JSONObject app = find(context, appId);
            if (app == null) return "";
            Object description = app.opt("description");
            if (description instanceof String) return (String) description;
            if (!(description instanceof JSONObject)) return "";
            JSONObject localized = (JSONObject) description;
            String language = context.getResources().getConfiguration().getLocales()
                    .get(0).getLanguage().toLowerCase(Locale.ROOT);
            if (language.startsWith("zh")) return localized.optString("zh", localized.optString("en", ""));
            return localized.optString("en", localized.optString("zh", ""));
        } catch (Exception e) {
            return "";
        }
    }

    public static boolean allows(Context context, String appId, String capability) throws Exception {
        JSONObject app = find(context, appId);
        if (app == null) return false;
        JSONArray permissions = app.optJSONArray("permissions");
        if (permissions == null) return false;
        for (int i = 0; i < permissions.length(); i++) {
            if (capability.equals(permissions.optString(i))) return true;
        }
        return false;
    }
}
