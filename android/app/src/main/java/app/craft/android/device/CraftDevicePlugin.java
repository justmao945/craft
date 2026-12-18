package app.craft.android.device;

import android.Manifest;
import android.content.pm.PackageManager;
import android.location.Location;

import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.time.format.DateTimeParseException;

/**
 * The phone outside the app, for the assistant's `device` tool: status (battery, network, storage,
 * time, device, screen, volume), the system calendar (read and write), the current location and a
 * contact lookup. Calendar, location and contacts ask for their Android permission on first use; a
 * denial comes back with the PERMISSION_DENIED code so the page can report it. Nothing here is
 * cached or uploaded: every call reads the system providers and returns what they report.
 */
@CapacitorPlugin(name = "CraftDevice")
public class CraftDevicePlugin extends Plugin {

    private static final String DENIED = "PERMISSION_DENIED";

    /** One runtime permission dialog at a time; the call resolves when the user answers. */
    private PluginCall pendingPermission;
    private String pendingPermissionName;
    private ActivityResultLauncher<String[]> permissionLauncher;

    /** One location request at a time; the call resolves with a fix or the last known position. */
    private PluginCall pendingLocation;
    private DeviceLocation locationRequest;

    /** Registered before the activity starts: Android routes the dialog answer here directly. */
    @Override
    public void load() {
        reattach();
    }

    /** A surface recovery keeps this plugin but replaces the activity, so the launcher must be
     *  registered with the new activity's result registry (the old one is destroyed with it). */
    public void reattach() {
        permissionLauncher = getActivity().registerForActivityResult(
                new ActivityResultContracts.RequestMultiplePermissions(), result -> {
                    PluginCall call = pendingPermission;
                    String name = pendingPermissionName;
                    pendingPermission = null;
                    pendingPermissionName = null;
                    if (call == null) return;
                    boolean granted = false;
                    switch (name) {
                        case "calendar":
                            granted = granted(Manifest.permission.READ_CALENDAR) && granted(Manifest.permission.WRITE_CALENDAR);
                            break;
                        case "location":
                            granted = granted(Manifest.permission.ACCESS_FINE_LOCATION) || granted(Manifest.permission.ACCESS_COARSE_LOCATION);
                            break;
                        case "contacts":
                            granted = granted(Manifest.permission.READ_CONTACTS);
                            break;
                    }
                    call.resolve(new JSObject().put("granted", granted));
                });
    }

    // ---------------------------------------------------------------- permissions

    private boolean granted(String permission) {
        return ContextCompat.checkSelfPermission(getContext(), permission) == PackageManager.PERMISSION_GRANTED;
    }

    /** Fails the call with PERMISSION_DENIED when the permission is missing; true when usable. */
    private boolean require(String permission, String label, PluginCall call) {
        if (granted(permission)) return true;
        call.reject(label + " permission is required", DENIED);
        return false;
    }

