import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import express from "express";
import { DEFAULT_IMAGE_SETTINGS, IMAGE_MODELS, IMAGE_SETTINGS_KEY, LEGACY_MODEL_KEY, SIZES, imageBatchCostCents, loadImageSettings, normalizeImageSettings, validateImageRequest } from "../src/lib/imageSettings";
import { normalizeImageHistory, settingsForImage } from "../src/lib/imageHistory";

const providerSchemaSource = "https://gen.pollinations.ai/docs/open-api/generate-schema";
assert.deepEqual(IMAGE_MODELS.map(m => [m.id, m.upstream, m.priceUsd]), [
  ["flux-schnell", "black-forest-labs/flux.1-schnell", 0.01],
  ["flux-pro", "black-forest-labs/flux.1.1-pro", 0.03],
  ["z-image-turbo", "tongyi-mai/z-image-turbo", 0.01],
]);
assert.equal(validateImageRequest({ prompt: "x".repeat(4000) }).prompt.length, 4000);
assert.deepEqual(validateImageRequest({ prompt: "test" }), { prompt: "test", ...DEFAULT_IMAGE_SETTINGS });
for (const seed of [-1, 0, 2147483647]) assert.equal(validateImageRequest({ prompt: "test", seed }).seed, seed);
assert.equal(validateImageRequest({ prompt: "test", seed: null }).seed, undefined);
assert.deepEqual(normalizeImageSettings({ model: "bad", size: "huge", n: 99, seed: "7" }), DEFAULT_IMAGE_SETTINGS);
const stored = new Map([[LEGACY_MODEL_KEY, "flux-pro"]]);
const storage = { getItem: (key: string) => stored.get(key) ?? null };
assert.equal(loadImageSettings(storage).model, "flux-pro");
stored.set(IMAGE_SETTINGS_KEY, "broken JSON");
assert.equal(loadImageSettings(storage).model, "flux-pro");
const preferences = { model: "z-image-turbo", size: "auto", n: 4, seed: 0 };
stored.set(IMAGE_SETTINGS_KEY, JSON.stringify(preferences));
assert.deepEqual(loadImageSettings(storage), preferences);
assert.deepEqual(loadImageSettings({ getItem() { throw new Error("Storage disabled"); } }), DEFAULT_IMAGE_SETTINGS);
const legacy = { id: "old", prompt: "Legacy", size: "1536x1024", model: "flux-pro", dataUrl: "data:image/png;base64,AA==" };
const oldImages = normalizeImageHistory([null, {}, legacy, { ...legacy, dataUrl: "javascript:bad" }]);
assert.equal(oldImages.length, 1);
assert.equal(oldImages[0].quality, "balanced");
assert.equal(oldImages[0].parameters, undefined);
assert.deepEqual(settingsForImage(oldImages[0]), { model: "flux-pro", size: "1536x1024", n: 1 });
const newImages = normalizeImageHistory([{ ...legacy, parameters: preferences, quality: "__proto__" }]);
assert.deepEqual(settingsForImage(newImages[0]), preferences);
assert.equal(newImages[0].quality, "balanced");
assert.equal(normalizeImageHistory(Array(30).fill(legacy)).length, 24);

