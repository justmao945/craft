package app.craft.android;

import android.content.res.ColorStateList;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Handler;
import android.os.Looper;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.PopupWindow;
import android.widget.TextView;
import android.widget.Toast;

import androidx.core.content.ContextCompat;
import androidx.core.widget.ImageViewCompat;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * The preview bar's popup menu: develop the work, keep it in quick access, or uninstall its
 * release (two taps, the first arms the row for three seconds).
 */
final class PreviewMenu {
    private static final long UNINSTALL_CONFIRM_MS = 3000;

    private final PreviewActivity activity;
    private final Handler menuHandler = new Handler(Looper.getMainLooper());
    private PopupWindow menuPopup;
    /** Puts the uninstall row back into its resting state while its menu stays open. */
    private Runnable pendingUninstallRevert;

    PreviewMenu(PreviewActivity activity) {
        this.activity = activity;
    }

    /** The bar's menu: develop the work, keep it in quick access, or uninstall its release. */
    void show(View anchor) {
        if (menuPopup != null && menuPopup.isShowing()) {
            dismiss();
            return;
        }
        boolean pinned = isPinned();
        LinearLayout content = new LinearLayout(activity);
        content.setOrientation(LinearLayout.VERTICAL);
        int padding = activity.dp(7);
        content.setPadding(padding, padding, padding, padding);

        if (activity.gift != null && (activity.gift.hasWorkspace || activity.gift.squareId != null)) {
            addRow(content, R.drawable.ic_menu_code, activity.getString(R.string.preview_develop), true, false, view -> {
                // The conversation opens behind this window, so close it first.
                dismiss();
                activity.finish();
                CraftRuntimePlugin.emitPreviewAction("develop", activity.giftId);
            });
        }

        addRow(content, R.drawable.ic_menu_pin,
                activity.getString(pinned ? R.string.preview_unpin : R.string.preview_pin), false, false, view -> {
                    CraftRuntimePlugin.emitPreviewAction(pinned ? "unpin" : "pin", activity.giftId);
                    Toast.makeText(activity, pinned ? R.string.preview_unpinned : R.string.preview_pinned,
                            Toast.LENGTH_SHORT).show();
                    dismiss();
                });

        if (activity.gift != null && activity.gift.releaseSnapshotId != null) {
            addUninstallRow(content);
        }

        int screenWidth = activity.getResources().getDisplayMetrics().widthPixels;
        int width = Math.min(activity.dp(300), screenWidth - activity.dp(28));
        content.measure(View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED));

        menuPopup = new PopupWindow(content, width, content.getMeasuredHeight(), true);
        menuPopup.setBackgroundDrawable(ContextCompat.getDrawable(activity, R.drawable.menu_bg));
        menuPopup.setOutsideTouchable(true);
        menuPopup.setElevation(activity.dp(16));
        menuPopup.setAnimationStyle(R.style.PreviewMenuAnimation);
        menuPopup.setOnDismissListener(() -> {
            if (pendingUninstallRevert != null) {
                menuHandler.removeCallbacks(pendingUninstallRevert);
                pendingUninstallRevert = null;
            }
        });

