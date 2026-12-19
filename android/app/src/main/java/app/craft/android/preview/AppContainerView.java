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
import android.widget.TextView;

import androidx.core.content.ContextCompat;

/** A standard full-screen App page: a plain top bar with Back and the App title, and the App's
 *  WebView below it. Back stays outside the App's DOM. */
public final class AppContainerView extends FrameLayout {
    private static final int HEADER_DP = 56;
    private static final int ACTION_DP = 48;

    private final FrameLayout insetHost;
    private final FrameLayout contentHost;

    public AppContainerView(Context context, String title, Runnable onBack) {
        super(context);
        int ink = ContextCompat.getColor(context, R.color.app_shell_ink);
        setBackgroundColor(ContextCompat.getColor(context, R.color.boot_bg));

        // Only this inner host is inset, so chat pixels can never show above or below the App.
        insetHost = new FrameLayout(context);
        addView(insetHost, new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT));

        contentHost = new FrameLayout(context);
        LayoutParams contentParams = new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT);
        contentParams.topMargin = dp(HEADER_DP);
        insetHost.addView(contentHost, contentParams);

        FrameLayout header = new FrameLayout(context);
        insetHost.addView(header, new LayoutParams(LayoutParams.MATCH_PARENT, dp(HEADER_DP), Gravity.TOP));

        TextView titleView = new TextView(context);
        titleView.setText(title);
        titleView.setTextColor(ink);
        titleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18);
        titleView.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        titleView.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
        titleView.setSingleLine(true);
        titleView.setEllipsize(TextUtils.TruncateAt.END);
        LayoutParams titleParams = new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT);
        titleParams.setMarginStart(dp(56));
        titleParams.setMarginEnd(dp(16));
        header.addView(titleView, titleParams);

        View divider = new View(context);
        divider.setBackgroundColor(ContextCompat.getColor(context, R.color.app_shell_line));
        header.addView(divider, new LayoutParams(LayoutParams.MATCH_PARENT, 1, Gravity.BOTTOM));

        ImageButton back = new ImageButton(context);
        back.setImageResource(R.drawable.app_nav_back);
        back.setColorFilter(ink);
        back.setContentDescription(context.getString(R.string.app_nav_back));
        back.setPadding(dp(12), dp(12), dp(12), dp(12));
        TypedValue background = new TypedValue();
        context.getTheme().resolveAttribute(android.R.attr.selectableItemBackgroundBorderless, background, true);
        back.setBackgroundResource(background.resourceId);
        back.setOnClickListener(view -> onBack.run());
        LayoutParams backParams = new LayoutParams(dp(ACTION_DP), dp(ACTION_DP), Gravity.START | Gravity.CENTER_VERTICAL);
        backParams.setMarginStart(dp(2));
        header.addView(back, backParams);
    }

    /** Called after the root is attached; requesting insets before that is a no-op on some devices. */
    public void applySystemInsets() {
        SystemBars.insetContent(insetHost);
    }

    public void setAppContent(View content) {
        contentHost.addView(content, new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT));
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
