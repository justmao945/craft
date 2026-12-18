package app.craft.android.preview;

import android.app.Activity;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebView;

import java.util.function.Supplier;

/**
 * Places the App container on the transformed React host rectangle and carries the chat
 * WebView's native drag translation. Host geometry arrives from the JavaBridge thread, so every
 * update is applied on the main thread.
 */
final class PreviewLayout {
    private final Activity activity;
    private final WebView chatWebView;
    private final Supplier<View> pane;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Object lock = new Object();
    private float[] pending;
    private float[] bounds;
    private boolean boundsUpdateScheduled;
    /** App-only horizontal offset while a native drag is active; host CSS geometry stays separate. */
    private float nativeDragOffset;
    private boolean nativeDragActive;

    PreviewLayout(Activity activity, WebView chatWebView, Supplier<View> pane) {
        this.activity = activity;
        this.chatWebView = chatWebView;
        this.pane = pane;
    }

    void updateHost(float left, float top, float width, float height) {
        synchronized (lock) {
            pending = new float[]{left, top, width, height};
            if (boundsUpdateScheduled) return;
            boundsUpdateScheduled = true;
        }
        main.post(() -> {
            synchronized (lock) {
                bounds = pending;
                boundsUpdateScheduled = false;
            }
            layout();
        });
    }

    /** The kept rectangle no longer describes the host: the column moved without a transition.
     *  The container stays hidden until the page reports where the host is now. */
    void invalidateHost() {
        synchronized (lock) {
            bounds = null;
        }
        layout();
    }

    /** Aligns the native container with the actual transformed React host rectangle. */
    void layout() {
        View current = pane.get();
        if (current == null) return;
        float[] bounds = this.bounds;
        if (bounds == null || bounds[2] <= 0f || bounds[3] <= 0f) {
            current.setVisibility(View.INVISIBLE);
            return;
        }
        float density = activity.getResources().getDisplayMetrics().density;
        int width = Math.max(1, Math.round(bounds[2] * density));
        int height = Math.max(1, Math.round(bounds[3] * density));
        ViewGroup.LayoutParams params = current.getLayoutParams();
        if (params.width != width || params.height != height) {
            params.width = width;
            params.height = height;
            current.setLayoutParams(params);
        }
        float baseLeft = nativeDragActive ? 0f : bounds[0] * density;
        float baseTop = nativeDragActive ? 0f : bounds[1] * density;
        float x = chatWebView.getLeft() + baseLeft + nativeDragOffset;
        float y = chatWebView.getTop() + baseTop;
        current.setTranslationX(x - current.getLeft());
        current.setTranslationY(y - current.getTop());
        ViewGroup parent = (ViewGroup) current.getParent();
        boolean intersects = parent != null && x + width > 0f && x < parent.getWidth()
                && y + height > 0f && y < parent.getHeight();
        current.setVisibility(intersects ? View.VISIBLE : View.INVISIBLE);
    }

    int dragWidth() {
        View current = pane.get();
        if (current != null && current.getWidth() > 0) return current.getWidth();
        return activity.getResources().getDisplayMetrics().widthPixels;
    }

    /** The drag-start state puts chat at the WebView origin, inside its own clip. Native motion
     *  then reveals it from the right while the independently positioned App leaves leftward. */
    void beginDrag() {
        nativeDragActive = true;
        nativeDragOffset = 0f;
    }

    void offset(float translationX) {
        nativeDragOffset = translationX;
        chatWebView.setTranslationX(dragWidth() + translationX);
        layout();
    }

    void reset() {
        nativeDragActive = false;
        nativeDragOffset = 0f;
        chatWebView.setTranslationX(0f);
        layout();
    }
}
