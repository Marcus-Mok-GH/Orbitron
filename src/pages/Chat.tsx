import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { authFetch, useAuth } from "../lib/auth";
import { listCustomProviders, customModelId, parseCustomModelId, type CustomProvider } from "../lib/customProviders";
import { getDashboardKey, resetDashboardKey } from "../lib/dashboardKey";
import {
  Settings2,
  Send,
  Plus,
  Trash2,
  Menu,
  X,
  Loader2,
  ChevronDown,
  Globe,
  ExternalLink,
  AlertTriangle,
  RotateCcw,
  Share2,
  Check,
  Wallet,
  PlusCircle,
} from "lucide-react";
import { questModels as catalogModels } from "../data/models";
import { CHAT_SETTINGS_KEY, SYSTEM_INSTRUCTIONS_LIMIT, defaultChatSettings, parseChatSettings, chatSettingsLimits, chatRequestSettings, isBuiltinReasoningModel } from "./spanChatSettings";
import { Markdown } from "../components/Markdown";
import { ProviderIcon } from "../components/ProviderIcon";

type Role = "user" | "assistant";

export interface WebSearchResult {
  title: string;
  url: string;
  publishedDate?: string;
  author?: string;
  image?: string;
  favicon?: string;
}

export interface ToolCallBlock {
  type: "tool";
  callId: string;
  name: string;
  args: Record<string, unknown>;
  status: "running" | "done" | "error";
  results?: WebSearchResult[];
  error?: string;
}

export interface TextBlock {
  type: "text";
  text: string;
}

export type MessageBlock = TextBlock | ToolCallBlock;

interface Message {
  id: string;
  role: Role;
  /** Ordered text + tool segments. Newer messages always set this. */
  blocks?: MessageBlock[];
  /** Backwards-compat plain-text body for messages saved before block support. */
  content: string;
  modelId?: string;
  latencyMs?: number;
  totalMs?: number;
  cost?: number;
  inputTokens?: number;
  outputTokens?: number;
  error?: boolean;
}

interface Conversation {
  id: string;
  title: string;
  messages: Message[];
  createdAt: number;
  modelId: string;
}

const STORAGE_KEY = "switchboard.conversations.v1";
const SETTINGS_KEY = CHAT_SETTINGS_KEY;

/** Read the displayable text from a message — works for both new (blocks) and
 * legacy (content) messages. */
