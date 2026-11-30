package app.craft.android;

import android.app.Activity;
import android.content.Intent;
import android.content.res.Configuration;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.MotionEvent;

import java.lang.ref.WeakReference;

/**
 * Standalone native Gift runtime. A left swipe backgrounds the task without destroying the page;
 * a Gift left in the background is finished after ten minutes to release its WebView.
 */
public class PreviewActivity extends Activity {

    public static final String EXTRA_GIFT_ID = "giftId";
    public static final String EXTRA_ENVIRONMENT = "environment";
    public static final String EXTRA_TITLE = "title";
    private static final long AUTO_EXIT_MS = 10 * 60 * 1000L;
    private static final float SWIPE_DISTANCE_DP = 64f;
    private static final float SWIPE_DIRECTION_RATIO = 1.4f;

    private static WeakReference<PreviewActivity> currentRef;
    private final Handler backgroundHandler = new Handler(Looper.getMainLooper());
    private final Runnable autoExit = this::finish;
    private float swipeStartX;
    private float swipeStartY;
    private int swipePointerId = MotionEvent.INVALID_POINTER_ID;
    PreviewRenderer renderer;
    CraftStore store;


    /** Current preview instance, or null while none is open. */
    public static PreviewActivity peek() {
        return currentRef == null ? null : currentRef.get();
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        currentRef = new WeakReference<>(this);
        store = new CraftStore(getApplicationContext());
        setContentView(R.layout.activity_preview);
        renderer = new PreviewRenderer(this, findViewById(R.id.preview_web), store);
        SystemBars.insetContent(findViewById(R.id.preview_root));
        applyIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        applyIntent(intent);
    }

    @Override
    protected void onStart() {
        super.onStart();
        backgroundHandler.removeCallbacks(autoExit);
    }

    @Override
    protected void onStop() {
        super.onStop();
        if (!isFinishing() && !isChangingConfigurations()) {
            backgroundHandler.postDelayed(autoExit, AUTO_EXIT_MS);
        }
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        SystemBars.followTheme(this);
    }

    @Override
    public boolean dispatchTouchEvent(MotionEvent event) {
        switch (event.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                swipePointerId = event.getPointerId(0);
                swipeStartX = event.getX();
                swipeStartY = event.getY();
                break;
            case MotionEvent.ACTION_POINTER_DOWN:
            case MotionEvent.ACTION_CANCEL:
                swipePointerId = MotionEvent.INVALID_POINTER_ID;
                break;
            case MotionEvent.ACTION_UP:
                int index = event.findPointerIndex(swipePointerId);
                if (index >= 0) {
                    float dx = event.getX(index) - swipeStartX;
                    float dy = event.getY(index) - swipeStartY;
                    float distance = SWIPE_DISTANCE_DP * getResources().getDisplayMetrics().density;
                    boolean backgroundSwipe = dx < -distance
                            && Math.abs(dx) > Math.abs(dy) * SWIPE_DIRECTION_RATIO;
                    swipePointerId = MotionEvent.INVALID_POINTER_ID;
                    if (backgroundSwipe) {
                        // Do not deliver a click to the Gift after the navigation gesture.
                        MotionEvent cancel = MotionEvent.obtain(event);
                        cancel.setAction(MotionEvent.ACTION_CANCEL);
                        super.dispatchTouchEvent(cancel);
                        cancel.recycle();
                        moveTaskToBack(true);
                        return true;
                    }
                }
                break;
            default:
                break;
        }
        return super.dispatchTouchEvent(event);
    }

    @Override
    protected void onDestroy() {
        backgroundHandler.removeCallbacksAndMessages(null);
        renderer.destroy();
        if (currentRef != null && currentRef.get() == this) {
            currentRef.clear();
        }
        super.onDestroy();
    }

    /** Loads (or reloads) the build described by the intent extras. */
    public void applyIntent(Intent intent) {
        String giftId = intent.getStringExtra(EXTRA_GIFT_ID);
        String environment = intent.getStringExtra(EXTRA_ENVIRONMENT);
        String title = intent.getStringExtra(EXTRA_TITLE);
        setTitle(title == null || title.trim().isEmpty() ? "Craft Preview" : title.trim());
        renderer.load(giftId, environment);
    }

}
