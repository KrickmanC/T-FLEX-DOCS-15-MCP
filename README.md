# T-FLEX DOCs 15 MCP

Read-only Model Context Protocol server over the canonical [`T-FLEX-DOCs-15-API`](https://github.com/KrickmanC/T-FLEX-DOCs-15-API) documentation and .NET API knowledge layer.

The server follows the architecture of `T-FLEX-CAD-17-MCP`, but is adapted for the substantially larger DOCs corpus through a compact page index and on-demand retrieval from bounded JSONL shards.

> GitHub Pages publishes only the static dashboard in `site/`. The executable MCP runtime is the Node.js/Docker service from this repository.

## Architecture

```mermaid
flowchart LR
    C[MCP client / AI agent]
    M[T-FLEX-DOCS-15-MCP\nstdio or Streamable HTTP]
    I[Compact indexes\nsymbols + page index]
    S[Full page shards\nloaded on demand]
    A[T-FLEX-DOCs-15-API]

    C -->|MCP tools| M
    M -->|read-only search| I
    M -->|page ID → shard + line| S
    I --> A
    S --> A
```

The runtime never modifies T-FLEX DOCs or the API repository. It performs read-only filesystem or HTTP access to allowlisted static files.

## MCP tools

| Tool | Purpose |
|---|---|
| `tflex_docs_manifest` | Return dataset, page-shard and graph manifests. |
| `tflex_docs_search_symbols` | Search types, methods, properties, fields, events, namespaces and overload groups. |
| `tflex_docs_get_symbol` | Resolve an exact XML Help ID/name/signature, with ranked fallback. |
| `tflex_docs_search_help` | Search API help and the Russian user/administration manual. |
| `tflex_docs_get_page` | Resolve a result and load the complete page from its exact JSONL shard/line. |
| `tflex_docs_search_capabilities` | Map tasks such as references, files, permissions, workflows and reports to API symbols. |
| `tflex_docs_get_document` | Read an allowlisted type page, manifest, graph shard or full-page shard. |

All tools are declared read-only, non-destructive and idempotent.

## Dataset model

The companion API repository currently contains:

| Dataset | Count |
|---|---:|
| Documentation pages | 37,043 |
| API symbols | 29,538 |
| Declaring types | 3,763 |
| Graph nodes | 37,043 |
| Graph edges | 463,658 |

Search does not download every full documentation page. It uses:

- `llm/symbols.jsonl` for API lookup;
- `llm/page_index.jsonl` for help/manual search;
- `page_shard` + `page_line` pointers for exact full-page retrieval.

This keeps the common search path bounded while preserving complete documentation content.

## Requirements

- Node.js 20.11 or newer;
- network access to the API repository, **or** a local extracted copy of `T-FLEX-DOCs-15-API`;
- Docker is optional.

## Local stdio

```bash
npm install
npm run start:stdio
```

Generic MCP client configuration using the remote API repository:

```json
{
  "mcpServers": {
    "t-flex-docs-15": {
      "command": "node",
      "args": ["/absolute/path/T-FLEX-DOCS-15-MCP/src/stdio.js"]
    }
  }
}
```

For a fully local/offline knowledge layer:

```json
{
  "mcpServers": {
    "t-flex-docs-15": {
      "command": "node",
      "args": ["/absolute/path/T-FLEX-DOCS-15-MCP/src/stdio.js"],
      "env": {
        "TFLEX_API_ROOT": "/absolute/path/T-FLEX-DOCs-15-API"
      }
    }
  }
}
```

`TFLEX_API_ROOT` takes precedence over the remote URL.

## Local Streamable HTTP

```bash
npm install
npm start
```

Endpoints:

- MCP: `POST/GET/DELETE http://localhost:3000/mcp`
- liveness: `GET http://localhost:3000/healthz`
- upstream readiness: `GET http://localhost:3000/readyz`
- service metadata: `GET http://localhost:3000/`

The HTTP transport maintains MCP sessions in process memory and returns `MCP-Session-Id` after initialization.

## Docker

```bash
docker build -t t-flex-docs-15-mcp .
docker run --rm -p 3000:3000 t-flex-docs-15-mcp
```

Or:

```bash
docker compose up -d --build
```

For an offline Docker deployment, mount the API repository and set `TFLEX_API_ROOT`:

```bash
docker run --rm -p 3000:3000 \
  -v /absolute/path/T-FLEX-DOCs-15-API:/data/tflex-api:ro \
  -e TFLEX_API_ROOT=/data/tflex-api \
  t-flex-docs-15-mcp
```

## Deployment descriptors

- `render.yaml` — Render Docker service with `/healthz` health check.
- `railway.toml` — Railway Docker deployment.
- `compose.yaml` — VPS/on-premises deployment.
- `.github/workflows/container.yml` — GHCR container publication.
- `.github/workflows/pages.yml` — static dashboard publication.

After deployment, the MCP endpoint is:

```text
https://<runtime-host>/mcp
```

The GitHub Pages address is not an executable MCP endpoint.

## Configuration

| Variable | Default | Meaning |
|---|---:|---|
| `TFLEX_API_BASE_URL` | raw `T-FLEX-DOCs-15-API/main` | Remote read-only upstream. |
| `TFLEX_API_ROOT` | unset | Local API repository root; overrides HTTP. |
| `TFLEX_FETCH_TIMEOUT_MS` | `45000` | Remote request timeout. |
| `TFLEX_CACHE_TTL_MS` | `300000` | In-memory text/JSON/JSONL cache lifetime. |
| `TFLEX_MAX_DATASET_BYTES` | `100663296` | Maximum compact-index response size. |
| `TFLEX_MAX_DOCUMENT_BYTES` | `33554432` | Maximum full page/type/graph shard size. |
| `MCP_MAX_TOOL_OUTPUT_CHARS` | `120000` | Maximum serialized MCP tool result. |
| `MCP_HOST` | `0.0.0.0` | HTTP bind address. |
| `MCP_PORT` | `3000` | HTTP port. |
| `PORT` | unset | Hosting-platform port fallback. |
| `MCP_ALLOWED_ORIGINS` | `*` | Comma-separated CORS origins. |

## Verification

```bash
npm install --ignore-scripts --no-audit --no-fund
npm run check
npm test
npm run smoke:live
```

To run the smoke test against a local API repository:

```bash
TFLEX_API_ROOT=/absolute/path/T-FLEX-DOCs-15-API npm run smoke:live
```

Tests cover path normalization, local source configuration, symbol search, Russian manual search, exact full-page retrieval, capability search, the document allowlist, HTTP liveness/readiness and invalid MCP initialization handling.

## Security properties

- no T-FLEX DOCs credentials are accepted or stored;
- no live DOCs server connection is opened;
- no write tool is registered;
- remote requests are confined to one configured base URL;
- local requests are confined to `TFLEX_API_ROOT`;
- document reads use a fixed allowlist and bounded response sizes;
- MCP tool output is truncated to a configured maximum.

## Rights and scope

This repository contains MCP/runtime code only. The companion dataset has its own notice regarding the T-FLEX documentation and source CHM files. See `NOTICE.md` here and `NOTICE.md` in `T-FLEX-DOCs-15-API` before publication.
