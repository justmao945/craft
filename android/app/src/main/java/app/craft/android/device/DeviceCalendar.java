package app.craft.android.device;

import android.content.ContentUris;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.provider.CalendarContract.Calendars;
import android.provider.CalendarContract.Events;
import android.provider.CalendarContract.Instances;
import android.text.TextUtils;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;

import java.util.TimeZone;

/** The system calendar provider: list calendars, read instances, and write one event by id. */
final class DeviceCalendar {

    private DeviceCalendar() {
    }

    private static final String[] CALENDAR_COLUMNS = {
            Calendars._ID, Calendars.CALENDAR_DISPLAY_NAME, Calendars.ACCOUNT_NAME, Calendars.ACCOUNT_TYPE,
            Calendars.CALENDAR_ACCESS_LEVEL, Calendars.IS_PRIMARY, Calendars.CALENDAR_TIME_ZONE,
    };

    /** The calendars this device knows, writable or not. */
    static JSArray calendars(Context context) {
        JSArray list = new JSArray();
        try (Cursor cursor = context.getContentResolver().query(Calendars.CONTENT_URI, CALENDAR_COLUMNS,
                null, null, Calendars.IS_PRIMARY + " DESC, " + Calendars.CALENDAR_DISPLAY_NAME + " ASC")) {
            while (cursor != null && cursor.moveToNext()) {
                JSObject calendar = new JSObject();
                calendar.put("id", cursor.getString(0));
                calendar.put("name", cursor.getString(1));
                calendar.put("account", cursor.getString(2));
                calendar.put("accountType", cursor.getString(3));
                calendar.put("accessLevel", cursor.getInt(4));
                calendar.put("writable", cursor.getInt(4) >= Calendars.CAL_ACCESS_CONTRIBUTOR);
                calendar.put("primary", cursor.getInt(5) == 1);
                calendar.put("timeZone", cursor.getString(6));
                list.put(calendar);
            }
        }
        return list;
    }

    /** Events and expanded recurrences in a time range, soonest first. */
    static JSObject events(Context context, String fromText, String toText, int limit) {
        long from = fromText != null ? DeviceTime.parse(fromText, false) : System.currentTimeMillis() - 86_400_000L;
        long to = toText != null ? DeviceTime.parse(toText, false) : System.currentTimeMillis() + 30L * 86_400_000L;
        Uri.Builder builder = Instances.CONTENT_URI.buildUpon();
        ContentUris.appendId(builder, from);
        ContentUris.appendId(builder, to);
        String[] columns = {
                Instances.EVENT_ID, Instances.TITLE, Instances.BEGIN, Instances.END, Instances.ALL_DAY,
                Instances.CALENDAR_ID, Instances.EVENT_LOCATION, Instances.DESCRIPTION,
        };
        JSArray list = new JSArray();
        try (Cursor cursor = context.getContentResolver().query(builder.build(), columns, null, null,
                Instances.BEGIN + " ASC")) {
            while (cursor != null && cursor.moveToNext() && list.length() < limit) {
                JSObject event = new JSObject();
                event.put("id", cursor.getString(0));
                event.put("title", cursor.getString(1));
                event.put("start", DeviceTime.iso(cursor.getLong(2)));
                event.put("end", DeviceTime.iso(cursor.getLong(3)));
                event.put("allDay", cursor.getInt(4) == 1);
                event.put("calendarId", cursor.getString(5));
                event.put("location", cursor.getString(6));
                event.put("description", cursor.getString(7));
                list.put(event);
            }
        }
        return new JSObject().put("from", DeviceTime.iso(from)).put("to", DeviceTime.iso(to)).put("events", list);
    }

    /** Creates one event in a given calendar, or in the primary writable calendar. */
    static JSObject createEvent(Context context, String title, String startText, String endText, boolean allDay,
                                String calendarId, String location, String description) {
        long start = DeviceTime.parse(startText, allDay);
        long end = DeviceTime.parse(endText, allDay);
        if (end <= start) throw new IllegalArgumentException("end must be after start");
        if (TextUtils.isEmpty(calendarId)) calendarId = writableCalendarId(context);
        if (calendarId == null) throw new IllegalArgumentException("No writable calendar account is set up on this device");
        ContentValues values = new ContentValues();
        values.put(Events.CALENDAR_ID, calendarId);
        values.put(Events.TITLE, title);
        values.put(Events.DTSTART, start);
        values.put(Events.DTEND, end);
        values.put(Events.EVENT_TIMEZONE, allDay ? "UTC" : TimeZone.getDefault().getID());
        values.put(Events.ALL_DAY, allDay ? 1 : 0);
        if (location != null) values.put(Events.EVENT_LOCATION, location);
        if (description != null) values.put(Events.DESCRIPTION, description);
        Uri inserted = context.getContentResolver().insert(Events.CONTENT_URI, values);
        if (inserted == null) throw new IllegalStateException("The calendar provider refused the event");
        return new JSObject().put("eventId", inserted.getLastPathSegment()).put("calendarId", calendarId);
    }

    /** Updates only the fields given, on one event id; returns the rows changed. */
    static int updateEvent(Context context, long eventId, String title, String startText, String endText,
                           Boolean allDay, String location, String description) {
        boolean wholeDay = Boolean.TRUE.equals(allDay);
        ContentValues values = new ContentValues();
        if (title != null) values.put(Events.TITLE, title);
        if (startText != null) values.put(Events.DTSTART, DeviceTime.parse(startText, wholeDay));
        if (endText != null) values.put(Events.DTEND, DeviceTime.parse(endText, wholeDay));
        if (location != null) values.put(Events.EVENT_LOCATION, location);
        if (description != null) values.put(Events.DESCRIPTION, description);
        if (allDay != null) values.put(Events.ALL_DAY, wholeDay ? 1 : 0);
        if (values.size() == 0) throw new IllegalArgumentException("Nothing to update");
        return context.getContentResolver().update(ContentUris.withAppendedId(Events.CONTENT_URI, eventId), values, null, null);
    }

    /** Deletes one event by id; reports how many rows went. */
    static int deleteEvent(Context context, long eventId) {
        return context.getContentResolver().delete(ContentUris.withAppendedId(Events.CONTENT_URI, eventId), null, null);
    }

    /** The primary writable calendar, else the first contributor-or-better one. */
    private static String writableCalendarId(Context context) {
        String[] columns = {Calendars._ID, Calendars.CALENDAR_ACCESS_LEVEL, Calendars.IS_PRIMARY};
        try (Cursor cursor = context.getContentResolver().query(Calendars.CONTENT_URI, columns,
                Calendars.VISIBLE + "=1", null, Calendars.IS_PRIMARY + " DESC, " + Calendars._ID + " ASC")) {
            while (cursor != null && cursor.moveToNext()) {
                if (cursor.getInt(1) >= Calendars.CAL_ACCESS_CONTRIBUTOR) return cursor.getString(0);
            }
        }
        return null;
    }
}