process.env.DATABASE_URL = "postgresql://test:test@localhost/test";
process.env.POLLINATIONS_API_KEY = "isolated-image-test";
const { pool } = await import("../server/db");
const apiKey = "sk-sb-v1-image-test";
let balance = 100, reservations = 0, refunds = 0;
const audits: any[][] = [], usage: any[][] = [];
(pool as any).query = async (sql: string, params: any[] = []) => {
  if (sql.includes("JOIN users")) return { rows: params[0] === createHash("sha256").update(apiKey).digest("hex") ? [{ id: "image-user", key_id: "image-key", revoked_at: null }] : [] };
  if (sql.startsWith("UPDATE api_keys")) return { rows: [] };
  assert.equal(params[0], "image-user");
  if (sql.includes("credit_balance_cents = credit_balance_cents -")) {
    assert.ok(sql.includes("AND credit_balance_cents >= $2"));
    assert.ok(params[1] > 0);
    reservations++;
    if (balance < params[1]) return { rows: [] };
    balance -= params[1];
    return { rows: [{ credit_balance_cents: balance }] };
  }
  if (sql.includes("credit_balance_cents = credit_balance_cents +")) { refunds += params[1]; balance += params[1]; return { rows: [] }; }
  if (sql.includes("INSERT INTO credit_grants")) { audits.push(params); return { rows: [] }; }
  if (sql.includes("INSERT INTO usage_events")) { usage.push(params); return { rows: [] }; }
  throw new Error("Unexpected SQL: " + sql);
};
const originalFetch = globalThis.fetch;
const forwarded: any[] = [];
let providerMode: "success" | "error" | "empty" | "mixed" = "success";
globalThis.fetch = async (input, init) => {
  if (typeof input === "string" && input.startsWith("http://127.0.0.1:")) return originalFetch(input, init);
  assert.equal(input, "https://gen.pollinations.ai/v1/images/generations");
  assert.equal(init?.method, "POST");
  assert.equal((init?.headers as Record<string, string>).Authorization, "Bearer isolated-image-test");
  assert.ok(reservations > 0);
  forwarded.push(JSON.parse(init!.body as string));
  if (providerMode === "error" || (providerMode === "mixed" && forwarded.length % 2 === 0)) return new Response("Mock failure", { status: 503 });
  if (providerMode === "empty") return Response.json({ data: [] });
  return Response.json({ data: [{ b64_json: "AA==" }] });
};
const { registerApiRoutes } = await import("../server/api");
const app = express();
app.use(express.json());
app.use((err: any, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (err?.type === "entity.parse.failed") res.status(400).json({ error: { message: "Invalid JSON" } });
  else next(err);
});
registerApiRoutes(app);
const server = app.listen(0, "127.0.0.1");
await new Promise<void>(resolve => server.once("listening", resolve));
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
const call = (body: unknown, token: string | null = apiKey) => fetch(base + "/api/images", {
  method: "POST", headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) }, body: JSON.stringify(body),
});
try {
  for (const token of [null, "session-token", "sk-sb-v1-invalid"]) assert.equal((await call({ prompt: "test" }, token)).status, 401);
  assert.equal(reservations, 0);
  const invalid = [null, [], {}, { prompt: 1 }, { prompt: "   " }, { prompt: "x".repeat(4001) },
    ...[null, "", "huge", 1024, {}, []].map(size => ({ prompt: "test", size })),
    ...[null, "bad", {}, []].map(model => ({ prompt: "test", model })),
    ...[null, 0, 5, 1.5, true, "2", {}].map(n => ({ prompt: "test", n })),
    ...[-2, 2147483648, 1.2, "1", true, {}].map(seed => ({ prompt: "test", seed }))];
  for (const body of invalid) assert.equal((await call(body)).status, 400, JSON.stringify(body));
  assert.equal(reservations, 0);
  assert.equal(forwarded.length, 0);
  assert.equal(usage.length, 0);
  balance = 0;
  let response = await call({ prompt: "test", model: "flux-pro", n: 4 });
  assert.equal(response.status, 402);
  assert.equal((await response.json()).error.requiredCents, 12);
  assert.equal(forwarded.length, 0);
  balance = 100;
  response = await call({ prompt: "test" });
  assert.equal(response.status, 200);
  assert.deepEqual(forwarded.at(-1), { model: IMAGE_MODELS[0].upstream, prompt: "test", size: "1024x1024", n: 1 });
  assert.equal(balance, 99);
  for (const model of IMAGE_MODELS) {
    for (const size of SIZES) {
      for (const seed of [undefined, -1, 0, 2147483647]) {
        const before = balance = 100;
        const start = forwarded.length;
        const parameters = { model: model.id, size: size.value, n: 4, ...(seed !== undefined ? { seed } : {}) };
        response = await call({ prompt: "test", ...parameters });
        assert.equal(response.status, 200);
        const result = await response.json();
        assert.equal(result.data.length, 4);
        assert.deepEqual(result.parameters, parameters);
        assert.equal(forwarded.length - start, 4);
        for (const body of forwarded.slice(start)) assert.deepEqual(body, { model: model.upstream, prompt: "test", size: size.value, n: 1, ...(seed !== undefined ? { seed } : {}) });
        assert.equal(before - balance, imageBatchCostCents(parameters));
        assert.equal(audits.at(-1)?.[1], -imageBatchCostCents(parameters));
        assert.equal(usage.at(-1)?.[7], imageBatchCostCents(parameters) / 100);
        assert.equal(usage.at(-1)?.[10], true);
      }
    }
  }
  balance = 12;
  const beforeConcurrent = forwarded.length;
  const concurrent = await Promise.all([call({ prompt: "test", model: "flux-pro", n: 4 }), call({ prompt: "test", model: "flux-pro", n: 4 })]);
  assert.deepEqual(concurrent.map(r => r.status).sort(), [200, 402]);
  assert.equal(forwarded.length - beforeConcurrent, 4);
  assert.equal(balance, 0);
  for (const mode of ["error", "empty", "mixed"] as const) {
    providerMode = mode;
    balance = 100;
    const beforeRefunds = refunds, beforeAudits = audits.length;
    const savedError = console.error;
    try {
      console.error = () => {};
      assert.equal((await call({ prompt: "test", model: "flux-pro", n: 2, seed: 0 })).status, 500);
    } finally { console.error = savedError; }
    assert.equal(balance, 100);
    assert.equal(refunds - beforeRefunds, 6);
    assert.equal(audits.length, beforeAudits);
    assert.equal(usage.at(-1)?.[7], 0);
    assert.equal(usage.at(-1)?.[10], false);
  }
  console.log(`Image checks passed: preferences/history compatibility, auth, pre-reservation validation, 48 batches / 192 forwarding cases, positive reservations, insufficient credits, charges/audits/usage and full error refunds. Provider schema: ${providerSchemaSource}`);
} finally {
  globalThis.fetch = originalFetch;
  server.close();
  await pool.end();
}
