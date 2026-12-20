package app.craft.android.preview;

import app.craft.android.store.CraftStore;
import app.craft.android.system.SystemAppManifest;

import org.json.JSONObject;

/**
 * Assembles the preview page: an https app-local base URL, the bundled runtime script inlined
 * before the app JS, and CRAFT_CONTEXT injected before everything else.
 */
final class PreviewHtml {
    private static final String RUNTIME_ASSET = "public/craft-runtime.js";

    private PreviewHtml() {
    }

    static String build(PreviewRenderer renderer, CraftStore.Build build, JSONObject migrated) {
        String runtimeJs = readAsset(renderer, RUNTIME_ASSET);
        StringBuilder sb = new StringBuilder();
        sb.append("<!DOCTYPE html><html><head><meta charset=\"utf-8\">");
        sb.append("<meta name=\"viewport\" content=\"width=device-width, initial-scale=1, viewport-fit=cover\">");
        sb.append(csp(renderer));
        sb.append("<style>").append(escapeScript(BASE_CSS)).append("</style>");
        sb.append("<style>").append(escapeScript(build.css)).append("</style>");
        sb.append("</head><body><div id=\"root\"></div>");
        if (migrated != null && migrated.length() > 0) {
            sb.append("<script>(function(){var m=").append(escapeScript(migrated.toString()))
                    .append(";try{for(var k in m){if(!localStorage.getItem(k))localStorage.setItem(k,m[k]);}}catch(e){}})();</script>");
        }
        sb.append("<script>window.CRAFT_CONTEXT=").append(escapeScript(contextJson(renderer))).append(";</script>");
        sb.append("<script>").append(escapeScript(ERROR_HOOKS_JS)).append("</script>");
        sb.append("<script>").append(escapeScript(runtimeJs)).append("</script>");
        sb.append("<script>").append(escapeScript(build.js)).append("</script>");
        sb.append("</body></html>");
        return sb.toString();
    }

    static String error(PreviewRenderer renderer, String message) {
        StringBuilder sb = new StringBuilder();
        sb.append("<!DOCTYPE html><html><head><meta charset=\"utf-8\">");
        sb.append("<meta name=\"viewport\" content=\"width=device-width, initial-scale=1, viewport-fit=cover\">");
        sb.append(csp(renderer));
        sb.append("<style>body{background:#101418;color:#f28b82;font-family:monospace;padding:24px;white-space:pre-wrap;}</style>");
        sb.append("</head><body><div id=\"root\"></div>");
        sb.append("<script>window.CRAFT_CONTEXT=").append(escapeScript(contextJson(renderer))).append(";</script>");
        sb.append("<pre id=\"craft-error\">").append(escapeHtml(message)).append("</pre>");
        sb.append("</body></html>");
        return sb.toString();
    }

    /** Mini-Apps are offline client-side modules: no network leaves the page. System Apps may read
     *  the DeepSeek balance and the wallpaper image through the host's intercepted URLs. */
    private static String csp(PreviewRenderer renderer) {
        boolean system;
        try {
            system = SystemAppManifest.isSystemApp(renderer.context, renderer.appId);
        } catch (Exception e) {
            system = false;
        }
        String connect = system ? "connect-src https://api.deepseek.com;" : "connect-src 'none';";
        return "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; "
                + "script-src 'unsafe-inline'; style-src 'unsafe-inline'; "
                + "img-src data: https://craft.local; font-src data:; " + connect + "\">";
    }

    private static String contextJson(PreviewRenderer renderer) {
        JSONObject ctx = new JSONObject();
        try {
            ctx.put("appId", renderer.appId == null ? "" : renderer.appId);
            ctx.put("environment", renderer.environment == null ? "draft" : renderer.environment);
            if (renderer.scheduleId != null) ctx.put("scheduleId", renderer.scheduleId);
            if (renderer.developmentTaskId != null) ctx.put("developmentTaskId", renderer.developmentTaskId);
        } catch (Exception ignored) {
            // appId/environment are plain strings; put cannot fail
        }
        return ctx.toString();
    }

    /**
     * Prevents </script> (and HTML comment) breakout when inlining untrusted JS/CSS/JSON
     * into a <script> block.
     */
    private static String escapeScript(String source) {
        if (source == null || source.isEmpty()) {
            return "";
        }
        return source
                .replaceAll("(?i)</script", "<\\\\/script")
                .replaceAll("(?i)<!--", "<\\\\!--");
    }

    private static String escapeHtml(String source) {
        if (source == null) {
            return "";
        }
        return source
                .replace("&", "&amp;")
                .replace("<", "&lt;")
                .replace(">", "&gt;")
                .replace("\"", "&quot;");
    }

    private static String readAsset(PreviewRenderer renderer, String path) {
        try {
            return SystemAppManifest.readAssetText(renderer.context, path);
        } catch (Exception e) {
            renderer.addLog("[preview] runtime script not found in android assets: " + path + " (run cap sync)");
            return "";
        }
    }

    // --------------------------------------------------------- page assets

    private static final String BASE_CSS =
            "html,body{margin:0;padding:0;min-height:100%;background:#f8f9fc;color:#19251f;"
            + "font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;"
            + "-webkit-tap-highlight-color:transparent;}"
            + "*{box-sizing:border-box;}"
            + "body{touch-action:manipulation;}"
            + "#root{min-height:100vh;}"
            + "@media (prefers-color-scheme:dark){html,body{background:#101116;color:#f1f2f6;}}";

    /** Forwards window errors and unhandled rejections into console.error for capture. */
    private static final String ERROR_HOOKS_JS =
            "window.addEventListener('error',function(e){"
            + "var m=e&&e.message?e.message:String(e);"
            + "var loc=(e&&e.filename?e.filename+':'+e.lineno+':'+e.colno:'');"
            + "console.error('[window.onerror] '+m+(loc?' ('+loc+')':''));"
            + "});"
            + "window.addEventListener('unhandledrejection',function(e){"
            + "var r=e&&e.reason;"
            + "var s=(r&&(r.stack||r.message))?(r.stack||r.message):String(r);"
            + "console.error('[unhandledrejection] '+s);"
            + "});";
}
