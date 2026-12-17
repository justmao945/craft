package app.craft.android.preview;

import app.craft.android.MainActivity;
import app.craft.android.store.CraftStore;
import app.craft.android.ui.ChatHealthProbe;
import app.craft.android.ui.SystemBars;

import android.content.Intent;
import android.graphics.Color;
import android.os.Handler;
import android.os.Looper;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.animation.PathInterpolator;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.widget.FrameLayout;

/** Owns the isolated native renderer hosted by the React desktop column. It has no independent
 *  navigation state: ordinary pane changes follow the host rectangle, while a native-originated
 *  drag moves the App left and reveals the real chat column from the right. */
public final class DesktopPreviewController implements PreviewDragController.Host {
    private static final String BRIDGE_NAME = "CraftDesktopPreview";
    private static final long SURFACE_ANIMATION_MS = 320L;

    private static final class HostBounds {
        final float left;
        final float top;
        final float width;
        final float height;

        HostBounds(float left, float top, float width, float height) {
            this.left = left;
            this.top = top;
            this.width = width;
            this.height = height;
        }
    }

    /** Direct geometry bridge installed only on the trusted chat WebView. */
    public static final class HostBridge {
        private final DesktopPreviewController controller;

        HostBridge(DesktopPreviewController controller) {
            this.controller = controller;
        }

        @JavascriptInterface
        public void update(float left, float top, float width, float height) {
            controller.updateHostBounds(left, top, width, height);
        }
    }

    private final MainActivity activity;
    private final WebView chatWebView;
    private final CraftStore store;
    private final ChatHealthProbe chatHealth;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final PreviewDragController dragController;
    private final Object boundsLock = new Object();
    private HostBounds pendingBounds;
    private HostBounds hostBounds;
    private boolean boundsUpdateScheduled;
    private FrameLayout pane;
    private PreviewRenderer preview;
    /** True when the retained desktop child is off-screen and chat owns the foreground. */
    private boolean backgrounded;
    /** A non-gesture close keeps its surface alive until the exit frame has finished. */
    private boolean closing;
    private int animationGeneration;
    /** App-only horizontal offset while a native drag is active; host CSS geometry stays separate. */
    private float nativeDragOffset;
    private boolean nativeDragActive;

    public DesktopPreviewController(MainActivity activity, WebView chatWebView,
                                    CraftStore store, ChatHealthProbe chatHealth) {
        this.activity = activity;
        this.chatWebView = chatWebView;
        this.store = store;
        this.chatHealth = chatHealth;
        this.dragController = new PreviewDragController(activity, this);
        chatWebView.addJavascriptInterface(new HostBridge(this), BRIDGE_NAME);
    }

    public PreviewRenderer renderer() {
        return preview;
    }

    public boolean exists() {
        return preview != null;
    }

    public boolean isVisible() {
        return preview != null && !backgrounded && !closing;
    }

    public void open(String appId, String environment, String title) {
        if (appId == null || appId.isEmpty()) return;
        dragController.cancelAndReset();
        destroyCurrent();
        chatHealth.cancel();
        String appTitle = title == null || title.trim().isEmpty() ? "Craft Preview" : title.trim();
        if (!(chatWebView.getParent() instanceof ViewGroup)) return;
        ViewGroup parent = (ViewGroup) chatWebView.getParent();
        parent.setClipChildren(true);
        parent.setClipToPadding(true);

        AppContainerView container = new AppContainerView(
                activity, appTitle, () -> handleBack(), () -> close(false));
        container.setClipChildren(true);
        container.setVisibility(View.INVISIBLE);
        int index = Math.min(parent.indexOfChild(chatWebView) + 1, parent.getChildCount());
        parent.addView(container, index, new ViewGroup.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT));
        container.applySystemInsets();
        pane = container;

