package app.craft.android.preview;

import android.animation.Animator;
import android.animation.AnimatorListenerAdapter;
import android.animation.ValueAnimator;
import android.content.Context;
import android.view.MotionEvent;
import android.view.ViewConfiguration;
import android.view.animation.PathInterpolator;

import java.util.ArrayList;

/** The App is the desktop column's child, so its only horizontal navigation is leftward to chat.
 *  Vertical and rightward touches stay with the App. The App leaves leftward while the host reveals
 *  the real chat column from the right, then commits the same shell state as a chat-originated drag. */
public final class PreviewDragController {
    public interface Host {
        int previewDragWidth();
        void cancelPreviewTouch(MotionEvent event);
        void startPreviewDragUnderlay(Runnable ready);
        void cancelPreviewDragUnderlay();
        void applyPreviewDragOffset(float translationX);
        void resetPreviewDragPosition();
        void commitPreviewDragToChat();
    }

    private static final float FLING_DP_PER_MS = 0.5f;
    private static final float VELOCITY_WINDOW_MS = 100f;
    private static final long SETTLE_MS = 320L;

    private static final class Drag {
        final int pointerId;
        final float width;
        final boolean external;
        float pendingX;
        boolean underlayReady;

        Drag(int pointerId, float width, boolean external) {
            this.pointerId = pointerId;
            this.width = width;
            this.external = external;
        }
    }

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
        this.host = host;
        this.touchSlop = ViewConfiguration.get(context).getScaledTouchSlop();
        this.density = context.getResources().getDisplayMetrics().density;
    }

    /** Returns true only while the shared column drag owns the event. */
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

    /** Starts the desktop-to-chat drag from a right-edge system Back gesture. */
    public boolean beginExternalDrag() {
        if (activeDrag != null || settling) return false;
        int width = host.previewDragWidth();
        if (width <= 0) return false;
        final Drag drag = new Drag(MotionEvent.INVALID_POINTER_ID, width, true);
        activeDrag = drag;
        host.startPreviewDragUnderlay(() -> {
            if (activeDrag == drag) {
                drag.underlayReady = true;
                host.applyPreviewDragOffset(drag.pendingX);
            }
        });
        return true;
    }

    public void updateExternalDrag(float progress) {
        Drag drag = activeDrag;
        if (drag == null || !drag.external) return;
        float clamped = Math.max(0f, Math.min(1f, progress));
        drag.pendingX = -clamped * drag.width;
        if (drag.underlayReady) host.applyPreviewDragOffset(drag.pendingX);
    }

    public void finishExternalDrag(boolean commit) {
        Drag drag = activeDrag;
        if (drag == null || !drag.external) return;
        settle(commit);
    }

    /** Cancels native motion and clears the matching shell drag state. */
    public void cancelAndReset() {
        boolean active = activeDrag != null || settling;
        if (settleAnimator != null) {
            ValueAnimator animator = settleAnimator;
            settleAnimator = null;
            animator.cancel();
        }
        activeDrag = null;
        settling = false;
        clearCandidate();
        if (active) host.cancelPreviewDragUnderlay();
        else host.resetPreviewDragPosition();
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
        // Desktop is the leftmost column; a rightward drag belongs to the App itself.
        if (dx > 0f) {
            clearCandidate();
            return false;
        }
        int width = host.previewDragWidth();
        if (width <= 0) {
            clearCandidate();
            return false;
        }
        final Drag drag = new Drag(gesturePointerId, width, false);
        drag.pendingX = Math.max(-width, dx);
        activeDrag = drag;
        host.cancelPreviewTouch(event);
        host.startPreviewDragUnderlay(() -> {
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
        activeDrag.pendingX = Math.max(-activeDrag.width, Math.min(0f, x - gestureStartX));
        if (activeDrag.underlayReady) host.applyPreviewDragOffset(activeDrag.pendingX);
        if (action != MotionEvent.ACTION_UP) return;
        float velocity = velocityDpPerMs();
        boolean commit = velocity <= -FLING_DP_PER_MS
                || (velocity < FLING_DP_PER_MS && -activeDrag.pendingX > activeDrag.width / 2f);
        settle(commit);
    }

    private void settle(boolean commit) {
        final Drag drag = activeDrag;
        if (drag == null) return;
        activeDrag = null;
        clearCandidate();
        float from = drag.underlayReady ? drag.pendingX : 0f;
        float to = commit ? -drag.width : 0f;
        if (!commit && Math.abs(from) < 0.5f) {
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
                if (commit) host.commitPreviewDragToChat();
                else host.cancelPreviewDragUnderlay();
            }
        });
        settleAnimator = animator;
        animator.start();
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
