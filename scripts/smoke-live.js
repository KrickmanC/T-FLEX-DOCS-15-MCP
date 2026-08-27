import { TFlexDocsApiClient } from "../src/tflex-api.js";

const api = new TFlexDocsApiClient();
const [manifest, graphManifest, symbolSearch, manualSearch, capabilities] = await Promise.all([
  api.manifest(),
  api.graphManifest(),
  api.searchSymbols("ServerConnection", { limit: 3 }),
  api.searchDocs("изменение пароля", { dataset: "manual", limit: 3 }),
  api.searchCapabilities("работа со справочниками", { limit: 3 })
]);

if (!manifest.symbol_count || !manifest.page_count) {
  throw new Error("Dataset manifest contains no symbols or pages");
}
if (symbolSearch.returned < 1) throw new Error("Symbol smoke search returned no results");
if (manualSearch.returned < 1) throw new Error("Manual smoke search returned no results");
if (capabilities.returned < 1) throw new Error("Capability smoke search returned no results");

console.log(JSON.stringify({
  source: api.source,
  counts: {
    pages: manifest.page_count,
    symbols: manifest.symbol_count,
    types: manifest.type_page_count,
    nodes: graphManifest.node_count,
    edges: graphManifest.edge_count
  },
  symbol: symbolSearch.results[0].record.id,
  manual_page: manualSearch.results[0].record.id,
  capability: capabilities.results[0].record.id
}, null, 2));
