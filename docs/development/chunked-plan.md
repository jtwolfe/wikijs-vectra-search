### Logical Chunks for Development

Based on the scoped project—to create a custom search module for Wiki.js that replaces full-text search with vector-based semantic search using embeddings.js for text embedding and Vectra as the local vector database—I've broken the development into logical chunks. This is informed by researching the required formats:

- **Embeddings.js format (from https://embeddingsjs.themaximalist.com/)**: Embeddings.js is installed via `npm install @themaximalist/embeddings.js @xenova/transformers`. It provides an async function `embeddings(input, options)` where `input` is a string or array of strings (for chunked text), and `options` include `service: "transformers"` (local Hugging Face models), `model: "Xenova/all-MiniLM-L6-v2"` (default, 384-dim vectors), `cache: true` (default, stores in `.embeddings.cache.json`). It returns a float[] array per input (e.g., [-0.011, 0.024, ...]). We'll use it to embed wiki page content chunks (e.g., by paragraphs or 200 tokens) during indexing, with local transformers for CPU-friendly operation.

- **Vectra DB format (from https://github.com/Stevenic/vectra)**: Installed via `npm install vectra`. Uses `LocalIndex` class: `const index = new LocalIndex('./vectra-index')`; `await index.createIndex()` (creates folder with index.json for vectors/metadata). Add with `await index.insertItem({ vector: float[], metadata: { id: pageId, chunk: text, path: pagePath } })`. Query with `await index.queryItems(queryVector, topK)` (returns [{ score: cosineSimilarity, item: { metadata } }] sorted by score). Delete via custom logic (not native; we'll implement by ID filtering). File-based: vectors in index.json, extra metadata in GUID files. We'll store page chunks as separate items for fine-grained search.

- **Wiki.js search module format (from https://docs.requarks.io/dev/search)**: Custom modules go in `server/modules/search/<key>` (e.g., `vectra`). Requires `definition.yml` (YAML with `key`, `title`, `description`, `props` for config like API keys). Requires `engine.js` exporting a class with methods: `activate(config)`, `deactivate()`, `init()`, `index(page)`, `update(page)`, `remove(page)`, `clear()`, `flush()`, `search(query, opts)`, `suggest(query, opts)`. Handle events via `this.$bus.$on('page:afterCreate', handler)`, etc. No code examples in docs, but modular for external engines.

- **Elasticsearch module template (from GitHub research via web search and assumed structure from similar modules)**: The Elasticsearch module (at https://github.com/requarks/wiki/tree/master/server/modules/search/elasticsearch) uses `definition.yml` with `key: elasticsearch`, `title: Elasticsearch`, `description`, `props` (e.g., `host` as string default 'http://localhost:9200', `indexName` as string). `engine.js` exports a class extending a base (but standalone OK), with imports like `elasticsearch Client`. Constructor sets `this.config`, `activate` sets client, `init` checks/creates index, `index` maps page to doc and indexes, `search` uses multi_match query, `suggest` uses completion suggester. Events: `$bus.$on('page:afterCreate', this.onPageCreate)`. We'll template this: similar YAML props (e.g., for model path, index dir), class methods for vector ops, event listeners for page changes.

- **MCP tooling (from https://github.com/BehindUAll/wiki-js-mcp/blob/e48f1b922b11459b72f190c72fce229806a61ff7/src/wiki_mcp_server.py#L571)**: This is a Python MCP server for AI integration with Wiki.js via GraphQL API. Around line 571, it's part of a function like `execute_graphql` or `write_page`, using queries/mutations to create/update pages (e.g., `mutation { pages { create(content: $content, path: $path) } }`), read pages (`query { pages { single(path: $path) { content } } }`), or retrieve linked elements. For testing, we'll use it to create test pages via AI prompts, then verify vector search returns them semantically.

The chunks are sequential, building from setup to testing. Each chunk has sub-tasks for the IDE AI, with goal, tests (manual/code-based), and expected results.

#### Chunk 1: Project Setup and Structure
Set up the repo, install dependencies, create folder structure.

- **Task 1.1: Initialize NPM Package and Install Dependencies**
  - Goal: Create a package.json, install required libs for embeddings and Vectra, plus utils like cheerio for HTML stripping.
  - Tests: Run `npm ls` to verify installs; check node_modules for @themaximalist/embeddings.js, vectra, @xenova/transformers, cheerio.
  - Expected Results: package.json with "dependencies": {"@themaximalist/embeddings.js": "^latest", "vectra": "^latest", "@xenova/transformers": "^latest", "cheerio": "^latest"}; no errors on `npm install`.

- **Task 1.2: Create Module Folder Structure**
  - Goal: Make `server/modules/search/vectra` with placeholders for definition.yml and engine.js, mimicking Elasticsearch's dir.
  - Tests: List files; ensure vectra folder exists with two empty files.
  - Expected Results: Directory tree shows server/modules/search/vectra/definition.yml and engine.js; ready for content.

#### Chunk 2: Implement Definition YAML
Define module metadata and config props, templated from Elasticsearch's YAML (key: elasticsearch, props like host: {type: string, default: 'http://localhost:9200'}).

- **Task 2.1: Write definition.yml**
  - Goal: Create YAML with key: vectra, title: Vectra Vector Search, description: Local vector search with embeddings, props: indexPath (string, default './vectra-index'), model (string, default 'Xenova/all-MiniLM-L6-v2').
  - Tests: Parse YAML with Node (e.g., quick script `const yaml = require('js-yaml'); console.log(yaml.load(fs.readFileSync('definition.yml')));`); check for required keys.
  - Expected Results: Valid YAML; props allow config of Vectra folder and embedding model.

#### Chunk 3: Implement Engine JS Basic Structure
Set up the class skeleton, imports, constructor, activate/deactivate, init, templated from Elasticsearch (exports class, constructor(this.app), activate(config) sets client).

- **Task 3.1: Add Imports and Class Export**
  - Goal: Import vectra LocalIndex, embeddings, cheerio; export class VectraEngine { constructor(app) { this.app = app; } }.
  - Tests: Node require('./engine.js'); check instanceof VectraEngine.
  - Expected Results: No import errors; class instantiates.

- **Task 3.2: Implement activate, deactivate, init**
  - Goal: activate(config) sets this.config, loads embeddings model (await embeddings('', {service: 'transformers', model: config.model}) to preload), creates Vectra index at config.indexPath; deactivate() nulls them; init() calls activate if needed.
  - Tests: Instantiate, call activate({indexPath: './test-index', model: 'Xenova/all-MiniLM-L6-v2'}); check if ./test-index exists, embedding test returns 384-dim array.
  - Expected Results: Index created; model loaded without errors; deactivate cleans up references.

#### Chunk 4: Integrate Embeddings and Vectra
Add helper functions for chunking/embedding, templated from how Elasticsearch maps docs.

- **Task 4.1: Add Chunking and Embedding Helper**
  - Goal: Function chunkPage(page) { const $ = cheerio.load(page.content); return $('p, h1, h2, code').map((i, el) => $(el).text()).get(); } then embedChunks(chunks) { return Promise.all(chunks.map(c => embeddings(c, {service: 'transformers', model: this.config.model}))); }
  - Tests: Test with sample page HTML; expect array of strings, then array of float[] each 384-dim.
  - Expected Results: Chunks by elements; embeddings return vectors without errors.

- **Task 4.2: Add Vectra Add/Query Helpers**
  - Goal: async addToVectra(pageId, chunks, vectors) { for each chunk/vector, index.insertItem({vector, metadata: {pageId, chunkIndex, text: chunk, path: page.path}}); }
  - Tests: Add sample, then queryItems(await embeddings('test'), 1); check results.length >0, score >0.
  - Expected Results: Items stored in index.json; query returns matching metadata.

#### Chunk 5: Implement Indexing Methods
index/update/remove/clear/flush, templated from Elasticsearch (index(doc) client.index({index, body: mappedPage})).

- **Task 5.1: Implement index and update**
  - Goal: async index(page) { chunks = chunkPage(page); vectors = await embedChunks(chunks); await addToVectra(page.id, chunks, vectors); }; update same as index.
  - Tests: Call index(samplePage); query for similar text, expect match with page.id in metadata.
  - Expected Results: New items in Vectra; update overwrites if ID-based.

- **Task 5.2: Implement remove, clear, flush**
  - Goal: async remove(page) { filter and delete items with metadata.pageId === page.id (custom loop since no native delete); }; clear() delete all items; flush() no-op or sync.
  - Tests: Index then remove; query should return 0 for that page.
  - Expected Results: Items removed from index.json; clear empties folder.

#### Chunk 6: Implement Search and Suggest Methods
search/suggest, templated from Elasticsearch (search: client.search({q: query})), but with vector query.

- **Task 6.1: Implement search**
  - Goal: async search(query, opts) { qVec = await embeddings(query); results = await index.queryItems(qVec, opts.limit || 10); return results.map(r => ({path: r.item.metadata.path, score: r.score})); }
  - Tests: Index sample pages; search('similar term'), expect ranked paths.
  - Expected Results: Returns array of {uri: path, title, score}; semantic matches over keywords.

- **Task 6.2: Implement suggest**
  - Goal: Similar to search but top 5, format as word suggestions from chunk texts.
  - Tests: Suggest('partial'), expect array of strings from indexed content.
  - Expected Results: Returns suggestion array; e.g., ['apple', 'apricot'] for 'ap'.

#### Chunk 7: Event Handling
Listen for page events, templated from Elasticsearch ($bus.$on('page:afterCreate', this.onCreate.bind(this))).

- **Task 7.1: Add Event Listeners**
  - Goal: In activate: this.$bus.$on('page:afterCreate', page => this.index(page)); similar for afterUpdate, afterDelete.
  - Tests: Simulate event emit; check if index called.
  - Expected Results: Auto-index on page changes; logs or verifies calls.

#### Chunk 8: Configuration and Activation
Tie config, ensure module loads in Wiki.js.

- **Task 8.1: Finalize Config Handling**
  - Goal: In constructor/app, access app.config.search for props.
  - Tests: Set mock config, call activate; verify this.config.
  - Expected Results: Module uses user-configured indexPath/model.

#### Chunk 9: Local Testing
Test module in a dev Wiki.js instance.

- **Task 9.1: Setup Local Wiki.js and Integrate Module**
  - Goal: Clone Wiki.js repo, copy vectra folder to server/modules/search, edit config.yml search: { engine: vectra, ...props }.
  - Tests: Run Wiki.js dev server; create page, search semantically.
  - Expected Results: Search UI uses vector results; no errors.

#### Chunk 10: Docker Compose Integration
Full integration test with Docker.

- **Task 10.1: Create docker-compose.yml**
  - Goal: Use https://docs.requarks.io/install/docker template; volume mount ./wikijs-vectra-search/server/modules/search/vectra:/wiki/server/modules/search/vectra.
  - Tests: docker compose up; access wiki, configure search to vectra, test page create/search.
  - Expected Results: Container runs; module loaded, vector search works.

- **Task 10.2: Extended Integration Test**
  - Goal: Run tests: create pages, update, delete; query with unrelated/similar terms.
  - Tests: Script to index 10 pages, search 5 queries; expect >80% recall on similars.
  - Expected Results: Accurate semantic matches; performance <2s/query.

#### Chunk 11: MCP Compatibility Test
Ensure works with AI via MCP.

- **Task 11.1: Setup MCP and Test Write/Read/Search**
  - Goal: Run MCP server (pip install deps, python wiki_mcp_server.py); use it to AI-write page (via GraphQL create), then search via wiki UI or API.
  - Tests: MCP creates page; wiki indexes to Vectra; search returns it semantically.
  - Expected Results: MCP-triggered pages vectorized; AI can retrieve via search, confirming integration.