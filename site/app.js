const API_BASE = "https://raw.githubusercontent.com/KrickmanC/T-FLEX-DOCs-15-API/main/";

function format(value) {
  return new Intl.NumberFormat("ru-RU").format(Number(value) || 0);
}

async function loadDataset() {
  const [manifest, graph] = await Promise.all([
    fetch(new URL("llm/manifest.json", API_BASE)).then(response => {
      if (!response.ok) throw new Error(`manifest: HTTP ${response.status}`);
      return response.json();
    }),
    fetch(new URL("graph/manifest.json", API_BASE)).then(response => {
      if (!response.ok) throw new Error(`graph manifest: HTTP ${response.status}`);
      return response.json();
    })
  ]);
  document.querySelector("#pages").textContent = format(manifest.page_count);
  document.querySelector("#symbols").textContent = format(manifest.symbol_count);
  document.querySelector("#types").textContent = format(manifest.type_page_count);
  document.querySelector("#edges").textContent = format(graph.edge_count);
}

async function probeRuntime() {
  const status = document.querySelector("#status");
  const input = document.querySelector("#runtime").value.trim().replace(/\/$/u, "");
  if (!input) {
    status.textContent = "Runtime URL is required.";
    return;
  }
  status.textContent = "Checking…";
  try {
    const [health, readiness] = await Promise.all([
      fetch(`${input}/healthz`).then(async response => ({ http: response.status, body: await response.json() })),
      fetch(`${input}/readyz`).then(async response => ({ http: response.status, body: await response.json() }))
    ]);
    status.textContent = JSON.stringify({ health, readiness }, null, 2);
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : String(error);
  }
}

document.querySelector("#probe").addEventListener("click", probeRuntime);
loadDataset().catch(error => {
  document.querySelector("#status").textContent = `Dataset probe failed: ${error instanceof Error ? error.message : String(error)}`;
});