function messagePlainText(m: Message): string {
  if (!m.blocks) return m.content;
  return m.blocks
    .filter((b): b is TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");
}

function loadConversations(): Conversation[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Conversation[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function loadSettings() {
  try {
    return parseChatSettings(typeof window === "undefined" ? null : localStorage.getItem(SETTINGS_KEY),
      (id) => catalogModels.some((m) => m.id === id) || !!parseCustomModelId(id));
  } catch {
    return defaultChatSettings();
  }
}

function uid() {
  return Math.random().toString(36).slice(2, 10);
}

/**
 * Renders an assistant or user message, expanding `blocks` (text + tool
 * cards) when present and falling back to `content` for legacy messages.
 */
function MessageBody({
  msg,
  isLastStreaming,
  thinkingText,
}: {
  msg: Message;
  isLastStreaming: boolean;
  thinkingText?: string;
}) {
  const renderText = (text: string, key: React.Key, showCursor: boolean) => {
    if (msg.role === "assistant") {
      return (
        <div key={key}>
          {text && <Markdown>{text}</Markdown>}
          {showCursor && (
            <Loader2 className="inline w-4 h-4 animate-spin text-muted-foreground" />
          )}
        </div>
      );
    }
    return (
      <div
        key={key}
        className="text-sm leading-relaxed whitespace-pre-wrap break-words"
      >
        {text}
        {showCursor && (
          <Loader2 className="inline w-4 h-4 animate-spin text-muted-foreground" />
        )}
      </div>
    );
  };

  // Legacy messages without blocks — render plain content.
  if (!msg.blocks || msg.blocks.length === 0) {
    // Show thinking indicator if provided and no content yet
    if (thinkingText && isLastStreaming && !msg.content) {
      return (          <div className="text-sm leading-relaxed whitespace-pre-wrap break-words flex items-center gap-2">
          <span className="text-muted-foreground">{thinkingText}</span>
          <span className="flex gap-0.5">
            <span className="w-1.5 h-1.5 rounded-full bg-muted-foreground" style={{ animation: "bounce 1.4s infinite", animationDelay: "0ms" }} />
            <span className="w-1.5 h-1.5 rounded-full bg-muted-foreground" style={{ animation: "bounce 1.4s infinite", animationDelay: "150ms" }} />
            <span className="w-1.5 h-1.5 rounded-full bg-muted-foreground" style={{ animation: "bounce 1.4s infinite", animationDelay: "300ms" }} />
          </span>
        </div>
      );
    }
    return renderText(msg.content, "legacy", isLastStreaming && !msg.content);
  }

  return (
    <div className="space-y-2">
      {msg.blocks.map((block, i) => {
        if (block.type === "text") {
          const isLastBlock = i === msg.blocks!.length - 1;
          const showCursor = isLastStreaming && isLastBlock && !block.text;
          if (!block.text && !showCursor) {
            return null;
          }
          return renderText(block.text, i, showCursor);
        }
        return <ToolCallCard key={block.callId || i} block={block} />;
      })}
    </div>
  );
}

function ToolCallCard({ block }: { block: ToolCallBlock }) {
  const query = String((block.args as { query?: string })?.query ?? "");
  const headerLabel =
    block.name === "web_search" ? "Web search" : block.name;

  return (
    <div className="border border-border rounded-lg overflow-hidden bg-muted/20">
      <div className="flex items-center gap-2 px-3 py-2 border-b border-border bg-muted/30">
        {block.status === "running" ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin text-muted-foreground" />
        ) : block.status === "error" ? (
          <AlertTriangle className="w-3.5 h-3.5 text-destructive" />
        ) : (
          <Globe className="w-3.5 h-3.5 text-primary" />
        )}
        <span className="font-mono text-xs font-bold uppercase tracking-wide text-muted-foreground">
          {headerLabel}
        </span>
        {query && (
          <span className="text-xs text-foreground truncate min-w-0">
            "{query}"
          </span>
        )}
        {block.status === "done" && block.results && (
          <span className="ml-auto text-xs font-mono text-muted-foreground shrink-0">
            {block.results.length} result{block.results.length === 1 ? "" : "s"}
          </span>
        )}
      </div>

      {block.status === "error" && block.error && (
        <div className="px-3 py-2 text-xs text-destructive font-mono">
          {block.error}
        </div>
      )}

      {block.status === "done" && block.results && block.results.length > 0 && (
        <ul className="divide-y divide-border">
          {block.results.map((r, idx) => (
            <li key={`${r.url}-${idx}`} className="px-3 py-2">
              <a
                href={r.url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-start gap-2 group"
              >
                {r.favicon ? (
                  <img
                    src={r.favicon}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    className="w-4 h-4 mt-0.5 rounded-sm shrink-0 object-contain"
                    onError={(e) => {
                      (e.currentTarget as HTMLImageElement).style.visibility = "hidden";
                    }}
                  />
                ) : (
                  <ExternalLink className="w-3.5 h-3.5 mt-0.5 text-muted-foreground shrink-0" />
                )}
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-medium truncate group-hover:text-primary transition-colors">
                    {r.title || r.url}
                  </div>
                  <div className="text-xs font-mono text-muted-foreground truncate">
                    {r.url}
                  </div>
                  {(r.publishedDate || r.author) && (
                    <div className="text-[11px] font-mono text-muted-foreground mt-0.5">
                      {r.author && <span>{r.author}</span>}
                      {r.author && r.publishedDate && <span> · </span>}
                      {r.publishedDate && (
                        <span>{r.publishedDate.slice(0, 10)}</span>
                      )}
                    </div>
                  )}
                </div>
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function formatTimeBucket(ts: number): string {
  const now = new Date();
  const d = new Date(ts);
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) return "Today";
  const yest = new Date(now);
  yest.setDate(now.getDate() - 1);
  if (d.toDateString() === yest.toDateString()) return "Yesterday";
  if (now.getTime() - ts < 1000 * 60 * 60 * 24 * 7) return "Last 7 days";
  return "Older";
}

function formatCost(cost: number): string {
  if (cost === 0) return "$0.00";
  if (cost < 0.01) return `$${cost.toFixed(5)}`;
  return `$${cost.toFixed(4)}`;
}

export default function Chat() {
  const { user } = useAuth();
  const [customProviders, setCustomProviders] = useState<CustomProvider[]>([]);
  const [customProvidersError, setCustomProvidersError] = useState<string | null>(null);
  const models = useMemo(() => [
    ...catalogModels,
    ...customProviders.flatMap((provider) => provider.models.map((model) => ({
      id: customModelId(provider.id, model), name: model, provider: provider.name,
      contextWindow: 0, inputPrice: 0, outputPrice: 0, throughput: 0, latency: 0,
      modalities: ["text"] as ("text")[], description: "Uses your own provider API key.",
    }))),
  ], [customProviders]);

  useEffect(() => {
    let live = true;
    setCustomProviders([]);
    const refresh = () => {
      listCustomProviders()
        .then((body) => { if (live) { setCustomProviders(body.data); setCustomProvidersError(null); } })
        .catch(() => { if (live) setCustomProvidersError("Could not load custom providers. Return to Settings or reload to try again."); });
    };
    refresh();
    window.addEventListener("focus", refresh);
    return () => { live = false; window.removeEventListener("focus", refresh); };
  }, [user?.id]);

  const [conversations, setConversations] = useState<Conversation[]>(() => loadConversations());
  const [settings, setSettings] = useState(() => loadSettings());
  const [settingsStorageError, setSettingsStorageError] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(() => {
    const list = loadConversations();
    return list[0]?.id ?? null;
  });
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [paramsOpen, setParamsOpen] = useState(false);
  const [creditBalanceCents, setCreditBalanceCents] = useState<number | null>(null);
  const [creditWarningDismissed, setCreditWarningDismissed] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const composerRef = useRef<HTMLDivElement | null>(null);
  const [composerHeight, setComposerHeight] = useState(0);
  const [searchParams, setSearchParams] = useSearchParams();

  useEffect(() => {
    const composer = composerRef.current;
    if (!composer) return;
    const observer = new ResizeObserver(() => setComposerHeight(composer.getBoundingClientRect().height));
    observer.observe(composer);
    return () => observer.disconnect();
  }, []);

  // Fetch credit balance on mount (best-effort)
  useEffect(() => {
    authFetch("/api/credits")
      .then((r) => r.ok ? r.json() : null)
      .then((data) => {
        if (data?.balanceCents !== undefined) {
          setCreditBalanceCents(data.balanceCents);
        }
      })
      .catch(() => { /* ignore */ });
  }, []);

  // Show warning when credits are low (below $1) or zero
  const showCreditWarning = creditBalanceCents !== null && creditBalanceCents < 100 && !creditWarningDismissed;

  // Apply ?model= from URL (e.g. coming from the Models catalog) on mount.
  useEffect(() => {
    const requested = searchParams.get("model");
    if (!requested) return;
    if (models.some((m) => m.id === requested)) {
      setSettings((s) => ({ ...s, modelId: requested }));
      setConversations((prev) =>
        prev.map((c) => (c.id === activeId ? { ...c, modelId: requested } : c))
      );
    }
    // Clean the param so a refresh / back-nav doesn't keep reapplying it.
    const next = new URLSearchParams(searchParams);
    next.delete("model");
    setSearchParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(conversations)); } catch {}
  }, [conversations]);

  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
      setSettingsStorageError(false);
    } catch {
      setSettingsStorageError(true);
    }
  }, [settings]);

  const active = conversations.find((c) => c.id === activeId) ?? null;
  const activeModel = useMemo(() => {
    const id = active?.modelId ?? settings.modelId;
    return models.find((m) => m.id === id) ?? (parseCustomModelId(id)
      ? { ...models[0], id, name: parseCustomModelId(id)!.model, provider: "Unavailable custom provider" }
      : models[0]);
  }, [active, settings.modelId, models]);
  const isCustomModel = !!parseCustomModelId(activeModel.id);
  const customModel = parseCustomModelId(activeModel.id);
  const settingsLimits = chatSettingsLimits(customModel?.model ?? activeModel.id, isCustomModel,
    customProviders.find((p) => p.id === customModel?.providerId)?.apiFormat, activeModel.contextWindow);
  const displayedTemperature = Math.min(settings.temperature, settingsLimits.temperatureMax);
  const displayedMaxTokens = Math.min(settings.maxTokens, settingsLimits.maxOutputTokens);
  const paramsDialogRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!paramsOpen) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    const dialog = paramsDialogRef.current;
    const focusable = () => Array.from(dialog?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled)') ?? []);
    focusable()[0]?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setParamsOpen(false);
      if (event.key !== "Tab") return;
      const elements = focusable();
      const first = elements[0], last = elements[elements.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    const desktop = window.matchMedia("(min-width: 1024px)");
    const onResize = () => { if (desktop.matches) setParamsOpen(false); };
    desktop.addEventListener("change", onResize);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      desktop.removeEventListener("change", onResize);
      document.removeEventListener("keydown", onKeyDown);
      previousFocus?.focus();
    };
  }, [paramsOpen]);

  const creditsBlocked = creditBalanceCents === 0 && !isCustomModel;

  const sessionCost = useMemo(
    () => (active?.messages ?? []).reduce((sum, m) => sum + (m.cost ?? 0), 0),
    [active]
  );

  // Auto-scroll while streaming
  useEffect(() => {
    if (!scrollRef.current) return;
    scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [active?.messages]);

  // Auto-grow composer
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [input]);

  function newChat() {
    const conv: Conversation = {
      id: uid(),
      title: "New Chat",
      messages: [],
      createdAt: Date.now(),
      modelId: settings.modelId,
    };
    setConversations((prev) => [conv, ...prev]);
    setActiveId(conv.id);
    setHistoryOpen(false);
  }

  function deleteChat(id: string) {
    setConversations((prev) => prev.filter((c) => c.id !== id));
    if (activeId === id) {
      const remaining = conversations.filter((c) => c.id !== id);
      setActiveId(remaining[0]?.id ?? null);
    }
  }

  // Per-conversation share status. Keys are conv ids; value is "sharing" while
  // the request is in flight, "shared" for ~2s after the link is copied,
  // "error" if the publish failed. Undefined = idle (default Share2 icon).
  const [shareState, setShareState] = useState<
    Record<string, "sharing" | "shared" | "error" | undefined>
  >({});

  async function shareChat(id: string) {
    const conv = conversations.find((c) => c.id === id);
    if (!conv || conv.messages.length === 0) return;
    setShareState((s) => ({ ...s, [id]: "sharing" }));
    try {
      const res = await authFetch("/api/share", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: conv.title,
          modelId: conv.modelId,
          messages: conv.messages,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { slug: string; url: string };
      const fullUrl = `${window.location.origin}${data.url}`;
      try {
        await navigator.clipboard.writeText(fullUrl);
      } catch {
        // Clipboard may be blocked (e.g. in iframes without permission); show
        // the link in a prompt as a fallback so the user can copy manually.
        window.prompt("Copy this link to share:", fullUrl);
      }
      setShareState((s) => ({ ...s, [id]: "shared" }));
      window.setTimeout(() => {
        setShareState((s) => {
          if (s[id] !== "shared") return s;
          const next = { ...s };
          delete next[id];
          return next;
        });
      }, 2000);
    } catch (err) {
      console.error("Share failed:", err);
      setShareState((s) => ({ ...s, [id]: "error" }));
      window.setTimeout(() => {
        setShareState((s) => {
          const next = { ...s };
          delete next[id];
          return next;
        });
      }, 2000);
    }
  }

  function selectModel(modelId: string) {
    setSettings((s) => ({ ...s, modelId }));
    if (active) {
      const activeIdLocal = active.id;
      setConversations((prev) =>
        prev.map((c) => (c.id === activeIdLocal ? { ...c, modelId } : c))
      );
    }
  }

  /** Stream a chat completion into an existing assistant message slot.
   * Used by both `send()` and `regenerate()`. */
  async function streamAssistant({
    convId,
    modelId,
    assistantId,
    history,
  }: {
    convId: string;
    modelId: string;
    assistantId: string;
    history: { role: Role; content: string }[];
  }) {
    setStreaming(true);
    const controller = new AbortController();
    abortRef.current = controller;

    /** Mutate the in-flight assistant message via a block-level updater. */
    const updateAssistant = (updater: (m: Message) => Message) => {
      setConversations((prev) =>
        prev.map((c) =>
          c.id === convId
            ? {
                ...c,
                messages: c.messages.map((m) => (m.id === assistantId ? updater(m) : m)),
              }
            : c
        )
      );
    };

    try {
      // /api/chat now requires a Bearer API key. The dashboard fetches a
      // hidden auto-provisioned key from /api/auth/dashboard-key on first use
      // and caches it in module memory; on a 401 we drop the cache and
      // re-provision once before bubbling the error up.
      const callChat = async (): Promise<Response> => {
        const apiKey = await getDashboardKey();
        const custom = parseCustomModelId(modelId);
        return authFetch(custom ? `/api/custom-providers/${custom.providerId}/chat` : "/api/chat", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`,
          },
          signal: controller.signal,
          body: JSON.stringify({
            modelId: custom?.model ?? modelId,
            ...chatRequestSettings(settings, history, chatSettingsLimits(custom?.model ?? modelId, !!custom,
              customProviders.find((p) => p.id === custom?.providerId)?.apiFormat,
              models.find((m) => m.id === modelId)?.contextWindow)),
          }),
        });
      };

      let res = await callChat();
      if (res.status === 401) {
        resetDashboardKey();
        res = await callChat();
      }

      if (!res.ok || !res.body) {
        const errText = await res.text().catch(() => "");
        throw new Error(errText || `Request failed (${res.status})`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split("\n\n");
        buffer = events.pop() ?? "";
        for (const evt of events) {
          const line = evt.trim();
          if (!line.startsWith("data:")) continue;
          const json = line.slice(5).trim();
          if (!json) continue;
          try {
            const payload = JSON.parse(json);
            if (payload.delta) {
              // Append to the last text block, or open a new one if the
              // current tail is a tool block (model resumed talking after
              // a tool call).
              updateAssistant((m) => {
                const blocks = [...(m.blocks ?? [])];
                const last = blocks[blocks.length - 1];
                if (last && last.type === "text") {
                  blocks[blocks.length - 1] = { ...last, text: last.text + payload.delta };
                } else {
                  blocks.push({ type: "text", text: payload.delta });
                }
                return { ...m, blocks, content: m.content + payload.delta };
              });
            } else if (payload.tool) {
              const t = payload.tool as {
                phase: "start" | "end" | "error";
                callId: string;
                name?: string;
                args?: Record<string, unknown>;
                results?: WebSearchResult[];
                error?: string;
              };
              if (t.phase === "start") {
                updateAssistant((m) => ({
                  ...m,
                  blocks: [
                    ...(m.blocks ?? []),
                    {
                      type: "tool",
                      callId: t.callId,
                      name: t.name ?? "tool",
                      args: t.args ?? {},
                      status: "running",
                    },
                  ],
                }));
              } else {
                updateAssistant((m) => ({
                  ...m,
                  blocks: (m.blocks ?? []).map((b) =>
                    b.type === "tool" && b.callId === t.callId
                      ? {
                          ...b,
                          status: t.phase === "end" ? "done" : "error",
                          results: t.results ?? b.results,
                          error: t.error ?? b.error,
                        }
                      : b
                  ),
                }));
              }
            } else if (payload.done) {
              updateAssistant((m) => ({
                ...m,
                latencyMs: payload.latencyMs,
                totalMs: payload.totalMs,
                cost: payload.cost,
                inputTokens: payload.inputTokens,
                outputTokens: payload.outputTokens,
              }));
            } else if (payload.error) {
              throw new Error(payload.error);
            }
          } catch (parseErr) {
            if (parseErr instanceof SyntaxError) continue;
            throw parseErr;
          }
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : "Request failed";
      updateAssistant((m) => {
        const hasContent = m.content || (m.blocks ?? []).some((b) => b.type === "text" && b.text);
        const errorText = `Error: ${message}`;
        if (hasContent) return { ...m, error: true };
        return {
          ...m,
          content: errorText,
          blocks: [{ type: "text", text: errorText }],
          error: true,
        };
      });
    } finally {
      setStreaming(false);
      abortRef.current = null;
    }
  }

  async function send() {
    const text = input.trim();
    if (!text || streaming) return;

    let conv = active;
    if (!conv) {
      conv = {
        id: uid(),
        title: text.slice(0, 40),
        messages: [],
        createdAt: Date.now(),
        modelId: settings.modelId,
      };
      setConversations((prev) => [conv!, ...prev]);
      setActiveId(conv.id);
    }

    const userMsg: Message = {
      id: uid(),
      role: "user",
      content: text,
      blocks: [{ type: "text", text }],
    };
    const assistantId = uid();
    const assistantMsg: Message = {
      id: assistantId,
      role: "assistant",
      content: "",
      blocks: [],
      modelId: conv.modelId,
    };

    const convId = conv.id;
    const prevMessages = conv.messages;
    setConversations((prev) =>
      prev.map((c) =>
        c.id === convId
          ? {
              ...c,
              title: c.messages.length === 0 ? text.slice(0, 40) : c.title,
              messages: [...c.messages, userMsg, assistantMsg],
            }
          : c
      )
    );

    setInput("");

    await streamAssistant({
      convId,
      modelId: conv.modelId,
      assistantId,
      history: [
        ...prevMessages.map((m) => ({ role: m.role, content: messagePlainText(m) })),
        { role: "user" as Role, content: text },
      ],
    });
  }

  /** Re-run the last user prompt for an assistant message and replace its body. */
  async function regenerate(assistantMessageId: string) {
    if (streaming || !active) return;
    const idx = active.messages.findIndex((m) => m.id === assistantMessageId);
    if (idx <= 0) return;
    const target = active.messages[idx];
    if (target.role !== "assistant") return;

    // Build history from every message before this assistant turn.
    const priorMessages = active.messages.slice(0, idx);
    const history = priorMessages.map((m) => ({
      role: m.role,
      content: messagePlainText(m),
    }));
    if (history.length === 0 || history[history.length - 1].role !== "user") return;

    const convId = active.id;
    const modelId = target.modelId ?? active.modelId;

    // Reset the assistant message in place so the order stays intact.
    setConversations((prev) =>
      prev.map((c) =>
        c.id === convId
          ? {
              ...c,
              messages: c.messages.map((m) =>
                m.id === assistantMessageId
                  ? {
                      ...m,
                      content: "",
                      blocks: [],
                      modelId,
                      latencyMs: undefined,
                      totalMs: undefined,
                      cost: undefined,
                      inputTokens: undefined,
                      outputTokens: undefined,
                      error: false,
                    }
                  : m
              ),
            }
          : c
      )
    );

    await streamAssistant({
      convId,
      modelId,
      assistantId: assistantMessageId,
      history,
    });
  }

  function stop() {
    abortRef.current?.abort();
    setStreaming(false);
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      if (creditsBlocked) return;
      e.preventDefault();
      void send();
    }
  }

  // Group conversations by time
  const groupedConvs = useMemo(() => {
    const groups: Record<string, Conversation[]> = {};
    for (const c of conversations) {
      const bucket = formatTimeBucket(c.createdAt);
      (groups[bucket] ??= []).push(c);
    }
    return groups;
  }, [conversations]);

  const HistorySidebar = (
    <div className="flex flex-col h-full">
      <div className="p-3 border-b border-border flex items-center justify-between gap-2">
        <button
          onClick={newChat}
          className="flex-1 flex items-center justify-center gap-2 py-2 bg-foreground text-background rounded-md text-sm font-medium hover:bg-foreground/90 transition-colors"
        >
          <Plus className="w-4 h-4" /> New Chat
        </button>
        <button
          onClick={() => setHistoryOpen(false)}
          className="lg:hidden p-2 rounded-md hover:bg-muted"
          aria-label="Close history"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto p-2 space-y-1">
        {conversations.length === 0 && (
          <div className="px-3 py-8 text-center text-xs font-mono text-muted-foreground">
            No chats yet. Start one below.
          </div>
        )}
        {Object.entries(groupedConvs).map(([bucket, list]) => (
          <div key={bucket}>
            <div className="px-2 py-1.5 text-xs font-mono text-muted-foreground mt-2">{bucket}</div>
            {list.map((c) => {
              const isActive = c.id === activeId;
              return (
                <div
                  key={c.id}
                  className={`group flex items-center rounded transition-colors ${
                    isActive ? "bg-accent text-accent-foreground" : "hover:bg-muted text-muted-foreground"
                  }`}
                >
                  <button
                    onClick={() => {
                      setActiveId(c.id);
                      setHistoryOpen(false);
                    }}
                    className="flex-1 text-left px-3 py-2 text-sm truncate min-w-0"
                  >
                    {c.title || "Untitled"}
                  </button>
                  <button
                    onClick={() => void shareChat(c.id)}
                    disabled={
                      shareState[c.id] === "sharing" ||
                      c.messages.length === 0
                    }
                    className="touch-actions opacity-100 lg:opacity-0 lg:group-hover:opacity-100 lg:focus:opacity-100 p-2 hover:text-foreground transition-opacity disabled:opacity-30 disabled:cursor-not-allowed"
                    aria-label={
                      shareState[c.id] === "shared"
                        ? "Share link copied"
                        : "Share chat"
                    }
                    title={
                      shareState[c.id] === "shared"
                        ? "Link copied!"
                        : shareState[c.id] === "error"
                        ? "Share failed"
                        : c.messages.length === 0
                        ? "Send a message first"
                        : "Copy public share link"
                    }
                  >
                    {shareState[c.id] === "sharing" ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : shareState[c.id] === "shared" ? (
                      <Check className="w-3.5 h-3.5 text-primary" />
                    ) : (
                      <Share2 className="w-3.5 h-3.5" />
                    )}
                  </button>
                  <button
                    onClick={() => deleteChat(c.id)}
                    className="touch-actions opacity-100 lg:opacity-0 lg:group-hover:opacity-100 lg:focus:opacity-100 p-2 hover:text-destructive transition-opacity"
                    aria-label="Delete chat"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );

  const ParamsSidebar = (
    <div className="flex flex-col h-full min-h-0 min-w-0">
      <div className="p-4 border-b border-border flex items-center justify-between shrink-0 gap-2">
        <h3 className="font-bold text-sm">Chat settings</h3>
        <button
          onClick={() => setParamsOpen(false)}
          className="lg:hidden min-h-11 min-w-11 grid place-items-center rounded-md hover:bg-muted"
          aria-label="Close chat settings"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      <div className="p-4 space-y-6 overflow-y-auto overflow-x-hidden min-h-0 flex-1 overscroll-contain">
        <p className="text-xs text-muted-foreground">Changes apply to your next message or regenerated response across chats. Settings are saved in this browser when storage is available.</p>
        {settingsStorageError && <p role="status" className="text-xs text-destructive">Browser storage is unavailable. Settings apply for this visit but may not survive a reload.</p>}
        <div className="space-y-2">
          <label htmlFor="chat-system-instructions" className="block text-xs font-mono">System instructions</label>
          <textarea
            id="chat-system-instructions"
            value={settings.systemInstructions}
            maxLength={SYSTEM_INSTRUCTIONS_LIMIT}
            onChange={(e) => setSettings((s) => ({ ...s, systemInstructions: e.target.value }))}
            rows={5}
            placeholder="Example: Give concise answers and explain assumptions."
            aria-describedby="chat-system-help"
            className="w-full min-w-0 min-h-11 resize-y bg-background border border-border rounded-md p-3 text-base sm:text-sm focus:outline-none focus:ring-1 focus:ring-primary"
          />
          <p id="chat-system-help" className="text-xs text-muted-foreground">Prepended before conversation messages for Span and custom providers. Leave blank for no extra instructions. Up to {SYSTEM_INSTRUCTIONS_LIMIT.toLocaleString()} characters; counts toward input usage.</p>
        </div>
        <div className="space-y-2">
          <div className="flex justify-between gap-2 text-xs font-mono">
            <label htmlFor="chat-temperature">Temperature</label>
            <span className="text-muted-foreground">{displayedTemperature.toFixed(1)}</span>
          </div>
          <input
            id="chat-temperature"
            type="range"
            min="0"
            max={settingsLimits.temperatureMax}
            step="0.1"
            value={displayedTemperature}
            disabled={!settingsLimits.temperatureSupported}
            aria-describedby="chat-temperature-help"
            onChange={(e) => setSettings((s) => ({ ...s, temperature: Number(e.target.value) }))}
            className="w-full min-h-11 accent-primary disabled:opacity-40"
          />
          <p id="chat-temperature-help" className="text-xs text-muted-foreground">{settingsLimits.temperatureSupported
            ? `Lower values favor consistency; higher values add variety. Range: 0–${settingsLimits.temperatureMax}.`
            : "This Span route uses fixed sampling and ignores temperature. Your saved value is retained for other models."}</p>
        </div>
        <div className="space-y-2">
          <label htmlFor="chat-max-tokens" className="block text-xs font-mono">Max output tokens</label>
          <input
            id="chat-max-tokens"
            type="number"
            min="1"
            max={settingsLimits.maxOutputTokens}
            step="1"
            value={displayedMaxTokens}
            aria-describedby="chat-max-tokens-help"
            onChange={(e) => {
              if (!e.target.value) return;
              const value = e.target.valueAsNumber;
              if (Number.isFinite(value)) setSettings((s) => ({ ...s, maxTokens: Math.max(1, Math.min(settingsLimits.maxOutputTokens, Math.floor(value))) }));
            }}
            className="w-full min-h-11 bg-background border border-border rounded-md px-3 text-base sm:text-sm font-mono focus:outline-none focus:ring-1 focus:ring-primary"
          />
          <p id="chat-max-tokens-help" className="text-xs text-muted-foreground">Response budget, including reasoning where applicable. Span caps requests at {settingsLimits.maxOutputTokens.toLocaleString()} tokens. Providers may impose lower limits; the context window must also fit your messages.</p>
        </div>
        <div className="space-y-2">
          <label htmlFor="chat-web-search" className="flex items-center gap-3 min-h-11 text-sm cursor-pointer">
            <input id="chat-web-search" type="checkbox" className="w-5 h-5 shrink-0 accent-primary"
              checked={!isCustomModel && settings.webSearch} disabled={isCustomModel}
              aria-describedby="chat-web-search-help"
              onChange={(e) => setSettings((s) => ({ ...s, webSearch: e.target.checked }))} />
            Web search
          </label>
          <p id="chat-web-search-help" className="text-xs text-muted-foreground">{isCustomModel ? "Span web search is unavailable for custom providers." : "Allow the model to search the web when needed. Searches can add usage and latency."}</p>
        </div>
        <div className="space-y-2">
          <label htmlFor="chat-reasoning" className="block text-xs font-mono">Reasoning level</label>
          <select
            id="chat-reasoning"
            value={settings.reasoningLevel}
            disabled={!settingsLimits.reasoningSupported}
            aria-describedby="chat-reasoning-help"
            onChange={(e) => setSettings((s) => ({ ...s, reasoningLevel: e.target.value as "low" | "medium" | "high" }))}
            className="w-full min-w-0 min-h-11 bg-background border border-border rounded-md px-3 text-sm font-mono focus:outline-none focus:ring-1 focus:ring-primary disabled:opacity-40"
          >
            <option value="low">Low</option>
            <option value="medium">Medium</option>
            <option value="high">High</option>
          </select>
          <p id="chat-reasoning-help" className="text-xs text-muted-foreground">{settingsLimits.reasoningSupported ? "Higher effort allows more thinking and can increase response time and token usage."
            : "Adjustable reasoning is unavailable on this route. Your preference is saved for supported routes."}</p>
        </div>
        <div className="pt-4 border-t border-border space-y-3">
          <div className="text-xs font-mono text-muted-foreground">Active Model</div>
          <div className="p-3 rounded-md bg-muted/30 border border-border break-words [overflow-wrap:anywhere]">
            <div className="font-medium text-sm">{activeModel.name}</div>
            <div className="text-xs text-muted-foreground font-mono mt-0.5">{activeModel.provider}</div>
            {isCustomModel ? (
              <p className="mt-3 text-xs text-muted-foreground">Billed directly by your provider.</p>
            ) : (
              <div className="grid grid-cols-2 gap-2 mt-3 text-xs font-mono">
                <div><div className="text-muted-foreground">Input</div><div>${activeModel.inputPrice.toFixed(2)}/M</div></div>
                <div><div className="text-muted-foreground">Output</div><div>${activeModel.outputPrice.toFixed(2)}/M</div></div>
              </div>
            )}
          </div>
        </div>
        <div className="pt-4 border-t border-border space-y-2">
          <button type="button" onClick={() => setSettings((s) => defaultChatSettings(s.modelId))}
            className="w-full min-h-11 flex items-center justify-center gap-2 rounded-md border border-border px-3 py-2 text-sm hover:bg-muted">
            <RotateCcw className="w-4 h-4 shrink-0" /> Reset settings
          </button>
          <p className="text-xs text-muted-foreground">Restore default parameters and clear system instructions. Keeps your selected model and conversations.</p>
        </div>
        <div className="pt-4 border-t border-border">
          <div className="text-xs font-mono text-muted-foreground mb-1">Session Spend</div>
          <div className="font-mono text-2xl">{formatCost(sessionCost)}</div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex flex-1 overflow-hidden relative">
      {/* History — desktop fixed sidebar */}
      <div className="w-64 border-r border-border bg-background hidden lg:flex flex-col shrink-0">
        {HistorySidebar}
      </div>

      {/* History — mobile drawer */}
      {historyOpen && (
        <div className="lg:hidden fixed inset-0 z-40 flex" onClick={() => setHistoryOpen(false)}>
          <div className="absolute inset-0 bg-background/80 backdrop-blur-sm" />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Chat history"
            className="relative w-72 max-w-[85vw] bg-background border-r border-border h-full safe-top safe-bottom"
            onClick={(e) => e.stopPropagation()}
          >
            {HistorySidebar}
          </div>
        </div>
      )}

      {/* Main column */}
      <div className="flex-1 flex flex-col bg-muted/10 relative min-w-0">
        {/* Credit warning banner */}
        {showCreditWarning && !isCustomModel && (
          <div className="shrink-0 bg-yellow-500/10 border-b border-yellow-500/30 px-3 sm:px-4 py-2 sm:py-3">
            <div className="max-w-3xl mx-auto flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                {creditBalanceCents === 0 ? (
                  <AlertTriangle className="w-4 h-4 text-yellow-500 shrink-0" />
                ) : (
                  <Wallet className="w-4 h-4 text-yellow-500 shrink-0" />
                )}
                <span className="text-xs sm:text-sm font-medium text-yellow-200 leading-snug">
                  {creditBalanceCents === 0
                    ? "You have no credits remaining. Add more to continue chatting."
                    : `Low credits (${(creditBalanceCents / 100).toFixed(2)} remaining). Consider adding more.`}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Link
                  to="/credits"
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-yellow-200 hover:text-yellow-100 transition-colors"
                >
                  <PlusCircle className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Add Credits</span>
                  <span className="sm:hidden">Add</span>
                </Link>
                <button
                  onClick={() => setCreditWarningDismissed(true)}
                  className="p-1 rounded hover:bg-yellow-500/20 transition-colors text-yellow-200/60 hover:text-yellow-200"
                  aria-label="Dismiss credit warning"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        )}

        <header className="h-12 sm:h-14 border-b border-border flex items-center justify-between px-2.5 sm:px-4 bg-background z-10 gap-2 shrink-0">
          <button
            onClick={() => setHistoryOpen(true)}
            className="lg:hidden min-h-11 min-w-11 grid place-items-center -ml-1 rounded-md hover:bg-muted shrink-0"
            aria-label="Open chat history"
          >
            <Menu className="w-4 h-4" />
          </button>

          <div className="relative flex-1 min-w-0">
            <select
              value={activeModel.id}
              aria-label="Chat model"
              onChange={(e) => selectModel(e.target.value)}
              className="appearance-none w-full min-h-11 bg-transparent font-mono text-xs sm:text-sm border border-border rounded-md pl-3 pr-8 py-1.5 cursor-pointer hover:bg-muted/50 focus:outline-none focus:ring-1 focus:ring-primary truncate font-bold"
            >
              {!models.some((m) => m.id === activeModel.id) && <option value={activeModel.id}>{activeModel.name} (provider unavailable)</option>}
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.provider} • {m.name}
                </option>
              ))}
            </select>
            <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground pointer-events-none" />
          </div>

          <div className="flex items-center gap-2 sm:gap-4 text-xs sm:text-sm font-mono text-muted-foreground shrink-0">
            <span className="hidden sm:inline">{formatCost(sessionCost)}</span>
            <button
              onClick={() => setParamsOpen(true)}
              className="lg:hidden min-h-11 min-w-11 grid place-items-center -mr-1 hover:bg-muted rounded-md"
              aria-label="Open chat settings"
              aria-expanded={paramsOpen}
            >
              <Settings2 className="w-4 h-4" />
            </button>
          </div>
        </header>

        {customProvidersError && <p role="alert" className="px-4 py-2 text-xs text-destructive">{customProvidersError}</p>}

        <div ref={scrollRef} className="flex-1 overflow-y-auto px-3 sm:px-6 py-4 sm:py-8 pb-48 sm:pb-40 [--composer-min-space:12rem] sm:[--composer-min-space:10rem]" style={{ paddingBottom: `max(var(--composer-min-space), ${composerHeight}px)` }}>
          {(!active || active.messages.length === 0) && (
            <div className="max-w-3xl mx-auto text-center pt-12 sm:pt-20">
              <h2 className="text-xl sm:text-2xl font-bold tracking-tight">
                Chat with {activeModel.name}
              </h2>
            </div>
          )}

          {active?.messages.map((msg) => {
            const isLastMsg =
              msg.id === active?.messages[active.messages.length - 1]?.id;
            const isStreamingThis =
              streaming && msg.role === "assistant" && isLastMsg;
            return (
              <div
                key={msg.id}
                className="group max-w-3xl mx-auto flex gap-3 sm:gap-4 mb-6 sm:mb-8 animate-fade-in"
              >
                <div
                  className={`w-6 h-6 sm:w-8 sm:h-8 rounded grid place-items-center font-bold text-xs shrink-0 mt-0.5 sm:mt-1 ${
                    msg.role === "user"
                      ? "bg-primary/20 text-primary"
                      : msg.error
                      ? "bg-destructive/20 text-destructive"
                      : "bg-muted"
                  }`}
                >
                  {msg.role === "user" ? (
                    "U"
                  ) : (
                    <ProviderIcon
                      provider={
                        models.find((m) => m.id === msg.modelId)?.provider ?? ""
                      }
                      className="w-3.5 h-3.5 sm:w-4 sm:h-4"
                    />
                  )}
                </div>
                <div className="flex-1 space-y-2 min-w-0">
                  <div className="font-bold text-sm">
                    {msg.role === "user"
                      ? "You"
                      : models.find((m) => m.id === msg.modelId)?.name ?? "Assistant"}
                  </div>
                  {(() => {
            const messageModelId = msg.modelId ?? activeModel.id;
            const isReasoningModel = isBuiltinReasoningModel(messageModelId, !!parseCustomModelId(messageModelId));
            const hasBlocksContent = msg.blocks?.some((b): b is TextBlock => b.type === "text" && Boolean(b.text)) ?? false;
            const hasContent = Boolean(msg.content) || hasBlocksContent;
            const showThinking = isStreamingThis && isReasoningModel && !hasContent;
            return (
              <MessageBody 
                msg={msg} 
                isLastStreaming={isStreamingThis}
                thinkingText={showThinking ? "Thinking..." : undefined}
              />
            );
          })()}
                  {msg.role === "assistant" && !isStreamingThis && (
                    <div className="touch-actions flex items-center gap-3 text-xs font-mono text-muted-foreground opacity-100 md:opacity-0 md:group-hover:opacity-100 md:focus-within:opacity-100 transition-opacity">
                      {!streaming && (
                        <button
                          type="button"
                          onClick={() => void regenerate(msg.id)}
                          title="Regenerate response"
                          aria-label="Regenerate response"
                          className="inline-flex items-center gap-1 py-1.5 hover:text-foreground transition-colors"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Regenerate</span>
                        </button>
                      )}
                      {msg.latencyMs !== undefined && (
                        <span>{msg.latencyMs}ms</span>
                      )}
                      {msg.cost !== undefined && msg.cost > 0 && (
                        <span>{formatCost(msg.cost)}</span>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Composer */}
        <div ref={composerRef} className="absolute bottom-0 left-0 right-0 p-3 sm:p-4 bg-gradient-to-t from-background via-background to-transparent pt-8 sm:pt-10 safe-bottom">
          <div className="max-w-3xl mx-auto relative border border-border bg-card rounded-lg sm:rounded-xl shadow-lg focus-within:ring-1 focus-within:ring-primary focus-within:border-primary transition-all">
            <textarea
              ref={textareaRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              rows={1}
              className="w-full bg-transparent p-3 sm:p-4 pr-14 pb-14 sm:pb-12 min-h-[68px] max-h-[200px] resize-none focus:outline-none text-base sm:text-sm placeholder:text-muted-foreground"
              placeholder={`Message ${activeModel.name}...`}
              disabled={streaming}
            />
            <div className="absolute bottom-2 left-2 right-2 flex justify-between items-center pointer-events-none gap-2">
              <div className="flex items-center gap-2 pointer-events-auto">
                <button
                  type="button"
                  onClick={() =>
                    setSettings((s) => ({ ...s, webSearch: !s.webSearch }))
                  }
                  disabled={isCustomModel}
                  aria-label="Web search"
                  aria-pressed={!isCustomModel && settings.webSearch}
                  title={
                    isCustomModel ? "Web search is unavailable for custom providers" : settings.webSearch
                      ? "Web search on"
                      : "Enable web search"
                  }
                  className={`p-2 rounded-md transition-colors touch-target ${
                    settings.webSearch
                      ? "bg-primary/10 text-primary hover:bg-primary/15"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground"
                  }`}
                >
                  <Globe className="w-4 h-4" />
                </button>
              </div>
              <div className="ml-auto flex items-center gap-2 pointer-events-auto">
                {streaming ? (
                  <button
                    onClick={stop}
                    className="bg-destructive text-destructive-foreground p-2 rounded-md hover:bg-destructive/90 transition-colors touch-target"
                    aria-label="Stop generation"
                  >
                    <X className="w-4 h-4" />
                  </button>
                ) : (
                  <button
                    onClick={() => void send()}
                    disabled={!input.trim() || creditsBlocked}
                    title={creditsBlocked ? "No credits remaining" : undefined}
                    className="bg-foreground text-background p-2 rounded-md hover:bg-foreground/90 transition-colors disabled:opacity-40 disabled:cursor-not-allowed touch-target"
                    aria-label="Send message"
                  >
                    <Send className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Params — desktop fixed sidebar */}
      <div className="w-72 border-l border-border bg-background hidden lg:block min-h-0 shrink-0">
        {!paramsOpen && ParamsSidebar}
      </div>

      {/* Params — mobile drawer */}
      {paramsOpen && (
        <div className="lg:hidden fixed inset-0 z-40 flex justify-end" onClick={() => setParamsOpen(false)}>
          <div className="absolute inset-0 bg-background/80 backdrop-blur-sm" />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Chat settings"
            ref={paramsDialogRef}
            className="relative w-80 max-w-full bg-background border-l border-border h-[100dvh] min-h-0 overflow-hidden safe-top safe-bottom"
            onClick={(e) => e.stopPropagation()}
          >
            {ParamsSidebar}
          </div>
        </div>
      )}
    </div>
  );
}
