const { LocalIndex } = require('vectra');
const embeddings = require('@themaximalist/embeddings.js').default;
const cheerio = require('cheerio');

class VectraEngine {
  constructor(app) {
    this.app = app;
    this.vectraIndex = null;
    this.config = null;
    this.$bus = null;
    this.removedPages = new Set();
    this.boundHandlers = null;
  }

  async activate(config) {
    // Merge provided config with app config and defaults
    this.config = this.mergeConfig(config);
    this.$bus = this.app.$bus;
    
    console.log('VectraEngine activating with config:', {
      indexPath: this.config.indexPath,
      model: this.config.model
    });
    
    // Load embeddings model by preloading with empty string
    console.log('Loading embeddings model:', this.config.model);
    await embeddings('', { 
      service: 'transformers', 
      model: this.config.model 
    });
    console.log('Embeddings model loaded successfully');
    
    // Create Vectra index
    this.vectraIndex = new LocalIndex(this.config.indexPath);
    try {
      await this.vectraIndex.createIndex();
      console.log('Vectra index created at:', this.config.indexPath);
    } catch (error) {
      if (error.message === 'Index already exists') {
        console.log('Vectra index already exists at:', this.config.indexPath);
      } else {
        throw error;
      }
    }
    
    // Set up event listeners for automatic indexing
    this.setupEventListeners();
    
    console.log('VectraEngine activated successfully');
  }

  async deactivate() {
    // Remove event listeners
    this.removeEventListeners();
    
    this.vectraIndex = null;
    this.config = null;
    this.$bus = null;
    console.log('VectraEngine deactivated');
  }

  async init() {
    if (!this.vectraIndex) {
      // Get config from app if not already set
      const config = this.config || this.getAppConfig();
      await this.activate(config);
    }
  }

  // Get configuration from Wiki.js app config
  getAppConfig() {
    const appConfig = this.app.config || {};
    const searchConfig = appConfig.search || {};
    
    // Return app config without merging to avoid circular reference
    return searchConfig;
  }

  // Merge provided config with app config and defaults
  mergeConfig(providedConfig = {}) {
    const appConfig = this.getAppConfig();
    const defaults = {
      indexPath: './vectra-index',
      model: 'Xenova/all-MiniLM-L6-v2'
    };
    
    // Clean and validate config values
    const cleanConfig = (config) => {
      const cleaned = {};
      if (config.indexPath && typeof config.indexPath === 'string') {
        cleaned.indexPath = config.indexPath;
      }
      if (config.model && typeof config.model === 'string') {
        cleaned.model = config.model;
      }
      return cleaned;
    };
    
    // Merge in order: defaults -> app config -> provided config
    return {
      ...defaults,
      ...cleanConfig(appConfig),
      ...cleanConfig(providedConfig)
    };
  }

  // Helper function to chunk page content into meaningful segments
  chunkPage(page) {
    const $ = cheerio.load(page.content);
    const chunks = $('p, h1, h2, h3, h4, h5, h6, code, pre, blockquote').map((i, el) => {
      return $(el).text().trim();
    }).get().filter(chunk => chunk.length > 0);
    
    return chunks;
  }

  // Helper function to generate embeddings for text chunks
  async embedChunks(chunks) {
    return Promise.all(chunks.map(chunk => 
      embeddings(chunk, {
        service: 'transformers',
        model: this.config.model
      })
    ));
  }

  // Helper function to add page chunks to Vectra index
  async addToVectra(pageId, chunks, vectors, pagePath) {
    for (let i = 0; i < chunks.length; i++) {
      await this.vectraIndex.insertItem({
        vector: vectors[i],
        metadata: {
          pageId: pageId,
          chunkIndex: i,
          text: chunks[i],
          path: pagePath
        }
      });
    }
  }

  // Helper function to query Vectra index
  async queryVectra(queryVector, topK = 10) {
    const results = await this.vectraIndex.queryItems(queryVector, topK);
    
    // Filter out results from removed pages
    if (this.removedPages && this.removedPages.size > 0) {
      return results.filter(result => 
        !this.removedPages.has(result.item.metadata.pageId)
      );
    }
    
    return results;
  }

