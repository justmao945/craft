package app.craft.android.core;

import java.util.LinkedHashMap;
import java.util.Map;

/** Fixed provider catalog for native callers (scheduled tasks, stored settings). Mirrors
 *  src/shared/providers.ts; endpoints and models are allowlisted here so a stored config can never
 *  redirect a decrypted API key to an arbitrary host. */
public final class ModelProviders {
    public static final String DEFAULT_PROVIDER = "deepseek";
    public static final String DEEPSEEK = "deepseek";
    public static final String OPENCODE_GO = "opencode-go";
    public static final String USER_AGENT = "KaiwuCraft/0.1";
    public static final long CONTEXT_WINDOW = 1_000_000L;

    private static final String DEEPSEEK_BASE_URL = "https://api.deepseek.com/chat/completions";
    private static final String DEEPSEEK_MODEL = "deepseek-flash";
    private static final String DEEPSEEK_KEY_URL = "https://platform.deepseek.com/api_keys";
    private static final String OPENCODE_BASE_URL = "https://opencode.ai/inference/go/openai/v1/chat/completions";
    private static final String OPENCODE_MODEL = "deepseek-v4.1-flash";
    private static final String OPENCODE_KEY_URL = "https://opencode.ai/console";
    private static final String[] IDS = { DEEPSEEK, OPENCODE_GO };

    private ModelProviders() {
    }

    public static String[] ids() {
        return IDS.clone();
    }

    public static String normalize(String id) {
        return OPENCODE_GO.equals(id) ? OPENCODE_GO : DEFAULT_PROVIDER;
    }

    public static String baseUrl(String id) {
        return OPENCODE_GO.equals(normalize(id)) ? OPENCODE_BASE_URL : DEEPSEEK_BASE_URL;
    }

    public static String model(String id) {
        return OPENCODE_GO.equals(normalize(id)) ? OPENCODE_MODEL : DEEPSEEK_MODEL;
    }

    public static long contextWindow(String id) {
        return CONTEXT_WINDOW;
    }

    public static String apiKeyUrl(String id) {
        return OPENCODE_GO.equals(normalize(id)) ? OPENCODE_KEY_URL : DEEPSEEK_KEY_URL;
    }

    /** Only the efforts each model accepts; anything else falls back to the provider default. */
    public static String normalizeEffort(String id, String effort) {
        if (OPENCODE_GO.equals(normalize(id))) {
            if ("low".equals(effort) || "high".equals(effort) || "max".equals(effort)) return effort;
            return "high";
        }
        if ("none".equals(effort) || "low".equals(effort) || "high".equals(effort) || "max".equals(effort)) return effort;
        return "high";
    }

    /** Extra request headers: Go identifies the client and routes/caches by a stable session id. */
    public static Map<String, String> requestHeaders(String id, String sessionId) {
        Map<String, String> headers = new LinkedHashMap<>();
        if (OPENCODE_GO.equals(normalize(id))) {
            headers.put("User-Agent", USER_AGENT);
            if (sessionId != null && !sessionId.isEmpty()) headers.put("x-opencode-session", sessionId);
        }
        return headers;
    }
}
