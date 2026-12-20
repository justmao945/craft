package app.craft.android.preview;

import app.craft.android.R;
import app.craft.android.system.SystemAppManifest;
import app.craft.android.ui.SystemBars;

import android.content.Context;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

import androidx.core.content.ContextCompat;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/** The host supplies only the two floating capsule controls. Each App renders its own title and
 *  navigation; the capsule's More control opens a bottom sheet with the App's identity. */
public final class AppContainerView extends FrameLayout {
    private static final int ROW_DP = 32;
    private static final int MARGIN_DP = 10;
    private static final int SEGMENT_DP = 42;
    private static final int DISMISS_DP = 96;
    /** The page fades in over the chat this long once the App has painted. */
    private static final long REVEAL_MS = 220L;
    /** Only an open still without a painted frame after this long shows the loading mark. */
    private static final long LOADING_AFTER_MS = 350L;
    private static final long LOADING_FADE_MS = 160L;

    private final String appId;
    private final FrameLayout insetHost;
    private final FrameLayout contentHost;
    private final LinearLayout loadingLayer;
    private final FrameLayout menuLayer;
    private final LinearLayout menuPanel;
    private final View menuHandle;
    private final AppMark menuMark;
    private final List<TextView> menuPrimaryText = new ArrayList<>();
    private final List<TextView> menuSecondaryText = new ArrayList<>();
    private final LinearLayout versionRow;
    private final LinearLayout versionTrack;
    private final TextView versionRelease;
    private final TextView versionDraft;
    private final VersionListener versionListener;
    private String environment;
    private final boolean canSwitchVersion;
    private boolean contentShown;
    private boolean revealed;
    private Runnable onRevealed;
    private final Runnable loadingReveal = this::revealLoading;

    public interface VersionListener {
        void onVersionSelected(String environment);
    }

    public AppContainerView(Context context, String appId, String title, JSONObject icon,
                            String environment, boolean canSwitchVersion,
                            Runnable onExit, VersionListener versionListener) {
        super(context);
        this.appId = appId == null ? "" : appId;
        this.environment = "draft".equals(environment) ? "draft" : "release";
        this.canSwitchVersion = canSwitchVersion;
        this.versionListener = versionListener;
        // Nothing shows until the App has painted, or has taken too long to: the chat beneath never blinks.
        setVisibility(INVISIBLE);
        int ink = ContextCompat.getColor(context, R.color.app_shell_ink);
        setBackgroundColor(ContextCompat.getColor(context, R.color.boot_bg));

        insetHost = new FrameLayout(context);
        addView(insetHost, new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT));

