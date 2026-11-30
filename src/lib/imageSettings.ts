export const IMAGE_MODELS = [
  { id: "flux-schnell", label: "Flux Schnell", provider: "Pollinations", priceUsd: 0.01, upstream: "black-forest-labs/flux.1-schnell", blurb: "~$0.01/image · fast budget pick" },
  { id: "flux-pro", label: "Flux 1.1 Pro", provider: "Pollinations", priceUsd: 0.03, upstream: "black-forest-labs/flux.1.1-pro", blurb: "~$0.03/image · premium quality" },
  { id: "z-image-turbo", label: "Z-Image Turbo", provider: "Pollinations", priceUsd: 0.01, upstream: "tongyi-mai/z-image-turbo", blurb: "~$0.01/image · turbo alternative" },
] as const;
export type ImageModelId = typeof IMAGE_MODELS[number]["id"];
export const SIZES = [
  { value: "1024x1024", label: "Square · 1024×1024" },
  { value: "1024x1536", label: "Portrait · 1024×1536" },
  { value: "1536x1024", label: "Landscape · 1536×1024" },
  { value: "auto", label: "Auto · model default" },
] as const;
export type Size = typeof SIZES[number]["value"];
export interface ImageSettings {
  model: ImageModelId;
  size: Size;
  n: number;
  seed?: number;
}
export const DEFAULT_IMAGE_SETTINGS: ImageSettings = { model: "flux-schnell", size: "1024x1024", n: 1 };
export const IMAGE_PROMPT_MAX_LEN = 4000;
export const IMAGE_SETTINGS_KEY = "switchboard.imageSettings.v1";
export const LEGACY_MODEL_KEY = "switchboard.imageModel.v1";
export const isImageModel = (value: unknown): value is ImageModelId => IMAGE_MODELS.some(m => m.id === value);
export const isImageSize = (value: unknown): value is Size => SIZES.some(s => s.value === value);
export const isImageCount = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 4;
export const isImageSeed = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= -1 && value <= 2147483647;

export function validateImageRequest(body: unknown): ImageSettings & { prompt: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Image request must be an object");
  const input = body as Record<string, unknown>;
  if (typeof input.prompt !== "string" || !input.prompt.trim()) throw new Error("prompt is required");
  if (input.prompt.length > IMAGE_PROMPT_MAX_LEN) throw new Error(`Prompt too long (max ${IMAGE_PROMPT_MAX_LEN} chars).`);
  const model = input.model === undefined ? DEFAULT_IMAGE_SETTINGS.model : input.model;
  const size = input.size === undefined ? DEFAULT_IMAGE_SETTINGS.size : input.size;
  const n = input.n === undefined ? DEFAULT_IMAGE_SETTINGS.n : input.n;
  if (!isImageModel(model)) throw new Error("Unsupported image model");
  if (!isImageSize(size)) throw new Error("Unsupported image size");
  if (!isImageCount(n)) throw new Error("n must be an integer between 1 and 4");
  if (input.seed !== undefined && input.seed !== null && !isImageSeed(input.seed)) throw new Error("seed must be an integer between -1 and 2147483647");
  return { prompt: input.prompt, model, size, n, ...(isImageSeed(input.seed) ? { seed: input.seed } : {}) };
}

export function normalizeImageSettings(value: unknown, legacyModel?: unknown): ImageSettings {
  const input = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  return {
    model: isImageModel(input.model) ? input.model : isImageModel(legacyModel) ? legacyModel : DEFAULT_IMAGE_SETTINGS.model,
    size: isImageSize(input.size) ? input.size : DEFAULT_IMAGE_SETTINGS.size,
    n: isImageCount(input.n) ? input.n : DEFAULT_IMAGE_SETTINGS.n,
    ...(isImageSeed(input.seed) ? { seed: input.seed } : {}),
  };
}

export function loadImageSettings(storage: Pick<Storage, "getItem">): ImageSettings {
  try {
    let parsed: unknown;
    try { parsed = JSON.parse(storage.getItem(IMAGE_SETTINGS_KEY) || "null"); } catch { parsed = null; }
    return normalizeImageSettings(parsed, storage.getItem(LEGACY_MODEL_KEY));
  } catch { return { ...DEFAULT_IMAGE_SETTINGS }; }
}

export function imageBatchCostCents(settings: ImageSettings): number {
  return Math.max(1, Math.ceil(IMAGE_MODELS.find(m => m.id === settings.model)!.priceUsd * settings.n * 100));
}

export function pollinationsImageBody(input: ImageSettings & { prompt: string }) {
  return {
    model: IMAGE_MODELS.find(m => m.id === input.model)!.upstream,
    prompt: input.prompt,
    size: input.size,
    n: 1,
    ...(input.seed !== undefined ? { seed: input.seed } : {}),
  };
}
