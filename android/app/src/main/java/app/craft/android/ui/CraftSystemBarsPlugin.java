package app.craft.android.ui;

import android.os.Handler;
import android.os.Looper;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Lets the page choose readable system-bar icons for the wallpaper currently on screen. */
@CapacitorPlugin(name = "CraftSystemBars")
public class CraftSystemBarsPlugin extends Plugin {

    @PluginMethod
    public void setLightIcons(PluginCall call) {
        Boolean lightIcons = call.getBoolean("value");
        new Handler(Looper.getMainLooper()).post(() -> {
            SystemBars.setLightIcons(bridge.getActivity(), lightIcons);
            call.resolve();
        });
    }
}
