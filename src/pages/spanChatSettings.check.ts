import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  defaultChatSettings, parseChatSettings, chatSettingsLimits, chatRequestSettings,
  SYSTEM_INSTRUCTIONS_LIMIT, isBuiltinReasoningModel,
} from "./spanChatSettings";

const validModel = (id: string) => id === "openai/gpt-5.4-nano" || id === "custom/abc/model";

test("corrupt and incompatible stored settings safely recover", () => {
  for (const raw of [null, "{", "null", "[]", "true", '"text"', "42"]) {
    assert.deepEqual(parseChatSettings(raw, validModel), defaultChatSettings());
  }
  assert.deepEqual(parseChatSettings(JSON.stringify({
    temperature: "1", maxTokens: {}, modelId: [], webSearch: "false",
    reasoningLevel: "extreme", systemInstructions: { text: "invalid" },
    unexpected: true,
  }), validModel), defaultChatSettings());
  assert.equal(parseChatSettings('{"temperature":1e999,"maxTokens":1e999}', validModel).temperature, 0.7);
  assert.equal(parseChatSettings('{"temperature":1e999,"maxTokens":1e999}', validModel).maxTokens, 4096);
});

test("stored settings validate each field, migrate old settings, and bound values", () => {
  const settings = parseChatSettings(JSON.stringify({ temperature: 9, maxTokens: 90000,
    modelId: "custom/abc/model", webSearch: true, reasoningLevel: "high",
    systemInstructions: "a".repeat(SYSTEM_INSTRUCTIONS_LIMIT + 100),
  }), validModel);
  assert.equal(settings.temperature, 2);
  assert.equal(settings.maxTokens, 8192);
  assert.equal(settings.modelId, "custom/abc/model");
  assert.equal(settings.systemInstructions.length, SYSTEM_INSTRUCTIONS_LIMIT);
  assert.equal(settings.webSearch, true);
  assert.equal(settings.reasoningLevel, "high");
  const low = parseChatSettings('{"temperature":-1,"maxTokens":-1,"modelId":"missing"}', validModel);
  assert.equal(low.temperature, 0);
  assert.equal(low.maxTokens, 1);
  assert.equal(low.modelId, defaultChatSettings().modelId);
  assert.equal(parseChatSettings('{"maxTokens":1000.9}', validModel).maxTokens, 1000);
  assert.equal(parseChatSettings('{"temperature":0.3}', validModel).systemInstructions, "");
  assert.deepEqual(parseChatSettings(JSON.stringify(settings), validModel), settings);
});

test("instructions precede history on built-in and both BYOK formats without mutation or accumulation", () => {
  const settings = { ...defaultChatSettings(), systemInstructions: "  Be concise.  ", webSearch: true, temperature: 1.8 };
  const history = [{ role: "user" as const, content: "Question" }, { role: "assistant" as const, content: "Answer" }, { role: "user" as const, content: "Follow-up" }];
  const original = structuredClone(history);
  for (const limits of [chatSettingsLimits("meta/llama-3.3-70b-instruct", false), chatSettingsLimits("model", true, "openai"), chatSettingsLimits("claude-3-haiku-20240307", true, "anthropic")]) {
    const request = chatRequestSettings(settings, history, limits);
    assert.deepEqual(request.messages, [{ role: "system", content: "Be concise." }, ...original]);
    assert.deepEqual(chatRequestSettings(settings, history, limits), request);
    assert.deepEqual(history, original);
    assert.equal(request.temperature, limits.temperatureMax === 1 ? 1 : 1.8);
    assert.equal(request.maxTokens, 4096);
    if (limits.custom) {
      assert.equal("tools" in request, false);
      assert.equal("reasoningLevel" in request, false);
    } else assert.deepEqual(request.tools, { webSearch: true });
    assert.deepEqual(chatRequestSettings({ ...settings, systemInstructions: " \n " }, history, limits).messages, history);
    assert.equal(chatRequestSettings({ ...settings, systemInstructions: "Revised" }, history, limits).messages[0].content, "Revised");
  }
});

