import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const DEFAULT_API_BASE_URL = "https://raw.githubusercontent.com/KrickmanC/T-FLEX-DOCs-15-API/main/";

const DEFAULT_PATHS = Object.freeze({
  manifest: "llm/manifest.json",
  pagesManifest: "llm/pages_manifest.json",
  graphManifest: "graph/manifest.json",
  symbols: "llm/symbols.jsonl",
  pageIndex: "llm/page_index.jsonl",
  capabilities: "graph/capabilities.seed.jsonl"
});

const ALLOWED_DOCUMENT_PREFIXES = Object.freeze([
  "llm/types/",
  "llm/pages/",
  "graph/edges/"
]);

const ALLOWED_DOCUMENT_FILES = new Set([
  "README.md",
  "NOTICE.md",
  "PUBLISH.md",
  "llm/index.md",
  "llm/manifest.json",
  "llm/pages_manifest.json",
  "graph/manifest.json",
  "graph/source_inventory.json",
  "graph/capabilities.seed.jsonl"
]);

function positiveInteger(value, fallback, name) {
  if (value === undefined || value === null || value === "") return fallback;
  const parsed = Number.parseInt(String(value), 10);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new TypeError(`${name} must be a positive integer`);
  }
  return parsed;
}

function normalizedBaseUrl(value) {
  const url = new URL(value || DEFAULT_API_BASE_URL);
  if (!["https:", "http:"].includes(url.protocol)) {
    throw new TypeError("TFLEX_API_BASE_URL must use http or https");
  }
  if (!url.pathname.endsWith("/")) url.pathname += "/";
  url.search = "";
  url.hash = "";
  return url;
}

function normalizedRoot(value) {
  if (!value) return null;
  return path.resolve(String(value));
}

export function loadConfig(env = process.env) {
  const rootPath = normalizedRoot(env.TFLEX_API_ROOT);
  return Object.freeze({
    rootPath,
    baseUrl: normalizedBaseUrl(env.TFLEX_API_BASE_URL || DEFAULT_API_BASE_URL).href,
    fetchTimeoutMs: positiveInteger(env.TFLEX_FETCH_TIMEOUT_MS, 45_000, "TFLEX_FETCH_TIMEOUT_MS"),
    cacheTtlMs: positiveInteger(env.TFLEX_CACHE_TTL_MS, 300_000, "TFLEX_CACHE_TTL_MS"),
    maxDatasetBytes: positiveInteger(env.TFLEX_MAX_DATASET_BYTES, 96 * 1024 * 1024, "TFLEX_MAX_DATASET_BYTES"),
    maxDocumentBytes: positiveInteger(env.TFLEX_MAX_DOCUMENT_BYTES, 32 * 1024 * 1024, "TFLEX_MAX_DOCUMENT_BYTES"),
    maxToolOutputChars: positiveInteger(env.MCP_MAX_TOOL_OUTPUT_CHARS, 120_000, "MCP_MAX_TOOL_OUTPUT_CHARS"),
    host: env.MCP_HOST || "0.0.0.0",
    port: positiveInteger(env.MCP_PORT || env.PORT, 3000, "MCP_PORT"),
    allowedOrigins: (env.MCP_ALLOWED_ORIGINS || "*")
      .split(",")
      .map(value => value.trim())
      .filter(Boolean)
  });
}

export function normalizeRelativePath(value) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new TypeError("relative path must be a non-empty string");
  }

  const candidate = value.trim().replaceAll("\\", "/");
  if (candidate.includes("\0") || /^[a-zA-Z][a-zA-Z\d+.-]*:/.test(candidate) || candidate.startsWith("/")) {
    throw new TypeError("absolute URLs and paths are not allowed");
  }

  const normalized = path.posix.normalize(candidate).replace(/^\.\//, "");
  if (normalized === "." || normalized === ".." || normalized.startsWith("../")) {
    throw new TypeError("path traversal is not allowed");
  }
  return normalized;
}

function normalizeSearchText(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .toLocaleLowerCase("ru-RU")
    .replace(/\s+/gu, " ")
    .trim();
}

