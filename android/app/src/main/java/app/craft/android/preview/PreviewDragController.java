package app.craft.android.preview;

import android.animation.Animator;
import android.animation.AnimatorListenerAdapter;
import android.animation.ValueAnimator;
import android.content.Context;
import android.view.MotionEvent;
import android.view.ViewConfiguration;
import android.view.animation.PathInterpolator;

import java.util.ArrayList;

/**
 * Interactive horizontal drag for the visible App preview. The preview follows the finger over
 * the pane it is heading toward; release snaps back or commit-slides off screen using the same
 * half-width / fling rule as the WebView shell drawers. Vertical touches remain with the App.
 */
public final class PreviewDragController {
    public interface Host {
        int previewDragWidth();
        void cancelPreviewTouch(MotionEvent event);
        void startPreviewDragUnderlay(String direction, Runnable ready);
        void cancelPreviewDragUnderlay();
        void applyPreviewDragOffset(float translationX);
        void commitPreviewDragToDesktop();
        void commitPreviewDragToChat(boolean destroy);
    }

    /** Same release tuning as useDrawerGesture: 0.5 dp/ms over the last 100 ms. */
    private static final float FLING_DP_PER_MS = 0.5f;
    private static final float VELOCITY_WINDOW_MS = 100f;
    /** Matches the WebView drawer transition (.32s cubic-bezier(.2,.85,.2,1)). */
    private static final long SETTLE_MS = 320L;

    private static final class Drag {
        final int pointerId;
        /** +1 drags right toward the desktop; -1 drags left toward the chat. */
        final int direction;
        final float width;
        /** True when driven by the system Back gesture rather than direct touch events. */
        boolean external;
        /** A confirmation/plugin close destroys the App even though the gesture goes to chat. */
        boolean destroyOnChatCommit;
        float pendingX;
        boolean underlayReady;

        Drag(int pointerId, int direction, float width) {
            this.pointerId = pointerId;
            this.direction = direction;
            this.width = width;
        }
    }

    private final Context context;
    private final Host host;
    private final int touchSlop;
    private final float density;
    private final ArrayList<float[]> samples = new ArrayList<>();
    private int gesturePointerId = MotionEvent.INVALID_POINTER_ID;
    private float gestureStartX;
    private float gestureStartY;
    private Drag activeDrag;
    private boolean settling;
    private ValueAnimator settleAnimator;

    public PreviewDragController(Context context, Host host) {
        this.context = context;
        this.host = host;
        this.touchSlop = ViewConfiguration.get(context).getScaledTouchSlop();
        this.density = context.getResources().getDisplayMetrics().density;
    }

    /** True while a drag or its settle animation owns the preview. */
    public boolean isActive() {
        return activeDrag != null || settling;
    }

    /**
     * Returns true when the controller consumed the event. False lets the preview WebView handle
     * taps, vertical scrolling and pre-lock movement.
     */
    public boolean dispatchTouchEvent(MotionEvent event) {
        if (settling) return true;
        if (activeDrag != null) {
            if (!activeDrag.external) handleActiveTouch(event);
            return true;
        }
        switch (event.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                startCandidate(event);
                return false;
            case MotionEvent.ACTION_MOVE:
                return trackCandidate(event);
            case MotionEvent.ACTION_POINTER_DOWN:
            case MotionEvent.ACTION_UP:
            case MotionEvent.ACTION_CANCEL:
                clearCandidate();
                return false;
            default:
                return false;
        }
    }

    /** Starts a drag driven by system Back progress (edge swipes mirror middle drags). */
    public boolean beginExternalDrag(int direction) {
        return beginExternalDrag(direction, false);
    }

    private boolean beginExternalDrag(int direction, boolean destroyOnChatCommit) {
        if (activeDrag != null || settling) return false;
        int width = host.previewDragWidth();
        if (width <= 0) return false;
        final Drag drag = new Drag(MotionEvent.INVALID_POINTER_ID, direction, width);
        drag.external = true;
        drag.destroyOnChatCommit = destroyOnChatCommit;
        activeDrag = drag;
        host.startPreviewDragUnderlay(drag.direction > 0 ? "desktop" : "chat", () -> {
            if (activeDrag == drag) {
                drag.underlayReady = true;
                host.applyPreviewDragOffset(drag.pendingX);
            }
        });
        return true;
    }

    /** Plays the standard pane transition from the settled App in `direction`, then commits. */
    public boolean animateExternalCommit(int direction, boolean destroyOnChatCommit) {
        if (activeDrag != null || settling) return false;
        int width = host.previewDragWidth();
        if (width <= 0) return false;
        final Drag drag = new Drag(MotionEvent.INVALID_POINTER_ID, direction, width);
        drag.external = true;
        drag.destroyOnChatCommit = destroyOnChatCommit;
        activeDrag = drag;
        host.startPreviewDragUnderlay(direction > 0 ? "desktop" : "chat", () -> {
            if (activeDrag != drag) return;
            drag.underlayReady = true;
            drag.pendingX = 0f;
            settle(true);
        });
        return true;
    }

    public void updateExternalDrag(float progress) {
        Drag drag = activeDrag;
        if (drag == null || !drag.external) return;
        float clampedProgress = Math.max(0f, Math.min(1f, progress));
        drag.pendingX = clamp(drag.direction * clampedProgress * drag.width, drag);
        if (drag.underlayReady) host.applyPreviewDragOffset(drag.pendingX);
    }

    public void finishExternalDrag(boolean commit) {
        Drag drag = activeDrag;
        if (drag == null || !drag.external) return;
        settle(commit);
    }

