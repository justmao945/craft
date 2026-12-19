package app.craft.android.system;

import app.craft.android.store.CraftStore;

import android.content.ContentResolver;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Matrix;
import android.media.ExifInterface;
import android.net.Uri;
import android.webkit.WebResourceResponse;

import org.json.JSONException;
import org.json.JSONObject;
import org.json.JSONTokener;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.HashMap;
import java.util.Map;

/** Persists the chat wallpaper setting and the one app-private image backing the image source. */
public final class WallpaperStore {
    public static final String SETTING_KEY = "chatWallpaper.v1";
    public static final String IMAGE_URL = "https://craft.local/__wallpaper__";
    private static final String[] BUILT_INS = {
            "default", "mist", "sunset", "forest", "aurora", "drift"
    };
    private static final String IMAGE_FILE = "wallpaper.jpg";
    private static final String TEMP_FILE = "wallpaper.jpg.tmp";
    private static final int MAX_EDGE = 2560;
    private static final int JPEG_QUALITY = 88;

    private WallpaperStore() {
    }

    public static boolean isBuiltIn(String value) {
        if (value == null) return false;
        for (String builtIn : BUILT_INS) {
            if (builtIn.equals(value)) return true;
        }
        return false;
    }

    public static boolean isWallpaperUrl(String url) {
        return IMAGE_URL.equals(url);
    }

    /** Parses one complete JSON value; rejects trailing content. */
    public static Object parseJson(String raw) throws JSONException {
        if (raw == null) throw new JSONException("Expected JSON");
        JSONTokener tokener = new JSONTokener(raw);
        Object value = tokener.nextValue();
        if (tokener.nextClean() != 0) throw new JSONException("Unexpected trailing content");
        return value;
    }

    /** Raw JSON value for settings:data, falling back to the default built-in. */
    public static Object read(CraftStore store) {
        try {
            String stored = store.getAppSetting(SETTING_KEY);
            if (stored == null) return "default";
            Object value = parseJson(stored);
            if (value instanceof String && isBuiltIn((String) value)) return value;
            if (isImageValue(value)) return imageValue();
        } catch (Exception ignored) {
            // Missing or corrupt settings fall back to the default wallpaper.
        }
        return "default";
    }

    /** Stores a built-in wallpaper and returns its raw JSON value. */
    public static String saveBuiltIn(CraftStore store, Object parsed) throws IOException {
        if (!(parsed instanceof String) || !isBuiltIn((String) parsed)) {
            throw new IllegalArgumentException("Invalid wallpaper");
        }
        String raw = JSONObject.quote((String) parsed);
        store.setAppSetting(SETTING_KEY, raw);
        return raw;
    }

    public static String imageJson() {
        return imageValue().toString();
    }

    private static JSONObject imageValue() {
        try {
            return new JSONObject().put("source", "image").put("uri", IMAGE_URL);
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }

    private static boolean isImageValue(Object value) {
        if (!(value instanceof JSONObject)) return false;
        JSONObject object = (JSONObject) value;
        return object.length() == 2
                && "image".equals(object.opt("source"))
                && IMAGE_URL.equals(object.opt("uri"));
    }

    /** Serves the exact wallpaper URL from the private JPEG, or null when missing/not that URL. */
    public static WebResourceResponse intercept(Context context, String url) {
        if (!isWallpaperUrl(url)) return null;
        File file = new File(context.getFilesDir(), IMAGE_FILE);
        if (!file.isFile()) return null;
        try {
            InputStream input = new FileInputStream(file);
            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-store");
            return new WebResourceResponse("image/jpeg", null, 200, "OK", headers, input);
        } catch (IOException e) {
            return null;
        }
    }

    /** Decodes a picked image into the single app-private JPEG, replacing the previous one. */
    public static void saveSelectedImage(Context context, Uri uri) throws IOException {
        if (uri == null) throw new IOException("No image selected");
        ContentResolver resolver = context.getContentResolver();
        int orientation = readOrientation(resolver, uri);
        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        try (InputStream input = open(resolver, uri)) {
            BitmapFactory.decodeStream(input, null, bounds);
        }
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) {
            throw new IOException("Selected file is not an image");
        }
        BitmapFactory.Options options = new BitmapFactory.Options();
        options.inSampleSize = sampleSize(bounds.outWidth, bounds.outHeight);
        Bitmap decoded;
        try (InputStream input = open(resolver, uri)) {
            decoded = BitmapFactory.decodeStream(input, null, options);
        }
        if (decoded == null) throw new IOException("Could not decode selected image");
        Bitmap transformed = null;
        try {
            transformed = orientAndScale(decoded, orientation);
            writeJpeg(context, transformed);
        } finally {
            if (transformed != null && transformed != decoded) transformed.recycle();
            decoded.recycle();
        }
    }

