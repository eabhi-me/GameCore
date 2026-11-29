import { MongoClient } from 'mongodb';

export const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;

function computeExpiresAt(room, activeTtlMs, emptyTtlMs) {
  if (room.preserveRoom) return null;
  const base = room.emptySince || room.updatedAt || Date.now();
  const ttl = room.emptySince ? emptyTtlMs : activeTtlMs;
  return new Date(base + ttl);
}

/**
 * In-memory room store (used when MONGODB_URI is not configured).
 */
export class MemoryRoomStore {
  constructor(options = {}) {
    this.kind = 'memory';
    this.ttlMs = options.ttlMs || DEFAULT_TTL_MS;
    this.emptyTtlMs = options.emptyTtlMs || DEFAULT_TTL_MS;
    /** @type {Map<string, object>} */
    this.map = new Map();
  }

  async init() {}

  async get(code) {
    const doc = this.map.get(code);
    return doc ? structuredClone(doc) : null;
  }

  async insert(room) {
    if (this.map.has(room.code)) return false;
    this.map.set(room.code, structuredClone(room));
    return true;
  }

  async save(room, expectedVersion) {
    const existing = this.map.get(room.code);
    if (!existing) return false;
    if (typeof expectedVersion === 'number' && existing.version !== expectedVersion) {
      return false;
    }
    this.map.set(room.code, structuredClone(room));
    return true;
  }

  async delete(code) {
    this.map.delete(code);
  }

  async count() {
    return this.map.size;
  }

  async cleanupExpired(nowMs = Date.now(), activeTtlMs = this.ttlMs, emptyTtlMs = this.emptyTtlMs) {
    for (const [code, room] of this.map.entries()) {
      if (room.preserveRoom) continue;
      if (room.emptySince && nowMs - room.emptySince >= emptyTtlMs) {
        this.map.delete(code);
      } else if (!room.emptySince && nowMs - room.updatedAt >= activeTtlMs) {
        this.map.delete(code);
      }
    }
  }

  async close() {
    this.map.clear();
  }
}

let sharedClientPromise = null;

/**
 * MongoDB-backed room store for external MongoDB / Atlas clusters across serverless instances.
 */
export class MongoRoomStore {
  /**
   * @param {{ uri: string, dbName?: string, collectionName?: string, ttlMs?: number, emptyTtlMs?: number, client?: any }} options
   */
  constructor(options) {
    this.kind = 'mongodb';
    this.uri = options.uri;
    this.dbName = options.dbName || process.env.MONGODB_DB || 'gamecore';
    this.collectionName = options.collectionName || 'rooms';
    this.ttlMs = options.ttlMs || DEFAULT_TTL_MS;
    this.emptyTtlMs = options.emptyTtlMs || DEFAULT_TTL_MS;
    this.injectedClient = options.client || null;
    this._indexEnsured = false;
    this._collectionPromise = null;
  }

  async _getCollection() {
    if (this._collectionPromise) return this._collectionPromise;

    this._collectionPromise = (async () => {
      let client = this.injectedClient;
      if (!client) {
        if (!sharedClientPromise) {
          const mongoClient = new MongoClient(this.uri, {
            maxPoolSize: 10,
            serverSelectionTimeoutMS: 5000,
          });
          sharedClientPromise = mongoClient.connect();
        }
        client = await sharedClientPromise;
      }

      const db = client.db(this.dbName);
      const col = db.collection(this.collectionName);
      if (!this._indexEnsured) {
        this._indexEnsured = true;
        try {
          await col.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
        } catch {
          // Index creation may fail on read-only or mocked collections; ignore safely.
        }
      }
      return col;
    })().catch((err) => {
      this._collectionPromise = null;
      if (!this.injectedClient) sharedClientPromise = null;
      throw err;
    });

    return this._collectionPromise;
  }

  async init() {
    await this._getCollection();
  }

  _stripMeta(doc) {
    if (!doc) return null;
    const { _id, expiresAt, ...room } = doc;
    return room;
  }

  _buildDoc(room) {
    const expiresAt = computeExpiresAt(room, this.ttlMs, this.emptyTtlMs);
    const doc = { _id: room.code, ...room };
    if (expiresAt) doc.expiresAt = expiresAt;
    return doc;
  }

  async get(code) {
    const col = await this._getCollection();
    const doc = await col.findOne({ _id: code });
    return this._stripMeta(doc);
  }

  async insert(room) {
    const col = await this._getCollection();
    try {
      await col.insertOne(this._buildDoc(room));
      return true;
    } catch (err) {
      if (err?.code === 11000) return false;
      throw err;
    }
  }

  async save(room, expectedVersion) {
    const col = await this._getCollection();
    const filter =
      typeof expectedVersion === 'number'
        ? { _id: room.code, version: expectedVersion }
        : { _id: room.code };
    const result = await col.replaceOne(filter, this._buildDoc(room));
    return result.matchedCount > 0;
  }

  async delete(code) {
    const col = await this._getCollection();
    await col.deleteOne({ _id: code });
  }

  async count() {
    const col = await this._getCollection();
    return col.countDocuments({});
  }

  async cleanupExpired(nowMs = Date.now()) {
    const col = await this._getCollection();
    await col.deleteMany({
      preserveRoom: { $ne: true },
      expiresAt: { $lte: new Date(nowMs) },
    });
  }

  async close() {
    if (this.injectedClient && typeof this.injectedClient.close === 'function') {
      await this.injectedClient.close();
    }
    this._collectionPromise = null;
  }
}

export function createRoomStore(options = {}) {
  let uri = options.mongoUri ?? process.env.MONGODB_URI;
  if (typeof uri === 'string') {
    uri = uri.trim();
    if (uri.startsWith('MONGODB_URI=')) {
      uri = uri.slice('MONGODB_URI='.length).trim();
    }
  }
  if (uri) {
    return new MongoRoomStore({
      uri,
      dbName: options.dbName ?? process.env.MONGODB_DB,
      ttlMs: options.ttlMs,
      emptyTtlMs: options.emptyTtlMs,
      client: options.mongoClient,
    });
  }
  return new MemoryRoomStore({
    ttlMs: options.ttlMs,
    emptyTtlMs: options.emptyTtlMs,
  });
}