    /** The system permission dialog; resolved with {granted}. Without an activity it cannot show. */
    @PluginMethod
    public void request(PluginCall call) {
        String name = call.getString("name", "");
        String[] permissions;
        switch (name) {
            case "calendar":
                permissions = new String[]{Manifest.permission.READ_CALENDAR, Manifest.permission.WRITE_CALENDAR};
                break;
            case "location":
                permissions = new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION};
                break;
            case "contacts":
                permissions = new String[]{Manifest.permission.READ_CONTACTS};
                break;
            default:
                call.reject("Unknown permission: " + name);
                return;
        }
        if (getActivity() == null || permissionLauncher == null) {
            call.resolve(new JSObject().put("granted", false).put("reason", "foreground"));
            return;
        }
        if (pendingPermission != null) {
            call.reject("A permission dialog is already open");
            return;
        }
        pendingPermission = call;
        pendingPermissionName = name;
        permissionLauncher.launch(permissions);
    }

    // ---------------------------------------------------------------- status

    @PluginMethod
    public void status(PluginCall call) {
        JSObject out = DeviceStatus.read(getContext());
        JSObject permissions = new JSObject();
        permissions.put("calendar", granted(Manifest.permission.READ_CALENDAR) && granted(Manifest.permission.WRITE_CALENDAR));
        permissions.put("location", granted(Manifest.permission.ACCESS_FINE_LOCATION) || granted(Manifest.permission.ACCESS_COARSE_LOCATION));
        permissions.put("contacts", granted(Manifest.permission.READ_CONTACTS));
        out.put("permissions", permissions);
        call.resolve(out);
    }

    // ---------------------------------------------------------------- calendar

    /** The calendars this device knows, writable or not. */
    @PluginMethod
    public void calendars(PluginCall call) {
        if (!require(Manifest.permission.READ_CALENDAR, "Calendar read", call)) return;
        try {
            call.resolve(new JSObject().put("calendars", DeviceCalendar.calendars(getContext())));
        } catch (Exception e) {
            rejectCalendar(call, e, "read calendars");
        }
    }

    /** Events and expanded recurrences in a time range, soonest first. */
    @PluginMethod
    public void events(PluginCall call) {
        if (!require(Manifest.permission.READ_CALENDAR, "Calendar read", call)) return;
        int limit = Math.max(1, Math.min(200, call.getInt("limit", 50)));
        try {
            call.resolve(DeviceCalendar.events(getContext(), call.getString("from"), call.getString("to"), limit));
        } catch (Exception e) {
            rejectCalendar(call, e, "read calendar events");
        }
    }

    /** Creates one event in a given calendar, or in the primary writable calendar. */
    @PluginMethod
    public void createEvent(PluginCall call) {
        if (!require(Manifest.permission.WRITE_CALENDAR, "Calendar write", call)) return;
        String title = call.getString("title");
        String start = call.getString("start");
        String end = call.getString("end");
        if (title == null || title.isEmpty() || start == null || start.isEmpty() || end == null || end.isEmpty()) {
            call.reject("title, start and end are required");
            return;
        }
        try {
            call.resolve(DeviceCalendar.createEvent(getContext(), title, start, end,
                    Boolean.TRUE.equals(call.getBoolean("allDay")),
                    call.getString("calendarId"), call.getString("location"), call.getString("description")));
        } catch (Exception e) {
            rejectCalendar(call, e, "create the event");
        }
    }

    /** Updates only the fields given, on one event id. */
    @PluginMethod
    public void updateEvent(PluginCall call) {
        if (!require(Manifest.permission.WRITE_CALENDAR, "Calendar write", call)) return;
        String eventId = call.getString("eventId");
        if (eventId == null || eventId.isEmpty()) {
            call.reject("eventId is required");
            return;
        }
        try {
            int updated = DeviceCalendar.updateEvent(getContext(), Long.parseLong(eventId),
                    call.getString("title"), call.getString("start"), call.getString("end"),
                    call.getBoolean("allDay"), call.getString("location"), call.getString("description"));
            call.resolve(new JSObject().put("updated", updated));
        } catch (NumberFormatException e) {
            call.reject("eventId must be a number");
        } catch (Exception e) {
            rejectCalendar(call, e, "update the event");
        }
    }

    /** Deletes one event by id; reports how many rows went. */
    @PluginMethod
    public void deleteEvent(PluginCall call) {
        if (!require(Manifest.permission.WRITE_CALENDAR, "Calendar write", call)) return;
        String eventId = call.getString("eventId");
        if (eventId == null || eventId.isEmpty()) {
            call.reject("eventId is required");
            return;
        }
        try {
            call.resolve(new JSObject().put("deleted", DeviceCalendar.deleteEvent(getContext(), Long.parseLong(eventId))));
        } catch (NumberFormatException e) {
            call.reject("eventId must be a number");
        } catch (Exception e) {
            rejectCalendar(call, e, "delete the event");
        }
    }

    private void rejectCalendar(PluginCall call, Exception error, String action) {
        if (error instanceof SecurityException) {
            call.reject("Calendar access is required", DENIED);
        } else if (error instanceof DateTimeParseException) {
            call.reject("start/end must be ISO 8601; all-day events take yyyy-MM-dd dates");
        } else if (error instanceof IllegalArgumentException || error instanceof IllegalStateException) {
            call.reject(error.getMessage());
        } else {
            call.reject("Could not " + action + ": " + error.getMessage());
        }
    }

    // ---------------------------------------------------------------- location

    /** The current position: a recent last-known fix, else one fresh fix within timeoutMs. */
    @PluginMethod
    public void location(PluginCall call) {
        boolean fine = granted(Manifest.permission.ACCESS_FINE_LOCATION);
        boolean coarse = granted(Manifest.permission.ACCESS_COARSE_LOCATION);
        if (!fine && !coarse) {
            call.reject("Location permission is required", DENIED);
            return;
        }
        if (locationRequest != null) {
            locationRequest.cancel();
            locationRequest = null;
        }
        if (pendingLocation != null) {
            pendingLocation.reject("Location request superseded", "UNAVAILABLE");
        }
        pendingLocation = call;
        int timeout = Math.max(1000, Math.min(30_000, call.getInt("timeoutMs", 6000)));
        locationRequest = DeviceLocation.start(getContext(), fine, timeout, new DeviceLocation.Callback() {
            @Override
            public void onLocation(Location location, boolean stale) {
                if (pendingLocation != call) return;
                pendingLocation = null;
                locationRequest = null;
                JSObject out = new JSObject();
                out.put("latitude", location.getLatitude());
                out.put("longitude", location.getLongitude());
                if (location.hasAccuracy()) out.put("accuracyMeters", location.getAccuracy());
                out.put("provider", location.getProvider());
                out.put("time", DeviceTime.iso(location.getTime()));
                out.put("stale", stale);
                call.resolve(out);
            }

            @Override
            public void onError(String message, String code) {
                if (pendingLocation != call) return;
                pendingLocation = null;
                locationRequest = null;
                call.reject(message, code);
            }
        });
    }

    @Override
    protected void handleOnDestroy() {
        if (locationRequest != null) locationRequest.cancel();
        locationRequest = null;
        if (pendingLocation != null) pendingLocation.reject("The app went away", "UNAVAILABLE");
        pendingLocation = null;
        super.handleOnDestroy();
    }

    // ---------------------------------------------------------------- contacts

    /** Contacts whose display name or phone number matches the query. */
    @PluginMethod
    public void contacts(PluginCall call) {
        if (!require(Manifest.permission.READ_CONTACTS, "Contacts read", call)) return;
        int limit = Math.max(1, Math.min(50, call.getInt("limit", 10)));
        try {
            call.resolve(new JSObject().put("contacts",
                    DeviceContacts.find(getContext(), call.getString("query", ""), limit)));
        } catch (SecurityException e) {
            call.reject("Contacts access is required", DENIED);
        } catch (Exception e) {
            call.reject("Could not read contacts: " + e.getMessage());
        }
    }
}
