package app.craft.android.preview;

import app.craft.android.MainActivity;
import app.craft.android.store.CraftStore;

import android.os.Handler;
import android.os.Looper;
import android.webkit.WebView;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;


/**
 * Preview bridge for the native App runtime. Dispatches to the MainActivity's WebView on
 * the main thread and resolves plugin calls asynchronously from the JS result.
 */
@CapacitorPlugin(name = "CraftPreview")
public class CraftPreviewPlugin extends Plugin {

    private static final String ENV_DRAFT = "draft";
    private static final String ENV_RELEASE = "release";
    /** Off-screen pages used by agent probes, keyed by App id; independent of the user's visible page. */
    private final Map<String, PreviewRenderer> backgrounds = new ConcurrentHashMap<>();
    // Semantic summary of the visible DOM: testid, role, labels, text, input types.
    private static final String INSPECT_JS = "(function(){"
            + "var SKIP={SCRIPT:1,STYLE:1,HEAD:1,META:1,LINK:1,TITLE:1,NOSCRIPT:1,TEMPLATE:1};"
            + "var KEEP={BUTTON:1,A:1,INPUT:1,TEXTAREA:1,SELECT:1,OPTION:1,LABEL:1,H1:1,H2:1,H3:1,H4:1,H5:1,H6:1,HEADER:1,FOOTER:1,NAV:1,MAIN:1,FORM:1,CANVAS:1,IMG:1};"
            + "function vis(el){"
            + "if(el===document.body)return true;"
            + "var cs=window.getComputedStyle(el);"
            + "if(!cs||cs.display==='none'||cs.visibility==='hidden'||cs.opacity==='0')return false;"
            + "var r=el.getBoundingClientRect();"
            + "return !(r.width===0&&r.height===0);"
            + "}"
            + "function esc(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/\\\"/g,'&quot;');}"
            + "function squash(s){return String(s).replace(/\\s+/g,' ').trim();}"
            + "function ownText(el){"
            + "var t='';var n=el.firstChild;"
            + "while(n){if(n.nodeType===3){var s=squash(n.textContent);if(s)t+=(t?' ':'')+s;}n=n.nextSibling;}"
            + "return t.slice(0,140);"
            + "}"
            + "function attrs(el){"
            + "var a='';var tag=el.tagName.toLowerCase();"
            + "var tid=el.getAttribute('data-testid');if(tid)a+=' data-testid=\"'+esc(tid)+'\"';"
            + "var role=el.getAttribute('role');if(role)a+=' role=\"'+esc(role)+'\"';"
            + "if(tag==='input')a+=' type=\"'+esc(el.getAttribute('type')||'text')+'\"';"
            + "if(tag==='textarea')a+=' type=\"textarea\"';"
            + "if(tag==='select')a+=' type=\"select\"';"
            + "var label=el.getAttribute('aria-label');"
            + "if(!label&&(tag==='input'||tag==='textarea')){"
            + "if(el.labels&&el.labels.length&&el.labels[0].textContent)label=el.labels[0].textContent;"
            + "else label=el.getAttribute('placeholder');"
            + "}"
            + "if(label)label=squash(label).slice(0,80);"
            + "if(label)a+=' label=\"'+esc(label)+'\"';"
            + "if((tag==='input'||tag==='textarea')&&el.value)a+=' value=\"'+esc(String(el.value).slice(0,80))+'\"';"
            + "if(tag==='a'&&el.getAttribute('href'))a+=' href=\"'+esc(el.getAttribute('href'))+'\"';"
            + "return a;"
            + "}"
            + "var out=[];var MAX=180;var LIMIT=6000;var chars=0;"
            + "function pad(d){var s='';for(var i=0;i<d;i++)s+='  ';return s;}"
            + "function push(line){if(out.length>=MAX||chars+line.length>LIMIT)return false;out.push(line);chars+=line.length+1;return true;}"
            + "function walk(el,depth){"
            + "if(out.length>=MAX||chars>=LIMIT)return;"
            + "if(!el||el.nodeType!==1||SKIP[el.tagName]||!vis(el))return;"
            + "var tag=el.tagName.toLowerCase();"
            + "var a=attrs(el);var text=ownText(el);"
            + "var kids=[];"
            + "if(tag!=='input'&&tag!=='textarea'){"
            + "var c=el.children;"
            + "for(var i=0;i<c.length;i++){if(!SKIP[c[i].tagName]&&vis(c[i]))kids.push(c[i]);}"
            + "}"
            + "if(!a&&!text&&!KEEP[el.tagName]){"
            + "for(var k=0;k<kids.length&&out.length<MAX&&chars<LIMIT;k++)walk(kids[k],depth);"
            + "return;"
            + "}"
            + "var open='<'+tag+a+'>';"
            + "if(kids.length===0){"
            + "push(pad(depth)+open+(text?esc(text):'')+'</'+tag+'>');"
            + "}else{"
            + "if(!push(pad(depth)+open+(text?esc(text):'')))return;"
            + "for(var j=0;j<kids.length&&out.length<MAX&&chars<LIMIT;j++)walk(kids[j],depth+1);"
            + "if(out.length<MAX&&chars<LIMIT)push(pad(depth)+'</'+tag+'>');"
            + "}"
            + "}"
            + "if(document.body)walk(document.body,0);"
            + "if(out.length>=MAX||chars>=LIMIT)out.push('...(truncated)');"
            + "var tree=out.join('\\n');"
            + "if(tree.length>LIMIT)tree=tree.slice(0,LIMIT)+'\\n...(truncated)';"
            + "return {tree:tree,title:document.title||'',url:location.href};"
            + "})()";

