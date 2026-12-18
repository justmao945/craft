package app.craft.android.preview;

import android.app.Activity;
import android.graphics.Bitmap;
import android.graphics.Rect;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.PixelCopy;
import android.view.View;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Last frames of recently shown Apps. A resumed or reopened App has no pixels until its page
 * commits a frame; its own previous frame in the meantime keeps the container from showing an
 * empty surface. Frames are copied from the real window while the App is at rest and fully
 * visible; a copy that fails leaves nothing behind.
 */
final class AppFrames {
    private static final int KEPT = 3;
    private static final String TAG = "CraftChat";

    private static final LinkedHashMap<String, Bitmap> FRAMES = new LinkedHashMap<String, Bitmap>(
            KEPT, 0.75f, true) {
        @Override
        protected boolean removeEldestEntry(Map.Entry<String, Bitmap> eldest) {
            return size() > KEPT;
        }
    };

    private AppFrames() {}

    static Bitmap get(String appId) {
        return appId == null ? null : FRAMES.get(appId);
    }

    /** A rotated or resized window no longer matches any kept frame. */
    static void clear() {
        FRAMES.clear();
    }

    /** Copies what `container` shows now; `done` runs on the UI thread whether or not a frame was kept. */
    static void capture(Activity activity, View container, String appId, Runnable done) {
        if (appId == null || container.getWidth() <= 0 || container.getHeight() <= 0) {
            if (done != null) done.run();
            return;
        }
        int[] location = new int[2];
        container.getLocationInWindow(location);
        Rect region = new Rect(location[0], location[1],
                location[0] + container.getWidth(), location[1] + container.getHeight());
        Bitmap frame = Bitmap.createBitmap(container.getWidth(), container.getHeight(),
                Bitmap.Config.ARGB_8888);
        PixelCopy.request(activity.getWindow(), region, frame, result -> {
            if (result == PixelCopy.SUCCESS) FRAMES.put(appId, frame.copy(Bitmap.Config.RGB_565, false));
            else Log.w(TAG, "App frame not kept: PixelCopy=" + result);
            frame.recycle();
            if (done != null) done.run();
        }, new Handler(Looper.getMainLooper()));
    }
}
