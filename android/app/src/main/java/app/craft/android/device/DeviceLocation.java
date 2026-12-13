package app.craft.android.device;

import android.content.Context;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;

/** One current-position request: a fresh fix within the timeout, else the last known one. */
final class DeviceLocation implements LocationListener {

    interface Callback {
        void onLocation(Location location, boolean stale);

        void onError(String message, String code);
    }

    /** A last known fix older than this is not good enough on its own. */
    private static final long FRESH_FIX_MS = 60_000;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final LocationManager manager;
    private final String provider;
    private final Callback callback;
    private final Runnable timeout = this::finish;
    private Location fix;
    private boolean done;

    private DeviceLocation(LocationManager manager, String provider, Callback callback) {
        this.manager = manager;
        this.provider = provider;
        this.callback = callback;
    }

    /** Starts listening; the callback always arrives after this call returns, on the main thread. */
    static DeviceLocation start(Context context, boolean fine, int timeoutMs, Callback callback) {
        LocationManager manager = (LocationManager) context.getSystemService(Context.LOCATION_SERVICE);
        if (manager == null) {
            handler().post(() -> callback.onError("Location is not available on this device", "UNAVAILABLE"));
            return null;
        }
        Context appContext = context.getApplicationContext();
        Location known = lastKnown(manager);
        if (known != null && System.currentTimeMillis() - known.getTime() < FRESH_FIX_MS) {
            handler().post(() -> callback.onLocation(known, false));
            return null;
        }
        String provider = providerFor(manager, fine);
        if (provider == null) {
            handler().post(() -> {
                if (known != null) callback.onLocation(known, true);
                else callback.onError("No location provider is enabled", "UNAVAILABLE");
            });
            return null;
        }
        DeviceLocation request = new DeviceLocation(manager, provider, callback);
        new Handler(Looper.getMainLooper()).post(() -> request.listen(appContext, timeoutMs));
        return request;
    }

    private void listen(Context context, int timeoutMs) {
        try {
            manager.requestLocationUpdates(provider, 0, 0, this, Looper.getMainLooper());
        } catch (SecurityException e) {
            callback.onError("Location permission is required", "PERMISSION_DENIED");
            return;
        }
        handler.postDelayed(timeout, Math.max(1000, Math.min(30_000, timeoutMs)));
    }

    @Override
    public void onLocationChanged(Location location) {
        if (done) return;
        fix = location;
        finish();
    }

    @Override
    public void onStatusChanged(String provider, int status, Bundle extras) {
    }

    @Override
    public void onProviderEnabled(String provider) {
    }

    @Override
    public void onProviderDisabled(String provider) {
    }

    /** Ends the request once: a fresh fix, else the last known one, else an error. */
    synchronized void finish() {
        if (done) return;
        done = true;
        handler.removeCallbacks(timeout);
        try {
            manager.removeUpdates(this);
        } catch (SecurityException ignored) {
            // The permission went away with the request; nothing is left to stop.
        }
        if (fix != null) {
            callback.onLocation(fix, false);
            return;
        }
        Location known = lastKnown(manager);
        if (known != null) callback.onLocation(known, true);
        else callback.onError("Location unavailable: no provider answered in time", "UNAVAILABLE");
    }

    /** Stops listening without calling back: a newer request replaced this one. */
    synchronized void cancel() {
        if (done) return;
        done = true;
        handler.removeCallbacks(timeout);
        try {
            manager.removeUpdates(this);
        } catch (SecurityException ignored) {
        }
    }

    private static Handler handler() {
        return new Handler(Looper.getMainLooper());
    }

    /** The newest last-known position among the enabled providers, permission permitting. */
    private static Location lastKnown(LocationManager manager) {
        Location best = null;
        try {
            for (String provider : manager.getProviders(true)) {
                Location candidate = manager.getLastKnownLocation(provider);
                if (candidate != null && (best == null || candidate.getTime() > best.getTime())) best = candidate;
            }
        } catch (SecurityException ignored) {
            // Without permission there is nothing to read.
        }
        return best;
    }

    private static String providerFor(LocationManager manager, boolean fine) {
        String preferred = fine ? LocationManager.GPS_PROVIDER : LocationManager.NETWORK_PROVIDER;
        String fallback = fine ? LocationManager.NETWORK_PROVIDER : LocationManager.GPS_PROVIDER;
        try {
            if (manager.isProviderEnabled(preferred)) return preferred;
            if (manager.isProviderEnabled(fallback)) return fallback;
        } catch (RuntimeException ignored) {
            // A provider list failure means no provider this time.
        }
        return null;
    }
}
