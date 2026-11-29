import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import express from 'express';
import { metric } from '@vercel/functions';
import {
  GameEngine,
  GameError,
  normalizeRoomCode,
  validateAndFormatCustomQuestion,
} from './gameEngine.js';

try {
  if (typeof process.loadEnvFile === 'function') {
    process.loadEnvFile();
  }
} catch {
  // .env is optional (Vercel injects env vars directly)
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');

const SSE_HEARTBEAT_MS = 10_000;
const DISCONNECT_GRACE_MS = 1_500;

/**
 * Creates the Express app, HTTP server, and async GameEngine instance.
 * @param {{ roundDurationMs?: number, disconnectGraceMs?: number, mongoUri?: string, dbName?: string, mongoClient?: any, store?: any }} [options]
 */
export function createAppServer(options = {}) {
  const app = express();
  app.use(express.json({ limit: '16kb' }));
  app.use(express.static(PUBLIC_DIR, { maxAge: 0 }));

  /** @type {Map<string, Set<{ playerId: string, res: import('express').Response }>>} */
  const subscribersByRoom = new Map();
  /** @type {Map<string, NodeJS.Timeout>} */
  const disconnectTimers = new Map();

  const isServerless = Boolean(process.env.VERCEL);
  const syncMode = isServerless ? 'poll' : 'sse';

  const broadcastRoom = (roomCode, room) => {
    if (!room) return;
    const subs = subscribersByRoom.get(roomCode);
    if (!subs) return;

    for (const sub of subs) {
      try {
        const state = engine.serializeForPlayer(room, sub.playerId);
        sub.res.write(`event: state\ndata: ${JSON.stringify(state)}\n\n`);
      } catch (err) {
        if (err instanceof GameError && err.code === 'KICKED') {
          try {
            sub.res.write(`event: kicked\ndata: ${JSON.stringify({ message: err.message })}\n\n`);
            sub.res.end();
          } catch {
            // Ignore closed stream.
          }
          subs.delete(sub);
        }
        // Ignore dead streams; close handler cleans up.
      }
    }
  };

  const engine = new GameEngine({
    roundDurationMs: options.roundDurationMs,
    mongoUri: options.mongoUri,
    dbName: options.dbName,
    mongoClient: options.mongoClient,
    store: options.store,
    questionStore: options.questionStore,
    onChange: broadcastRoom,
  });

  const adminUsername = options.adminConfig?.username ?? process.env.ADMIN_USERNAME ?? '';
  const adminPassword = options.adminConfig?.password ?? process.env.ADMIN_PASSWORD ?? '';
  const adminSecret =
    options.adminConfig?.secret ||
    process.env.ADMIN_SECRET ||
    crypto.createHash('sha256').update(`${adminUsername}:${adminPassword}:gamecore-admin`).digest('hex');

  const safeEqual = (a, b) => {
    const ha = crypto.createHash('sha256').update(String(a || '')).digest();
    const hb = crypto.createHash('sha256').update(String(b || '')).digest();
    return crypto.timingSafeEqual(ha, hb);
  };

  const signAdminToken = (username) => {
    const exp = Date.now() + 12 * 60 * 60 * 1000;
    const payload = Buffer.from(JSON.stringify({ u: username, exp })).toString('base64url');
    const sig = crypto.createHmac('sha256', adminSecret).update(payload).digest('base64url');
    return `${payload}.${sig}`;
  };

  const verifyAdminToken = (token) => {
    if (!token || !adminUsername || !adminPassword) return null;
    const dot = token.indexOf('.');
    if (dot <= 0) return null;
    const payload = token.slice(0, dot);
    const sig = token.slice(dot + 1);
    const expected = crypto.createHmac('sha256', adminSecret).update(payload).digest('base64url');
    if (!safeEqual(sig, expected)) return null;
    try {
      const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
      if (!parsed?.u || parsed.u !== adminUsername || Date.now() > Number(parsed.exp)) return null;
      return parsed.u;
    } catch {
      return null;
    }
  };

  const extractAdminToken = (req) => {
    const auth = req.headers.authorization || '';
    if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
    const cookieHeader = req.headers.cookie || '';
    for (const part of cookieHeader.split(';')) {
      const [k, ...v] = part.trim().split('=');
      if (k === 'gc_admin') return decodeURIComponent(v.join('='));
    }
    return '';
  };

  const requireAdmin = (req) => {
    const user = verifyAdminToken(extractAdminToken(req));
    if (!user) {
      throw new GameError('ADMIN_AUTH_REQUIRED', 'Admin sign-in required.', 401);
    }
    return user;
  };

  const disconnectGraceMs = options.disconnectGraceMs ?? DISCONNECT_GRACE_MS;

  const cancelDisconnectTimer = (playerId) => {
    const existing = disconnectTimers.get(playerId);
    if (existing) {
      clearTimeout(existing);
      disconnectTimers.delete(playerId);
    }
  };

  let initPromise = null;
  const ensureReady = () => {
    if (!initPromise) {
      initPromise = engine.init().catch((err) => {
        initPromise = null;
        throw err;
      });
    }
    return initPromise;
  };

  const cleanupInterval = !isServerless
    ? setInterval(() => {
        engine.cleanupExpiredRooms().catch(() => {});
      }, 60_000)
    : null;
  if (cleanupInterval && typeof cleanupInterval.unref === 'function') cleanupInterval.unref();

  const heartbeatInterval = !isServerless
    ? setInterval(() => {
        for (const subs of subscribersByRoom.values()) {
          for (const sub of subs) {
            try {
              sub.res.write(': ping\n\n');
            } catch {
              // Ignore dead stream.
            }
          }
        }
      }, SSE_HEARTBEAT_MS)
    : null;
  if (heartbeatInterval && typeof heartbeatInterval.unref === 'function') heartbeatInterval.unref();

  const wrap = (handler) => async (req, res, next) => {
    try {
      await ensureReady();
      await handler(req, res);
    } catch (err) {
      next(err);
    }
  };

  app.get(
    '/health',
    wrap(async (_req, res) => {
      const rooms = await engine.store.count();
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, store: engine.store.kind, syncMode, rooms });
    }),
  );

  app.post(
    '/api/rooms',
    wrap(async (req, res) => {
      const started = performance.now();
      try {
        const { room, player } = await engine.createRoom(req.body?.name);
        metric('rooms.created', 1, { outcome: 'success', store: engine.store.kind });
        res.setHeader('Cache-Control', 'no-store');
        res.status(201).json({
          roomCode: room.code,
          playerId: player.id,
          playerToken: player.token,
          syncMode,
          state: engine.serializeForPlayer(room, player.id),
        });
      } catch (err) {
        metric('rooms.created', 1, { outcome: 'error', store: engine.store.kind });
        throw err;
      } finally {
        metric('rooms.op_duration_ms', performance.now() - started, { op: 'create' });
      }
    }),
  );

  app.post(
    '/api/rooms/join',
    wrap(async (req, res) => {
      const started = performance.now();
      try {
        const { room, player } = await engine.joinRoom(req.body?.code, req.body?.name);
        metric('rooms.joined', 1, { outcome: 'success', store: engine.store.kind });
        res.setHeader('Cache-Control', 'no-store');
        res.json({
          roomCode: room.code,
          playerId: player.id,
          playerToken: player.token,
          syncMode,
          state: engine.serializeForPlayer(room, player.id),
        });
      } catch (err) {
        metric('rooms.joined', 1, { outcome: 'error', store: engine.store.kind });
        throw err;
      } finally {
        metric('rooms.op_duration_ms', performance.now() - started, { op: 'join' });
      }
    }),
  );

  app.get(
    '/api/rooms/:code/state',
    wrap(async (req, res) => {
      const playerId = String(req.query.playerId || '');
      const playerToken = String(req.query.playerToken || '');
      const state = await engine.getStateForPlayer(req.params.code, playerId, playerToken);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ syncMode, state });
    }),
  );

  app.get(
    '/api/rooms/:code/events',
    wrap(async (req, res) => {
      if (isServerless) {
        res.status(204).end();
        return;
      }
      const playerId = String(req.query.playerId || '');
      const playerToken = String(req.query.playerToken || '');
      const { room, player } = await engine.reconnectPlayer(
        req.params.code,
        playerId,
        playerToken,
      );
      cancelDisconnectTimer(player.id);

      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });

      const subscriber = { playerId: player.id, res };
      if (!subscribersByRoom.has(room.code)) {
        subscribersByRoom.set(room.code, new Set());
      }
      subscribersByRoom.get(room.code).add(subscriber);

      const initialState = engine.serializeForPlayer(room, player.id);
      res.write(`event: state\ndata: ${JSON.stringify(initialState)}\n\n`);

      req.on('close', () => {
        const subs = subscribersByRoom.get(room.code);
        if (subs) {
          subs.delete(subscriber);
          if (subs.size === 0) subscribersByRoom.delete(room.code);
        }
        const hasAnotherStream =
          subs && Array.from(subs).some((s) => s.playerId === player.id);
        if (!hasAnotherStream) {
          cancelDisconnectTimer(player.id);
          const timer = setTimeout(() => {
            disconnectTimers.delete(player.id);
            engine.setPlayerConnected(room.code, player.id, player.token, false).catch(() => {});
          }, disconnectGraceMs);
          if (typeof timer.unref === 'function') timer.unref();
          disconnectTimers.set(player.id, timer);
        }
      });
    }),
  );

  app.post(
    '/api/rooms/:code/reconnect',
    wrap(async (req, res) => {
      const { playerId, playerToken } = req.body || {};
      cancelDisconnectTimer(playerId);
      const { room, player } = await engine.reconnectPlayer(req.params.code, playerId, playerToken);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ syncMode, state: engine.serializeForPlayer(room, player.id) });
    }),
  );

  app.post(
    '/api/rooms/:code/config',
    wrap(async (req, res) => {
      const { playerId, playerToken, gameType, gameOptions } = req.body || {};
      const room = await engine.selectGame(req.params.code, playerId, playerToken, gameType, gameOptions);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ syncMode, state: engine.serializeForPlayer(room, playerId) });
    }),
  );

  app.post(
    '/api/rooms/:code/chat',
    wrap(async (req, res) => {
      const { playerId, playerToken, text } = req.body || {};
      const room = await engine.sendChat(req.params.code, playerId, playerToken, text);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ syncMode, state: engine.serializeForPlayer(room, playerId) });
    }),
  );

  app.post(
    '/api/rooms/:code/action',
    wrap(async (req, res) => {
      const { playerId, playerToken, ...payload } = req.body || {};
      const room = await engine.performAction(req.params.code, playerId, playerToken, payload);
      metric('game.action', 1, { gameType: room.gameType, phase: room.phase });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ syncMode, state: engine.serializeForPlayer(room, playerId) });
    }),
  );

  app.post(
    '/api/rooms/:code/ready',
    wrap(async (req, res) => {
      const { playerId, playerToken, ready } = req.body || {};
      const room = await engine.toggleReady(req.params.code, playerId, playerToken, ready);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ syncMode, state: engine.serializeForPlayer(room, playerId) });
    }),
  );

  app.post(
    '/api/rooms/:code/kick',
    wrap(async (req, res) => {
      const { playerId, playerToken, targetId } = req.body || {};
      const room = await engine.kickPlayer(req.params.code, playerId, playerToken, targetId);
      metric('rooms.kicked', 1, { outcome: 'success' });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ syncMode, state: engine.serializeForPlayer(room, playerId) });
    }),
  );

  app.post(
    '/api/rooms/:code/host',
    wrap(async (req, res) => {
      const { playerId, playerToken, targetId } = req.body || {};
      const room = await engine.transferHost(req.params.code, playerId, playerToken, targetId);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ syncMode, state: engine.serializeForPlayer(room, playerId) });
    }),
  );

  app.post(
    '/api/rooms/:code/stop',
    wrap(async (req, res) => {
      const { playerId, playerToken } = req.body || {};
      const room = await engine.stopGameEarly(req.params.code, playerId, playerToken);
      metric('game.stopped_early', 1, { gameType: room.gameType });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ syncMode, state: engine.serializeForPlayer(room, playerId) });
    }),
  );

  app.post(
    '/api/rooms/:code/start',
    wrap(async (req, res) => {
      const { playerId, playerToken } = req.body || {};
      const room = await engine.startGame(req.params.code, playerId, playerToken);
      metric('game.started', 1, { gameType: room.gameType });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ syncMode, state: engine.serializeForPlayer(room, playerId) });
    }),
  );

  app.post(
    '/api/rooms/:code/vote',
    wrap(async (req, res) => {
      const { playerId, playerToken, choice } = req.body || {};
      const room = await engine.submitVote(req.params.code, playerId, playerToken, choice);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ syncMode, state: engine.serializeForPlayer(room, playerId) });
    }),
  );

  app.post(
    '/api/rooms/:code/next',
    wrap(async (req, res) => {
      const { playerId, playerToken } = req.body || {};
      const room = await engine.advancePhase(req.params.code, playerId, playerToken);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ syncMode, state: engine.serializeForPlayer(room, playerId) });
    }),
  );

  app.post(
    '/api/rooms/:code/replay',
    wrap(async (req, res) => {
      const { playerId, playerToken } = req.body || {};
      const room = await engine.returnToLobby(req.params.code, playerId, playerToken);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ syncMode, state: engine.serializeForPlayer(room, playerId) });
    }),
  );

  app.post(
    '/api/rooms/:code/leave',
    wrap(async (req, res) => {
      const { playerId, playerToken } = req.body || {};
      cancelDisconnectTimer(playerId);
      const code = normalizeRoomCode(req.params.code);
      await engine.leaveRoom(code, playerId, playerToken);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true });
    }),
  );

  app.post(
    '/api/rooms/:code/close',
    wrap(async (req, res) => {
      const { playerId, playerToken } = req.body || {};
      cancelDisconnectTimer(playerId);
      const code = normalizeRoomCode(req.params.code);
      await engine.closeRoom(code, playerId, playerToken);
      metric('rooms.closed', 1, { outcome: 'success' });

      const subs = subscribersByRoom.get(code);
      if (subs) {
        for (const sub of subs) {
          try {
            sub.res.write(
              `event: closed\ndata: ${JSON.stringify({ message: 'This room was closed and deleted by the host.' })}\n\n`,
            );
            sub.res.end();
          } catch {
            // Ignore closed stream.
          }
        }
        subscribersByRoom.delete(code);
      }

      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true });
    }),
  );

  app.post(
    '/api/rooms/:code/questions',
    wrap(async (req, res) => {
      const { playerId, playerToken, gameType, data } = req.body || {};
      const room = await engine.submitCustomQuestion(
        req.params.code,
        playerId,
        playerToken,
        gameType,
        data,
      );
      metric('questions.submitted', 1, { gameType: gameType || room.gameType });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ syncMode, state: engine.serializeForPlayer(room, playerId) });
    }),
  );

  /* ---------------- SINGLE-ACCOUNT ADMIN PANEL ---------------- */

  app.get('/api/admin/session', (req, res) => {
    const user = verifyAdminToken(extractAdminToken(req));
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      configured: Boolean(adminUsername && adminPassword),
      authenticated: Boolean(user),
      username: user || null,
    });
  });

  app.post('/api/admin/login', (req, res) => {
    if (!adminUsername || !adminPassword) {
      throw new GameError('ADMIN_NOT_CONFIGURED', 'Admin credentials are not configured.', 503);
    }
    const { username, password } = req.body || {};
    if (!safeEqual(username, adminUsername) || !safeEqual(password, adminPassword)) {
      throw new GameError('INVALID_CREDENTIALS', 'Invalid admin username or password.', 401);
    }
    const token = signAdminToken(adminUsername);
    const secureFlag = req.secure || req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
    res.setHeader(
      'Set-Cookie',
      `gc_admin=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=43200${secureFlag}`,
    );
    res.setHeader('Cache-Control', 'no-store');
    res.json({ authenticated: true, username: adminUsername, token });
  });

  app.post('/api/admin/logout', (_req, res) => {
    res.setHeader('Set-Cookie', 'gc_admin=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true });
  });

  app.get(
    '/api/admin/questions',
    wrap(async (req, res) => {
      requireAdmin(req);
      const gameType = typeof req.query.gameType === 'string' && req.query.gameType !== 'all'
        ? req.query.gameType
        : null;
      const questions = await engine.questionStore.list({ gameType });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ questions });
    }),
  );

  app.post(
    '/api/admin/questions',
    wrap(async (req, res) => {
      requireAdmin(req);
      const { gameType, data } = req.body || {};
      const formatted = validateAndFormatCustomQuestion(gameType, data);
      const question = await engine.questionStore.create({
        gameType,
        data: formatted.data,
        roomCode: 'ADMIN',
      });
      res.setHeader('Cache-Control', 'no-store');
      res.status(201).json({ question });
    }),
  );

  app.patch(
    '/api/admin/questions/:id',
    wrap(async (req, res) => {
      requireAdmin(req);
      const existing = await engine.questionStore.get(req.params.id);
      if (!existing) {
        throw new GameError('NOT_FOUND', 'Question not found.', 404);
      }
      const patch = {};
      if (req.body?.data !== undefined) {
        const formatted = validateAndFormatCustomQuestion(existing.gameType, req.body.data);
        patch.data = formatted.data;
      }
      if (typeof req.body?.enabled === 'boolean') {
        patch.enabled = req.body.enabled;
      }
      const question = await engine.questionStore.update(req.params.id, patch);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ question });
    }),
  );

  app.delete(
    '/api/admin/questions/:id',
    wrap(async (req, res) => {
      requireAdmin(req);
      const deleted = await engine.questionStore.delete(req.params.id);
      if (!deleted) {
        throw new GameError('NOT_FOUND', 'Question not found.', 404);
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true });
    }),
  );

  app.use((_req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found.' } });
  });

  app.use((err, _req, res, _next) => {
    if (err?.type === 'entity.parse.failed') {
      res.status(400).json({ error: { code: 'INVALID_JSON', message: 'Invalid JSON request body.' } });
      return;
    }
    if (err instanceof GameError) {
      res.status(err.status).json({ error: { code: err.code, message: err.message } });
      return;
    }
    console.error('Unexpected server error:', err);
    res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'Something went wrong on the server.' },
    });
  });

  const server = http.createServer(app);

  const closeAll = async () => {
    if (cleanupInterval) clearInterval(cleanupInterval);
    if (heartbeatInterval) clearInterval(heartbeatInterval);
    for (const timer of disconnectTimers.values()) clearTimeout(timer);
    disconnectTimers.clear();
    for (const subs of subscribersByRoom.values()) {
      for (const sub of subs) {
        try {
          sub.res.end();
        } catch {
          // Ignore.
        }
      }
    }
    subscribersByRoom.clear();
    await engine.shutdown();
    if (server.listening) {
      await new Promise((resolve) => server.close(resolve));
    }
  };

  return { app, server, engine, closeAll };
}

const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

const defaultBundle = createAppServer();
export default defaultBundle.app;

if (isDirectRun && !process.env.VERCEL) {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '0.0.0.0';
  defaultBundle.server.listen(port, host, () => {
    console.log(
      `GameCore Party server listening on http://${host === '0.0.0.0' ? 'localhost' : host}:${port} (store: ${defaultBundle.engine.store.kind})`,
    );
  });
}