        WebView webView = new WebView(activity);
        webView.setBackgroundColor(Color.TRANSPARENT);
        container.setAppContent(webView);
        backgrounded = false;
        preview = new PreviewRenderer(activity, webView, store, this::onRendererGone);
        if ("schedules".equals(appId)) {
            preview.scheduleId = activity.getIntent().getStringExtra(MainActivity.EXTRA_SCHEDULE_ID);
        }
        activity.setTitle(appTitle);
        preview.load(appId, environment);
        SystemBars.usePreviewAppearance(activity);
        layoutPreview();
        dispatch("window.dispatchEvent(new Event('craft:preview-open'))", null);
        animateOpen(container);
    }

    /** The same quiet scale/fade as a development session, outside interactive column drags. */
    private void animateOpen(FrameLayout opening) {
        opening.setAlpha(0f);
        opening.setScaleX(.96f);
        opening.setScaleY(.96f);
        opening.post(() -> {
            if (pane != opening || closing) return;
            opening.setPivotX(opening.getWidth() / 2f);
            opening.setPivotY(opening.getHeight() / 2f);
            opening.animate().alpha(1f).scaleX(1f).scaleY(1f)
                    .setDuration(SURFACE_ANIMATION_MS)
                    .setInterpolator(new PathInterpolator(.2f, .85f, .2f, 1f)).start();
        });
    }

    /** Closes only the desktop child. A hidden close preserves the current unrelated column. */
    public void close(boolean toChat) {
        PreviewRenderer closingPreview = preview;
        if (closingPreview == null || closing) return;
        boolean wasBackgrounded = backgrounded;
        dragController.cancelAndReset();
        clearPreviewIntent();
        FrameLayout closingPane = pane;
        if (wasBackgrounded || activity.chatDestroyed() || closingPane == null) {
            finishClose(toChat, wasBackgrounded);
            return;
        }
        closing = true;
        int generation = ++animationGeneration;
        closingPane.setPivotX(closingPane.getWidth() / 2f);
        closingPane.setPivotY(closingPane.getHeight() / 2f);
        closingPane.animate().cancel();
        closingPane.animate().alpha(0f).scaleX(.96f).scaleY(.96f)
                .setDuration(SURFACE_ANIMATION_MS)
                .setInterpolator(new PathInterpolator(.2f, .85f, .2f, 1f))
                .withEndAction(() -> {
                    if (generation == animationGeneration && preview == closingPreview) {
                        finishClose(toChat, wasBackgrounded);
                    }
                }).start();
    }

    private void finishClose(boolean toChat, boolean wasBackgrounded) {
        destroyCurrent();
        backgrounded = false;
        if (activity.chatDestroyed()) {
            activity.setRestoreDesktop(!toChat && !wasBackgrounded);
            if (!activity.isFinishing() && !activity.isDestroyed()) activity.recreateChatBridge();
            return;
        }
        revealChat();
        String script;
        if (wasBackgrounded && !toChat) {
            script = "window.dispatchEvent(new Event('craft:preview-close'))";
        } else {
            String reveal = toChat ? "chat" : "desktop";
            script = "window.dispatchEvent(new CustomEvent('craft:preview-close',{detail:{reveal:'"
                    + reveal + "'}}))";
        }
        dispatch(script, null);
    }

    /** Retains the App in the off-screen desktop column without detaching or reloading it. */
    public void hide() {
        hideToChat(false);
    }

    private void hideToChat(boolean fromDrag) {
        if (preview == null || closing) return;
        backgrounded = true;
        clearPreviewIntent();
        chatHealth.cancel();
        if (activity.chatDestroyed()) {
            chatWebView.setTranslationX(0f);
            if (!activity.isFinishing() && !activity.isDestroyed()) activity.recreateChatBridge();
            return;
        }
        revealChat();
        String event = "window.dispatchEvent(new Event('craft:preview-hidden'))";
        if (fromDrag) {
            // React commits synchronously for this event. Only then replace the native drag
            // translation with the equivalent settled CSS column transform.
            dispatch(event, () -> {
                resetPreviewDragPosition();
                // Host geometry arrives from the JavaBridge thread. Keep the already off-screen
                // child hidden until that committed rectangle replaces the drag's origin bounds.
                if (pane != null) pane.setVisibility(View.INVISIBLE);
            });
        } else {
            resetPreviewDragPosition();
            dispatch(event, null);
        }
    }

    /** Shows the existing renderer when the desktop becomes current again. */
    public boolean resume() {
        if (preview == null || closing || activity.chatDestroyed()) return false;
        backgrounded = false;
        chatHealth.cancel();
        preview.webView.onResume();
        preview.webView.requestLayout();
        preview.webView.invalidate();
        SystemBars.usePreviewAppearance(activity);
        layoutPreview();
        dispatch("window.dispatchEvent(new Event('craft:preview-resume'))", null);
        return true;
    }

    /** Restores native ownership after a document reload or recreated Activity. */
    public void syncShell(boolean showDesktop) {
        if (preview != null) {
            dispatch(backgrounded
                    ? "window.dispatchEvent(new Event('craft:preview-hidden'))"
                    : "window.dispatchEvent(new Event('craft:preview-open'))", null);
        } else if (showDesktop) {
            dispatch("window.dispatchEvent(new CustomEvent('craft:preview-close',{detail:{reveal:'desktop'}}))", null);
        }
    }

    public boolean handleBack() {
        PreviewRenderer current = preview;
        if (current == null || backgrounded) return false;
        if (closing) return true;
        current.requestAppBack(handled -> {
            if (!"true".equals(handled) && preview == current && !backgrounded) close(false);
        });
        return true;
    }

    public boolean beginBackDrag() {
        return isVisible() && dragController.beginExternalDrag();
    }

    public void updateBackDrag(float progress) {
        dragController.updateExternalDrag(progress);
    }

    public void finishBackDrag(boolean commit) {
        dragController.finishExternalDrag(commit);
    }

    public boolean dispatchTouchEvent(MotionEvent event) {
        return isVisible() && dragController.dispatchTouchEvent(event);
    }

    public void onResume() {
        layoutPreview();
        if (isVisible()) SystemBars.usePreviewAppearance(activity);
    }

    public void onConfigurationChanged() {
        dragController.cancelAndReset();
        layoutPreview();
    }

    public void destroy() {
        dragController.cancelAndReset();
        destroyCurrent();
        chatWebView.removeJavascriptInterface(BRIDGE_NAME);
    }

    private void revealChat() {
        chatHealth.setRecoveryAttempted(false);
        chatWebView.setVisibility(View.VISIBLE);
        chatWebView.onResume();
        SystemBars.refreshChatInsets(chatWebView);
        SystemBars.applyPageAppearance(activity);
        chatWebView.requestLayout();
        chatWebView.invalidate();
        chatHealth.schedule();
    }

    private void onRendererGone(PreviewRenderer renderer) {
        if (renderer != preview) {
            renderer.destroy();
            return;
        }
        boolean wasBackgrounded = backgrounded;
        String appId = renderer.appId;
        String environment = renderer.environment;
        String title = activity.getTitle().toString();
        destroyCurrent();
        if (wasBackgrounded) {
            dispatch("window.dispatchEvent(new Event('craft:preview-close'))", null);
        } else if (!activity.isFinishing() && !activity.isDestroyed()) {
            open(appId, environment, title);
        }
    }

    private void destroyCurrent() {
        animationGeneration++;
        closing = false;
        PreviewRenderer current = preview;
        preview = null;
        if (current != null) {
            current.webView.animate().cancel();
            current.destroy();
        }
        FrameLayout currentPane = pane;
        pane = null;
        if (currentPane != null) {
            currentPane.animate().cancel();
            if (currentPane.getParent() instanceof ViewGroup) {
                ((ViewGroup) currentPane.getParent()).removeView(currentPane);
            }
        }
    }

    private void clearPreviewIntent() {
        Intent intent = activity.getIntent();
        if (intent == null) return;
        intent.removeExtra(MainActivity.EXTRA_APP_ID);
        intent.removeExtra(MainActivity.EXTRA_ENVIRONMENT);
        intent.removeExtra(MainActivity.EXTRA_TITLE);
        intent.removeExtra(MainActivity.EXTRA_SCHEDULE_ID);
    }

    private void dispatch(String script, Runnable after) {
        if (activity.chatDestroyed()) {
            if (after != null) after.run();
            return;
        }
        chatWebView.evaluateJavascript(script, value -> {
            if (after != null) after.run();
        });
    }

    private void updateHostBounds(float left, float top, float width, float height) {
        synchronized (boundsLock) {
            pendingBounds = new HostBounds(left, top, width, height);
            if (boundsUpdateScheduled) return;
            boundsUpdateScheduled = true;
        }
        main.post(() -> {
            synchronized (boundsLock) {
                hostBounds = pendingBounds;
                boundsUpdateScheduled = false;
            }
            layoutPreview();
        });
    }

    /** Aligns the native container with the actual transformed React host rectangle. */
    private void layoutPreview() {
        FrameLayout current = pane;
        HostBounds bounds = hostBounds;
        if (current == null) return;
        if (bounds == null || bounds.width <= 0f || bounds.height <= 0f) {
            current.setVisibility(View.INVISIBLE);
            return;
        }
        float density = activity.getResources().getDisplayMetrics().density;
        int width = Math.max(1, Math.round(bounds.width * density));
        int height = Math.max(1, Math.round(bounds.height * density));
        ViewGroup.LayoutParams params = current.getLayoutParams();
        if (params.width != width || params.height != height) {
            params.width = width;
            params.height = height;
            current.setLayoutParams(params);
        }
        float baseLeft = nativeDragActive ? 0f : bounds.left * density;
        float baseTop = nativeDragActive ? 0f : bounds.top * density;
        float x = chatWebView.getLeft() + baseLeft + nativeDragOffset;
        float y = chatWebView.getTop() + baseTop;
        current.setTranslationX(x - current.getLeft());
        current.setTranslationY(y - current.getTop());
        ViewGroup parent = (ViewGroup) current.getParent();
        boolean intersects = parent != null && x + width > 0f && x < parent.getWidth()
                && y + height > 0f && y < parent.getHeight();
        current.setVisibility(intersects ? View.VISIBLE : View.INVISIBLE);
    }

    @Override
    public int previewDragWidth() {
        if (pane != null && pane.getWidth() > 0) return pane.getWidth();
        return activity.getResources().getDisplayMetrics().widthPixels;
    }

    @Override
    public void cancelPreviewTouch(MotionEvent event) {
        activity.cancelPreviewTouch(event);
    }

    @Override
    public void startPreviewDragUnderlay(Runnable ready) {
        nativeDragActive = true;
        nativeDragOffset = 0f;
        dispatch("window.dispatchEvent(new Event('craft:preview-drag-start'))", ready);
    }

    @Override
    public void cancelPreviewDragUnderlay() {
        // React first commits the desktop track with transitions disabled and synchronizes its host.
        // Only then clear native offsets; otherwise cancellation flashes chat or replays the motion.
        dispatch("window.dispatchEvent(new Event('craft:preview-drag-cancel'))", () -> {
            resetPreviewDragPosition();
            dispatch("window.dispatchEvent(new Event('craft:preview-drag-end'))", null);
        });
    }

    @Override
    public void applyPreviewDragOffset(float translationX) {
        nativeDragOffset = translationX;
        // The drag-start state puts chat at the WebView origin, inside its own clip. Native motion
        // then reveals it from the right while the independently positioned App leaves leftward.
        chatWebView.setTranslationX(previewDragWidth() + translationX);
        layoutPreview();
    }

    @Override
    public void resetPreviewDragPosition() {
        nativeDragActive = false;
        nativeDragOffset = 0f;
        chatWebView.setTranslationX(0f);
        layoutPreview();
    }

    @Override
    public void commitPreviewDragToChat() {
        hideToChat(true);
    }
}
