package app.craft.android;

import android.app.Activity;
import android.content.Intent;
import android.content.res.ColorStateList;
import android.content.res.Configuration;
import android.os.Bundle;
import android.widget.TextView;

import androidx.core.content.ContextCompat;
import androidx.core.widget.ImageViewCompat;

import java.lang.ref.WeakReference;

/**
 * Standalone native preview under a back bar. {@link PreviewRenderer} owns the Gift page and its
 * driver operations, so the same code also serves off-screen agent debugging.
 */
public class PreviewActivity extends Activity {


    public static final String EXTRA_GIFT_ID = "giftId";
    public static final String EXTRA_ENVIRONMENT = "environment";
    public static final String EXTRA_TITLE = "title";


    private static WeakReference<PreviewActivity> currentRef;
    PreviewRenderer renderer;
    CraftStore store;


    /** Current preview instance, or null while none is open. */
    public static PreviewActivity peek() {
        return currentRef == null ? null : currentRef.get();
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        currentRef = new WeakReference<>(this);
        store = new CraftStore(getApplicationContext());
        setContentView(R.layout.activity_preview);
        renderer = new PreviewRenderer(this, findViewById(R.id.preview_web), store);
        findViewById(R.id.preview_back).setOnClickListener(view -> finish());
        applyBarTheme();
        SystemBars.insetContent(findViewById(R.id.preview_root));
        applyIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        applyIntent(intent);
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        SystemBars.followTheme(this);
        applyBarTheme();
    }

    @Override
    protected void onDestroy() {
        renderer.destroy();
        if (currentRef != null && currentRef.get() == this) {
            currentRef.clear();
        }
        super.onDestroy();
    }

    /** Loads (or reloads) the build described by the intent extras. */
    public void applyIntent(Intent intent) {
        String giftId = intent.getStringExtra(EXTRA_GIFT_ID);
        String environment = intent.getStringExtra(EXTRA_ENVIRONMENT);
        String title = intent.getStringExtra(EXTRA_TITLE);
        String name = title == null || title.trim().isEmpty() ? "Craft Preview" : title.trim();
        setTitle(name);
        ((TextView) findViewById(R.id.preview_title)).setText(name);
        renderer.load(giftId, environment);
    }


    /** Colours of the bar carry night qualifiers, and the window lives through a theme change. */
    private void applyBarTheme() {
        findViewById(R.id.preview_bar).setBackgroundColor(ContextCompat.getColor(this, R.color.boot_bg));
        ((TextView) findViewById(R.id.preview_title)).setTextColor(ContextCompat.getColor(this, R.color.preview_ink));
        ImageViewCompat.setImageTintList(findViewById(R.id.preview_back),
                ColorStateList.valueOf(ContextCompat.getColor(this, R.color.preview_ink)));
    }


}