    // Click a visible element by data-testid first, then visible text, then coordinates.
    // Body is wrapped by scriptWithArgs() which injects the args object.
    private static final String CLICK_BODY =
            "function vis(el){"
            + "if(!el||el.nodeType!==1)return false;"
            + "var cs=window.getComputedStyle(el);"
            + "if(!cs||cs.display==='none'||cs.visibility==='hidden')return false;"
            + "var r=el.getBoundingClientRect();"
            + "return !(r.width===0&&r.height===0);"
            + "}"
            + "function squash(s){return String(s).replace(/\\s+/g,' ').trim().toLowerCase();}"
            + "function findByTestId(){"
            + "var all=document.querySelectorAll('[data-testid]');var i,el;"
            + "for(i=0;i<all.length;i++){el=all[i];if(el.getAttribute('data-testid')===args.testId&&vis(el))return el;}"
            + "for(i=0;i<all.length;i++){el=all[i];if(el.getAttribute('data-testid')===args.testId)return el;}"
            + "return null;"
            + "}"
            + "function findByText(){"
            + "var want=squash(args.text);"
            + "if(!want)return null;"
            + "var cands=document.querySelectorAll('button,a,summary,label,[role=\"button\"],[role=\"link\"],[role=\"tab\"],[role=\"menuitem\"],input[type=\"button\"],input[type=\"submit\"],[onclick],[data-testid]');"
            + "var best=null,i,el,t;"
            + "for(i=0;i<cands.length;i++){"
            + "el=cands[i];"
            + "if(!vis(el))continue;"
            + "t=squash(el.innerText||el.textContent||el.value||'');"
            + "if(!t)continue;"
            + "if(t===want)return el;"
            + "if(!best&&t.indexOf(want)!==-1)best=el;"
            + "}"
            + "if(best)return best;"
            + "var all=document.querySelectorAll('body *');"
            + "for(i=0;i<all.length;i++){"
            + "el=all[i];"
            + "if(!vis(el))continue;"
            + "t=squash(el.textContent||'');"
            + "if(t===want)return el;"
            + "}"
            + "return null;"
            + "}"
            + "function find(){"
            + "var el=null;"
            + "if(args.testId!=null&&args.testId!=='')el=findByTestId();"
            + "if(!el&&args.text!=null&&args.text!=='')el=findByText();"
            + "if(!el&&args.x!=null&&args.y!=null)el=document.elementFromPoint(args.x,args.y);"
            + "return el;"
            + "}"
            + "var el=find();"
            + "if(!el){"
            + "var what='';"
            + "if(args.testId!=null)what+=' testId \"'+args.testId+'\"';"
            + "if(args.text!=null)what+=' text \"'+args.text+'\"';"
            + "if(args.x!=null&&args.y!=null)what+=' at ('+args.x+','+args.y+')';"
            + "return {ok:false,error:'No clickable element found for'+what};"
            + "}"
            + "var r=el.getBoundingClientRect();"
            + "var opts={bubbles:true,cancelable:true,view:window,clientX:r.left+r.width/2,clientY:r.top+r.height/2};"
            + "try{el.dispatchEvent(new MouseEvent('mousedown',opts));}catch(e){}"
            + "try{el.dispatchEvent(new MouseEvent('mouseup',opts));}catch(e){}"
            + "try{el.focus();}catch(e){}"
            + "el.click();"
            + "return {ok:true};";