    /** Cancels any gesture/animation and restores the preview offset (used by close/hide lifecycles). */
    public void cancelAndReset() {
        if (settleAnimator != null) {
            ValueAnimator animator = settleAnimator;
            settleAnimator = null;
            animator.cancel();
        }
        activeDrag = null;
        settling = false;
        clearCandidate();
        host.applyPreviewDragOffset(0f);
    }

    private void startCandidate(MotionEvent event) {
        int index = event.getActionIndex();
        gesturePointerId = event.getPointerId(index);
        gestureStartX = event.getX(index);
        gestureStartY = event.getY(index);
        samples.clear();
        addSample(gestureStartX, event.getEventTime());
    }

    private boolean trackCandidate(MotionEvent event) {
        int index = event.findPointerIndex(gesturePointerId);
        if (index < 0) {
            clearCandidate();
            return false;
        }
        float x = event.getX(index);
        float y = event.getY(index);
        float dx = x - gestureStartX;
        float dy = y - gestureStartY;
        addSample(x, event.getEventTime());
        if (Math.abs(dy) >= touchSlop && Math.abs(dy) > Math.abs(dx)) {
            clearCandidate();
            return false;
        }
        if (Math.abs(dx) < touchSlop || Math.abs(dx) <= Math.abs(dy)) return false;
        int width = host.previewDragWidth();
        if (width <= 0) {
            clearCandidate();
            return false;
        }
        final Drag drag = new Drag(gesturePointerId, dx > 0 ? 1 : -1, width);
        drag.pendingX = clamp(dx, drag);
        activeDrag = drag;
        host.cancelPreviewTouch(event);
        host.startPreviewDragUnderlay(drag.direction > 0 ? "desktop" : "chat", () -> {
            if (activeDrag == drag) {
                drag.underlayReady = true;
                host.applyPreviewDragOffset(drag.pendingX);
            }
        });
        return true;
    }

    private void handleActiveTouch(MotionEvent event) {
        int action = event.getActionMasked();
        if (action == MotionEvent.ACTION_POINTER_DOWN) return;
        if (action == MotionEvent.ACTION_CANCEL) {
            settle(false);
            return;
        }
        int index = event.findPointerIndex(activeDrag.pointerId);
        if (index < 0) {
            if (action == MotionEvent.ACTION_UP) settle(false);
            return;
        }
        float x = event.getX(index);
        addSample(x, event.getEventTime());
        activeDrag.pendingX = clamp(x - gestureStartX, activeDrag);
        if (activeDrag.underlayReady) host.applyPreviewDragOffset(activeDrag.pendingX);
        if (action != MotionEvent.ACTION_UP) return;
        float velocity = velocityDpPerMs();
        boolean commit = activeDrag.direction > 0
                ? (velocity >= FLING_DP_PER_MS
                        || (velocity > -FLING_DP_PER_MS && activeDrag.pendingX > activeDrag.width / 2f))
                : (velocity <= -FLING_DP_PER_MS
                        || (velocity < FLING_DP_PER_MS && -activeDrag.pendingX > activeDrag.width / 2f));
        settle(commit);
    }

    private void settle(boolean commit) {
        final Drag drag = activeDrag;
        if (drag == null) return;
        activeDrag = null;
        clearCandidate();
        float from = drag.underlayReady ? drag.pendingX : 0f;
        float to = commit ? (drag.direction > 0 ? drag.width : -drag.width) : 0f;
        if (!commit && Math.abs(from) < 0.5f) {
            host.applyPreviewDragOffset(0f);
            host.cancelPreviewDragUnderlay();
            return;
        }
        settling = true;
        final ValueAnimator animator = ValueAnimator.ofFloat(from, to);
        animator.setDuration(SETTLE_MS);
        animator.setInterpolator(new PathInterpolator(0.2f, 0.85f, 0.2f, 1f));
        animator.addUpdateListener(animation -> host.applyPreviewDragOffset((float) animation.getAnimatedValue()));
        animator.addListener(new AnimatorListenerAdapter() {
            private boolean cancelled;

            @Override
            public void onAnimationCancel(Animator animation) {
                cancelled = true;
            }

            @Override
            public void onAnimationEnd(Animator animation) {
                if (cancelled) return;
                settleAnimator = null;
                settling = false;
                if (commit) {
                    if (drag.direction > 0) host.commitPreviewDragToDesktop();
                    else host.commitPreviewDragToChat(drag.destroyOnChatCommit);
                } else {
                    host.applyPreviewDragOffset(0f);
                    host.cancelPreviewDragUnderlay();
                }
            }
        });
        settleAnimator = animator;
        animator.start();
    }

    private float clamp(float dx, Drag drag) {
        if (drag.direction > 0) return Math.max(0f, Math.min(drag.width, dx));
        return Math.min(0f, Math.max(-drag.width, dx));
    }

    private void addSample(float x, long time) {
        while (!samples.isEmpty() && time - samples.get(0)[1] > VELOCITY_WINDOW_MS * 2f) {
            samples.remove(0);
        }
        if (samples.size() >= 32) samples.remove(0);
        samples.add(new float[]{x, time});
    }

    private float velocityDpPerMs() {
        if (samples.size() < 2) return 0f;
        float[] last = samples.get(samples.size() - 1);
        float[] first = samples.get(0);
        for (int i = 0; i < samples.size(); i++) {
            if (last[1] - samples.get(i)[1] <= VELOCITY_WINDOW_MS) {
                first = samples.get(i);
                break;
            }
        }
        float dt = Math.max(1f, last[1] - first[1]);
        return (last[0] - first[0]) / dt / density;
    }

    private void clearCandidate() {
        gesturePointerId = MotionEvent.INVALID_POINTER_ID;
        samples.clear();
    }
}
