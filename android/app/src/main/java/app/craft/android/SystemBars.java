package app.craft.android;

import android.app.Activity;
import android.graphics.drawable.ColorDrawable;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;

import androidx.core.content.ContextCompat;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

/**
 * The system bars follow the system theme through the theme's own items (see styles.xml): dark icons
 * over the page's light background, light icons over the dark one. Those items are read when the
 * window is created, and both activities keep running through a theme change, so this repeats the
 * resolved values for a window that is already up: the icon colour, the bar colours, and the window
 * background that shows behind the system bars.
 */
final class SystemBars {

    private SystemBars() {}

    /**
     * Keeps WebView content clear of the system bars. A WebView reports no CSS safe-area
     * insets, so the viewport itself is inset: status bar above, navigation bar or IME below.
     */
    static void insetContent(View view) {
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

    static void followTheme(Activity activity) {
        Window window = activity.getWindow();
        boolean lightIconsBackground = activity.getResources().getBoolean(R.bool.light_system_bar_icons);
        WindowInsetsControllerCompat systemBars = WindowCompat.getInsetsController(window, window.getDecorView());
        systemBars.setAppearanceLightStatusBars(lightIconsBackground);
        systemBars.setAppearanceLightNavigationBars(lightIconsBackground);
        // A window that is already up carries the boot drawable only until its page shows, so from here
        // a flat page colour is all the background needs to be.
        int page = ContextCompat.getColor(activity, R.color.boot_bg);
        window.setBackgroundDrawable(new ColorDrawable(page));
        window.setStatusBarColor(page);
        window.setNavigationBarColor(ContextCompat.getColor(activity, R.color.navigation_bar));
    }
}
