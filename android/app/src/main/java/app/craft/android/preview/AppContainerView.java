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

/** The one system-owned navigation container shared by every visible App. App code owns only the
 *  WebView content below this header; Back and Exit to desktop stay outside the App's DOM. */
public final class AppContainerView extends FrameLayout {
    private static final int HEADER_DP = 56;
    private static final int ACTION_DP = 48;

    private final FrameLayout insetHost;
    private final FrameLayout contentHost;

    public AppContainerView(Context context, String title, Runnable onBack, Runnable onExit) {
        super(context);
        int ink = ContextCompat.getColor(context, R.color.app_shell_ink);
        setBackgroundColor(ContextCompat.getColor(context, R.color.boot_bg));

        // The full-screen root paints the system-bar regions. Only this inner host is inset, so
        // chat/desktop pixels can never show through above or below the App.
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
        titleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 17);
        titleView.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        titleView.setGravity(Gravity.CENTER);
        titleView.setSingleLine(true);
        titleView.setEllipsize(TextUtils.TruncateAt.END);
        LayoutParams titleParams = new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT);
        titleParams.setMarginStart(dp(HEADER_DP));
        titleParams.setMarginEnd(dp(HEADER_DP));
        header.addView(titleView, titleParams);

        ImageButton back = action(context, R.drawable.app_nav_back, R.string.app_nav_back, ink, onBack);
        LayoutParams backParams = new LayoutParams(dp(ACTION_DP), dp(ACTION_DP), Gravity.START | Gravity.CENTER_VERTICAL);
        backParams.setMarginStart(dp(4));
        header.addView(back, backParams);

        ImageButton exit = action(context, R.drawable.app_nav_exit, R.string.app_nav_exit, ink, onExit);
        LayoutParams exitParams = new LayoutParams(dp(ACTION_DP), dp(ACTION_DP), Gravity.END | Gravity.CENTER_VERTICAL);
        exitParams.setMarginEnd(dp(4));
        header.addView(exit, exitParams);
    }

    /** Called after the root is attached; requesting insets before that is a no-op on some devices. */
    public void applySystemInsets() {
        SystemBars.insetContent(insetHost);
    }

    public void setAppContent(View content) {
        contentHost.addView(content, new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT));
    }

    private ImageButton action(Context context, int icon, int label, int ink, Runnable onClick) {
        ImageButton button = new ImageButton(context);
        button.setImageResource(icon);
        button.setColorFilter(ink);
        button.setContentDescription(context.getString(label));
        button.setPadding(dp(12), dp(12), dp(12), dp(12));
        TypedValue background = new TypedValue();
        context.getTheme().resolveAttribute(android.R.attr.selectableItemBackgroundBorderless, background, true);
        button.setBackgroundResource(background.resourceId);
        button.setOnClickListener(view -> onClick.run());
        return button;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
