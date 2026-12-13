package app.craft.android.device;

import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.net.ConnectivityManager;
import android.net.NetworkCapabilities;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Environment;
import android.os.PowerManager;
import android.os.StatFs;
import android.media.AudioManager;
import android.app.KeyguardManager;

import com.getcapacitor.JSObject;

import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.Locale;

/** A permission-free snapshot of the phone: power, network, storage, time, model, screen, audio. */
final class DeviceStatus {

    private DeviceStatus() {
    }

    static JSObject read(Context context) {
        JSObject out = new JSObject();

        BatteryManager battery = (BatteryManager) context.getSystemService(Context.BATTERY_SERVICE);
        Intent power = context.registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
        if (battery != null) {
            out.put("batteryPercent", battery.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY));
            out.put("charging", battery.isCharging());
        }
        if (power != null) {
            int plugged = power.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0);
            out.put("powerSource", plugged == BatteryManager.BATTERY_PLUGGED_AC ? "ac"
                    : plugged == BatteryManager.BATTERY_PLUGGED_USB ? "usb"
                    : plugged == BatteryManager.BATTERY_PLUGGED_WIRELESS ? "wireless" : "battery");
        }

        ConnectivityManager connectivity = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
        NetworkCapabilities capabilities = connectivity == null ? null
                : connectivity.getNetworkCapabilities(connectivity.getActiveNetwork());
        out.put("network", capabilities == null ? "offline"
                : capabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ? "wifi"
                : capabilities.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) ? "cellular"
                : capabilities.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) ? "ethernet"
                : capabilities.hasTransport(NetworkCapabilities.TRANSPORT_VPN) ? "vpn" : "other");
        out.put("networkValidated", capabilities != null
                && capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED));
        out.put("metered", connectivity != null && connectivity.isActiveNetworkMetered());

        try {
            StatFs storage = new StatFs(Environment.getDataDirectory().getAbsolutePath());
            out.put("storageFreeBytes", storage.getAvailableBytes());
            out.put("storageTotalBytes", storage.getTotalBytes());
        } catch (RuntimeException ignored) {
            // A storage stat failure must not hide the rest of the status.
        }

        ZonedDateTime now = ZonedDateTime.now();
        out.put("time", now.toOffsetDateTime().toString());
        out.put("timeZone", ZoneId.systemDefault().getId());
        out.put("locale", Locale.getDefault().toLanguageTag());

        out.put("manufacturer", Build.MANUFACTURER);
        out.put("model", Build.MODEL);
        out.put("android", Build.VERSION.RELEASE);
        out.put("sdk", Build.VERSION.SDK_INT);

        PowerManager powerManager = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
        KeyguardManager keyguard = (KeyguardManager) context.getSystemService(Context.KEYGUARD_SERVICE);
        out.put("screenOn", powerManager != null && powerManager.isInteractive());
        out.put("locked", keyguard != null && keyguard.isKeyguardLocked());

        AudioManager audio = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
        if (audio != null) {
            int max = audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
            out.put("volumePercent", max == 0 ? 0 : Math.round(audio.getStreamVolume(AudioManager.STREAM_MUSIC) * 100f / max));
            int ringer = audio.getRingerMode();
            out.put("ringerMode", ringer == AudioManager.RINGER_MODE_SILENT ? "silent"
                    : ringer == AudioManager.RINGER_MODE_VIBRATE ? "vibrate" : "normal");
        }
        return out;
    }
}
