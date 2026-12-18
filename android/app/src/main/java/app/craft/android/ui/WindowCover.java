package app.craft.android.ui;

import android.app.Activity;
import android.graphics.Bitmap;
import android.graphics.Rect;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import android.view.PixelCopy;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebView;
import android.widget.FrameLayout;
import android.widget.ImageView;

import java.util.IdentityHashMap;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Supplier;

/**
 * Covers the chat window with its own last frame whenever the WebView may have nothing to draw.
 * A resumed WebView composites again only once its renderer has thawed and rasterized, and a
 * recreated bridge loads a new page: until then the window would show its boot colour, white in
 * the light theme. The frame is copied from the real window when the activity leaves the
 * foreground and kept across bridge recreation. The cover leaves once every page on screen has
 * committed a fresh frame; a copy that fails simply leaves the old behaviour in place.
 */
public final class WindowCover {
    /** A resumed renderer gets this long to draw before the chat is treated as lost. */
    private static final long RESUME_TIMEOUT_MS = 4_000L;
    private static final long RELOAD_TIMEOUT_MS = 12_000L;
    private static final long TICK_MS = 32L;
    /** BootScreen renders a bare shell too; only the real one owns the track. */
    private static final String SHELL_READY = "(document.querySelector('.shell-track')?1:0)";
    private static final String TAG = "CraftChat";

    /** The whole window in RGB_565; outlives the Activity that produced it. */
    private static Bitmap lastFrame;

    private final Activity activity;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ImageView view;
    private int generation;
    private int verifyGeneration;
    private boolean showing;
    private long shownAt;
    /** Runs after the cover goes away: the window underneath still has to prove it has pixels. */
    private Runnable hiddenListener;
    private final IdentityHashMap<WebView, Boolean> armed = new IdentityHashMap<>();

    private static boolean uniform(Bitmap frame) {
        int first = frame.getPixel(0, 0);
        for (int y = 0; y < frame.getHeight(); y += 24) {
            for (int x = 0; x < frame.getWidth(); x += 24) {
                if (frame.getPixel(x, y) != first) return false;
            }
        }
        return true;
    }

