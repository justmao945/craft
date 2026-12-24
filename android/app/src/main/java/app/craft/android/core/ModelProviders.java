package app.craft.android.core;

import java.util.LinkedHashMap;
import java.util.Map;

import org.json.JSONObject;

/** Allowlisted provider -> model catalog for native callers (scheduled tasks, stored settings).
 *  Mirrors src/shared/providers.ts; endpoints, key pages, wire model ids, contexts and efforts are
 *  resolved here so stored settings can never redirect a decrypted key to an arbitrary host. */
public final class ModelProviders {
    public static final String DEFAULT_PROVIDER = "deepseek";
    public static final String DEEPSEEK = "deepseek";
    public static final String OPENCODE_GO = "opencode-go";
    public static final String KIMI_CODE = "kimi-code";
    public static final String USER_AGENT = "KaiwuCraft/0.1";
    public static final String DEFAULT_PURPOSE = "chat";
    public static final String PURPOSE_CHAT = "chat";
    public static final String PURPOSE_DEVELOPMENT = "development";
    public static final String PURPOSE_TASKS = "tasks";
    public static final String PURPOSE_SUBAGENT = "subagent";
    public static final String[] PURPOSES = {PURPOSE_CHAT, PURPOSE_DEVELOPMENT, PURPOSE_TASKS, PURPOSE_SUBAGENT};
    public static final int DEFAULT_SUBAGENT_CONCURRENCY = 3;
    public static final int MAX_SUBAGENT_CONCURRENCY = 6;

    private static final class ModelSpec {
        final String id;
        final String wireModel;
        final long contextWindow;
        final String[] efforts;
        final String defaultEffort;

        ModelSpec(String id, String wireModel, long contextWindow, String[] efforts, String defaultEffort) {
            this.id = id;
            this.wireModel = wireModel;
            this.contextWindow = contextWindow;
            this.efforts = efforts;
            this.defaultEffort = defaultEffort;
        }
    }

    private static final class ProviderSpec {
        final String id;
        final String baseUrl;
        final String keyUrl;
        final String defaultModel;
        final String usageUrl;
        final Map<String, ModelSpec> models = new LinkedHashMap<>();

        ProviderSpec(String id, String baseUrl, String keyUrl, String defaultModel, String usageUrl) {
            this.id = id;
            this.baseUrl = baseUrl;
            this.keyUrl = keyUrl;
            this.defaultModel = defaultModel;
            this.usageUrl = usageUrl;
        }

        ProviderSpec model(ModelSpec spec) {
            models.put(spec.id, spec);
            return this;
        }
    }

    private static final String[] EFFORTS_ALL = {"none", "low", "high", "max"};
    private static final String[] EFFORTS_LOW_HIGH_MAX = {"low", "high", "max"};

    private static final Map<String, ProviderSpec> PROVIDERS = new LinkedHashMap<>();

    static {
        PROVIDERS.put(DEEPSEEK, new ProviderSpec(
                DEEPSEEK,
                "https://api.deepseek.com/chat/completions",
                "https://platform.deepseek.com/api_keys",
                "deepseek-flash",
                null)
                .model(new ModelSpec("deepseek-flash", "deepseek-flash", 1_000_000L, EFFORTS_ALL, "high")));
        PROVIDERS.put(OPENCODE_GO, new ProviderSpec(
                OPENCODE_GO,
                "https://opencode.ai/inference/go/openai/v1/chat/completions",
                "https://opencode.ai/console",
                "deepseek-v4.1-flash",
                null)
                .model(new ModelSpec("deepseek-v4.1-flash", "deepseek-v4.1-flash", 1_000_000L, EFFORTS_LOW_HIGH_MAX, "high")));
        PROVIDERS.put(KIMI_CODE, new ProviderSpec(
                KIMI_CODE,
                "https://api.kimi.com/coding/v1/chat/completions",
                "https://www.kimi.com/code/console",
                "k3.2-flash",
                "https://api.kimi.com/coding/v1/usages")
                .model(new ModelSpec("k3.2-flash", "k3.2-flash", 1_048_576L, EFFORTS_LOW_HIGH_MAX, "high"))
                .model(new ModelSpec("k3.1-pro", "k3.1-pro", 1_048_576L, EFFORTS_LOW_HIGH_MAX, "high")));
    }

