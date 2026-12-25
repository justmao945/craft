package app.craft.android.ui;

import android.content.Context;
import android.view.View;

import com.getcapacitor.CapacitorWebView;

import app.craft.android.agent.CraftForegroundPlugin;

/**
 * The chat WebView. Chromium derives page visibility from the view hierarchy's window visibility;
 * when the Activity stops (screen off or background), Chromium marks the page hidden and its
 * background freezing throttles timers and queues native event delivery. While an agent works,
 * keep the page visible so JS and Capacitor events keep running, then restore the real window
 * visibility when work ends even if the Activity is still in the background.
 */
public final class ChatWebView extends CapacitorWebView {
    private int actualWindowVisibility = View.VISIBLE;
    private Integer deliveredWindowVisibility;
    private boolean pausePending;
    private boolean pausedByWork;
    private boolean timersPausePending;
    private boolean timersPausedByWork;

    public ChatWebView(Context context) {
        super(context, null);
    }

    @Override
    protected void onWindowVisibilityChanged(int visibility) {
        actualWindowVisibility = visibility;
        deliverWindowVisibility();
    }

    private void deliverWindowVisibility() {
        int next = CraftForegroundPlugin.isWorkActive() ? View.VISIBLE : actualWindowVisibility;
        if (deliveredWindowVisibility != null && deliveredWindowVisibility == next) return;
        deliveredWindowVisibility = next;
        super.onWindowVisibilityChanged(next);
    }

    @Override
    public void onPause() {
        if (CraftForegroundPlugin.isWorkActive()) {
            pausePending = true;
            return;
        }
        pausePending = false;
        pausedByWork = false;
        super.onPause();
    }

    @Override
    public void onResume() {
        pausePending = false;
        pausedByWork = false;
        super.onResume();
    }

    @Override
    public void pauseTimers() {
        if (CraftForegroundPlugin.isWorkActive()) {
            timersPausePending = true;
            return;
        }
        timersPausePending = false;
        timersPausedByWork = false;
        super.pauseTimers();
    }

    @Override
    public void resumeTimers() {
        timersPausePending = false;
        timersPausedByWork = false;
        super.resumeTimers();
    }

    /** Called when the page's background-work hold or Activity visibility changes. */
    public void syncWorkActive() {
        deliverWindowVisibility();
        if (CraftForegroundPlugin.isWorkActive()) {
            if (pausedByWork) {
                pausedByWork = false;
                super.onResume();
            }
            if (timersPausedByWork) {
                timersPausedByWork = false;
                super.resumeTimers();
            }
            return;
        }
        if (pausePending) {
            pausePending = false;
            pausedByWork = true;
            super.onPause();
        }
        if (timersPausePending) {
            timersPausePending = false;
            timersPausedByWork = true;
            super.pauseTimers();
        }
    }
}