    public WindowCover(Activity activity) {
        this.activity = activity;
        view = new ImageView(activity);
        view.setScaleType(ImageView.ScaleType.FIT_XY);
        // Touches fall through to the page below; the cover only buys the WebView its first frame.
        view.setClickable(false);
        view.setFocusable(false);
        view.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        view.setVisibility(View.GONE);
        ViewGroup content = activity.findViewById(android.R.id.content);
        content.addView(view, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT));
    }

    public static boolean hasFrame() {
        return lastFrame != null;
    }

    /** Keeps what the window shows right now: as the activity leaves the foreground, and before
     *  the bridge is recreated. */
    public void capture() {
        capture(null);
    }

    /** `done` runs on the UI thread once the copy finished or failed; it never waits forever. */
    public void capture(Runnable done) {
        if (activity.isFinishing() || activity.isDestroyed()) {
            if (done != null) done.run();
            return;
        }
        View decor = activity.getWindow().getDecorView();
        int width = decor.getWidth();
        int height = decor.getHeight();
        if (width <= 0 || height <= 0) {
            if (done != null) done.run();
            return;
        }
        Bitmap frame = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
        AtomicBoolean once = new AtomicBoolean();
        if (done != null) main.postDelayed(() -> finishCopy(once, done), 200L);
        PixelCopy.request(activity.getWindow(), new Rect(0, 0, width, height), frame, result -> {
            if (result == PixelCopy.SUCCESS && !uniform(frame)) {
                // A window that already failed to draw must not replace the last good frame.
                lastFrame = frame.copy(Bitmap.Config.RGB_565, false);
            } else if (result != PixelCopy.SUCCESS) {
                Log.w(TAG, "Window frame not kept: PixelCopy=" + result);
            }
            frame.recycle();
            finishCopy(once, done);
        }, main);
    }

    private static void finishCopy(AtomicBoolean once, Runnable done) {
        if (done != null && once.compareAndSet(false, true)) done.run();
    }

    /**
     * Shows the kept frame until every page `pages` returns has committed a new one. `reload`
     * first waits for the React shell, so a recreated bridge uncovers restored content rather than
     * its splash. `onTimeout` runs instead when nothing was painted in time.
     */
    public void show(boolean reload, Supplier<List<WebView>> pages, Runnable onTimeout) {
        Bitmap frame = lastFrame;
        View decor = activity.getWindow().getDecorView();
        if (frame == null || frame.getWidth() != decor.getWidth()
                || frame.getHeight() != decor.getHeight()) return;
        view.setImageBitmap(frame);
        view.setVisibility(View.VISIBLE);
        showing = true;
        shownAt = SystemClock.uptimeMillis();
        armed.clear();
        Log.d(TAG, "Cover on: " + (reload ? "reload" : "resume"));
        int run = ++generation;
        long deadline = shownAt + (reload ? RELOAD_TIMEOUT_MS : RESUME_TIMEOUT_MS);
        view.postOnAnimation(() -> tick(run, reload, pages, deadline, onTimeout, 0));
    }

    void hide() {
        generation++;
        armed.clear();
        if (!showing) return;
        showing = false;
        Log.d(TAG, "Cover off after " + (SystemClock.uptimeMillis() - shownAt) + " ms");
        view.setVisibility(View.GONE);
        view.setImageBitmap(null);
        if (hiddenListener != null) hiddenListener.run();
    }

    /** The cover is off; the window underneath now has to prove it presents pixels. */
    public void setHiddenListener(Runnable listener) {
        hiddenListener = listener;
    }

    /**
     * Reads the real window after a resume. A page can commit frames that never reach the display
     * when the driver fails to rebuild the window's GPU pipelines: the surface then keeps its
     * boot colour forever while every view reports itself visible. A uniform window means no UI
     * at all is on screen; one forced redraw later it is confirmed, then {@code onBlank} runs.
     * While the cover is up the read would see the cover, so it waits for the hidden hook instead.
     */
    public void verify(java.util.function.Consumer<Boolean> done) {
        if (showing || activity.isFinishing() || activity.isDestroyed()) return;
        int run = ++verifyGeneration;
        sample(blank -> {
            if (run != verifyGeneration) return;
            if (!blank) {
                done.accept(false);
                return;
            }
            activity.getWindow().getDecorView().invalidate();
            main.postDelayed(() -> sample(again -> {
                if (run == verifyGeneration) done.accept(again);
            }), 350L);
        });
    }

    /** A copy of what the window actually presents; an unreadable window is not called blank. */
    private void sample(java.util.function.Consumer<Boolean> done) {
        View decor = activity.getWindow().getDecorView();
        int width = decor.getWidth();
        int height = decor.getHeight();
        if (width <= 0 || height <= 0) {
            done.accept(false);
            return;
        }
        Bitmap frame = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
        PixelCopy.request(activity.getWindow(), new Rect(0, 0, width, height), frame, result -> {
            boolean blank = result == PixelCopy.SUCCESS && uniform(frame);
            frame.recycle();
            done.accept(blank);
        }, main);
    }

    /** One read per few frames: the shell for a reload, then each page's frame signal. */
    private void tick(int run, boolean reload, Supplier<List<WebView>> pages, long deadline,
                      Runnable onTimeout, int settled) {
        if (run != generation) return;
        if (SystemClock.uptimeMillis() >= deadline) {
            Log.i(TAG, "Cover timeout: no page committed a frame");
            hide();
            if (onTimeout != null) onTimeout.run();
            return;
        }
        List<WebView> list = pages.get();
        WebView chat = list.isEmpty() ? null : list.get(0);
        if (reload && chat != null && !armed.containsKey(chat)) {
            chat.evaluateJavascript(SHELL_READY, value -> {
                if (run != generation) return;
                if ("1".equals(value)) {
                    for (WebView page : list) armed.put(page, Boolean.TRUE);
                    for (WebView page : list) FrameSignal.arm(page);
                }
                later(run, reload, pages, deadline, onTimeout, 0);
            });
            return;
        }
        // A page shown while the cover is up (an App opened meanwhile) must paint too.
        for (WebView page : list) {
            if (armed.put(page, Boolean.TRUE) == null) FrameSignal.arm(page);
        }
        painted(list, done -> {
            if (run != generation) return;
            if (done && settled == 0) {
                Log.d(TAG, "Pages painted " + (SystemClock.uptimeMillis() - shownAt) + " ms after the cover");
            }
            // Two more display frames: the committed frame is drawn by then.
            if (done && settled >= 2) {
                hide();
            } else {
                later(run, reload, pages, deadline, onTimeout, done ? settled + 1 : 0);
            }
        });
    }

    private void later(int run, boolean reload, Supplier<List<WebView>> pages, long deadline,
                       Runnable onTimeout, int settled) {
        main.postDelayed(() -> tick(run, reload, pages, deadline, onTimeout, settled), TICK_MS);
    }

    /** A page whose renderer never answers is not painted; its read simply never returns. */
    private void painted(List<WebView> pages, java.util.function.Consumer<Boolean> report) {
        AtomicInteger left = new AtomicInteger(pages.size());
        AtomicBoolean every = new AtomicBoolean(true);
        AtomicBoolean reported = new AtomicBoolean(false);
        Runnable done = () -> {
            if (reported.compareAndSet(false, true)) report.accept(left.get() == 0 && every.get());
        };
        if (pages.isEmpty()) {
            done.run();
            return;
        }
        for (WebView page : pages) {
            FrameSignal.read(page, value -> {
                if (!FrameSignal.painted(value)) every.set(false);
                if (left.decrementAndGet() == 0) done.run();
            });
        }
        main.postDelayed(done, 150L);
    }
}
