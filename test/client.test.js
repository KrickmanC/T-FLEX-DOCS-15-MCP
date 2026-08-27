import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  TFlexDocsApiClient,
  loadConfig,
  normalizeRelativePath
} from "../src/tflex-api.js";

const fixtureRoot = fileURLToPath(new URL("./fixtures/api/", import.meta.url));

function client() {
  return new TFlexDocsApiClient({ rootPath: fixtureRoot, cacheTtlMs: 60_000 });
}

test("normalizes safe paths and rejects traversal", () => {
  assert.equal(normalizeRelativePath("./llm\\manifest.json"), "llm/manifest.json");
  assert.throws(() => normalizeRelativePath("../secrets.txt"), /traversal/u);
  assert.throws(() => normalizeRelativePath("https://example.com/file"), /absolute/u);
});

test("loads configuration for a local API root", () => {
  const config = loadConfig({ TFLEX_API_ROOT: fixtureRoot, MCP_PORT: "3100" });
  assert.equal(config.rootPath, fixtureRoot.replace(/[\\/]$/u, ""));
  assert.equal(config.port, 3100);
  assert.ok(config.maxDatasetBytes >= 54 * 1024 * 1024);
});

test("reads manifests and searches symbols", async () => {
  const api = client();
  const manifest = await api.manifest();
  assert.equal(manifest.symbol_count, 3);

  const result = await api.searchSymbols("ServerConnection Connect", { limit: 5, kind: "method" });
  assert.equal(result.returned, 1);
  assert.equal(result.results[0].record.name, "Connect");

  const exact = await api.getSymbol("M:Example.ServerConnection.Connect(System.String)");
  assert.equal(exact.found, true);
  assert.equal(exact.exact, true);
  assert.equal(exact.record.type, "Example.ServerConnection");
});

test("searches the manual and resolves a full page by shard pointer", async () => {
  const api = client();
  const result = await api.searchDocs("изменить пароль", { dataset: "manual", limit: 3 });
  assert.equal(result.returned, 1);
  assert.equal(result.results[0].record.id, "/password.htm");

  const page = await api.getPage("Изменение пароля пользователя");
  assert.equal(page.found, true);
  assert.equal(page.location.path, "llm/pages/manual-000.jsonl");
  assert.match(page.page.content, /самостоятельно изменить/u);
});

test("searches capability seeds and enforces the document allowlist", async () => {
  const api = client();
  const capabilities = await api.searchCapabilities("подключение к серверу", { limit: 2 });
  assert.equal(capabilities.returned, 1);
  assert.equal(capabilities.results[0].record.id, "connection");

  const document = await api.getDocument("llm/types/Example.ServerConnection__fixture.md");
  assert.match(document.content, /Example\.ServerConnection/u);
  await assert.rejects(() => api.getDocument("llm/symbols.jsonl"), /allowlist/u);
});
