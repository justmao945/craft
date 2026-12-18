package app.craft.android.preview;

import app.craft.android.MainActivity;
import app.craft.android.preview.PreviewDragController.Host;
import app.craft.android.store.CraftStore;
import app.craft.android.ui.ChatHealthProbe;
import app.craft.android.ui.SystemBars;

import android.content.Intent;
import android.graphics.Bitmap;
import android.os.Handler;
import android.os.Looper;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.view.animation.PathInterpolator;
import android.widget.FrameLayout;

/** Owns the isolated native renderer hosted by the React desktop column. It has no independent
 *  navigation state: ordinary pane changes follow the host rectangle, while a native-originated
 *  drag moves the App left and reveals the real chat column from the right. Nothing of the App is
 *  shown before its page has pixels: an opening, resuming or dragging App keeps its last frame. */
public final class DesktopPreviewController implements Host {
    private static final String BRIDGE_NAME = "CraftDesktopPreview";
    private static final long SURFACE_ANIMATION_MS = 320L;
    /** Native motion never waits longer than this for the chat column or for a snapshot copy. */
    private static final long UNDERLAY_WAIT_MS = 160L;

    /** Direct geometry bridge installed only on the trusted chat WebView. */
    public static final class HostBridge {
        /** Mutable: a retained page keeps the injected object, so a handoff only swaps its target. */
        private DesktopPreviewController controller;

        HostBridge(DesktopPreviewController controller) {
            this.controller = controller;
        }

        void attach(DesktopPreviewController target) {
            controller = target;
        }

        @JavascriptInterface
        public void update(float left, float top, float width, float height) {
            controller.layout.updateHost(left, top, width, height);
        }

        /** Two animation frames after drag-start: the chat column is rasterized where native
         *  motion is about to reveal it. */
        @JavascriptInterface
        public void dragReady() {
            controller.onChatColumnPainted();
        }

    }

    /** What a native drag needs before it may move anything: the App's frame kept for a later
     *  return, and the chat column rasterized. Either answer may also be a timeout. */
    private static final class Underlay {
        private static final int WAITING_FOR = 2;
        private final Runnable ready;
        private int waiting = WAITING_FOR;
        private boolean fired;

        Underlay(Runnable ready) {
            this.ready = ready;
        }

        void answered() {
            if (--waiting <= 0) fire();
        }

        void fire() {
            if (fired) return;
            fired = true;
            ready.run();
        }
    }

    private final MainActivity activity;
    private final WebView chatWebView;
    private final CraftStore store;
    private final ChatHealthProbe chatHealth;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final PreviewDragController dragController;
    private final PreviewLayout layout;
    private final HostBridge hostBridge;
    private AppContainerView pane;
    private PreviewRenderer preview;
    private String visibleTitle;
    /** True when the retained desktop child is off-screen and chat owns the foreground. */
    private boolean backgrounded;
    /** A non-gesture close keeps its surface alive until the exit frame has finished. */
    private boolean closing;
    private int animationGeneration;
    /** Frames answered by a page that has since been replaced are ignored. */
    private int paintGeneration;
    private Underlay underlay;

    public DesktopPreviewController(MainActivity activity, WebView chatWebView,
                                    CraftStore store, ChatHealthProbe chatHealth, HostBridge reused) {
        this.activity = activity;
        this.chatWebView = chatWebView;
        this.store = store;
        this.chatHealth = chatHealth;
        this.dragController = new PreviewDragController(activity, this);
        this.layout = new PreviewLayout(activity, chatWebView, () -> pane);
        // removeJavascriptInterface does not detach the object from an already loaded page, so a
        // retained chat keeps calling the old bridge. Reusing it keeps the host geometry flowing.
        hostBridge = reused != null ? reused : new HostBridge(this);
        hostBridge.attach(this);
        chatWebView.addJavascriptInterface(hostBridge, BRIDGE_NAME);
    }

    public HostBridge hostBridge() {
        return hostBridge;
    }

    /** The visible App's identity, so a surface handoff can re-open it in the new window. */
    public String[] visibleApp() {
        if (preview == null || !isVisible()) return null;
        return new String[]{preview.appId, preview.environment, visibleTitle};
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
        keepFrame();
        destroyCurrent();
        chatHealth.cancel();
        String appTitle = title == null || title.trim().isEmpty() ? "Craft Preview" : title.trim();
        visibleTitle = appTitle;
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
        webView.setBackgroundColor(android.graphics.Color.TRANSPARENT);
        container.setAppContent(webView);
        backgrounded = false;
        preview = new PreviewRenderer(activity, webView, store, this::onRendererGone);
        if ("schedules".equals(appId)) {
            preview.scheduleId = activity.getIntent().getStringExtra(MainActivity.EXTRA_SCHEDULE_ID);
        }
        activity.setTitle(appTitle);
        preview.load(appId, environment);
        SystemBars.usePreviewAppearance(activity);
        layout.layout();
        // Seen before: its own last frame goes up now. First time: nothing shows until painted.
        Bitmap frame = AppFrames.get(appId);
        if (frame != null) {
            container.showFrame(frame);
            reveal(container);
        }
        awaitPainted(container);
        dispatch("window.dispatchEvent(new Event('craft:preview-open'))", null);
    }