  // Index a page - chunk content, generate embeddings, and store in Vectra
  async indexPage(page) {
    console.log(`Indexing page: ${page.id} (${page.path})`);
    
    // Remove page from removed pages set if it was previously removed
    if (this.removedPages.has(page.id)) {
      this.removedPages.delete(page.id);
    }
    
    // Chunk the page content
    const chunks = this.chunkPage(page);
    if (chunks.length === 0) {
      console.log(`No chunks found for page: ${page.id}`);
      return;
    }
    
    // Generate embeddings for chunks
    const vectors = await this.embedChunks(chunks);
    
    // Add to Vectra index
    await this.addToVectra(page.id, chunks, vectors, page.path);
    
    console.log(`Successfully indexed ${chunks.length} chunks for page: ${page.id}`);
  }

  // Index method for Wiki.js compatibility
  async index(page) {
    return await this.indexPage(page);
  }

  // Update a page - same as index since we remove existing items first
  async update(page) {
    console.log(`Updating page: ${page.id} (${page.path})`);
    await this.indexPage(page);
  }

  // Remove a page from the index
  async remove(page) {
    console.log(`Removing page: ${page.id} (${page.path})`);
    
    if (!this.vectraIndex) {
      console.log('No index available for removal');
      return;
    }
    
    try {
      // For now, we'll implement a simple approach
      // Since Vectra doesn't have native delete by metadata, we'll track removals
      // and handle them during queries by filtering out removed items
      if (!this.removedPages) {
        this.removedPages = new Set();
      }
      
      this.removedPages.add(page.id);
      console.log(`Marked page ${page.id} for removal`);
    } catch (error) {
      console.error(`Error removing page ${page.id}:`, error.message);
    }
  }

  // Clear all items from the index
  async clear() {
    console.log('Clearing all items from Vectra index');
    
    if (!this.vectraIndex) {
      console.log('No index available for clearing');
      return;
    }
    
    try {
      // Clear the removed pages tracking
      this.removedPages.clear();
      
      // For Vectra, we'll recreate the index to clear it
      const fs = require('fs');
      const path = require('path');
      const indexPath = path.resolve(this.config.indexPath);
      
      if (fs.existsSync(indexPath)) {
        fs.rmSync(indexPath, { recursive: true, force: true });
      }
      
      // Recreate the index
      this.vectraIndex = new LocalIndex(this.config.indexPath);
      await this.vectraIndex.createIndex();
      
      console.log('Successfully cleared all items from index');
    } catch (error) {
      console.error('Error clearing index:', error.message);
    }
  }

  // Flush - no-op for Vectra since it's file-based
  async flush() {
    console.log('Flush called (no-op for Vectra)');
    // Vectra is file-based, so no explicit flush needed
  }

  // Search method for Wiki.js - performs semantic vector search
  async search(query, opts = {}) {
    console.log(`Searching for: "${query}"`);
    
    if (!this.vectraIndex) {
      console.log('No index available for search');
      return [];
    }
    
    try {
      // Generate embedding for the search query
      const queryVector = await embeddings(query, {
        service: 'transformers',
        model: this.config.model
      });
      
      // Query the Vectra index
      const limit = opts.limit || 10;
      const results = await this.queryVectra(queryVector, limit * 2); // Get more to account for filtering
      
      // Format results for Wiki.js and apply limit
      const formattedResults = results.map(result => ({
        uri: result.item.metadata.path,
        title: this.extractTitleFromChunk(result.item.metadata.text),
        score: result.score,
        pageId: result.item.metadata.pageId,
        chunkIndex: result.item.metadata.chunkIndex,
        text: result.item.metadata.text
      })).slice(0, limit); // Apply the actual limit
      
      console.log(`Found ${formattedResults.length} results for query: "${query}"`);
      return formattedResults;
      
    } catch (error) {
      console.error('Search error:', error.message);
      return [];
    }
  }

  // Helper method to extract a title from chunk text
  extractTitleFromChunk(text) {
    // Try to find a heading in the text
    const lines = text.split('\n').map(line => line.trim()).filter(line => line.length > 0);
    
    // Look for lines that might be headings (short, no punctuation at end)
    for (const line of lines) {
      if (line.length < 100 && !line.endsWith('.') && !line.endsWith('!') && !line.endsWith('?')) {
        return line;
      }
    }
    
    // Fallback to first line or truncated text
    return lines[0] ? lines[0].substring(0, 50) + (lines[0].length > 50 ? '...' : '') : 'Untitled';
  }

