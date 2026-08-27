import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createHttpRuntime } from "../src/http.js";

const fixtureRoot = fileURLToPath(new URL("./fixtures/api/", import.meta.url));

test("HTTP runtime exposes liveness and upstream readiness", async t => {
  const runtime = createHttpRuntime({
    env: {
      TFLEX_API_ROOT: fixtureRoot,
      MCP_HOST: "127.0.0.1",
      MCP_PORT: "3000",
      MCP_ALLOWED_ORIGINS: "*"
    },
    logger: { error() {} }
  });
  const server = await new Promise(resolve => {
    const instance = runtime.app.listen(0, "127.0.0.1", () => resolve(instance));
  });
  t.after(async () => {
    await runtime.closeSessions();
    await new Promise(resolve => server.close(resolve));
  });

  const address = server.address();
  const base = `http://127.0.0.1:${address.port}`;
  const health = await fetch(`${base}/healthz`).then(response => response.json());
  assert.equal(health.status, "ok");

  const readinessResponse = await fetch(`${base}/readyz`);
  assert.equal(readinessResponse.status, 200);
  const readiness = await readinessResponse.json();
  assert.equal(readiness.status, "ready");
  assert.equal(readiness.counts.symbols, 3);

  const badMcp = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" })
  });
  assert.equal(badMcp.status, 400);
});