    /** Uncover as soon as this page has committed a frame; the frame shown until then goes. */
    private void awaitPainted(AppContainerView container) {
        PreviewRenderer current = preview;
        int run = ++paintGeneration;
        current.awaitPainted(() -> {
            if (run != paintGeneration || pane != container) return;
            boolean unseen = !container.isDrawn();
            container.hideFrame();
            if (unseen) reveal(container);
        });
    }

    /** The same quiet scale/fade as a development session, outside interactive column drags. */
    private void reveal(AppContainerView opening) {
        opening.setDrawn(true);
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

    /** Keeps the visible App's last frame while it is still at rest on screen. */
    private void keepFrame() {
        PreviewRenderer current = preview;
        if (current != null && pane != null && isVisible()) {
            AppFrames.capture(activity, pane, current.appId, null);
        }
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
        keepFrame();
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
        // A drag kept its frame when it started; anything else leaves from rest.
        if (!fromDrag) keepFrame();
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
                layout.reset();
                // Host geometry arrives from the JavaBridge thread. Keep the already off-screen
                // child hidden until that committed rectangle replaces the drag's origin bounds.
                if (pane != null) pane.setVisibility(View.INVISIBLE);
                layout.invalidateHost();
            });
        } else {
            // The page reports the host again as its column moves away (craft:preview-hidden),
            // so the kept rectangle is never the one from before that move.
            layout.reset();
            dispatch(event, null);
        }
    }

    /** Shows the existing renderer when the desktop becomes current again. */
    public boolean resume() {
        PreviewRenderer current = preview;
        AppContainerView container = pane;
        if (current == null || container == null || closing || activity.chatDestroyed()) return false;
        backgrounded = false;
        chatHealth.cancel();
        current.webView.onResume();
        current.webView.requestLayout();
        current.webView.invalidate();
        SystemBars.usePreviewAppearance(activity);
        layout.layout();
        // Its page committed no frame while hidden: its last one stays until it does.
        container.showFrame(AppFrames.get(current.appId));
        if (!container.isFrameShown()) container.setDrawn(false);
        awaitPainted(container);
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
        layout.layout();
        if (isVisible()) SystemBars.usePreviewAppearance(activity);
    }

    public void onConfigurationChanged() {
        dragController.cancelAndReset();
        // No kept frame matches the new window.
        AppFrames.clear();
        if (pane != null) pane.hideFrame();
        layout.layout();
    }

    public void destroy() {
        destroy(false);
    }

    /** @param handoff the page and its injected bridge move to a new window: leave both alone. */
    public void destroy(boolean handoff) {
        dragController.cancelAndReset();
        destroyCurrent();
        if (!handoff) chatWebView.removeJavascriptInterface(BRIDGE_NAME);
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
        paintGeneration++;
        closing = false;
        PreviewRenderer current = preview;
        preview = null;
        if (current != null) {
            current.webView.animate().cancel();
            current.destroy();
        }
        AppContainerView currentPane = pane;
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

    private void onChatColumnPainted() {
        main.post(() -> {
            if (underlay != null) underlay.answered();
        });
    }

    @Override
    public int previewDragWidth() {
        return layout.dragWidth();
    }

    @Override
    public void cancelPreviewTouch(MotionEvent event) {
        activity.cancelPreviewTouch(event);
    }

    @Override
    public void startPreviewDragUnderlay(Runnable ready) {
        layout.beginDrag();
        PreviewRenderer current = preview;
        final Underlay latch = new Underlay(ready);
        underlay = latch;
        // The App is still at rest: keep its frame for the moment the user comes back to it.
        AppFrames.capture(activity, pane, current != null ? current.appId : null, latch::answered);
        // React moves the chat column under the App first; its pixels are not rasterized until
        // then, so native motion waits for the page's own signal.
        dispatch("window.dispatchEvent(new Event('craft:preview-drag-start'))", null);
        main.postDelayed(latch::fire, UNDERLAY_WAIT_MS);
    }

    @Override
    public void cancelPreviewDragUnderlay() {
        underlay = null;
        // React first commits the desktop track with transitions disabled and synchronizes its host.
        // Only then clear native offsets; otherwise cancellation flashes chat or replays the motion.
        dispatch("window.dispatchEvent(new Event('craft:preview-drag-cancel'))", () -> {
            layout.reset();
            dispatch("window.dispatchEvent(new Event('craft:preview-drag-end'))", null);
        });
    }

    @Override
    public void applyPreviewDragOffset(float translationX) {
        layout.offset(translationX);
    }

    @Override
    public void resetPreviewDragPosition() {
        underlay = null;
        layout.reset();
    }

    @Override
    public void commitPreviewDragToChat() {
        hideToChat(true);
    }
}
