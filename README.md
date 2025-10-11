## wikijs-vectra-search

A self-contained Wiki.js search engine module that adds local vector search using Vectra and on-device embeddings.

This repo includes everything you need to run and integrate the module:
- `wiki/server/modules/search/vectra/definition.yml` – UI/config definition for the engine
- `wiki/server/modules/search/vectra/engine.js` – engine implementation
- `wiki/dev/build/Dockerfile` – Debian-based Node image for ONNX/transformers support
- `wiki/package.json` – includes required dependencies
- `docker-compose.yml` – quickstart using a prebuilt image


### 1) Dependencies to add in Wiki.js `package.json`
Add the following to the Wiki.js app dependencies (already present in this repo’s `wiki/package.json`):

```json
{
  "dependencies": {
    "vectra": "0.11.1",
    "@themaximalist/embeddings.js": "0.1.3",
    "@xenova/transformers": "2.17.2"
  }
}
```

- **vectra**: local vector DB and index management
- **embeddings.js**: unified embeddings interface
- **@xenova/transformers**: ONNX-based, CPU-friendly local embedding models


### 2) Docker image base change (for ONNX/transformers)
To satisfy ONNX/transformers native deps, use a Debian-based Node image. This repo’s `wiki/dev/build/Dockerfile` uses `node:20-bullseye-slim` in both stages and installs minimal build tools.

Example of the intended base (illustrative):

```diff
- FROM node:20-alpine
+ FROM node:20-bullseye-slim
```

Minimal packages you may need (already covered here where relevant):

```dockerfile
RUN apt-get update && apt-get install -y \
    g++ make cmake python3 git curl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
```

See the actual Dockerfile at `wiki/dev/build/Dockerfile` for the exact image and packages:
- Build stage: `FROM node:20-bullseye-slim` and installs `g++ make cmake python3 git`
- Release stage: `FROM node:20-bullseye-slim` and installs `bash curl git openssh-client gnupg sqlite3`


### 3) Search engine module files
Place these files inside a Wiki.js source tree:
- `server/modules/search/vectra/definition.yml`
- `server/modules/search/vectra/engine.js`

Wiki.js auto-discovers engines from `server/modules/search/<key>/definition.yml`, then loads `engine.js` by the same `<key>`. This module’s key is `vectra`.

Key configuration options exposed by `definition.yml`:
- **indexPath**: path to store Vectra index files (default `./vectra-index`)
- **model**: embedding model ID for local (`@xenova/transformers`) inference (default `Xenova/all-MiniLM-L6-v2`)
- **maxChunksPerPage**: cap chunks per page (0 indexes all)
- **maxConcurrentEmbeds**: parallel embedding jobs, tune for CPU/IO
- **warmupEnabled**: pre-warm embedding provider on activation
- **embeddingProvider**: one of `transformers`, `openai`, `mistral`, `openaiCompatible`, `ollama`
- Optional provider fields (only used when that provider is selected):
  - OpenAI/openaiCompatible: `openaiBaseUrl`, `openaiModel`, `openaiApiKey`
  - Mistral: `mistralModel`, `mistralApiKey`
  - Ollama: `ollamaBaseUrl`, `ollamaModel`
- **httpTimeoutMs**: timeout for remote embedding providers


### 4) Enabling the engine in Wiki.js
1. Start Wiki.js and sign in as an admin
2. Go to Admin → Search
3. Click Refresh to load engines from disk
4. Enable “Vectra Vector Search”
5. Configure fields (e.g., `indexPath`, `embeddingProvider`, `model`)
6. Rebuild the index

Tip: For fully local inference, use `embeddingProvider = transformers` and the default model `Xenova/all-MiniLM-L6-v2`.


### 5) Quickstart with prebuilt images (docker-compose)
This repo ships with a `docker-compose.yml` that runs Postgres + a prebuilt Wiki.js image containing this engine.

Services:
- `db`: Postgres 15
- `wiki`: `ghcr.io/jtwolfe/wiki:v2.5.308-vectra.4`

Volumes/ports:
- `vectra-index` mapped to `/wiki/vectra-index` for index persistence
- HTTP on port `3000`

Run:

```bash
docker compose up -d
# then open http://localhost:3000
```

Perform initial setup, then follow “Enabling the engine” above.


### 6) Build your own image (optional)
If you prefer to build locally using the provided Dockerfile:

```bash
# from repo root
docker build -f wiki/dev/build/Dockerfile -t mywiki:vectra ./wiki
```

Notes:
- Node 20 is used here; Node 18+ also works. Keep Debian-based images for ONNX.
- Ensure outbound network access for model downloads on first run (transformers).


### 7) Troubleshooting
- **Missing ONNX/system deps**: Ensure the image is Debian-based (bullseye/bookworm) and that minimal build/runtime tools are installed as in the Dockerfile.
- **Model download issues**: Check outbound internet and retry. If using a corporate proxy, configure it in the container.
- **Index permissions**: The `vectra-index` volume must be writable by the Wiki.js process user.
- **Memory/CPU pressure**: Reduce `maxConcurrentEmbeds` or use a smaller model.
- **Provider mismatches**: When switching `embeddingProvider`/model, rebuild the index.


### 8) License and credits
- Upstream projects: Wiki.js, Vectra, embeddings.js, @xenova/transformers
- See `LICENSE` in this repository for license details.


