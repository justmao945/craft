package app.craft.android.preview;

import app.craft.android.R;
import app.craft.android.ui.SystemBars;

import android.content.Context;
import android.graphics.Typeface;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.core.content.ContextCompat;

/** The full-screen App page: the App's WebView fills the area below the status bar, under a
 * WeChat mini-program style floating navigation: a centered title and a capsule at the top right
 * with the More menu (reload) and the Exit button. */
public final class AppContainerView extends FrameLayout {
    private static final int ROW_DP = 32;
    private static final int MARGIN_DP = 10;
    private static final int SEGMENT_DP = 42;

    private final FrameLayout insetHost;
    private final FrameLayout contentHost;
    private final View menuDismiss;
    private final LinearLayout menuPanel;

    public AppContainerView(Context context, String title, Runnable onExit, Runnable onReload) {
        super(context);
        int ink = ContextCompat.getColor(context, R.color.app_shell_ink);
        setBackgroundColor(ContextCompat.getColor(context, R.color.boot_bg));

        // Only this inner host is inset, so the page stays below the status bar and above the nav bar.
        insetHost = new FrameLayout(context);
        addView(insetHost, new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT));

        contentHost = new FrameLayout(context);
        insetHost.addView(contentHost, new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT));

        menuDismiss = new View(context);
        menuDismiss.setVisibility(GONE);
        menuDismiss.setOnClickListener(view -> closeMenu());
        insetHost.addView(menuDismiss, new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT));

        TextView titleView = new TextView(context);
        titleView.setText(title);
        titleView.setTextColor(ink);
        titleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        titleView.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        titleView.setGravity(Gravity.CENTER);
        titleView.setSingleLine(true);
        titleView.setEllipsize(TextUtils.TruncateAt.END);
        LayoutParams titleParams = new LayoutParams(LayoutParams.MATCH_PARENT, dp(ROW_DP));
        titleParams.topMargin = dp(MARGIN_DP);
        titleParams.setMarginStart(dp(96));
        titleParams.setMarginEnd(dp(96));
        insetHost.addView(titleView, titleParams);

        LinearLayout capsule = new LinearLayout(context);
        capsule.setOrientation(LinearLayout.HORIZONTAL);
        capsule.setGravity(Gravity.CENTER_VERTICAL);
        capsule.setBackgroundResource(R.drawable.capsule_bg);
        capsule.setElevation(dp(4));
        LayoutParams capsuleParams = new LayoutParams(LayoutParams.WRAP_CONTENT, dp(ROW_DP), Gravity.END | Gravity.TOP);
        capsuleParams.topMargin = dp(MARGIN_DP);
        capsuleParams.setMarginEnd(dp(MARGIN_DP));
        insetHost.addView(capsule, capsuleParams);

        ImageButton more = capsuleButton(context, R.drawable.app_nav_more, R.string.app_nav_more, ink);
        more.setOnClickListener(view -> toggleMenu());
        capsule.addView(more, new LinearLayout.LayoutParams(dp(SEGMENT_DP), dp(ROW_DP - 2)));

        View divider = new View(context);
        divider.setBackgroundColor(ContextCompat.getColor(context, R.color.app_float_stroke));
        LinearLayout.LayoutParams dividerParams = new LinearLayout.LayoutParams(1, dp(16));
        dividerParams.gravity = Gravity.CENTER_VERTICAL;
        capsule.addView(divider, dividerParams);

        ImageButton exit = capsuleButton(context, R.drawable.app_nav_close, R.string.app_nav_close, ink);
        exit.setOnClickListener(view -> {
            closeMenu();
            onExit.run();
        });
        capsule.addView(exit, new LinearLayout.LayoutParams(dp(SEGMENT_DP), dp(ROW_DP - 2)));

        menuPanel = new LinearLayout(context);
        menuPanel.setOrientation(LinearLayout.VERTICAL);
        menuPanel.setBackgroundResource(R.drawable.menu_bg);
        menuPanel.setElevation(dp(6));
        menuPanel.setVisibility(GONE);
        LayoutParams menuParams = new LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT, Gravity.END | Gravity.TOP);
        menuParams.topMargin = dp(MARGIN_DP + ROW_DP + 6);
        menuParams.setMarginEnd(dp(MARGIN_DP));
        insetHost.addView(menuPanel, menuParams);

        TextView reload = new TextView(context);
        reload.setText(R.string.app_nav_reload);
        reload.setTextColor(ink);
        reload.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        reload.setPadding(dp(14), dp(10), dp(14), dp(10));
        reload.setClickable(true);
        reload.setOnClickListener(view -> {
            closeMenu();
            onReload.run();
        });
        menuPanel.addView(reload, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT));
    }

    /** Called after the root is attached; requesting insets before that is a no-op on some devices. */
    public void applySystemInsets() {
        SystemBars.insetContent(insetHost);
    }

    public void setAppContent(View content) {
        contentHost.addView(content, new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT));
    }

    private void toggleMenu() {
        boolean open = menuPanel.getVisibility() != VISIBLE;
        menuPanel.setVisibility(open ? VISIBLE : GONE);
        menuDismiss.setVisibility(open ? VISIBLE : GONE);
    }

    private void closeMenu() {
        menuPanel.setVisibility(GONE);
        menuDismiss.setVisibility(GONE);
    }

    private ImageButton capsuleButton(Context context, int icon, int label, int ink) {
        ImageButton button = new ImageButton(context);
        button.setImageResource(icon);
        button.setColorFilter(ink);
        button.setContentDescription(context.getString(label));
        button.setScaleType(ImageView.ScaleType.CENTER_INSIDE);
        button.setPadding(dp(9), dp(4), dp(9), dp(4));
        button.setBackground(null);
        return button;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
