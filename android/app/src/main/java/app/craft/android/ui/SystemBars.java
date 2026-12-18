package app.craft.android.ui;

import app.craft.android.R;
import android.app.Activity;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.os.Build;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.webkit.WebView;

import androidx.core.content.ContextCompat;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import java.util.WeakHashMap;

/**
 * The system bars follow the system theme through the theme's own items (see styles.xml): dark icons
 * over the page's light background, light icons over the dark one. Those items are read when the
 * window is created, and both activities keep running through a theme change, so this repeats the
 * resolved values for a window that is already up: the icon colour, the bar colours, and the window
 * background that shows behind the system bars.
 */
public final class SystemBars {

    /** Last px insets delivered to each chat WebView, keyed weakly so a destroyed page is collectable. */
    private static final WeakHashMap<WebView, int[]> chatInsetPx = new WeakHashMap<>();

    private SystemBars() {}

    /**
     * Lets the window draw behind the system bars: the chat WebView stays full-size and the page's
     * own wallpaper reaches the screen edges. Transparent, scrim-free bars keep Android from painting
     * a native strip over that wallpaper. The window background (boot icon during startup) is left
     * alone so the splash flow is unchanged.
     */
    public static void applyEdgeToEdge(Activity activity) {
        Window window = activity.getWindow();
        WindowCompat.setDecorFitsSystemWindows(window, false);
        // A recreated activity insets its content root by the status and nav bars anyway
        // (FitWindowsLinearLayout padding, re-applied on every insets dispatch); these legacy
        // layout flags are what actually keep the chat full-height after a surface recovery.
        @SuppressWarnings("deprecation")
        int layout = View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION;
        window.getDecorView().setSystemUiVisibility(window.getDecorView().getSystemUiVisibility() | layout);
        window.setStatusBarColor(Color.TRANSPARENT);
        window.setNavigationBarColor(Color.TRANSPARENT);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            // Without this the system adds a translucent scrim behind a transparent navigation bar.
            window.setStatusBarContrastEnforced(false);
            window.setNavigationBarContrastEnforced(false);
        }
        applyIconAppearance(activity);
    }

    /**
     * Keeps WebView content clear of the system bars. A WebView reports no CSS safe-area
     * insets, so the viewport itself is inset: status bar above, navigation bar or IME below.
     * Used for App previews, whose third-party content must not be obscured by the bars.
     */
    public static void insetContent(View view) {
        ViewCompat.setOnApplyWindowInsetsListener(view, (target, windowInsets) -> {
            int top = windowInsets.getInsets(WindowInsetsCompat.Type.statusBars()).top;
            int bottom = Math.max(
                    windowInsets.getInsets(WindowInsetsCompat.Type.navigationBars()).bottom,
                    windowInsets.getInsets(WindowInsetsCompat.Type.ime()).bottom);
            ViewGroup.MarginLayoutParams layout = (ViewGroup.MarginLayoutParams) target.getLayoutParams();
            if (layout.topMargin != top || layout.bottomMargin != bottom) {
                layout.topMargin = top;
                layout.bottomMargin = bottom;
                target.setLayoutParams(layout);
            }
            return windowInsets;
        });
        ViewCompat.requestApplyInsets(view);
    }

    /**
     * Leaves the chat WebView full-size (edge to edge) and reports the system bar heights to the page
     * as CSS variables instead. The page owns its safe areas through
     * {@code --system-inset-top} and {@code --system-inset-bottom}, which also avoids a relayout of
     * the whole WebView whenever an inset changes.
     */
    public static void useChatInsets(WebView webView) {
        ViewCompat.setOnApplyWindowInsetsListener(webView, (target, windowInsets) -> {
            int top = windowInsets.getInsets(WindowInsetsCompat.Type.statusBars()).top;
            int bottom = Math.max(
                    windowInsets.getInsets(WindowInsetsCompat.Type.navigationBars()).bottom,
                    windowInsets.getInsets(WindowInsetsCompat.Type.ime()).bottom);
            int[] previous = chatInsetPx.get(webView);
            if (previous == null || previous[0] != top || previous[1] != bottom) {
                chatInsetPx.put(webView, new int[]{top, bottom});
                writeChatInsets(webView, top, bottom);
            }
            return windowInsets;
        });
        ViewCompat.requestApplyInsets(webView);
    }

    /**
     * Reapplies the known bar heights after a page load or resume, and asks for a fresh inset pass.
     * A newly loaded document starts with the CSS defaults, so the variables must be set again.
     */
    public static void refreshChatInsets(WebView webView) {
        int[] insets = chatInsetPx.get(webView);
        if (insets != null) writeChatInsets(webView, insets[0], insets[1]);
        ViewCompat.requestApplyInsets(webView);
    }

    private static void writeChatInsets(WebView webView, int topPx, int bottomPx) {
        float density = webView.getResources().getDisplayMetrics().density;
        if (density <= 0f) density = 1f;
        webView.evaluateJavascript(
                "(function(){var s=document.documentElement.style;"
                        + "s.setProperty('--system-inset-top','" + Float.toString(topPx / density) + "px');"
                        + "s.setProperty('--system-inset-bottom','" + Float.toString(bottomPx / density) + "px');"
                        + "})()",
                null);
    }

    /** Page-chosen icon colour for the wallpaper on screen; null follows the system theme. */
    private static Boolean lightIconsOverride = null;

    public static void setLightIcons(Activity activity, Boolean lightIcons) {
        lightIconsOverride = lightIcons;
        applyIconAppearance(activity);
    }

    /** A third-party preview owns the bars while it is visible, so it keeps the system theme.
     *  The preview is inset below the status bar, so the window background fills the strip above
     *  it; it must follow the current theme too, including after a configuration change. */
    public static void usePreviewAppearance(Activity activity) {
        Window window = activity.getWindow();
        applyIconFlags(activity, !activity.getResources().getBoolean(R.bool.light_system_bar_icons));
        window.setBackgroundDrawable(new ColorDrawable(ContextCompat.getColor(activity, R.color.boot_bg)));
        window.setStatusBarColor(Color.TRANSPARENT);
        window.setNavigationBarColor(Color.TRANSPARENT);
    }

    public static void applyPageAppearance(Activity activity) {
        applyIconAppearance(activity);
    }

    public static void followTheme(Activity activity) {
        Window window = activity.getWindow();
        // Dark icons on the light page, light icons on the dark one, read from the night-qualified
        // theme items. The bars themselves stay transparent so the page wallpaper shows through.
        applyIconAppearance(activity);
        // A window that is already up carries the boot drawable only until its page shows, so from here
        // a flat page colour is all the background needs to be.
        window.setBackgroundDrawable(new ColorDrawable(ContextCompat.getColor(activity, R.color.boot_bg)));
        window.setStatusBarColor(Color.TRANSPARENT);
        window.setNavigationBarColor(Color.TRANSPARENT);
    }
    private static void applyIconAppearance(Activity activity) {
        applyIconFlags(activity, lightIconsOverride != null ? lightIconsOverride
                : !activity.getResources().getBoolean(R.bool.light_system_bar_icons));
    }

    private static void applyIconFlags(Activity activity, boolean lightIcons) {
        Window window = activity.getWindow();
        WindowInsetsControllerCompat systemBars = WindowCompat.getInsetsController(window, window.getDecorView());
        systemBars.setAppearanceLightStatusBars(!lightIcons);
        systemBars.setAppearanceLightNavigationBars(!lightIcons);
    }
}