        View bar = activity.findViewById(R.id.preview_bar);
        int[] location = new int[2];
        bar.getLocationOnScreen(location);
        int barBottom = location[1] + bar.getHeight();
        menuPopup.showAtLocation(anchor, Gravity.TOP | Gravity.END, activity.dp(14), barBottom + activity.dp(6));
    }

    /** A menu row: 18dp icon, label, and an optional trailing chevron. */
    private LinearLayout addRow(LinearLayout parent, int iconRes, CharSequence label, boolean chevron,
            boolean danger, View.OnClickListener listener) {
        LinearLayout row = new LinearLayout(activity);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setMinimumHeight(activity.dp(45));
        row.setPadding(activity.dp(10), activity.dp(8), activity.dp(10), activity.dp(8));
        row.setBackgroundResource(R.drawable.menu_row_bg);
        row.setOnClickListener(listener);

        ImageView icon = new ImageView(activity);
        row.addView(icon, new LinearLayout.LayoutParams(activity.dp(18), activity.dp(18)));
        icon.setImageResource(iconRes);
        ImageViewCompat.setImageTintList(icon, ColorStateList.valueOf(ContextCompat.getColor(activity,
                danger ? R.color.preview_danger : R.color.preview_ink_2)));

        TextView text = new TextView(activity);
        LinearLayout.LayoutParams textParams =
                new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        textParams.setMarginStart(activity.dp(11));
        row.addView(text, textParams);
        text.setText(label);
        text.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        text.setTextColor(ContextCompat.getColor(activity, danger ? R.color.preview_danger : R.color.preview_ink));
        text.setMaxLines(1);
        text.setEllipsize(TextUtils.TruncateAt.END);

        if (chevron) {
            ImageView arrow = new ImageView(activity);
            row.addView(arrow, new LinearLayout.LayoutParams(activity.dp(15), activity.dp(15)));
            arrow.setImageResource(R.drawable.ic_menu_chevron);
            ImageViewCompat.setImageTintList(arrow,
                    ColorStateList.valueOf(ContextCompat.getColor(activity, R.color.preview_ink_3)));
        }

        parent.addView(row, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        return row;
    }

    /** Uninstall needs two taps: the first turns the row into its confirming state for a moment. */
    private void addUninstallRow(LinearLayout parent) {
        final boolean[] confirming = {false};
        final LinearLayout[] rowRef = new LinearLayout[1];
        final TextView[] labelRef = new TextView[1];
        rowRef[0] = addRow(parent, R.drawable.ic_menu_trash, activity.getString(R.string.preview_uninstall),
                false, true, view -> {
                    if (!confirming[0]) {
                        confirming[0] = true;
                        labelRef[0].setText(R.string.preview_uninstall_confirm);
                        labelRef[0].setTypeface(null, Typeface.BOLD);
                        GradientDrawable danger = new GradientDrawable();
                        danger.setColor(ContextCompat.getColor(activity, R.color.preview_danger_soft));
                        danger.setCornerRadius(activity.dp(11));
                        rowRef[0].setBackground(danger);
                        pendingUninstallRevert = () -> {
                            confirming[0] = false;
                            labelRef[0].setText(R.string.preview_uninstall);
                            labelRef[0].setTypeface(null, Typeface.NORMAL);
                            rowRef[0].setBackgroundResource(R.drawable.menu_row_bg);
                            pendingUninstallRevert = null;
                        };
                        menuHandler.postDelayed(pendingUninstallRevert, UNINSTALL_CONFIRM_MS);
                        return;
                    }
                    // The app removes the release and shows its own toast; close the window first.
                    dismiss();
                    activity.finish();
                    CraftRuntimePlugin.emitPreviewAction("uninstall", activity.giftId);
                });
        labelRef[0] = (TextView) rowRef[0].getChildAt(1);
    }

    /** Closes the menu and cancels a pending uninstall confirmation. */
    void dismiss() {
        if (pendingUninstallRevert != null) {
            menuHandler.removeCallbacks(pendingUninstallRevert);
            pendingUninstallRevert = null;
        }
        if (menuPopup != null) {
            menuPopup.dismiss();
            menuPopup = null;
        }
    }

    /** Quick access is the app's own state (session.json, `pinned`), read here only to label the menu. */
    private boolean isPinned() {
        if (activity.giftId == null) {
            return false;
        }
        try {
            JSONArray pinned = new JSONObject(activity.store.readSession()).optJSONArray("pinned");
            if (pinned != null) {
                for (int i = 0; i < pinned.length(); i++) {
                    if (activity.giftId.equals(pinned.optString(i))) {
                        return true;
                    }
                }
            }
        } catch (Exception ignored) {
            // an unreadable session pins nothing; the choice still reaches the app
        }
        return false;
    }
}