    // Set an editable element's value (React-safe via the native value setter) and
    // dispatch input + change. Body is wrapped by scriptWithArgs().
    private static final String INPUT_BODY =
            "var value=args.value==null?'':String(args.value);"
            + "function findByTestId(){"
            + "var all=document.querySelectorAll('[data-testid]');"
            + "for(var i=0;i<all.length;i++){if(all[i].getAttribute('data-testid')===args.testId)return all[i];}"
            + "return null;"
            + "}"
            + "function squash(s){return String(s).replace(/\\s+/g,' ').trim().toLowerCase();}"
            + "function findByLabel(){"
            + "var want=squash(args.label);"
            + "if(!want)return null;"
            + "var labels=document.querySelectorAll('label');"
            + "for(var i=0;i<labels.length;i++){"
            + "var t=squash(labels[i].textContent||'');"
            + "if(t===want||t.indexOf(want)!==-1){"
            + "var c=labels[i].control;"
            + "if(!c){var fid=labels[i].getAttribute('for');if(fid)c=document.getElementById(fid);}"
            + "if(!c){var inner=labels[i].querySelector('input,textarea,select');if(inner)c=inner;}"
            + "if(c)return c;"
            + "}"
            + "}"
            + "var fields=document.querySelectorAll('input,textarea,select');"
            + "for(var j=0;j<fields.length;j++){"
            + "var f=fields[j];"
            + "var al=f.getAttribute('aria-label')||f.getAttribute('placeholder')||f.getAttribute('name')||'';"
            + "if(al&&squash(al).indexOf(want)!==-1)return f;"
            + "}"
            + "return null;"
            + "}"
            + "var el=(args.testId!=null&&args.testId!=='')?findByTestId():null;"
            + "if(!el&&args.label!=null&&args.label!=='')el=findByLabel();"
            + "if(!el){"
            + "var what='';"
            + "if(args.testId!=null)what+=' testId \"'+args.testId+'\"';"
            + "if(args.label!=null)what+=' label \"'+args.label+'\"';"
            + "return {ok:false,error:'No editable element found for'+what};"
            + "}"
            + "var tag=el.tagName;"
            + "if(tag==='SELECT'){"
            + "var matched=false;"
            + "for(var k=0;k<el.options.length;k++){"
            + "var o=el.options[k];"
            + "if(String(o.value)===value||squash(o.text)===squash(value)){el.value=o.value;matched=true;break;}"
            + "}"
            + "if(!matched)el.value=value;"
            + "}else if(tag==='INPUT'||tag==='TEXTAREA'){"
            + "var proto=tag==='TEXTAREA'?window.HTMLTextAreaElement.prototype:window.HTMLInputElement.prototype;"
            + "var desc=Object.getOwnPropertyDescriptor(proto,'value');"
            + "if(desc&&desc.set)desc.set.call(el,value);else el.value=value;"
            + "el.dispatchEvent(new Event('input',{bubbles:true}));"
            + "}else if(el.isContentEditable){"
            + "el.textContent=value;"
            + "el.dispatchEvent(new Event('input',{bubbles:true}));"
            + "}else{"
            + "return {ok:false,error:'Element is not editable ('+tag.toLowerCase()+')'};"
            + "}"
            + "el.dispatchEvent(new Event('change',{bubbles:true}));"
            + "return {ok:true};";


    // ---------------------------------------------------------------- preview

    @PluginMethod
    public void openDraft(PluginCall call) {
        openPreview(call, ENV_DRAFT);
    }

    @PluginMethod
    public void openRelease(PluginCall call) {
        openPreview(call, ENV_RELEASE);
    }

