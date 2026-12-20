package app.craft.android.ui;

import app.craft.android.MainActivity;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** The page's half of the launch handshake. It reports once the restored chat has drawn, which lets
 *  MainActivity fade the system splash out over finished content instead of a blank first frame. */
@CapacitorPlugin(name = "CraftLaunch")
public final class CraftLaunchPlugin extends Plugin {

    @PluginMethod
    public void ready(PluginCall call) {
        MainActivity activity = MainActivity.peek();
        if (activity == null) {
            call.reject("Kaiwu Craft has no window yet");
            return;
        }
        getBridge().executeOnMainThread(activity::onPageSettled);
        call.resolve();
    }
}