    private ModelProviders() {
    }

    public static String[] ids() {
        return PROVIDERS.keySet().toArray(new String[0]);
    }

    public static String[] purposes() {
        return PURPOSES.clone();
    }

    public static String normalize(String id) {
        return id != null && PROVIDERS.containsKey(id) ? id : DEFAULT_PROVIDER;
    }

    public static String normalizePurpose(String purpose) {
        if (PURPOSE_DEVELOPMENT.equals(purpose) || PURPOSE_TASKS.equals(purpose)
                || PURPOSE_SUBAGENT.equals(purpose)) return purpose;
        return PURPOSE_CHAT;
    }

    /** Per-parent-session subagent limit from stored settings: missing/invalid falls back to 3,
     *  finite numbers round to whole subagents and clamp to 1..6 (mirrors src/shared/providers.ts). */
    public static int subagentConcurrency(JSONObject config) {
        return normalizeSubagentConcurrency(config == null ? null : config.opt("subagentConcurrency"));
    }

    public static int normalizeSubagentConcurrency(Object value) {
        if (!(value instanceof Number)) return DEFAULT_SUBAGENT_CONCURRENCY;
        double number = ((Number) value).doubleValue();
        if (Double.isNaN(number) || Double.isInfinite(number)) return DEFAULT_SUBAGENT_CONCURRENCY;
        long rounded = Math.round(number);
        if (rounded < 1) return 1;
        if (rounded > MAX_SUBAGENT_CONCURRENCY) return MAX_SUBAGENT_CONCURRENCY;
        return (int) rounded;
    }

    public static String defaultModel(String id) {
        return provider(id).defaultModel;
    }

    public static boolean hasModel(String id, String model) {
        if (id == null || model == null) return false;
        ProviderSpec provider = PROVIDERS.get(id);
        return provider != null && provider.models.containsKey(model);
    }

    public static String normalizeModel(String id, String model) {
        ProviderSpec provider = provider(id);
        return model != null && provider.models.containsKey(model) ? model : provider.defaultModel;
    }

    public static String baseUrl(String id) {
        return provider(id).baseUrl;
    }

    public static String wireModel(String id, String model) {
        return modelSpec(id, model).wireModel;
    }

    public static long contextWindow(String id, String model) {
        return modelSpec(id, model).contextWindow;
    }

    public static String apiKeyUrl(String id) {
        return provider(id).keyUrl;
    }

    /** Allowlisted usage endpoint for native requests; null when the provider has none. */
    public static String usageUrl(String id) {
        ProviderSpec provider = id == null ? null : PROVIDERS.get(id);
        return provider == null ? null : provider.usageUrl;
    }

    /** Only the efforts each model accepts; anything else falls back to the model default. */
    public static String normalizeEffort(String id, String model, String effort) {
        ModelSpec spec = modelSpec(id, model);
        for (String accepted : spec.efforts) {
            if (accepted.equals(effort)) return effort;
        }
        return spec.defaultEffort;
    }

    /** Extra request headers: OpenCode identifies the client and routes by session; Kimi Code asks
     *  clients to keep their real identity; DeepSeek needs none. */
    public static Map<String, String> requestHeaders(String id, String sessionId) {
        String provider = normalize(id);
        Map<String, String> headers = new LinkedHashMap<>();
        if (OPENCODE_GO.equals(provider)) {
            headers.put("User-Agent", USER_AGENT);
            if (sessionId != null && !sessionId.isEmpty()) headers.put("x-opencode-session", sessionId);
        } else if (KIMI_CODE.equals(provider)) {
            headers.put("User-Agent", USER_AGENT);
        }
        return headers;
    }

    private static ProviderSpec provider(String id) {
        ProviderSpec provider = PROVIDERS.get(id);
        return provider == null ? PROVIDERS.get(DEFAULT_PROVIDER) : provider;
    }

    private static ModelSpec modelSpec(String id, String model) {
        ProviderSpec provider = provider(id);
        String normalized = normalizeModel(provider.id, model);
        ModelSpec spec = provider.models.get(normalized);
        return spec == null ? provider.models.get(provider.defaultModel) : spec;
    }
}