    private void openPreview(PluginCall call, String environment) {
        String appId = call.getString("appId");
        if (appId == null || appId.isEmpty()) {
            call.reject("appId is required");
            return;
        }
        CraftStore store = CraftStore.get(getContext());
        try {
            store.requireApp(appId);
            if (!store.isSystemApp(appId) && !store.hasBuild(appId, environment)) store.getBuildFor(appId, environment);
        } catch (Exception e) {
            call.reject(e.getMessage(), e);
            return;
        }
        boolean offscreen = call.getBoolean("background") != null && call.getBoolean("background");
        if (!offscreen) {
            openVisible(call, appId, environment, call.getString("title"), call.getString("taskId"));
            return;
        }
        getBridge().executeOnMainThread(() -> {
            try {
                destroyBackground(appId);
                PreviewRenderer renderer = new PreviewRenderer(getContext(), new WebView(getContext()), store,
                        this::onBackgroundRendererGone);
                backgrounds.put(appId, renderer);
                renderer.load(appId, environment);
                call.resolve(new JSObject().put("ok", true));
            } catch (Exception e) {
                call.reject("Could not start background preview: " + e.getMessage(), e);
            }
        });
    }

    /** Opens the App on the main thread and resolves once its page covers the chat. (An Activity intent
     *  used to carry this through the system first, which left the chat uncovered for several frames.) */
    private void openVisible(PluginCall call, String appId, String environment, String title, String taskId) {
        getBridge().executeOnMainThread(() -> {
            MainActivity activity = MainActivity.peek();
            if (activity == null || activity.isFinishing() || activity.isDestroyed()) {
                call.reject("Kaiwu Craft is not showing");
                return;
            }
            try {
                activity.openVisiblePreview(appId, environment, title, taskId,
                        () -> call.resolve(new JSObject().put("ok", true)));
            } catch (Exception e) {
                call.reject(e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void closePreview(PluginCall call) {
        getBridge().executeOnMainThread(() -> {
            // Only the user's visible page closes; background previews belong to their work sessions.
            MainActivity activity = MainActivity.peek();
            if (activity != null && !activity.isFinishing() && !activity.isDestroyed()) {
                activity.closeVisiblePreview();
            }
            call.resolve(new JSObject().put("ok", true));
        });
    }

    @PluginMethod
    public void closeBackgroundPreview(PluginCall call) {
        String appId = call.getString("appId");
        if (appId == null || appId.isEmpty()) {
            call.reject("appId is required");
            return;
        }
        getBridge().executeOnMainThread(() -> {
            destroyBackground(appId);
            call.resolve(new JSObject().put("ok", true));
        });
    }

    private void destroyBackground(String appId) {
        PreviewRenderer renderer = backgrounds.remove(appId);
        if (renderer != null) renderer.destroy();
    }

    private void destroyAllBackgrounds() {
        for (String appId : new ArrayList<>(backgrounds.keySet())) destroyBackground(appId);
    }

    private void onBackgroundRendererGone(PreviewRenderer renderer) {
        for (Map.Entry<String, PreviewRenderer> entry : backgrounds.entrySet()) {
            if (entry.getValue() == renderer) backgrounds.remove(entry.getKey(), renderer);
        }
        renderer.destroy();
    }

    @Override
    protected void handleOnDestroy() {
        destroyAllBackgrounds();
        super.handleOnDestroy();
    }

    // ------------------------------------------------------------------ probe

    @PluginMethod
    public void screenshot(PluginCall call) {
        PreviewRenderer preview = requirePreview(call);
        if (preview == null) return;
        getBridge().executeOnMainThread(() -> preview.captureScreenshot(dataUrl -> {
            if (dataUrl == null) call.reject("Could not capture screenshot: preview view has no size yet");
            else call.resolve(new JSObject().put("dataUrl", dataUrl));
        }));
    }

    @PluginMethod
    public void inspect(PluginCall call) {
        PreviewRenderer preview = requirePreview(call);
        if (preview == null) return;
        getBridge().executeOnMainThread(() -> preview.evaluateJs(INSPECT_JS, value -> {
            try {
                if (value == null || "null".equals(value)) {
                    call.reject("Inspect failed: preview returned no result");
                    return;
                }
                JSONObject result = new JSONObject(value);
                call.resolve(new JSObject().put("tree", result.optString("tree", ""))
                        .put("title", result.optString("title", "")).put("url", result.optString("url", "")));
            } catch (Exception e) {
                call.reject("Inspect failed: " + e.getMessage(), e);
            }
        }));
    }

    @PluginMethod
    public void click(PluginCall call) {
        String testId = call.getString("testId");
        String text = call.getString("text");
        Double x = call.getDouble("x");
        Double y = call.getDouble("y");
        if ((testId == null || testId.isEmpty()) && (text == null || text.isEmpty()) && (x == null || y == null)) {
            call.reject("Provide testId, text, or both x and y coordinates");
            return;
        }
        JSONObject args = new JSONObject();
        try {
            if (testId != null && !testId.isEmpty()) args.put("testId", testId);
            if (text != null && !text.isEmpty()) args.put("text", text);
            if (x != null && y != null) {
                args.put("x", x);
                args.put("y", y);
            }
        } catch (Exception e) {
            call.reject("Could not build click args: " + e.getMessage(), e);
            return;
        }
        dispatchAction(call, scriptWithArgs(CLICK_BODY, args));
    }

    @PluginMethod
    public void input(PluginCall call) {
        String testId = call.getString("testId");
        String label = call.getString("label");
        String value = call.getString("value");
        if (value == null) {
            call.reject("value is required");
            return;
        }
        if ((testId == null || testId.isEmpty()) && (label == null || label.isEmpty())) {
            call.reject("Provide testId or label");
            return;
        }
        JSONObject args = new JSONObject();
        try {
            if (testId != null && !testId.isEmpty()) args.put("testId", testId);
            if (label != null && !label.isEmpty()) args.put("label", label);
            args.put("value", value);
        } catch (Exception e) {
            call.reject("Could not build input args: " + e.getMessage(), e);
            return;
        }
        dispatchAction(call, scriptWithArgs(INPUT_BODY, args));
    }

    /** Main-thread delay used between batched preview actions and before the final screenshot. */
    @PluginMethod
    public void settle(PluginCall call) {
        int ms = Math.max(0, Math.min(call.getInt("ms", 100), 2000));
        new Handler(Looper.getMainLooper()).postDelayed(() -> call.resolve(), ms);
    }

    @PluginMethod
    public void logs(PluginCall call) {
        PreviewRenderer preview = requirePreview(call);
        if (preview == null) return;
        JSArray arr = new JSArray();
        for (String line : preview.getLogsSnapshot()) arr.put(line);
        call.resolve(new JSObject().put("logs", arr));
    }

    // -------------------------------------------------------------- helpers

    /** Agent probes address only the requesting App's off-screen preview; the visible page is never
     *  a fallback, so one work session can never click or type into the App the user is using. */
    private PreviewRenderer requirePreview(PluginCall call) {
        String appId = call.getString("appId");
        if (appId == null || appId.isEmpty()) {
            call.reject("appId is required");
            return null;
        }
        PreviewRenderer renderer = backgrounds.get(appId);
        if (renderer == null) {
            call.reject("No background preview for this App. Build the App before running preview checks.");
            return null;
        }
        return renderer;
    }

    /** Runs an ok/error JS action script on the UI thread and resolves/rejects the call. */
    private void dispatchAction(PluginCall call, String script) {
        PreviewRenderer preview = requirePreview(call);
        if (preview == null) return;
        getBridge().executeOnMainThread(() -> preview.evaluateJs(script, value -> {
            try {
                if (value == null || "null".equals(value)) {
                    call.reject("Preview action failed: no result");
                    return;
                }
                JSONObject result = new JSONObject(value);
                if (result.optBoolean("ok", false)) call.resolve(new JSObject().put("ok", true));
                else call.reject(result.optString("error", "Preview action failed"));
            } catch (Exception e) {
                call.reject("Preview action failed: " + e.getMessage(), e);
            }
        }));
    }

    /** Wraps an action body so it can read the serialized args object. */
    private static String scriptWithArgs(String body, JSONObject args) {
        return "(function(){var args=" + args.toString() + ";" + body + "})()";
    }
}
