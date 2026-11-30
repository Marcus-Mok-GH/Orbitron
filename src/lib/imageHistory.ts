import { normalizeImageSettings, type ImageSettings } from "./imageSettings";

export type DownloadQuality = "high" | "balanced" | "compact";
export const isDownloadQuality = (value: unknown): value is DownloadQuality => value === "high" || value === "balanced" || value === "compact";
export interface GeneratedImage {
  id: string;
  prompt: string;
  size: string;
  model: string;
  parameters?: ImageSettings;
  dataUrl: string;
  webpUrl: string | null;
  format: "webp" | "png";
  quality: DownloadQuality;
  revisedPrompt: string | null;
  latencyMs: number;
  createdAt: number;
}

export function normalizeImageHistory(value: unknown): GeneratedImage[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is Record<string, unknown> => !!item && typeof item === "object" && !Array.isArray(item))
    .filter(item => typeof item.id === "string" && typeof item.prompt === "string" && typeof item.dataUrl === "string" && /^data:image\/(png|jpeg|webp);base64,/.test(item.dataUrl))
    .slice(0, 24).map(item => ({
      id: item.id as string,
      prompt: item.prompt as string,
      dataUrl: item.dataUrl as string,
      size: typeof item.size === "string" ? item.size : "auto",
      model: typeof item.model === "string" ? item.model : "flux-schnell",
      ...(item.parameters && typeof item.parameters === "object" ? { parameters: normalizeImageSettings(item.parameters) } : {}),
      webpUrl: typeof item.webpUrl === "string" && item.webpUrl.startsWith("data:image/webp;base64,") ? item.webpUrl : null,
      format: typeof item.webpUrl === "string" && item.webpUrl.startsWith("data:image/webp;base64,") ? "webp" : "png",
      quality: isDownloadQuality(item.quality) ? item.quality : "balanced",
      revisedPrompt: typeof item.revisedPrompt === "string" ? item.revisedPrompt : null,
      latencyMs: typeof item.latencyMs === "number" && Number.isFinite(item.latencyMs) && item.latencyMs >= 0 ? item.latencyMs : 0,
      createdAt: typeof item.createdAt === "number" && Number.isFinite(item.createdAt) ? item.createdAt : 0,
    }));
}

export function settingsForImage(image: GeneratedImage): ImageSettings {
  return normalizeImageSettings(image.parameters ?? { model: image.model, size: image.size, n: 1 });
}
