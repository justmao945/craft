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
import android.widget.ScrollView;
import android.widget.TextView;

import androidx.core.content.ContextCompat;

import org.json.JSONObject;

import java.text.DateFormat;
import java.util.ArrayList;
import java.util.Date;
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
    private final LinearLayout versionSection;
    private final LinearLayout versionList;
    private final List<VersionRow> versionRows = new ArrayList<>();
    private final String selectedBuildId;
    private final VersionListener versionListener;
    private final MenuVisibilityListener menuVisibilityListener;
    private boolean menuOpen;
    private boolean contentShown;
    private boolean revealed;
    private Runnable onRevealed;
    private final Runnable loadingReveal = this::revealLoading;

    public interface VersionListener {
        void onVersionSelected(String buildId, String environment);
    }

    public interface MenuVisibilityListener {
        void onMenuVisibilityChanged(boolean open);
    }

    public static final class VersionOption {
        public final String buildId;
        public final String environment;
        public final String message;
        public final long createdAt;
        public final boolean draft;
        public final boolean currentRelease;

        public VersionOption(String buildId, String environment, String message, long createdAt, boolean draft, boolean currentRelease) {
            this.buildId = buildId;
            this.environment = environment;
            this.message = message == null ? "" : message;
            this.createdAt = createdAt;
            this.draft = draft;
            this.currentRelease = currentRelease;
        }
    }

    private static final class VersionRow {
        final VersionOption option;
        final LinearLayout container;
        final TextView title;
        final TextView subtitle;
        final TextView check;

        VersionRow(VersionOption option, LinearLayout container, TextView title, TextView subtitle, TextView check) {
            this.option = option;
            this.container = container;
            this.title = title;
            this.subtitle = subtitle;
            this.check = check;
        }
    }

    public AppContainerView(Context context, String appId, String title, JSONObject icon,
                            String selectedBuildId, List<VersionOption> versions,
                            Runnable onExit, VersionListener versionListener,
                            MenuVisibilityListener menuVisibilityListener) {
        super(context);
        this.appId = appId == null ? "" : appId;
        this.selectedBuildId = selectedBuildId == null ? "" : selectedBuildId;
        this.versionListener = versionListener;
        this.menuVisibilityListener = menuVisibilityListener;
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

        List<VersionOption> options = versions == null ? new ArrayList<>() : versions;
        versionSection = new LinearLayout(context);
        versionSection.setOrientation(LinearLayout.VERTICAL);
        versionSection.setPadding(dp(16), dp(4), dp(16), 0);
        menuPanel.addView(versionSection, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));

        TextView versionLabel = new TextView(context);
        versionLabel.setText(R.string.app_menu_version);
        versionLabel.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f);
        versionLabel.setGravity(Gravity.START);
        versionLabel.setPadding(dp(2), 0, dp(2), dp(6));
        menuSecondaryText.add(versionLabel);
        versionSection.addView(versionLabel, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));

        ScrollView versionScroll = new ScrollView(context);
        versionScroll.setVerticalScrollBarEnabled(false);
        versionList = new LinearLayout(context);
        versionList.setOrientation(LinearLayout.VERTICAL);
        versionScroll.addView(versionList, new ScrollView.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));
        int visibleRows = Math.min(Math.max(options.size(), 1), 4);
        versionSection.addView(versionScroll, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(visibleRows * 48)));
        for (VersionOption option : options) {
            VersionRow row = createVersionRow(context, option);
            versionRows.add(row);
            versionList.addView(row.container, new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT, dp(48)));
        }
        versionSection.setVisibility(options.size() > 0 ? VISIBLE : GONE);

        updateMenuTheme();
    }

    private VersionRow createVersionRow(Context context, VersionOption option) {
        LinearLayout container = new LinearLayout(context);
        container.setOrientation(LinearLayout.HORIZONTAL);
        container.setGravity(Gravity.CENTER_VERTICAL);
        container.setPadding(dp(10), 0, dp(8), 0);
        container.setClickable(true);
        container.setFocusable(true);

        LinearLayout copy = new LinearLayout(context);
        copy.setOrientation(LinearLayout.VERTICAL);
        copy.setGravity(Gravity.CENTER_VERTICAL);
        container.addView(copy, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.MATCH_PARENT, 1f));

        TextView title = new TextView(context);
        title.setText(versionTitle(context, option));
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f);
        title.setMaxLines(1);
        title.setEllipsize(TextUtils.TruncateAt.END);
        title.setIncludeFontPadding(false);
        copy.addView(title, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));

        TextView subtitle = new TextView(context);
        subtitle.setText(versionSubtitle(context, option));
        subtitle.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f);
        subtitle.setMaxLines(1);
        subtitle.setEllipsize(TextUtils.TruncateAt.END);
        subtitle.setPadding(0, dp(3), 0, 0);
        copy.addView(subtitle, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));

        TextView check = new TextView(context);
        check.setText("\u2713");
        check.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f);
        check.setGravity(Gravity.CENTER);
        check.setIncludeFontPadding(false);
        container.addView(check, new LinearLayout.LayoutParams(dp(24), LinearLayout.LayoutParams.MATCH_PARENT));
        container.setOnClickListener(view -> selectVersion(option));
        return new VersionRow(option, container, title, subtitle, check);
    }

    private String versionTitle(Context context, VersionOption option) {
        if (option.draft) return context.getString(R.string.app_menu_draft);
        String message = option.message.trim();
        if (!message.isEmpty()) return message;
        return context.getString(option.currentRelease ? R.string.app_menu_release : R.string.app_menu_version);
    }

    private String versionSubtitle(Context context, VersionOption option) {
        if (option.draft) return context.getString(R.string.app_menu_unpublished);
        String date = option.createdAt > 0 ? formatVersionDate(option.createdAt) : context.getString(R.string.app_menu_release);
        return option.currentRelease ? date + " \u00b7 " + context.getString(R.string.app_menu_current) : date;
    }

    private static String formatVersionDate(long time) {
        return DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT).format(new Date(time));
    }

    private void selectVersion(VersionOption option) {
        if (option.buildId == null || option.buildId.equals(selectedBuildId)) {
            closeMenu();
            return;
        }
        if (versionListener == null) return;
        closeMenu();
        versionListener.onVersionSelected(option.buildId, option.environment);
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
        if (!menuOpen) {
            menuOpen = true;
            if (menuVisibilityListener != null) menuVisibilityListener.onMenuVisibilityChanged(true);
        }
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
        if (!menuOpen) return;
        menuOpen = false;
        if (menuVisibilityListener != null) menuVisibilityListener.onMenuVisibilityChanged(false);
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
        updateVersionRows();
    }

    private void updateVersionRows() {
        Context context = getContext();
        for (VersionRow row : versionRows) {
            boolean selected = row.option.buildId != null && row.option.buildId.equals(selectedBuildId);
            GradientDrawable background = new GradientDrawable();
            background.setCornerRadius(dp(10));
            background.setColor(ContextCompat.getColor(context,
                    selected ? R.color.app_sheet_track : android.R.color.transparent));
            row.container.setBackground(background);
            row.title.setTextColor(ContextCompat.getColor(context, R.color.app_shell_ink));
            row.title.setTypeface(Typeface.create("sans-serif", selected ? Typeface.BOLD : Typeface.NORMAL));
            row.subtitle.setTextColor(ContextCompat.getColor(context, R.color.preview_ink_2));
            row.check.setVisibility(selected ? VISIBLE : INVISIBLE);
            row.check.setTextColor(ContextCompat.getColor(context, R.color.app_sheet_accent));
        }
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
