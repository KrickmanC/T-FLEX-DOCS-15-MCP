# Publish this repository

Target repository:

```text
https://github.com/KrickmanC/T-FLEX-DOCS-15-MCP.git
```

From the extracted repository directory:

```bash
git init -b main
git add .
git commit -m "Initialize T-FLEX DOCs 15 MCP server"
git remote add origin https://github.com/KrickmanC/T-FLEX-DOCS-15-MCP.git
git push -u origin main
```

Publish `T-FLEX-DOCs-15-API` first so the default live smoke test and GitHub Pages dashboard can read its manifests.
