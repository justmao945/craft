package app.craft.android.device;

import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.format.DateTimeParseException;

/** ISO 8601 conversions shared by the device plugin's calendar and location paths. */
final class DeviceTime {

    private DeviceTime() {
    }

    static String iso(long millis) {
        return Instant.ofEpochMilli(millis).toString();
    }

    /** A full ISO 8601 date-time in any offset; an all-day date may also be a bare yyyy-MM-dd (UTC midnight). */
    static long parse(String value, boolean allDay) {
        String text = value.trim();
        if (allDay && text.length() == 10) {
            return LocalDate.parse(text).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli();
        }
        try {
            return Instant.parse(text).toEpochMilli();
        } catch (DateTimeParseException e) {
            return OffsetDateTime.parse(text).toInstant().toEpochMilli();
        }
    }
}
