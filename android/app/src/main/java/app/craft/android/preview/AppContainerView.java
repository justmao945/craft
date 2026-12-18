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
import android.widget.TextView;

import androidx.core.content.ContextCompat;

/** The one system-owned navigation container shared by every visible App. App code owns only the
 *  WebView content below this header; Back and Exit to desktop stay outside the App's DOM. */
public final class AppContainerView extends FrameLayout {
    private static final int HEADER_DP = 56;
    private static final int ACTION_DP = 48;

    private final FrameLayout insetHost;
    private final FrameLayout contentHost;
    private final FrameLayout header;
    /** The App's own last frame, over header and content, until its page has committed a new one. */
    private final ImageView cover;
    private boolean drawn;

    public AppContainerView(Context context, String title, Runnable onBack, Runnable onExit) {
        super(context);
        int ink = ContextCompat.getColor(context, R.color.app_shell_ink);
        // Nothing is drawn until the App has pixels: an opening or resuming App must never show
        // an empty surface in the boot colour.
        setBackgroundColor(android.graphics.Color.TRANSPARENT);

        // The full-screen root paints the system-bar regions. Only this inner host is inset, so
        // chat/desktop pixels can never show through above or below the App.
        insetHost = new FrameLayout(context);
        addView(insetHost, new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT));

        contentHost = new FrameLayout(context);
        LayoutParams contentParams = new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT);
        contentParams.topMargin = dp(HEADER_DP);
        insetHost.addView(contentHost, contentParams);

        header = new FrameLayout(context);
        insetHost.addView(header, new LayoutParams(LayoutParams.MATCH_PARENT, dp(HEADER_DP), Gravity.TOP));
        header.setVisibility(View.INVISIBLE);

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

        cover = new ImageView(context);
        cover.setScaleType(ImageView.ScaleType.FIT_XY);
        cover.setVisibility(View.GONE);
        addView(cover, new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT));
    }

    /** Called after the root is attached; requesting insets before that is a no-op on some devices. */
    public void applySystemInsets() {
        SystemBars.insetContent(insetHost);
    }

    public void setAppContent(View content) {
        contentHost.addView(content, new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT));
    }

    /** Whether the container paints its own colour and header. An undrawn container shows only
     *  what the App page itself painted, so it can wait for that page's first frame unseen. */
    public void setDrawn(boolean value) {
        if (drawn == value) return;
        drawn = value;
        setBackgroundColor(value ? ContextCompat.getColor(getContext(), R.color.boot_bg)
                : android.graphics.Color.TRANSPARENT);
        header.setVisibility(value ? View.VISIBLE : View.INVISIBLE);
    }

    public boolean isDrawn() {
        return drawn;
    }

    /** Shows the App's previous frame exactly where the App will draw, so a resuming or reopened
     *  App slides in complete instead of empty. */
    public void showFrame(android.graphics.Bitmap frame) {
        if (frame == null) return;
        cover.setImageBitmap(frame);
        cover.setVisibility(View.VISIBLE);
    }

    public void hideFrame() {
        cover.setVisibility(View.GONE);
        cover.setImageBitmap(null);
    }

    public boolean isFrameShown() {
        return cover.getVisibility() == View.VISIBLE;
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