    private static InputStream open(ContentResolver resolver, Uri uri) throws IOException {
        InputStream input = resolver.openInputStream(uri);
        if (input == null) throw new IOException("Could not open selected image");
        return input;
    }

    private static int readOrientation(ContentResolver resolver, Uri uri) {
        try (InputStream input = open(resolver, uri)) {
            return new ExifInterface(input).getAttributeInt(
                    ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL);
        } catch (Exception e) {
            return ExifInterface.ORIENTATION_NORMAL;
        }
    }

    private static int sampleSize(int width, int height) {
        int longest = Math.max(width, height);
        int sample = 1;
        while (longest / (sample * 2) >= MAX_EDGE) sample *= 2;
        return sample;
    }

    private static Bitmap orientAndScale(Bitmap source, int orientation) {
        int width = source.getWidth();
        int height = source.getHeight();
        Matrix matrix = new Matrix();
        switch (orientation) {
            case ExifInterface.ORIENTATION_FLIP_HORIZONTAL:
                matrix.setScale(-1, 1);
                break;
            case ExifInterface.ORIENTATION_ROTATE_180:
                matrix.setRotate(180);
                break;
            case ExifInterface.ORIENTATION_FLIP_VERTICAL:
                matrix.setRotate(180);
                matrix.postScale(-1, 1);
                break;
            case ExifInterface.ORIENTATION_TRANSPOSE:
                matrix.setRotate(90);
                matrix.postScale(-1, 1);
                break;
            case ExifInterface.ORIENTATION_ROTATE_90:
                matrix.setRotate(90);
                break;
            case ExifInterface.ORIENTATION_TRANSVERSE:
                matrix.setRotate(-90);
                matrix.postScale(-1, 1);
                break;
            case ExifInterface.ORIENTATION_ROTATE_270:
                matrix.setRotate(-90);
                break;
            default:
                break;
        }
        int longest = Math.max(width, height);
        if (longest > MAX_EDGE) {
            float scale = MAX_EDGE / (float) longest;
            matrix.postScale(scale, scale);
        }
        Bitmap result = matrix.isIdentity() ? source
                : Bitmap.createBitmap(source, 0, 0, width, height, matrix, true);
        int resultLongest = Math.max(result.getWidth(), result.getHeight());
        if (resultLongest > MAX_EDGE) {
            float fix = MAX_EDGE / (float) resultLongest;
            int scaledWidth = Math.max(1, (int) Math.floor(result.getWidth() * fix));
            int scaledHeight = Math.max(1, (int) Math.floor(result.getHeight() * fix));
            Bitmap scaled = Bitmap.createScaledBitmap(result, scaledWidth, scaledHeight, true);
            if (scaled != result) {
                if (result != source) result.recycle();
                result = scaled;
            }
        }
        return result;
    }

    private static void writeJpeg(Context context, Bitmap bitmap) throws IOException {
        File dir = context.getFilesDir();
        File target = new File(dir, IMAGE_FILE);
        File temp = new File(dir, TEMP_FILE);
        if (temp.exists() && !temp.delete()) {
            throw new IOException("Could not replace temporary wallpaper");
        }
        try {
            try (FileOutputStream output = new FileOutputStream(temp)) {
                if (!bitmap.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, output)) {
                    throw new IOException("Could not encode wallpaper");
                }
                output.flush();
            }
            try {
                Files.move(temp.toPath(), target.toPath(),
                        StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
            } catch (IOException atomicError) {
                Files.move(temp.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING);
            }
        } finally {
            if (temp.exists()) temp.delete();
        }
    }
}