        contentHost = new FrameLayout(context);
        contentHost.setAlpha(0f);
        insetHost.addView(contentHost, new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT));

        loadingLayer = new LinearLayout(context);
        loadingLayer.setOrientation(LinearLayout.VERTICAL);
        loadingLayer.setGravity(Gravity.CENTER);
        loadingLayer.setBackgroundColor(ContextCompat.getColor(context, R.color.boot_bg));
        loadingLayer.setClickable(true);
        loadingLayer.setContentDescription(context.getString(R.string.app_loading));
        insetHost.addView(loadingLayer, new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT));
        AppMark loadingMark = new AppMark(context, this.appId, title, 56, icon);
        loadingLayer.addView(loadingMark.tile, new LinearLayout.LayoutParams(dp(56), dp(56)));
        ProgressBar loadingSpinner = new ProgressBar(context, null, android.R.attr.progressBarStyleSmall);
        int spinnerTint = loadingMark.customBackground != 0
                ? loadingMark.customBackground : ContextCompat.getColor(context, toneDeep(this.appId));
        loadingSpinner.getIndeterminateDrawable().mutate().setTint(spinnerTint);
        LinearLayout.LayoutParams spinnerParams = new LinearLayout.LayoutParams(dp(22), dp(22));
        spinnerParams.gravity = Gravity.CENTER_HORIZONTAL;
        spinnerParams.topMargin = dp(16);
        loadingLayer.addView(loadingSpinner, spinnerParams);
        TextView loadingLabel = new TextView(context);
        loadingLabel.setText(R.string.app_loading);
        loadingLabel.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f);
        loadingLabel.setGravity(Gravity.CENTER);
        loadingLabel.setPadding(0, dp(8), 0, 0);
        menuSecondaryText.add(loadingLabel);
        loadingLayer.addView(loadingLabel, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT));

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
        more.setOnClickListener(view -> openMenu());
        capsule.addView(more, new LinearLayout.LayoutParams(dp(SEGMENT_DP), dp(ROW_DP - 2)));

        View capsuleDivider = new View(context);
        capsuleDivider.setBackgroundColor(ContextCompat.getColor(context, R.color.app_float_stroke));
        LinearLayout.LayoutParams capsuleDividerParams = new LinearLayout.LayoutParams(1, dp(16));
        capsuleDividerParams.gravity = Gravity.CENTER_VERTICAL;
        capsule.addView(capsuleDivider, capsuleDividerParams);

        ImageButton exit = capsuleButton(context, R.drawable.app_nav_close, R.string.app_nav_close, ink);
        exit.setOnClickListener(view -> {
            closeMenu();
            onExit.run();
        });
        capsule.addView(exit, new LinearLayout.LayoutParams(dp(SEGMENT_DP), dp(ROW_DP - 2)));

        menuLayer = new FrameLayout(context);
        menuLayer.setVisibility(GONE);
        menuLayer.setBackgroundColor(0x73000000);
        menuLayer.setClickable(true);
        menuLayer.setOnClickListener(view -> closeMenu());
        addView(menuLayer, new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT));

        menuPanel = new LinearLayout(context);
        menuPanel.setOrientation(LinearLayout.VERTICAL);
        menuPanel.setBackgroundResource(R.drawable.menu_sheet_bg);
        menuPanel.setElevation(dp(12));
        menuPanel.setPadding(0, dp(8), 0, dp(18));
        menuPanel.setVisibility(GONE);
        menuPanel.setClickable(true);
        LayoutParams menuParams = new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT, Gravity.BOTTOM);
        addView(menuPanel, menuParams);
        menuPanel.setOnTouchListener(this::dragMenu);

        menuHandle = new View(context);
        GradientDrawable handleBackground = new GradientDrawable();
        handleBackground.setCornerRadius(dp(2));
        menuHandle.setBackground(handleBackground);
        LinearLayout.LayoutParams handleParams = new LinearLayout.LayoutParams(dp(32), dp(4));
        handleParams.gravity = Gravity.CENTER_HORIZONTAL;
        handleParams.bottomMargin = dp(12);
        menuPanel.addView(menuHandle, handleParams);

        LinearLayout menuHeader = new LinearLayout(context);
        menuHeader.setOrientation(LinearLayout.HORIZONTAL);
        menuHeader.setGravity(Gravity.CENTER_VERTICAL);
        menuHeader.setPadding(dp(16), 0, dp(16), dp(16));
        menuPanel.addView(menuHeader, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));

        menuMark = new AppMark(context, this.appId, title, 46, icon);
        menuMark.tile.setContentDescription(null);
        menuHeader.addView(menuMark.tile, new LinearLayout.LayoutParams(dp(46), dp(46)));

        LinearLayout menuIdentity = new LinearLayout(context);
        menuIdentity.setOrientation(LinearLayout.VERTICAL);
        menuIdentity.setGravity(Gravity.START);
        LinearLayout.LayoutParams identityParams = new LinearLayout.LayoutParams(
                0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        identityParams.setMarginStart(dp(12));
        menuHeader.addView(menuIdentity, identityParams);

        TextView appName = new TextView(context);
        appName.setText(title);
        appName.setTextSize(TypedValue.COMPLEX_UNIT_SP, 17);
        appName.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        appName.setGravity(Gravity.START);
        appName.setMaxLines(2);
        appName.setEllipsize(TextUtils.TruncateAt.END);
        menuPrimaryText.add(appName);
        menuIdentity.addView(appName, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));

        boolean builtIn = SystemAppManifest.isSystemApp(context, this.appId);
        String description = SystemAppManifest.localizedDescription(context, this.appId);
        String builtInLabel = context.getString(R.string.app_menu_builtin);
        String detail = builtIn && !description.isEmpty()
                ? builtInLabel + " · " + description
                : !description.isEmpty() ? description : context.getString(R.string.app_menu_custom_detail);

        TextView identity = new TextView(context);
        identity.setText(detail);
        identity.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f);
        identity.setGravity(Gravity.START);
        identity.setMaxLines(2);
        identity.setEllipsize(TextUtils.TruncateAt.END);
        identity.setPadding(0, dp(3), 0, 0);
        menuSecondaryText.add(identity);
        menuIdentity.addView(identity, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));

        versionRow = new LinearLayout(context);
        versionRow.setOrientation(LinearLayout.HORIZONTAL);
        versionRow.setGravity(Gravity.CENTER_VERTICAL);
        versionRow.setPadding(dp(16), dp(4), dp(16), dp(2));
        menuPanel.addView(versionRow, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));

        TextView versionLabel = new TextView(context);
        versionLabel.setText(R.string.app_menu_version);
        versionLabel.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f);
        versionLabel.setGravity(Gravity.START);
        menuSecondaryText.add(versionLabel);
        versionRow.addView(versionLabel, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));

        versionTrack = new LinearLayout(context);
        versionTrack.setOrientation(LinearLayout.HORIZONTAL);
        versionTrack.setPadding(dp(3), dp(3), dp(3), dp(3));
        versionRow.addView(versionTrack, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT));

        versionRelease = versionOption(context, R.string.app_menu_release);
        versionDraft = versionOption(context, R.string.app_menu_draft);
        versionRelease.setOnClickListener(view -> selectEnvironment("release"));
        versionDraft.setOnClickListener(view -> selectEnvironment("draft"));
        versionTrack.addView(versionRelease, new LinearLayout.LayoutParams(dp(68), dp(30)));
        versionTrack.addView(versionDraft, new LinearLayout.LayoutParams(dp(68), dp(30)));
        versionRow.setVisibility(canSwitchVersion ? VISIBLE : GONE);

        updateMenuTheme();
    }

    private TextView versionOption(Context context, int label) {
        TextView option = new TextView(context);
        option.setText(label);
        option.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f);
        option.setGravity(Gravity.CENTER);
        option.setIncludeFontPadding(false);
        option.setClickable(true);
        option.setFocusable(true);
        return option;
    }

    private void selectEnvironment(String next) {
        if (next.equals(environment)) {
            closeMenu();
            return;
        }
        if (versionListener == null) return;
        closeMenu();
        versionListener.onVersionSelected(next);
    }

    /** Called after the root is attached; requesting insets before that is a no-op on some devices. */
    public void applySystemInsets() {
        SystemBars.insetContent(insetHost);
        SystemBars.insetContent(menuPanel);
    }

    public void setAppContent(View content) {
        contentHost.addView(content, new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT));
    }

    /** Runs once the page covers the chat, on its first show. */
    public void setOnRevealed(Runnable callback) {
        onRevealed = callback;
    }

    /** Starts the clock: an App still without a painted frame after LOADING_AFTER_MS gets the loading mark. */
    public void startLoadingReveal() {
        postDelayed(loadingReveal, LOADING_AFTER_MS);
    }

    /** The App's first painted frame. A fast open puts the content straight up and fades the page in over
     *  the chat; a slow one has the loading mark up already, so only that mark fades out. */
    public void showContent() {
        if (contentShown) return;
        contentShown = true;
        removeCallbacks(loadingReveal);
        contentHost.animate().cancel();
        contentHost.setAlpha(1f);
        if (revealed) {
            loadingLayer.animate().alpha(0f).setDuration(LOADING_FADE_MS)
                    .withEndAction(() -> loadingLayer.setVisibility(GONE)).start();
        } else {
            loadingLayer.setVisibility(GONE);
            reveal(REVEAL_MS);
        }
    }

    /** No caller may keep waiting on a page that was replaced or closed before it showed. */
    public void cancelReveal() {
        removeCallbacks(loadingReveal);
        animate().cancel();
        deliverRevealed();
    }

    private void revealLoading() {
        if (!contentShown) reveal(LOADING_FADE_MS);
    }

    private void reveal(long duration) {
        revealed = true;
        setVisibility(VISIBLE);
        setAlpha(0f);
        animate().alpha(1f).setDuration(duration).withEndAction(this::deliverRevealed).start();
    }

    private void deliverRevealed() {
        Runnable callback = onRevealed;
        onRevealed = null;
        if (callback != null) callback.run();
    }

    /** Back dismisses the sheet before the App or the host handles it. */
    public boolean handleBack() {
        if (menuLayer.getVisibility() != VISIBLE) return false;
        closeMenu();
        return true;
    }

    private boolean dragMenu(View view, MotionEvent event) {
        if (event.getActionMasked() == MotionEvent.ACTION_DOWN) {
            menuPanel.animate().cancel();
            menuPanel.setTag(event.getRawY());
            return true;
        }
        if (event.getActionMasked() == MotionEvent.ACTION_MOVE) {
            float startY = (Float) menuPanel.getTag();
            menuPanel.setTranslationY(Math.max(0, event.getRawY() - startY));
            return true;
        }
        if (event.getActionMasked() == MotionEvent.ACTION_UP) {
            float startY = (Float) menuPanel.getTag();
            if (event.getRawY() - startY > dp(DISMISS_DP)) closeMenu();
            else menuPanel.animate().translationY(0f).setDuration(180L).start();
            return true;
        }
        if (event.getActionMasked() == MotionEvent.ACTION_CANCEL) {
            menuPanel.animate().translationY(0f).setDuration(180L).start();
            return true;
        }
        return false;
    }

    private void openMenu() {
        updateMenuTheme();
        menuLayer.animate().cancel();
        menuPanel.animate().cancel();
        menuLayer.setClickable(true);
        menuLayer.setAlpha(0f);
        menuLayer.setVisibility(VISIBLE);
        menuLayer.animate().alpha(1f).setDuration(160L).start();
        menuPanel.setTranslationY(dp(220));
        menuPanel.setVisibility(VISIBLE);
        menuPanel.animate().translationY(0f).setDuration(220L).start();
    }

    private void closeMenu() {
        menuLayer.animate().cancel();
        menuPanel.animate().cancel();
        menuLayer.setClickable(false);
        menuLayer.animate().alpha(0f).setDuration(180L).start();
        menuPanel.animate().translationY(dp(220)).setDuration(220L).withEndAction(() -> {
            menuLayer.setVisibility(GONE);
            menuPanel.setVisibility(GONE);
            menuPanel.setTranslationY(0f);
        }).start();
    }

    private void updateMenuTheme() {
        Context context = getContext();
        int ink = ContextCompat.getColor(context, R.color.app_shell_ink);
        ((GradientDrawable) menuPanel.getBackground()).setColor(ContextCompat.getColor(context, R.color.app_sheet_bg));
        menuHandle.getBackground().setTint(ContextCompat.getColor(context, R.color.app_sheet_handle));
        for (TextView text : menuPrimaryText) text.setTextColor(ink);
        for (TextView text : menuSecondaryText) text.setTextColor(ContextCompat.getColor(context, R.color.preview_ink_2));
        GradientDrawable trackBackground = new GradientDrawable();
        trackBackground.setCornerRadius(dp(12));
        trackBackground.setColor(ContextCompat.getColor(context, R.color.app_sheet_track));
        versionTrack.setBackground(trackBackground);
        styleVersionOption(versionRelease, "release".equals(environment));
        styleVersionOption(versionDraft, "draft".equals(environment));
    }

    private void styleVersionOption(TextView option, boolean selected) {
        Context context = getContext();
        GradientDrawable background = new GradientDrawable();
        background.setCornerRadius(dp(9));
        background.setColor(ContextCompat.getColor(context,
                selected ? R.color.app_sheet_selected : android.R.color.transparent));
        option.setBackground(background);
        option.setTextColor(ContextCompat.getColor(context,
                selected ? R.color.app_shell_ink : R.color.preview_ink_2));
        option.setTypeface(Typeface.create("sans-serif", selected ? Typeface.BOLD : Typeface.NORMAL));
    }

    /** One App tile, the page's AppBadge in native form: the same tone and geometric glyph as the
     *  web component for built-in Apps, the App's custom icon when valid, or the initial otherwise. */
    private static final class AppMark {
        final FrameLayout tile;
        final ImageView icon;
        final TextView initial;
        final int customBackground;

        AppMark(Context context, String appId, String title, int sizeDp, JSONObject customIcon) {
            float density = context.getResources().getDisplayMetrics().density;
            tile = new FrameLayout(context);
            icon = new ImageView(context);
            icon.setScaleType(ImageView.ScaleType.FIT_CENTER);
            icon.setContentDescription(null);
            initial = new TextView(context);
            initial.setTextColor(Color.WHITE);
            initial.setGravity(Gravity.CENTER);
            initial.setTextSize(TypedValue.COMPLEX_UNIT_SP, sizeDp >= 52 ? 22 : 18);
            initial.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
            String trimmed = title == null ? "" : title.trim();
            initial.setText(trimmed.isEmpty() ? "?" : trimmed.substring(0, trimmed.offsetByCodePoints(0, 1)));
            int iconResource = builtInIcon(appId);
            AppIconDrawable custom = iconResource == 0 && customIcon != null
                    ? AppIconDrawable.create(customIcon) : null;
            customBackground = custom == null ? 0 : custom.backgroundColor;
            int glyphSize = Math.round(sizeDp * density);
            if (custom != null) {
                icon.setImageDrawable(custom);
                tile.addView(icon, new FrameLayout.LayoutParams(glyphSize, glyphSize, Gravity.CENTER));
            } else if (iconResource != 0) {
                icon.setImageResource(iconResource);
                tile.addView(icon, new FrameLayout.LayoutParams(glyphSize, glyphSize, Gravity.CENTER));
            } else {
                tile.addView(initial, new FrameLayout.LayoutParams(
                        FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
            }
            if (custom != null) {
                GradientDrawable background = new GradientDrawable();
                background.setColor(custom.backgroundColor);
                background.setCornerRadius(sizeDp * 0.27f * density);
                tile.setBackground(background);
                tile.setClipToOutline(true);
            } else {
                GradientDrawable background = new GradientDrawable(GradientDrawable.Orientation.TL_BR, new int[]{
                        ContextCompat.getColor(context, toneLight(appId)),
                        ContextCompat.getColor(context, toneDeep(appId))});
                background.setCornerRadius(sizeDp * 0.27f * density);
                tile.setBackground(background);
            }
        }
    }

    private static int builtInIcon(String appId) {
        if ("settings".equals(appId)) return R.drawable.app_icon_settings;
        if ("schedules".equals(appId)) return R.drawable.app_icon_schedules;
        if ("development".equals(appId)) return R.drawable.app_icon_development;
        return 0;
    }

    private static int toneLight(String appId) {
        if ("settings".equals(appId)) return R.color.app_tone_settings_hi;
        if ("schedules".equals(appId)) return R.color.app_tone_schedules_hi;
        if ("development".equals(appId)) return R.color.app_tone_development_hi;
        return R.color.app_tone_default_hi;
    }

    private static int toneDeep(String appId) {
        if ("settings".equals(appId)) return R.color.app_tone_settings_lo;
        if ("schedules".equals(appId)) return R.color.app_tone_schedules_lo;
        if ("development".equals(appId)) return R.color.app_tone_development_lo;
        return R.color.app_tone_default_lo;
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