function searchTokens(value) {
  return normalizeSearchText(value)
    .split(/[^\p{L}\p{N}_#`]+/u)
    .filter(token => token.length >= 2);
}

function canonicalSearchText(value) {
  return searchTokens(value).join(" ");
}

function collectScalarStrings(value, target, depth = 0) {
  if (target.length >= 256 || depth > 4 || value === null || value === undefined) return;
  if (["string", "number", "boolean"].includes(typeof value)) {
    target.push(String(value));
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value.slice(0, 64)) collectScalarStrings(item, target, depth + 1);
    return;
  }
  if (typeof value === "object") {
    for (const [key, item] of Object.entries(value).slice(0, 128)) {
      target.push(key);
      collectScalarStrings(item, target, depth + 1);
    }
  }
}

function searchableText(record) {
  const values = [];
  collectScalarStrings(record, values);
  return normalizeSearchText(values.join(" \n "));
}

function valuesForMatchingKeys(record, matcher, depth = 0, output = []) {
  if (depth > 3 || record === null || typeof record !== "object") return output;
  if (Array.isArray(record)) {
    for (const item of record.slice(0, 32)) valuesForMatchingKeys(item, matcher, depth + 1, output);
    return output;
  }
  for (const [key, value] of Object.entries(record)) {
    if (matcher.test(key)) {
      const strings = [];
      collectScalarStrings(value, strings);
      output.push(...strings);
    }
    if (value && typeof value === "object") valuesForMatchingKeys(value, matcher, depth + 1, output);
  }
  return output;
}

function identityValues(record) {
  return valuesForMatchingKeys(
    record,
    /^(?:id|name|title|symbol|help_id|qualified_name|signature|source_path)$/iu
  ).map(normalizeSearchText);
}

function scoreRecord(record, query, tokens) {
  const haystack = searchableText(record);
  if (!haystack) return 0;

  const identities = identityValues(record);
  const canonicalQuery = tokens.join(" ");
  const canonicalIdentities = identities.map(canonicalSearchText);
  const canonicalHaystack = canonicalSearchText(haystack);
  let score = 0;
  if (identities.includes(query)) score += 500;
  if (identities.some(value => value.startsWith(query))) score += 260;
  if (identities.some(value => value.includes(query))) score += 160;
  if (haystack.includes(query)) score += 100;

  if (canonicalQuery) {
    if (canonicalIdentities.includes(canonicalQuery)) score += 500;
    else if (canonicalIdentities.some(value => value.startsWith(canonicalQuery))) score += 260;
    else if (canonicalIdentities.some(value => value.includes(canonicalQuery))) score += 160;
    if (canonicalHaystack.includes(canonicalQuery)) score += 100;
  }

  const haystackTokens = new Set(searchTokens(haystack));
  let exactTokens = 0;
  let fuzzyTokens = 0;
  for (const token of tokens) {
    if (haystackTokens.has(token)) {
      exactTokens += 1;
      continue;
    }
    if (token.length >= 4 && [...haystackTokens].some(value => value.startsWith(token) || token.startsWith(value))) {
      fuzzyTokens += 1;
    }
  }
  if (tokens.length && exactTokens + fuzzyTokens === tokens.length) {
    score += 50 + exactTokens * 12 + fuzzyTokens * 4;
  } else {
    score += exactTokens * 5 + fuzzyTokens;
  }

  if (record.kind === "type") score += 4;
  if (record.dataset === "manual") score += 2;
  return score;
}

function matchesFieldFilter(record, matcher, expected) {
  if (!expected) return true;
  const values = valuesForMatchingKeys(record, matcher).map(normalizeSearchText);
  if (values.length === 0) return false;
  const needle = normalizeSearchText(expected);
  return values.some(value => value === needle || value.includes(needle));
}

function compactValue(value, maxStringLength = 4_000, depth = 0) {
  if (typeof value === "string") {
    return value.length <= maxStringLength ? value : `${value.slice(0, maxStringLength)}…`;
  }
  if (value === null || typeof value !== "object") return value;
  if (depth > 5) return "[depth limited]";
  if (Array.isArray(value)) return value.slice(0, 64).map(item => compactValue(item, maxStringLength, depth + 1));
  return Object.fromEntries(
    Object.entries(value)
      .slice(0, 128)
      .map(([key, item]) => [key, compactValue(item, maxStringLength, depth + 1)])
  );
}

function* parseJsonlRecords(text, relativePath) {
  let start = 0;
  let lineNumber = 0;
  while (start <= text.length) {
    const newline = text.indexOf("\n", start);
    const end = newline === -1 ? text.length : newline;
    lineNumber += 1;
    const line = text.slice(start, end).trim();
    if (line) {
      try {
        yield { record: JSON.parse(line), lineNumber };
      } catch (error) {
        throw new Error(`Invalid JSONL in ${relativePath} at line ${lineNumber}: ${error.message}`);
      }
    }
    if (newline === -1) break;
    start = newline + 1;
  }
}

function jsonlLineAt(text, lineNumber) {
  if (!Number.isSafeInteger(lineNumber) || lineNumber <= 0) return null;
  let current = 1;
  let start = 0;
  while (current < lineNumber) {
    const newline = text.indexOf("\n", start);
    if (newline === -1) return null;
    start = newline + 1;
    current += 1;
  }
  const newline = text.indexOf("\n", start);
  return text.slice(start, newline === -1 ? text.length : newline).trim() || null;
}

export class TFlexDocsApiClient {
  constructor(options = {}) {
    const config = options.config || loadConfig(options.env);
    this.rootPath = normalizedRoot(options.rootPath ?? config.rootPath);
    this.baseUrl = normalizedBaseUrl(options.baseUrl || config.baseUrl);
    this.fetchImpl = options.fetchImpl || globalThis.fetch;
    if (!this.rootPath && typeof this.fetchImpl !== "function") {
      throw new TypeError("A fetch implementation is required for an HTTP API source");
    }
    this.fetchTimeoutMs = options.fetchTimeoutMs || config.fetchTimeoutMs;
    this.cacheTtlMs = options.cacheTtlMs || config.cacheTtlMs;
    this.maxDatasetBytes = options.maxDatasetBytes || config.maxDatasetBytes;
    this.maxDocumentBytes = options.maxDocumentBytes || config.maxDocumentBytes;
    this.cache = new Map();
  }

  get source() {
    return this.rootPath
      ? { mode: "filesystem", location: this.rootPath, url: pathToFileURL(`${this.rootPath}${path.sep}`).href }
      : { mode: "http", location: this.baseUrl.href, url: this.baseUrl.href };
  }

  resolve(relativePath) {
    const safePath = normalizeRelativePath(relativePath);
    const url = new URL(safePath, this.baseUrl);
    if (url.origin !== this.baseUrl.origin || !url.pathname.startsWith(this.baseUrl.pathname)) {
      throw new TypeError("resolved URL escapes the configured API base path");
    }
    return url;
  }

  resolveLocal(relativePath) {
    if (!this.rootPath) throw new Error("No local API root is configured");
    const safePath = normalizeRelativePath(relativePath);
    const candidate = path.resolve(this.rootPath, ...safePath.split("/"));
    const prefix = `${this.rootPath}${path.sep}`;
    if (candidate !== this.rootPath && !candidate.startsWith(prefix)) {
      throw new TypeError("resolved path escapes TFLEX_API_ROOT");
    }
    return candidate;
  }

  clearCache() {
    this.cache.clear();
  }

  async fetchText(relativePath, options = {}) {
    const safePath = normalizeRelativePath(relativePath);
    const maxBytes = options.maxBytes || this.maxDatasetBytes;
    const cacheKey = `text:${safePath}:${maxBytes}`;
    const cached = this.cache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return cached.value;

    let text;
    if (this.rootPath) {
      const localPath = this.resolveLocal(safePath);
      const stat = await fs.stat(localPath);
      if (!stat.isFile()) throw new Error(`T-FLEX API path is not a file: ${safePath}`);
      if (stat.size > maxBytes) throw new Error(`T-FLEX API response exceeds ${maxBytes} bytes (${safePath})`);
      text = await fs.readFile(localPath, "utf8");
    } else {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), this.fetchTimeoutMs);
      timeout.unref?.();
      try {
        const response = await this.fetchImpl(this.resolve(safePath), {
          method: "GET",
          headers: {
            accept: "application/json, application/x-ndjson, text/markdown, text/plain;q=0.9, */*;q=0.1",
            "user-agent": "T-FLEX-DOCs-15-MCP/1.0"
          },
          signal: controller.signal
        });
        if (!response.ok) {
          throw new Error(`T-FLEX API request failed: ${response.status} ${response.statusText} (${safePath})`);
        }
        const declaredLength = Number.parseInt(response.headers.get("content-length") || "0", 10);
        if (declaredLength > maxBytes) {
          throw new Error(`T-FLEX API response exceeds ${maxBytes} bytes (${safePath})`);
        }

        const chunks = [];
        let total = 0;
        if (response.body?.getReader) {
          const reader = response.body.getReader();
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            total += value.byteLength;
            if (total > maxBytes) {
              await reader.cancel("size limit exceeded");
              throw new Error(`T-FLEX API response exceeds ${maxBytes} bytes (${safePath})`);
            }
            chunks.push(value);
          }
        } else {
          const value = new Uint8Array(await response.arrayBuffer());
          total = value.byteLength;
          if (total > maxBytes) throw new Error(`T-FLEX API response exceeds ${maxBytes} bytes (${safePath})`);
          chunks.push(value);
        }

        const merged = new Uint8Array(total);
        let offset = 0;
        for (const chunk of chunks) {
          merged.set(chunk, offset);
          offset += chunk.byteLength;
        }
        text = new TextDecoder("utf-8", { fatal: false }).decode(merged);
      } catch (error) {
        if (error?.name === "AbortError") {
          throw new Error(`T-FLEX API request timed out after ${this.fetchTimeoutMs} ms (${safePath})`);
        }
        throw error;
      } finally {
        clearTimeout(timeout);
      }
    }

    this.cache.set(cacheKey, { value: text, expiresAt: Date.now() + this.cacheTtlMs });
    return text;
  }

  async fetchJson(relativePath) {
    const safePath = normalizeRelativePath(relativePath);
    const cacheKey = `json:${safePath}`;
    const cached = this.cache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return cached.value;
    const text = await this.fetchText(safePath);
    let value;
    try {
      value = JSON.parse(text);
    } catch (error) {
      throw new Error(`Invalid JSON in ${safePath}: ${error.message}`);
    }
    this.cache.set(cacheKey, { value, expiresAt: Date.now() + this.cacheTtlMs });
    return value;
  }

  async fetchJsonl(relativePath) {
    const safePath = normalizeRelativePath(relativePath);
    const cacheKey = `jsonl:${safePath}`;
    const cached = this.cache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return cached.value;
    const text = await this.fetchText(safePath);
    const records = [...parseJsonlRecords(text, safePath)].map(item => item.record);
    this.cache.set(cacheKey, { value: records, expiresAt: Date.now() + this.cacheTtlMs });
    return records;
  }

  async manifest() {
    return this.fetchJson(DEFAULT_PATHS.manifest);
  }

  async pagesManifest() {
    return this.fetchJson(DEFAULT_PATHS.pagesManifest);
  }

  async graphManifest() {
    return this.fetchJson(DEFAULT_PATHS.graphManifest);
  }

  async searchJsonl(relativePath, query, options = {}) {
    const normalizedQuery = normalizeSearchText(query);
    if (normalizedQuery.length < 2) throw new TypeError("query must contain at least two characters");
    const tokens = [...new Set(searchTokens(normalizedQuery))];
    const limit = Math.max(1, Math.min(Number(options.limit) || 10, 50));
    const text = await this.fetchText(relativePath);
    const ranked = [];
    let totalScanned = 0;
    let totalMatches = 0;
    const compare = (left, right) => right.score - left.score || left.lineNumber - right.lineNumber;

    for (const { record, lineNumber } of parseJsonlRecords(text, relativePath)) {
      totalScanned += 1;
      if (!matchesFieldFilter(record, /assembly/iu, options.assembly)) continue;
      if (!matchesFieldFilter(record, /^(?:kind|category)$/iu, options.kind)) continue;
      if (!matchesFieldFilter(record, /dataset/iu, options.dataset)) continue;
      const score = scoreRecord(record, normalizedQuery, tokens);
      if (score > 0) {
        totalMatches += 1;
        ranked.push({ score, lineNumber, record });
        ranked.sort(compare);
        if (ranked.length > limit) ranked.pop();
      }
    }

    return {
      query,
      total_scanned: totalScanned,
      total_matches: totalMatches,
      returned: ranked.length,
      results: ranked.map(item => ({
        score: item.score,
        record: compactValue(item.record)
      }))
    };
  }

  async searchSymbols(query, options = {}) {
    return this.searchJsonl(DEFAULT_PATHS.symbols, query, options);
  }

  async getSymbol(identifier) {
    const needle = normalizeSearchText(identifier);
    if (needle.length < 2) throw new TypeError("identifier must contain at least two characters");
    const text = await this.fetchText(DEFAULT_PATHS.symbols);
    for (const { record } of parseJsonlRecords(text, DEFAULT_PATHS.symbols)) {
      if (identityValues(record).includes(needle)) {
        return { found: true, exact: true, record: compactValue(record, 12_000) };
      }
    }
    const search = await this.searchSymbols(identifier, { limit: 1 });
    if (search.results.length === 0) return { found: false, exact: false, identifier };
    return { found: true, exact: false, identifier, ...search.results[0] };
  }

  async searchDocs(query, options = {}) {
    return this.searchJsonl(DEFAULT_PATHS.pageIndex, query, options);
  }

  async getPage(identifier) {
    const needle = normalizeSearchText(identifier);
    if (needle.length < 2) throw new TypeError("identifier must contain at least two characters");
    const indexText = await this.fetchText(DEFAULT_PATHS.pageIndex);
    let match;
    for (const { record } of parseJsonlRecords(indexText, DEFAULT_PATHS.pageIndex)) {
      if (identityValues(record).includes(needle)) {
        match = record;
        break;
      }
    }
    let exact = true;
    if (!match) {
      const search = await this.searchDocs(identifier, { limit: 1 });
      match = search.results[0]?.record;
      exact = false;
    }
    if (!match) return { found: false, exact: false, identifier };
    const shard = match.page_shard;
    const lineNumber = Number(match.page_line);
    if (!shard || !Number.isSafeInteger(lineNumber) || lineNumber <= 0) {
      throw new Error(`Page index does not contain a valid shard pointer for ${match.id}`);
    }
    const text = await this.fetchText(shard, { maxBytes: this.maxDocumentBytes });
    const line = jsonlLineAt(text, lineNumber);
    if (!line) throw new Error(`Page line ${lineNumber} is missing in ${shard}`);
    let page;
    try {
      page = JSON.parse(line);
    } catch (error) {
      throw new Error(`Invalid page JSON in ${shard} at line ${lineNumber}: ${error.message}`);
    }
    return {
      found: true,
      exact,
      identifier,
      location: { path: shard, line: lineNumber },
      page: compactValue(page, 100_000)
    };
  }

  async searchCapabilities(query, options = {}) {
    return this.searchJsonl(DEFAULT_PATHS.capabilities, query, options);
  }

  async getDocument(relativePath) {
    const safePath = normalizeRelativePath(relativePath);
    const allowed = ALLOWED_DOCUMENT_FILES.has(safePath)
      || ALLOWED_DOCUMENT_PREFIXES.some(prefix => safePath.startsWith(prefix));
    if (!allowed) {
      throw new TypeError(`document path is outside the read-only allowlist: ${safePath}`);
    }
    const content = await this.fetchText(safePath, { maxBytes: this.maxDocumentBytes });
    return { path: safePath, bytes: Buffer.byteLength(content, "utf8"), content };
  }
}

// Compatibility alias for integrations that used the CAD repository class name.
export const TFlexApiClient = TFlexDocsApiClient;