test("built-in reasoning controls preserve saved effort for bare and namespaced models", () => {
  for (const modelId of ["gpt-5.4-nano", "openai/gpt-5.4-nano", "o3", "openai/o3", "openai/o1", "openai/o4-mini"]) {
    const limits = chatSettingsLimits(modelId, false);
    assert.equal(isBuiltinReasoningModel(modelId, false), true, modelId);
    assert.equal(limits.reasoningSupported, true, modelId);
    assert.equal(limits.temperatureSupported, false, modelId);
    for (const reasoningLevel of ["low", "medium", "high"] as const) {
      const settings = parseChatSettings(JSON.stringify({ modelId, reasoningLevel }), (id) => id === modelId);
      const request = chatRequestSettings(settings, [], limits);
      assert.equal(request.reasoningLevel, reasoningLevel, modelId);
      assert.equal("temperature" in request, false, modelId);
    }
  }
});

test("non-reasoning and custom models retain sampling without built-in reasoning controls", () => {
  for (const modelId of ["gpt-4o", "openai/gpt-4o", "openai/gpt-oss-20b", "meta/llama-3.3-70b-instruct"]) {
    assert.equal(isBuiltinReasoningModel(modelId, false), false, modelId);
    const limits = chatSettingsLimits(modelId, false);
    assert.equal(limits.reasoningSupported, false, modelId);
    assert.equal(limits.temperatureSupported, true, modelId);
    const request = chatRequestSettings(defaultChatSettings(modelId), [], limits);
    assert.equal("reasoningLevel" in request, false, modelId);
    assert.equal(request.temperature, 0.7, modelId);
  }
  for (const modelId of ["gpt-5.4-nano", "openai/gpt-5.4-nano", "o3", "openai/o3", "custom/abc/gpt-5.4-nano"]) {
    assert.equal(isBuiltinReasoningModel(modelId, true), false, modelId);
    const limits = chatSettingsLimits(modelId, true, "openai");
    assert.equal(limits.reasoningSupported, false, modelId);
    assert.equal(limits.temperatureSupported, true, modelId);
    const request = chatRequestSettings(defaultChatSettings(modelId), [], limits);
    assert.equal("reasoningLevel" in request, false, modelId);
    assert.equal("tools" in request, false, modelId);
    assert.equal(request.temperature, 0.7, modelId);
  }
});

test("constraints cap sampling and known output limits for bare and namespaced models", () => {
  const settings = { ...defaultChatSettings(), temperature: 2, maxTokens: 8192, reasoningLevel: "high" as const };
  for (const modelId of ["claude-3-haiku-20240307", "anthropic/claude-3-haiku-20240307"]) {
    const request = chatRequestSettings(settings, [], chatSettingsLimits(modelId, false));
    assert.equal(request.maxTokens, 4096);
    assert.equal(request.temperature, 1);
    assert.equal("reasoningLevel" in request, false);
  }
  assert.equal(chatSettingsLimits("openai/gpt-3.5-turbo", false).maxOutputTokens, 4096);
  const anthropic = chatRequestSettings(settings, [], chatSettingsLimits("claude-3-haiku-20240307", true, "anthropic"));
  assert.equal(anthropic.maxTokens, 4096);
  assert.equal(anthropic.temperature, 1);
  assert.equal(chatSettingsLimits("unknown", true, "openai", 2048).maxOutputTokens, 2048);
  assert.equal(chatSettingsLimits("unknown", true).maxOutputTokens, 8192);
  assert.equal(chatSettingsLimits("toString", true).maxOutputTokens, 8192);
});

test("reset retains model while restoring defaults and clearing instructions", () => {
  const edited = { ...defaultChatSettings("custom/abc/model"), systemInstructions: "Override", maxTokens: 6000, webSearch: true };
  const reset = defaultChatSettings(edited.modelId);
  assert.equal(reset.modelId, edited.modelId);
  assert.equal(reset.systemInstructions, "");
  assert.equal(reset.maxTokens, 4096);
  assert.equal(reset.webSearch, false);
});

test("send and regenerate share the request builder for both routes", () => {
  const source = readFileSync(new URL("./Chat.tsx", import.meta.url), "utf8");
  assert.equal((source.match(/await streamAssistant\(/g) ?? []).length, 2);
  const stream = source.slice(source.indexOf("async function streamAssistant"), source.indexOf("async function send()"));
  assert.match(stream, /custom \? `\/api\/custom-providers\/\$\{custom.providerId\}\/chat` : "\/api\/chat"/);
  assert.match(stream, /\.\.\.chatRequestSettings\(settings, history,/);
  assert.doesNotMatch(stream, /messages: history/);
});