  // Suggest method for Wiki.js - provides word suggestions based on indexed content
  async suggest(query, opts = {}) {
    console.log(`Suggesting for: "${query}"`);
    
    if (!this.vectraIndex) {
      console.log('No index available for suggestions');
      return [];
    }
    
    try {
      // Generate embedding for the search query
      const queryVector = await embeddings(query, {
        service: 'transformers',
        model: this.config.model
      });
      
      // Query the Vectra index with top 5 results
      const results = await this.queryVectra(queryVector, 5);
      
      // Extract words from the results for suggestions
      const suggestions = new Set();
      const queryLower = query.toLowerCase();
      
      for (const result of results) {
        const text = result.item.metadata.text;
        
        // Extract all words from the text
        const words = text.toLowerCase().split(/\s+/)
          .map(word => word.replace(/[^\w]/g, '')) // Remove punctuation
          .filter(word => word.length > 2); // Only words longer than 2 characters
        
        // Find words that start with the query or contain the query
        for (const word of words) {
          if (word.startsWith(queryLower) || word.includes(queryLower)) {
            suggestions.add(word);
          }
        }
      }
      
      // Convert to array and sort by length (shorter words first)
      const suggestionArray = Array.from(suggestions)
        .sort((a, b) => a.length - b.length)
        .slice(0, 10); // Limit to 10 suggestions
      
      console.log(`Found ${suggestionArray.length} suggestions for query: "${query}"`);
      return suggestionArray;
      
    } catch (error) {
      console.error('Suggest error:', error.message);
      return [];
    }
  }

  // Set up event listeners for automatic indexing
  setupEventListeners() {
    if (!this.$bus) {
      console.log('No event bus available for event listeners');
      return;
    }

    console.log('Setting up event listeners for automatic indexing');
    
    // Store bound handlers for proper removal later
    this.boundHandlers = {
      onPageCreate: this.onPageCreate.bind(this),
      onPageUpdate: this.onPageUpdate.bind(this),
      onPageDelete: this.onPageDelete.bind(this)
    };
    
    // Page creation event
    this.$bus.$on('page:afterCreate', this.boundHandlers.onPageCreate);
    
    // Page update event
    this.$bus.$on('page:afterUpdate', this.boundHandlers.onPageUpdate);
    
    // Page deletion event
    this.$bus.$on('page:afterDelete', this.boundHandlers.onPageDelete);
    
    console.log('Event listeners set up successfully');
  }

  // Remove event listeners
  removeEventListeners() {
    if (!this.$bus || !this.boundHandlers) {
      return;
    }

    console.log('Removing event listeners');
    
    // Remove all event listeners using stored bound handlers
    this.$bus.$off('page:afterCreate', this.boundHandlers.onPageCreate);
    this.$bus.$off('page:afterUpdate', this.boundHandlers.onPageUpdate);
    this.$bus.$off('page:afterDelete', this.boundHandlers.onPageDelete);
    
    // Clear the bound handlers
    this.boundHandlers = null;
    
    console.log('Event listeners removed');
  }

  // Event handler for page creation
  async onPageCreate(page) {
    console.log(`Event: Page created - ${page.id} (${page.path})`);
    try {
      await this.index(page);
      console.log(`Successfully auto-indexed new page: ${page.id}`);
    } catch (error) {
      console.error(`Error auto-indexing new page ${page.id}:`, error.message);
    }
  }

  // Event handler for page updates
  async onPageUpdate(page) {
    console.log(`Event: Page updated - ${page.id} (${page.path})`);
    try {
      await this.update(page);
      console.log(`Successfully auto-updated page: ${page.id}`);
    } catch (error) {
      console.error(`Error auto-updating page ${page.id}:`, error.message);
    }
  }

  // Event handler for page deletion
  async onPageDelete(page) {
    console.log(`Event: Page deleted - ${page.id} (${page.path})`);
    try {
      await this.remove(page);
      console.log(`Successfully auto-removed page: ${page.id}`);
    } catch (error) {
      console.error(`Error auto-removing page ${page.id}:`, error.message);
    }
  }
}

module.exports = VectraEngine;