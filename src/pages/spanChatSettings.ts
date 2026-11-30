export const CHAT_SETTINGS_KEY = "switchboard.chatSettings.v1";
export const DEFAULT_CHAT_MODEL = "openai/gpt-5.4-nano";
export const SYSTEM_INSTRUCTIONS_LIMIT = 16000;

export interface SpanChatSettings {
  temperature: number;
  maxTokens: number;
  modelId: string;
  webSearch: boolean;
  reasoningLevel: "low" | "medium" | "high";
  systemInstructions: string;
}

export function defaultChatSettings(modelId = DEFAULT_CHAT_MODEL): SpanChatSettings {
  return { temperature: 0.7, maxTokens: 4096, modelId, webSearch: false, reasoningLevel: "medium", systemInstructions: "" };
}

function boundedNumber(value: unknown, fallback: number, min: number, max: number, integer = false): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, integer ? Math.floor(value) : value));
}

export function parseChatSettings(raw: string | null, isValidModel: (id: string) => boolean): SpanChatSettings {
  const defaults = defaultChatSettings();
  try {
    const saved: unknown = raw ? JSON.parse(raw) : null;
    if (!saved || typeof saved !== "object" || Array.isArray(saved)) return defaults;
    const s = saved as Record<string, unknown>;
    return {
      temperature: boundedNumber(s.temperature, defaults.temperature, 0, 2),
      maxTokens: boundedNumber(s.maxTokens, defaults.maxTokens, 1, 8192, true),
      modelId: typeof s.modelId === "string" && isValidModel(s.modelId) ? s.modelId : defaults.modelId,
      webSearch: typeof s.webSearch === "boolean" ? s.webSearch : defaults.webSearch,
      reasoningLevel: s.reasoningLevel === "low" || s.reasoningLevel === "medium" || s.reasoningLevel === "high" ? s.reasoningLevel : defaults.reasoningLevel,
      systemInstructions: typeof s.systemInstructions === "string" ? s.systemInstructions.slice(0, SYSTEM_INSTRUCTIONS_LIMIT) : "",
    };
  } catch {
    return defaults;
  }
}

export interface ChatSettingsLimits {
  temperatureMax: number;
  temperatureSupported: boolean;
  reasoningSupported: boolean;
  maxOutputTokens: number;
  custom: boolean;
}

function modelName(modelId: string): string {
  return modelId.slice(modelId.lastIndexOf("/") + 1);
}

export function isBuiltinReasoningModel(modelId: string, custom: boolean): boolean {
  return !custom && /^(gpt-5|o[134])/.test(modelName(modelId));
}

export function chatSettingsLimits(modelId: string, custom: boolean, apiFormat?: "openai" | "anthropic", contextWindow = 0): ChatSettingsLimits {
  const name = custom ? modelId : modelName(modelId);
  const knownOutputLimits = new Map([
    ["claude-3-haiku-20240307", 4096],
    ["claude-3-opus-20240229", 4096],
    ["claude-3-sonnet-20240229", 4096],
    ["gpt-3.5-turbo", 4096],
  ]);
  const reasoningSupported = isBuiltinReasoningModel(modelId, custom);
  return {
    custom,
    temperatureMax: apiFormat === "anthropic" || name.startsWith("claude") ? 1 : 2,
    temperatureSupported: !reasoningSupported,
    reasoningSupported,
    maxOutputTokens: Math.min(8192, knownOutputLimits.get(name) ?? 8192, contextWindow > 0 ? contextWindow : 8192),
  };
}

export function chatRequestSettings(settings: SpanChatSettings, history: readonly { role: "user" | "assistant"; content: string }[], limits: ChatSettingsLimits) {
  const instructions = settings.systemInstructions.trim();
  return {
    ...(limits.temperatureSupported ? { temperature: Math.min(limits.temperatureMax, Math.max(0, settings.temperature)) } : {}),
    maxTokens: Math.min(limits.maxOutputTokens, settings.maxTokens),
    ...(!limits.custom ? { tools: { webSearch: settings.webSearch } } : {}),
    ...(limits.reasoningSupported ? { reasoningLevel: settings.reasoningLevel } : {}),
    messages: [
      ...(instructions ? [{ role: "system" as const, content: instructions }] : []),
      ...history.map(({ role, content }) => ({ role, content })),
    ],
  };
}
