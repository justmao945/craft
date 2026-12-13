package app.craft.android.device;

import android.content.Context;
import android.database.Cursor;
import android.provider.ContactsContract;
import android.text.TextUtils;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;

import java.util.LinkedHashMap;
import java.util.Map;

/** Phone contacts whose display name or number matches a query. */
final class DeviceContacts {

    private DeviceContacts() {
    }

    static JSArray find(Context context, String queryText, int limit) {
        String query = queryText == null ? "" : queryText.trim();
        String[] columns = {
                ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
                ContactsContract.CommonDataKinds.Phone.NUMBER,
        };
        String selection = null;
        String[] arguments = null;
        if (!query.isEmpty()) {
            selection = ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME + " LIKE ? OR "
                    + ContactsContract.CommonDataKinds.Phone.NUMBER + " LIKE ?";
            arguments = new String[]{"%" + query + "%", "%" + query + "%"};
        }
        Map<String, JSObject> contacts = new LinkedHashMap<>();
        try (Cursor cursor = context.getContentResolver().query(
                ContactsContract.CommonDataKinds.Phone.CONTENT_URI, columns, selection, arguments,
                ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME + " ASC")) {
            while (cursor != null && cursor.moveToNext() && contacts.size() < limit) {
                String name = cursor.getString(0);
                String number = cursor.getString(1);
                if (TextUtils.isEmpty(name) || TextUtils.isEmpty(number)) continue;
                String key = name + "\u0000" + number;
                if (contacts.containsKey(key)) continue;
                JSObject contact = new JSObject();
                contact.put("name", name);
                contact.put("number", number);
                contacts.put(key, contact);
            }
        }
        JSArray list = new JSArray();
        for (JSObject contact : contacts.values()) list.put(contact);
        return list;
    }
}
