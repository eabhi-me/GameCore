import crypto from 'node:crypto';
import { MongoClient } from 'mongodb';

/**
 * In-memory store for custom community questions (used when MONGODB_URI is unset).
 */
export class MemoryQuestionStore {
  constructor() {
    this.kind = 'memory';
    /** @type {Map<string, object>} */
    this.map = new Map();
  }

  async init() {}

  async create({ gameType, data, roomCode }) {
    const now = Date.now();
    const doc = {
      id: `cq-${crypto.randomUUID()}`,
      gameType,
      data: structuredClone(data),
      roomCode: roomCode || null,
      enabled: true,
      createdAt: now,
      updatedAt: now,
    };
    this.map.set(doc.id, doc);
    return structuredClone(doc);
  }

  async list({ gameType = null, onlyEnabled = false } = {}) {
    const items = [];
    for (const doc of this.map.values()) {
      if (gameType && doc.gameType !== gameType) continue;
      if (onlyEnabled && !doc.enabled) continue;
      items.push(structuredClone(doc));
    }
    items.sort((a, b) => b.createdAt - a.createdAt);
    return items;
  }

  async get(id) {
    const doc = this.map.get(id);
    return doc ? structuredClone(doc) : null;
  }

  async update(id, patch = {}) {
    const doc = this.map.get(id);
    if (!doc) return null;
    if (patch.data !== undefined) doc.data = structuredClone(patch.data);
    if (typeof patch.enabled === 'boolean') doc.enabled = patch.enabled;
    doc.updatedAt = Date.now();
    return structuredClone(doc);
  }

  async delete(id) {
    return this.map.delete(id);
  }

  async close() {
    this.map.clear();
  }
}

let sharedQuestionClientPromise = null;

/**
 * MongoDB-backed persistent store for anonymous custom questions across rooms.
 */
export class MongoQuestionStore {
  /**
   * @param {{ uri: string, dbName?: string, collectionName?: string, client?: any }} options
   */
  constructor(options) {
    this.kind = 'mongodb';
    this.uri = options.uri;
    this.dbName = options.dbName || process.env.MONGODB_DB || 'gamecore';
    this.collectionName = options.collectionName || 'custom_questions';
    this.injectedClient = options.client || null;
    this._indexEnsured = false;
    this._collectionPromise = null;
  }

  async _getCollection() {
    if (this._collectionPromise) return this._collectionPromise;

    this._collectionPromise = (async () => {
      let client = this.injectedClient;
      if (!client) {
        if (!sharedQuestionClientPromise) {
          const mongoClient = new MongoClient(this.uri, {
            maxPoolSize: 10,
            serverSelectionTimeoutMS: 5000,
          });
          sharedQuestionClientPromise = mongoClient.connect();
        }
        client = await sharedQuestionClientPromise;
      }

      const db = client.db(this.dbName);
      const col = db.collection(this.collectionName);
      if (!this._indexEnsured) {
        this._indexEnsured = true;
        try {
          await col.createIndex({ gameType: 1, enabled: 1, createdAt: -1 });
        } catch {
          // Ignore on mocks or restricted permissions.
        }
      }
      return col;
    })().catch((err) => {
      this._collectionPromise = null;
      if (!this.injectedClient) sharedQuestionClientPromise = null;
      throw err;
    });

    return this._collectionPromise;
  }

  async init() {
    await this._getCollection();
  }

  _normalize(doc) {
    if (!doc) return null;
    const { _id, ...rest } = doc;
    return { id: rest.id || String(_id), ...rest };
  }

  async create({ gameType, data, roomCode }) {
    const col = await this._getCollection();
    const now = Date.now();
    const id = `cq-${crypto.randomUUID()}`;
    const doc = {
      _id: id,
      id,
      gameType,
      data: structuredClone(data),
      roomCode: roomCode || null,
      enabled: true,
      createdAt: now,
      updatedAt: now,
    };
    await col.insertOne(doc);
    return this._normalize(doc);
  }

  async list({ gameType = null, onlyEnabled = false } = {}) {
    const col = await this._getCollection();
    const filter = {};
    if (gameType) filter.gameType = gameType;
    if (onlyEnabled) filter.enabled = true;
    const cursor = col.find(filter);
    const docs = typeof cursor.sort === 'function' ? await cursor.sort({ createdAt: -1 }).toArray() : await cursor.toArray();
    return docs.map((d) => this._normalize(d));
  }

  async get(id) {
    const col = await this._getCollection();
    const doc = await col.findOne({ _id: id });
    return this._normalize(doc);
  }

  async update(id, patch = {}) {
    const col = await this._getCollection();
    const existing = await col.findOne({ _id: id });
    if (!existing) return null;
    const next = {
      ...existing,
      ...(patch.data !== undefined ? { data: structuredClone(patch.data) } : {}),
      ...(typeof patch.enabled === 'boolean' ? { enabled: patch.enabled } : {}),
      updatedAt: Date.now(),
    };
    await col.replaceOne({ _id: id }, next);
    return this._normalize(next);
  }

  async delete(id) {
    const col = await this._getCollection();
    const res = await col.deleteOne({ _id: id });
    return (res?.deletedCount || 0) > 0;
  }

  async close() {
    if (this.injectedClient && typeof this.injectedClient.close === 'function') {
      await this.injectedClient.close();
    }
    this._collectionPromise = null;
  }
}

export function createQuestionStore(options = {}) {
  let uri = options.mongoUri ?? process.env.MONGODB_URI;
  if (typeof uri === 'string') {
    uri = uri.trim();
    if (uri.startsWith('MONGODB_URI=')) {
      uri = uri.slice('MONGODB_URI='.length).trim();
    }
  }
  if (uri) {
    return new MongoQuestionStore({
      uri,
      dbName: options.dbName ?? process.env.MONGODB_DB,
      client: options.mongoClient,
    });
  }
  return new MemoryQuestionStore();
}
