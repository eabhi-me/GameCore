import crypto from 'node:crypto';
import { pickQuestions } from './questions.js';
import {
  BLUFF_PROMPTS,
  GAME_CATALOG,
  MIND_MELD_PROMPTS,
  MOVIES,
  MOVIE_VIBES,
  MOST_LIKELY_PROMPTS,
  QUESTION_SOURCES,
  ROUND_OPTIONS,
  SPECTRUMS,
  TRIVIA_TF,
  WORD_PAIRS,
  pickFromPool,
  shuffleList,
} from './gameData.js';
import { createQuestionStore } from './questionStore.js';
import { createRoomStore } from './roomStore.js';

export const TOTAL_ROUNDS = 3;
export const DEFAULT_ROUND_DURATION_MS = 25_000;
export const ROOM_TTL_MS = 24 * 60 * 60 * 1000;
export const EMPTY_ROOM_TTL_MS = 24 * 60 * 60 * 1000;
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 4;
const MAX_NAME_LENGTH = 24;
const MAX_CHAT_MESSAGES = 50;
const MAX_OPTIMISTIC_RETRIES = 4;

export class GameError extends Error {
  /**
   * @param {string} code
   * @param {string} message
   * @param {number} [status]
   */
  constructor(code, message, status = 400) {
    super(message);
    this.name = 'GameError';
    this.code = code;
    this.status = status;
  }
}

export function normalizeDisplayName(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim().replace(/\s+/g, ' ').slice(0, MAX_NAME_LENGTH);
}

export function normalizeRoomCode(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function cleanText(raw, maxLen = 140) {
  if (typeof raw !== 'string') return '';
  return raw.trim().replace(/\s+/g, ' ').slice(0, maxLen);
}

/**
 * Validates and normalizes a custom question payload for a supported game type.
 * @param {string} gameType
 * @param {object} raw
 */
export function validateAndFormatCustomQuestion(gameType, raw = {}) {
  const meta = GAME_CATALOG[gameType];
  if (!meta || !meta.supportsCustomQuestions) {
    throw new GameError('UNSUPPORTED_CUSTOM_GAME', 'Custom questions are not supported for this game.', 400);
  }

  if (gameType === 'mostlikely') {
    const prompt = cleanText(raw.prompt, 140);
    if (!prompt) throw new GameError('INVALID_QUESTION', 'Enter a "Most Likely To" prompt.', 400);
    return { data: { prompt }, preview: prompt };
  }

  if (gameType === 'majority') {
    const prompt = cleanText(raw.prompt, 140);
    const choiceA = cleanText(raw.choiceA, 60);
    const choiceB = cleanText(raw.choiceB, 60);
    if (!prompt || !choiceA || !choiceB) {
      throw new GameError('INVALID_QUESTION', 'Enter a question prompt and both choices A and B.', 400);
    }
    return { data: { prompt, choiceA, choiceB }, preview: `${prompt} (${choiceA} / ${choiceB})` };
  }

  if (gameType === 'mindmeld') {
    const prompt = cleanText(raw.prompt, 100);
    if (!prompt) throw new GameError('INVALID_QUESTION', 'Enter a Mind Meld category prompt.', 400);
    return { data: { prompt }, preview: prompt };
  }

  if (gameType === 'bluff') {
    const prompt = cleanText(raw.prompt, 140);
    const answer = cleanText(raw.answer, 60);
    const category = cleanText(raw.category, 40) || 'Custom';
    if (!prompt || !answer) {
      throw new GameError('INVALID_QUESTION', 'Enter a trivia prompt and the real answer.', 400);
    }
    return { data: { prompt, answer, category }, preview: `${prompt} [${answer}]` };
  }

  if (gameType === 'factfiction') {
    const statement = cleanText(raw.statement, 160);
    if (!statement || typeof raw.answer !== 'boolean') {
      throw new GameError('INVALID_QUESTION', 'Enter a statement and choose True or False.', 400);
    }
    const note = cleanText(raw.note, 140) || (raw.answer ? 'True!' : 'False!');
    return {
      data: { statement, answer: raw.answer, note },
      preview: `${statement} (${raw.answer ? 'True' : 'False'})`,
    };
  }

  if (gameType === 'oddword') {
    const normal = cleanText(raw.normal, 40);
    const odd = cleanText(raw.odd, 40);
    const hint = cleanText(raw.hint, 40) || 'Custom';
    if (!normal || !odd || normal.toLowerCase() === odd.toLowerCase()) {
      throw new GameError('INVALID_QUESTION', 'Enter two different related words.', 400);
    }
    return { data: { normal, odd, hint }, preview: `${normal} vs ${odd}` };
  }

  if (gameType === 'wavelength') {
    const left = cleanText(raw.left, 40);
    const right = cleanText(raw.right, 40);
    if (!left || !right) {
      throw new GameError('INVALID_QUESTION', 'Enter both Left and Right spectrum labels.', 400);
    }
    return { data: { left, right }, preview: `${left} ↔ ${right}` };
  }

  throw new GameError('UNSUPPORTED_CUSTOM_GAME', 'Custom questions are not supported for this game.', 400);
}

function toEngineItem(gameType, id, data) {
  if (gameType === 'mostlikely') return { id, text: data.prompt };
  if (gameType === 'majority') {
    return { id, prompt: data.prompt, choices: { A: data.choiceA, B: data.choiceB } };
  }
  return { id, ...data };
}

/**
 * Async multiplayer game engine backed by MemoryRoomStore or MongoRoomStore.
 */
export class GameEngine {
  /**
   * @param {{ roundDurationMs?: number, roomTtlMs?: number, onChange?: (roomCode: string, room?: object) => void, store?: any, mongoUri?: string, dbName?: string, mongoClient?: any }} [options]
   */
  constructor(options = {}) {
    this.roundDurationMs = options.roundDurationMs ?? DEFAULT_ROUND_DURATION_MS;
    this.roomTtlMs = options.roomTtlMs ?? ROOM_TTL_MS;
    this.emptyRoomTtlMs = options.emptyRoomTtlMs ?? EMPTY_ROOM_TTL_MS;
    this.onChange = options.onChange ?? (() => {});
    this.store =
      options.store ||
      createRoomStore({
        mongoUri: options.mongoUri,
        dbName: options.dbName,
        ttlMs: this.roomTtlMs,
        emptyTtlMs: this.emptyRoomTtlMs,
        mongoClient: options.mongoClient,
      });
    this.questionStore =
      options.questionStore ||
      (options.store && !options.mongoUri && !options.mongoClient
        ? options.store.injectedClient
          ? createQuestionStore({
              mongoUri: options.store.uri,
              dbName: options.store.dbName,
              mongoClient: options.store.injectedClient,
            })
          : createQuestionStore({ mongoUri: '' })
        : createQuestionStore({
            mongoUri: options.mongoUri,
            dbName: options.dbName,
            mongoClient: options.mongoClient,
          }));
    /** @type {Map<string, NodeJS.Timeout>} */
    this.timers = new Map();
  }

  async init() {
    await this.store.init();
    await this.questionStore.init();
  }

  _touch(room) {
    room.updatedAt = Date.now();
    room.version += 1;
  }

  _clearTimer(code) {
    const existing = this.timers.get(code);
    if (existing) {
      clearTimeout(existing);
      this.timers.delete(code);
    }
  }

  _scheduleRoundTimer(room) {
    this._clearTimer(room.code);
    if (!room.roundEndsAt) return;
    const delay = Math.max(0, room.roundEndsAt - Date.now());
    const handle = setTimeout(() => {
      this.timers.delete(room.code);
      this._handleTimeout(room.code).catch(() => {});
    }, delay);
    if (typeof handle.unref === 'function') handle.unref();
    this.timers.set(room.code, handle);
  }

  async _handleTimeout(code) {
    try {
      const room = await this.store.get(code);
      if (!room) return;
      if (this._expireIfNeeded(room)) {
        const expectedVersion = room.version - 1;
        const saved = await this.store.save(room, expectedVersion);
        if (saved) this.onChange(room.code, room);
      }
    } catch {
      // Ignore background timer errors in serverless/shutdown contexts.
    }
  }

  _getRoomCodeOrThrow(rawCode) {
    const code = normalizeRoomCode(rawCode);
    if (!code || code.length < 3 || code.length > 8) {
      throw new GameError('INVALID_ROOM_CODE', 'Enter a valid 4-character room code.', 400);
    }
    return code;
  }

  _getPlayerOrThrow(room, playerId, playerToken) {
    if (!playerId || !playerToken) {
      throw new GameError('INVALID_SESSION', 'Your session expired. Rejoin the room.', 401);
    }
    if (Array.isArray(room.kickedIds) && room.kickedIds.includes(playerId)) {
      throw new GameError('KICKED', 'You were removed from the room by the host.', 403);
    }
    const player = room.players.find((p) => p.id === playerId && p.token === playerToken);
    if (!player) {
      throw new GameError('INVALID_SESSION', 'Player session not found in this room.', 401);
    }
    return player;
  }

  _validateNameOrThrow(rawName) {
    const name = normalizeDisplayName(rawName);
    if (!name) {
      throw new GameError('INVALID_NAME', 'Enter a display name (at least 1 character).', 400);
    }
    return name;
  }

  _createPlayer(name) {
    return {
      id: crypto.randomUUID(),
      token: crypto.randomBytes(16).toString('hex'),
      name,
      ready: false,
      score: 0,
      connected: true,
      joinedAt: Date.now(),
    };
  }

  _pushChat(room, player, text, system = false) {
    room.chat.push({
      id: crypto.randomUUID(),
      playerId: player ? player.id : 'system',
      name: player ? player.name : 'Game',
      text,
      system,
      ts: Date.now(),
    });
    if (room.chat.length > MAX_CHAT_MESSAGES) {
      room.chat = room.chat.slice(-MAX_CHAT_MESSAGES);
    }
  }

  _expireIfNeeded(room) {
    if (!room.roundEndsAt || Date.now() < room.roundEndsAt) return false;

    if (room.gameType === 'majority' && room.phase === 'voting') {
      this._applyRevealMajorityRound(room);
      return true;
    }
    if (room.gameType === 'oddword' && room.phase === 'voting') {
      this._applyRevealOddWordRound(room);
      return true;
    }
    if (room.gameType === 'movie' && room.phase === 'voting') {
      this._applyRevealMovieRound(room);
      return true;
    }
    if (room.gameType === 'mostlikely' && room.phase === 'voting') {
      this._applyRevealMostLikelyRound(room);
      return true;
    }
    if (room.gameType === 'wavelength' && room.phase === 'voting') {
      this._applyRevealWavelengthRound(room);
      return true;
    }
    if (room.gameType === 'bluff') {
      if (room.phase === 'bluffing') {
        this._applyStartBluffVoting(room);
        return true;
      }
      if (room.phase === 'voting') {
        this._applyRevealBluffRound(room);
        return true;
      }
    }
    if (room.gameType === 'mindmeld' && room.phase === 'voting') {
      this._applyRevealMindMeldRound(room);
      return true;
    }
    if (room.gameType === 'factfiction' && room.phase === 'voting') {
      this._applyRevealFactFictionRound(room);
      return true;
    }
    if (room.gameType === 'mafia') {
      if (room.phase === 'night') {
        this._applyResolveMafiaNight(room);
        return true;
      }
      if (room.phase === 'day_vote') {
        this._applyResolveMafiaDayVote(room);
        return true;
      }
    }
    return false;
  }

  async _mutateRoom(rawCode, mutator) {
    const code = this._getRoomCodeOrThrow(rawCode);
    for (let attempt = 0; attempt < MAX_OPTIMISTIC_RETRIES; attempt++) {
      const room = await this.store.get(code);
      if (!room) {
        throw new GameError(
          'ROOM_NOT_FOUND',
          `Room "${code}" was not found. Check the code or create a new room.`,
          404,
        );
      }
      const expectedVersion = room.version;
      this._expireIfNeeded(room);

      const result = mutator(room);
      if (result === 'DELETE') {
        this._clearTimer(code);
        await this.store.delete(code);
        return null;
      }
      if (result === 'NOOP') {
        return room;
      }

      const saved = await this.store.save(room, expectedVersion);
      if (saved) {
        if (room.roundEndsAt) this._scheduleRoundTimer(room);
        else this._clearTimer(room.code);
        this.onChange(room.code, room);
        return room;
      }
    }
    throw new GameError('CONFLICT', 'Room updated concurrently — please try again.', 409);
  }

  async createRoom(rawName) {
    const name = this._validateNameOrThrow(rawName);
    const host = this._createPlayer(name);

    for (let attempt = 0; attempt < 25; attempt++) {
      let code = '';
      for (let i = 0; i < CODE_LENGTH; i++) {
        code += CODE_ALPHABET[crypto.randomInt(0, CODE_ALPHABET.length)];
      }
      const room = {
        code,
        hostId: host.id,
        gameType: 'majority',
        gameOptions: {
          movieVibe: 'all',
          rounds: TOTAL_ROUNDS,
          allowCustomQuestions: false,
          questionSource: 'mixed',
        },
        phase: 'lobby',
        round: 0,
        totalRounds: TOTAL_ROUNDS,
        stoppedEarly: false,
        preserveRoom: false,
        emptySince: null,
        players: [host],
        customQuestions: [],
        kickedIds: [],
        chat: [],
        questions: [],
        recentQuestionIds: [],
        votes: {},
        roundEndsAt: null,
        roundResult: null,
        game: null,
        version: 1,
        updatedAt: Date.now(),
      };
      const inserted = await this.store.insert(room);
      if (inserted) {
        this.onChange(code, room);
        return { room, player: host };
      }
    }
    throw new GameError('CODE_GENERATION_FAILED', 'Could not allocate a room code. Try again.', 500);
  }

  async joinRoom(rawCode, rawName) {
    const name = this._validateNameOrThrow(rawName);
    const player = this._createPlayer(name);
    const room = await this._mutateRoom(rawCode, (r) => {
      if (r.phase !== 'lobby') {
        throw new GameError(
          'GAME_IN_PROGRESS',
          `Room "${r.code}" is already in a game. Wait for the host to return to the lobby.`,
          409,
        );
      }
      if (r.players.length === 0 || !r.players.some((p) => p.id === r.hostId)) {
        r.hostId = player.id;
      }
      r.emptySince = null;
      r.players.push(player);
      this._touch(r);
    });
    return { room, player };
  }

  async reconnectPlayer(rawCode, playerId, playerToken) {
    let reconnectedPlayer = null;
    const room = await this._mutateRoom(rawCode, (r) => {
      const player = this._getPlayerOrThrow(r, playerId, playerToken);
      reconnectedPlayer = player;
      if (!player.connected) {
        player.connected = true;
        this._touch(r);
        return 'SAVED';
      }
      if (r.roundEndsAt && Date.now() >= r.roundEndsAt) {
        return 'SAVED';
      }
      return 'NOOP';
    });
    return { room, player: reconnectedPlayer };
  }

  async setPlayerConnected(rawCode, playerId, playerToken, connected) {
    const code = normalizeRoomCode(rawCode);
    if (!code) return null;
    try {
      return await this._mutateRoom(code, (r) => {
        const player = r.players.find((p) => p.id === playerId && p.token === playerToken);
        if (!player || player.connected === connected) return 'NOOP';
        player.connected = connected;
        this._touch(r);
      });
    } catch {
      return null;
    }
  }

  async selectGame(rawCode, playerId, playerToken, gameType, gameOptions = {}) {
    return this._mutateRoom(rawCode, (r) => {
      this._getPlayerOrThrow(r, playerId, playerToken);
      if (r.hostId !== playerId) {
        throw new GameError('HOST_ONLY', 'Only the host can change the game.', 403);
      }
      if (r.phase !== 'lobby') {
        throw new GameError('WRONG_PHASE', 'Game selection can only be changed in the lobby.', 409);
      }
      if (gameType !== undefined && gameType !== null) {
        if (!GAME_CATALOG[gameType]) {
          throw new GameError('INVALID_GAME', 'Selected game is not supported.', 400);
        }
        r.gameType = gameType;
      }
      if (gameOptions && typeof gameOptions.movieVibe === 'string') {
        if (MOVIE_VIBES.some((v) => v.id === gameOptions.movieVibe)) {
          r.gameOptions.movieVibe = gameOptions.movieVibe;
        }
      }
      if (gameOptions && gameOptions.rounds !== undefined) {
        const numRounds = Number(gameOptions.rounds);
        if (ROUND_OPTIONS.includes(numRounds)) {
          r.gameOptions.rounds = numRounds;
        }
      }
      if (gameOptions && typeof gameOptions.preserveRoom === 'boolean') {
        r.preserveRoom = gameOptions.preserveRoom;
      }
      if (gameOptions && typeof gameOptions.allowCustomQuestions === 'boolean') {
        r.gameOptions.allowCustomQuestions = gameOptions.allowCustomQuestions;
      }
      if (gameOptions && typeof gameOptions.questionSource === 'string') {
        if (QUESTION_SOURCES.some((s) => s.id === gameOptions.questionSource)) {
          r.gameOptions.questionSource = gameOptions.questionSource;
        }
      }
      this._touch(r);
    });
  }

  async submitCustomQuestion(rawCode, playerId, playerToken, gameType, payload) {
    const code = this._getRoomCodeOrThrow(rawCode);
    const currentRoom = await this.store.get(code);
    if (!currentRoom) {
      throw new GameError(
        'ROOM_NOT_FOUND',
        `Room "${code}" was not found. Check the code or create a new room.`,
        404,
      );
    }
    this._getPlayerOrThrow(currentRoom, playerId, playerToken);
    if (currentRoom.phase !== 'lobby') {
      throw new GameError('WRONG_PHASE', 'Custom questions can only be added in the lobby.', 409);
    }
    if (!currentRoom.gameOptions?.allowCustomQuestions && currentRoom.hostId !== playerId) {
      throw new GameError(
        'CUSTOM_QUESTIONS_DISABLED',
        'The host has not enabled player-submitted questions yet.',
        403,
      );
    }

    const targetGame = gameType || currentRoom.gameType;
    const { data, preview } = validateAndFormatCustomQuestion(targetGame, payload);
    const savedDoc = await this.questionStore.create({
      gameType: targetGame,
      data,
      roomCode: currentRoom.code,
    });

    return this._mutateRoom(code, (r) => {
      this._getPlayerOrThrow(r, playerId, playerToken);
      if (!Array.isArray(r.customQuestions)) r.customQuestions = [];
      r.customQuestions.push({
        id: savedDoc.id,
        gameType: targetGame,
        data: savedDoc.data,
        preview,
        createdAt: savedDoc.createdAt,
      });
      this._touch(r);
    });
  }

  async sendChat(rawCode, playerId, playerToken, rawText) {
    const text = typeof rawText === 'string' ? rawText.trim().slice(0, 180) : '';
    if (!text) {
      throw new GameError('EMPTY_MESSAGE', 'Type a message before sending.', 400);
    }
    return this._mutateRoom(rawCode, (r) => {
      const player = this._getPlayerOrThrow(r, playerId, playerToken);
      if (
        r.gameType === 'mafia' &&
        r.game &&
        !r.game.aliveIds.includes(player.id) &&
        r.phase !== 'lobby' &&
        r.phase !== 'finished'
      ) {
        throw new GameError('ELIMINATED_MUTED', 'Eliminated players cannot send chat during Mafia.', 403);
      }
      if (r.gameType === 'mafia' && r.phase === 'night') {
        throw new GameError('NIGHT_SILENCE', 'No public chat during Night — wait for dawn!', 409);
      }
      this._pushChat(r, player, text, false);
      this._touch(r);
    });
  }

  async toggleReady(rawCode, playerId, playerToken, explicitReady) {
    return this._mutateRoom(rawCode, (r) => {
      const player = this._getPlayerOrThrow(r, playerId, playerToken);
      if (r.phase !== 'lobby') {
        throw new GameError('WRONG_PHASE', 'Ready status can only be changed in the lobby.', 409);
      }
      player.ready = typeof explicitReady === 'boolean' ? explicitReady : !player.ready;
      player.connected = true;
      this._touch(r);
    });
  }

  _canStart(room) {
    if (room.phase !== 'lobby') {
      return { ok: false, reason: 'Game already started' };
    }
    const meta = GAME_CATALOG[room.gameType] || GAME_CATALOG.majority;
    if (room.players.length < meta.minPlayers) {
      return { ok: false, reason: `Need at least ${meta.minPlayers} players for ${meta.name}` };
    }
    const unready = room.players.filter((p) => !p.ready);
    if (unready.length > 0) {
      const label =
        unready.length === 1
          ? `Waiting for ${unready[0].name} to ready up`
          : `Waiting for ${unready.length} players to ready up`;
      return { ok: false, reason: label };
    }
    if (
      meta.supportsCustomQuestions &&
      room.gameOptions?.questionSource === 'room_only' &&
      !(room.customQuestions || []).some((q) => q.gameType === room.gameType)
    ) {
      return { ok: false, reason: 'Add at least 1 custom question for this room first' };
    }
    return { ok: true, reason: 'Everyone is ready' };
  }

  _selectItemsForGame(room, gameType, roundCount, builtInPool, recentSet, savedCustomItems = []) {
    const source = room.gameOptions?.questionSource || 'mixed';
    const roomItems = (room.customQuestions || [])
      .filter((q) => q.gameType === gameType)
      .map((q) => toEngineItem(gameType, q.id, q.data));
    const roomIds = new Set(roomItems.map((q) => q.id));
    const savedItems = savedCustomItems
      .filter((q) => q.gameType === gameType && !roomIds.has(q.id))
      .map((q) => toEngineItem(gameType, q.id, q.data));

    if (source === 'builtin') {
      return pickFromPool(builtInPool, roundCount, recentSet);
    }
    if (source === 'room_only') {
      if (roomItems.length === 0) {
        throw new GameError(
          'NO_CUSTOM_QUESTIONS',
          'Add at least 1 custom question in this room (or switch Question Source).',
          409,
        );
      }
      return pickFromPool(roomItems, Math.min(roundCount, roomItems.length), recentSet);
    }
    if (source === 'custom') {
      const customPool = [...roomItems, ...savedItems];
      if (customPool.length === 0) {
        throw new GameError(
          'NO_CUSTOM_QUESTIONS',
          'No custom questions found yet. Add questions in the lobby or switch Question Source to Mixed.',
          409,
        );
      }
      const pickedRoom = pickFromPool(roomItems, roundCount, recentSet);
      if (pickedRoom.length >= roundCount) return pickedRoom;
      const used = new Set(pickedRoom.map((x) => x.id));
      const fillSaved = pickFromPool(
        savedItems.filter((x) => !used.has(x.id)),
        roundCount - pickedRoom.length,
        recentSet,
      );
      return [...pickedRoom, ...fillSaved];
    }

    // 'mixed' (default): prioritize room custom, then saved custom, then built-in
    const pickedRoom = pickFromPool(roomItems, roundCount, recentSet);
    if (pickedRoom.length >= roundCount) return pickedRoom;
    const pickedSaved = pickFromPool(savedItems, roundCount - pickedRoom.length, recentSet);
    const customPicked = [...pickedRoom, ...pickedSaved];
    if (customPicked.length >= roundCount) return customPicked;
    const fillBuiltIn = pickFromPool(builtInPool, roundCount - customPicked.length, recentSet);
    return shuffleList([...customPicked, ...fillBuiltIn]);
  }

  async startGame(rawCode, playerId, playerToken) {
    const code = this._getRoomCodeOrThrow(rawCode);
    const snapshot = await this.store.get(code);
    if (!snapshot) {
      throw new GameError(
        'ROOM_NOT_FOUND',
        `Room "${code}" was not found. Check the code or create a new room.`,
        404,
      );
    }
    const source = snapshot.gameOptions?.questionSource || 'mixed';
    const meta = GAME_CATALOG[snapshot.gameType];
    const savedCustom =
      meta?.supportsCustomQuestions && (source === 'custom' || source === 'mixed')
        ? await this.questionStore.list({ gameType: snapshot.gameType, onlyEnabled: true })
        : [];

    return this._mutateRoom(rawCode, (r) => {
      this._getPlayerOrThrow(r, playerId, playerToken);
      if (r.hostId !== playerId) {
        throw new GameError('HOST_ONLY', 'Only the host can start the game.', 403);
      }
      const check = this._canStart(r);
      if (!check.ok) {
        throw new GameError('CANNOT_START', check.reason, 409);
      }

      for (const p of r.players) p.score = 0;
      r.chat = [];
      r.votes = {};
      r.roundResult = null;
      r.stoppedEarly = false;
      const recentSet = new Set(r.recentQuestionIds || []);
      const roundCount = ROUND_OPTIONS.includes(Number(r.gameOptions?.rounds))
        ? Number(r.gameOptions.rounds)
        : TOTAL_ROUNDS;

      if (r.gameType === 'majority') {
        const builtInPool = pickQuestions(36, new Set());
        const chosen = this._selectItemsForGame(r, 'majority', roundCount, builtInPool, recentSet, savedCustom);
        for (const q of chosen) recentSet.add(q.id);
        if (recentSet.size >= 24) {
          recentSet.clear();
          for (const q of chosen) recentSet.add(q.id);
        }
        r.recentQuestionIds = [...recentSet];
        r.totalRounds = chosen.length;
        r.questions = chosen;
        r.game = null;
        this._applyStartMajorityRound(r, 1);
        return;
      }

      if (r.gameType === 'oddword') {
        const pairs = this._selectItemsForGame(r, 'oddword', roundCount, WORD_PAIRS, recentSet, savedCustom);
        for (const p of pairs) recentSet.add(p.id);
        r.recentQuestionIds = [...recentSet];
        r.totalRounds = pairs.length;
        r.game = { pairs };
        this._applyStartOddWordRound(r, 1);
        return;
      }

      if (r.gameType === 'mafia') {
        this._applyStartMafiaGame(r);
        return;
      }

      if (r.gameType === 'movie') {
        const vibe = r.gameOptions.movieVibe || 'all';
        const matching = vibe === 'all' ? MOVIES : MOVIES.filter((m) => m.vibe === vibe);
        const picked = pickFromPool(matching, roundCount, recentSet);
        for (const m of picked) recentSet.add(m.id);
        r.recentQuestionIds = [...recentSet];
        r.totalRounds = picked.length;
        r.game = { vibe, movies: picked, guesses: {} };
        this._applyStartMovieRound(r, 1);
        return;
      }

      if (r.gameType === 'mostlikely') {
        const promptObjects = MOST_LIKELY_PROMPTS.map((text, idx) => ({ id: `ml-${idx}`, text }));
        const picked = this._selectItemsForGame(r, 'mostlikely', roundCount, promptObjects, recentSet, savedCustom);
        for (const p of picked) recentSet.add(p.id);
        r.recentQuestionIds = [...recentSet];
        r.totalRounds = picked.length;
        r.game = { prompts: picked };
        this._applyStartMostLikelyRound(r, 1);
        return;
      }

      if (r.gameType === 'wavelength') {
        const picked = this._selectItemsForGame(r, 'wavelength', roundCount, SPECTRUMS, recentSet, savedCustom);
        for (const s of picked) recentSet.add(s.id);
        r.recentQuestionIds = [...recentSet];
        r.totalRounds = picked.length;
        r.game = {
          spectrums: picked,
          psychicOrder: shuffleList(r.players.map((p) => p.id)),
        };
        this._applyStartWavelengthRound(r, 1);
        return;
      }

      if (r.gameType === 'bluff') {
        const picked = this._selectItemsForGame(r, 'bluff', roundCount, BLUFF_PROMPTS, recentSet, savedCustom);
        for (const b of picked) recentSet.add(b.id);
        r.recentQuestionIds = [...recentSet];
        r.totalRounds = picked.length;
        r.game = { prompts: picked };
        this._applyStartBluffRound(r, 1);
        return;
      }

      if (r.gameType === 'mindmeld') {
        const picked = this._selectItemsForGame(r, 'mindmeld', roundCount, MIND_MELD_PROMPTS, recentSet, savedCustom);
        for (const m of picked) recentSet.add(m.id);
        r.recentQuestionIds = [...recentSet];
        r.totalRounds = picked.length;
        r.game = { prompts: picked };
        this._applyStartMindMeldRound(r, 1);
        return;
      }

      if (r.gameType === 'factfiction') {
        const picked = this._selectItemsForGame(r, 'factfiction', roundCount, TRIVIA_TF, recentSet, savedCustom);
        for (const t of picked) recentSet.add(t.id);
        r.recentQuestionIds = [...recentSet];
        r.totalRounds = picked.length;
        r.game = { items: picked, guesses: {} };
        this._applyStartFactFictionRound(r, 1);
        return;
      }

      throw new GameError('INVALID_GAME', 'Unknown game type.', 400);
    });
  }

  /* ---------------- MAJORITY MATCH ---------------- */

  _applyStartMajorityRound(room, roundNumber) {
    room.phase = 'voting';
    room.round = roundNumber;
    room.votes = {};
    room.roundResult = null;
    room.roundEndsAt = Date.now() + this.roundDurationMs;
    this._touch(room);
  }

  _applyRevealMajorityRound(room) {
    if (room.gameType !== 'majority' || room.phase !== 'voting') return;
    const question = room.questions[room.round - 1];
    let countA = 0;
    let countB = 0;
    for (const choice of Object.values(room.votes)) {
      if (choice === 'A') countA += 1;
      else if (choice === 'B') countB += 1;
    }

    let majority = 'tie';
    if (countA > countB) majority = 'A';
    else if (countB > countA) majority = 'B';

    const winners = [];
    const breakdown = room.players.map((p) => {
      const choice = room.votes[p.id] ?? null;
      const awarded = majority !== 'tie' && choice === majority ? 1 : 0;
      if (awarded > 0) {
        p.score += awarded;
        winners.push(p.id);
      }
      return { playerId: p.id, name: p.name, choice, awarded };
    });

    room.phase = 'reveal';
    room.roundEndsAt = null;
    room.roundResult = {
      round: room.round,
      question,
      counts: { A: countA, B: countB },
      majority,
      winners,
      breakdown,
    };
    this._touch(room);
  }

  /* ---------------- ODD WORD OUT ---------------- */

  _applyStartOddWordRound(room, roundNumber) {
    const pair = room.game.pairs[roundNumber - 1];
    const oddIdx = crypto.randomInt(0, room.players.length);
    const oddPlayer = room.players[oddIdx];
    const flip = crypto.randomInt(0, 2) === 1;
    const normalWord = flip ? pair.odd : pair.normal;
    const oddWord = flip ? pair.normal : pair.odd;

    room.phase = 'discuss';
    room.round = roundNumber;
    room.votes = {};
    room.roundEndsAt = null;
    room.roundResult = null;
    room.game.current = {
      pairId: pair.id,
      hint: pair.hint,
      normalWord,
      oddWord,
      oddPlayerId: oddPlayer.id,
    };
    this._pushChat(room, null, `Round ${roundNumber}: Secret words dealt! Share clues in chat, then vote.`, true);
    this._touch(room);
  }

  _applyOpenOddWordVote(room) {
    room.phase = 'voting';
    room.votes = {};
    room.roundEndsAt = Date.now() + this.roundDurationMs;
    this._touch(room);
  }

  _applyRevealOddWordRound(room) {
    if (room.gameType !== 'oddword' || room.phase !== 'voting') return;
    const cur = room.game.current;
    const counts = {};
    for (const p of room.players) counts[p.id] = 0;
    for (const targetId of Object.values(room.votes)) {
      if (counts[targetId] !== undefined) counts[targetId] += 1;
    }

    let topVotes = 0;
    let topTargets = [];
    for (const [pid, cnt] of Object.entries(counts)) {
      if (cnt > topVotes) {
        topVotes = cnt;
        topTargets = [pid];
      } else if (cnt === topVotes && cnt > 0) {
        topTargets.push(pid);
      }
    }

    const accusedId = topTargets.length === 1 ? topTargets[0] : null;
    const caught = accusedId === cur.oddPlayerId;

    const breakdown = room.players.map((p) => {
      const votedFor = room.votes[p.id] ?? null;
      let awarded = 0;
      if (caught && p.id !== cur.oddPlayerId && votedFor === cur.oddPlayerId) {
        awarded = 2;
      } else if (!caught && p.id === cur.oddPlayerId) {
        awarded = 3;
      }
      p.score += awarded;
      return {
        playerId: p.id,
        name: p.name,
        votedFor,
        votedForName: room.players.find((t) => t.id === votedFor)?.name || null,
        isOdd: p.id === cur.oddPlayerId,
        votesReceived: counts[p.id] || 0,
        awarded,
      };
    });

    const oddPlayer = room.players.find((p) => p.id === cur.oddPlayerId);
    const accusedPlayer = room.players.find((p) => p.id === accusedId);

    room.phase = 'reveal';
    room.roundEndsAt = null;
    room.roundResult = {
      round: room.round,
      hint: cur.hint,
      normalWord: cur.normalWord,
      oddWord: cur.oddWord,
      oddPlayerId: cur.oddPlayerId,
      oddPlayerName: oddPlayer?.name || 'Unknown',
      accusedPlayerId: accusedId,
      accusedPlayerName: accusedPlayer?.name || null,
      caught,
      breakdown,
    };
    this._touch(room);
  }

  /* ---------------- MAFIA ---------------- */

  _applyStartMafiaGame(room) {
    const shuffled = shuffleList(room.players);
    const mafiaCount = shuffled.length >= 6 ? 2 : 1;
    const hasDetective = shuffled.length >= 4;

    const roles = {};
    const mafiaIds = [];
    let detectiveId = null;

    shuffled.forEach((p, idx) => {
      if (idx < mafiaCount) {
        roles[p.id] = 'mafia';
        mafiaIds.push(p.id);
      } else if (hasDetective && idx === mafiaCount) {
        roles[p.id] = 'detective';
        detectiveId = p.id;
      } else {
        roles[p.id] = 'villager';
      }
    });

    room.totalRounds = 0;
    room.round = 1;
    room.phase = 'role_reveal';
    room.roundEndsAt = null;
    room.game = {
      roles,
      mafiaIds,
      detectiveId,
      aliveIds: room.players.map((p) => p.id),
      nightKillVotes: {},
      detectiveChecks: [],
      detectiveActedRound: 0,
      lastNightEvent: null,
      lastDayEvent: null,
      winningTeam: null,
    };

    this._pushChat(room, null, 'Mafia started! Check your secret role card.', true);
    this._touch(room);
  }

  _applyStartMafiaNight(room) {
    room.phase = 'night';
    room.game.nightKillVotes = {};
    room.game.lastNightEvent = null;
    room.roundEndsAt = Date.now() + this.roundDurationMs;
    this._touch(room);
  }

  _isMafiaNightComplete(room) {
    const g = room.game;
    const aliveMafia = g.mafiaIds.filter((id) => g.aliveIds.includes(id));
    const mafiaReady = aliveMafia.every((id) => Boolean(g.nightKillVotes[id]));
    const detectiveAlive = g.detectiveId && g.aliveIds.includes(g.detectiveId);
    const detectiveReady = !detectiveAlive || g.detectiveActedRound === room.round;
    return mafiaReady && detectiveReady;
  }

  _applyResolveMafiaNight(room) {
    if (room.gameType !== 'mafia' || room.phase !== 'night') return;
    const g = room.game;
    const aliveNonMafia = room.players.filter(
      (p) => g.aliveIds.includes(p.id) && !g.mafiaIds.includes(p.id),
    );
    const chosenTargets = Object.values(g.nightKillVotes).filter(
      (tid) => g.aliveIds.includes(tid) && !g.mafiaIds.includes(tid),
    );

    let victim = null;
    if (chosenTargets.length > 0) {
      victim = room.players.find((p) => p.id === chosenTargets[0]) || null;
    } else if (aliveNonMafia.length > 0) {
      victim = aliveNonMafia[crypto.randomInt(0, aliveNonMafia.length)];
    }

    if (victim) {
      g.aliveIds = g.aliveIds.filter((id) => id !== victim.id);
      g.lastNightEvent = {
        victimId: victim.id,
        victimName: victim.name,
        victimRole: g.roles[victim.id],
      };
      this._pushChat(
        room,
        null,
        `Dawn breaks: ${victim.name} (${g.roles[victim.id]}) was eliminated in the night!`,
        true,
      );
    } else {
      g.lastNightEvent = { victimId: null, victimName: null, victimRole: null };
      this._pushChat(room, null, 'Dawn breaks: everyone survived the night.', true);
    }

    const winner = this._checkMafiaWinner(room);
    if (winner) {
      this._applyFinishMafia(room, winner);
      return;
    }

    room.phase = 'day_discuss';
    room.roundEndsAt = null;
    this._touch(room);
  }

  _applyOpenMafiaDayVote(room) {
    room.phase = 'day_vote';
    room.votes = {};
    room.roundEndsAt = Date.now() + this.roundDurationMs;
    this._touch(room);
  }

  _applyResolveMafiaDayVote(room) {
    if (room.gameType !== 'mafia' || room.phase !== 'day_vote') return;
    const g = room.game;
    const tally = {};
    for (const pid of g.aliveIds) tally[pid] = 0;
    let skipCount = 0;

    for (const target of Object.values(room.votes)) {
      if (target === 'skip') skipCount += 1;
      else if (tally[target] !== undefined) tally[target] += 1;
    }

    let top = 0;
    let topIds = [];
    for (const [pid, cnt] of Object.entries(tally)) {
      if (cnt > top) {
        top = cnt;
        topIds = [pid];
      } else if (cnt === top && cnt > 0) {
        topIds.push(pid);
      }
    }

    let eliminated = null;
    if (topIds.length === 1 && top > skipCount) {
      const targetId = topIds[0];
      g.aliveIds = g.aliveIds.filter((id) => id !== targetId);
      eliminated = room.players.find((p) => p.id === targetId) || null;
    }

    const breakdown = room.players
      .filter((p) => room.votes[p.id] !== undefined)
      .map((p) => {
        const target = room.votes[p.id];
        return {
          voterName: p.name,
          targetId: target,
          targetName:
            target === 'skip'
              ? 'Skip Vote'
              : room.players.find((x) => x.id === target)?.name || 'Unknown',
        };
      });

    g.lastDayEvent = {
      eliminatedId: eliminated?.id || null,
      eliminatedName: eliminated?.name || null,
      eliminatedRole: eliminated ? g.roles[eliminated.id] : null,
      tied: !eliminated,
      breakdown,
    };

    if (eliminated) {
      this._pushChat(
        room,
        null,
        `Town voted out ${eliminated.name} — their role was ${g.roles[eliminated.id].toUpperCase()}!`,
        true,
      );
    } else {
      this._pushChat(room, null, 'Vote was tied or skipped — nobody was eliminated.', true);
    }

    const winner = this._checkMafiaWinner(room);
    if (winner) {
      this._applyFinishMafia(room, winner);
      return;
    }

    room.phase = 'day_result';
    room.roundEndsAt = null;
    this._touch(room);
  }

  _checkMafiaWinner(room) {
    const g = room.game;
    const aliveMafia = g.mafiaIds.filter((id) => g.aliveIds.includes(id)).length;
    const aliveTown = g.aliveIds.filter((id) => !g.mafiaIds.includes(id)).length;
    if (aliveMafia === 0) return 'town';
    if (aliveMafia >= aliveTown) return 'mafia';
    return null;
  }

  _applyFinishMafia(room, winner) {
    room.game.winningTeam = winner;
    for (const p of room.players) {
      const isMafia = room.game.mafiaIds.includes(p.id);
      if ((winner === 'mafia' && isMafia) || (winner === 'town' && !isMafia)) {
        p.score += 1;
      }
    }
    room.phase = 'finished';
    room.roundEndsAt = null;
    this._touch(room);
  }

  /* ---------------- MOVIE MATCH ---------------- */

  _applyStartMovieRound(room, roundNumber) {
    const target = room.game.movies[roundNumber - 1];
    const distractors = shuffleList(MOVIES.filter((m) => m.id !== target.id)).slice(0, 3);
    const options = shuffleList([target, ...distractors]).map((m) => ({
      id: m.id,
      title: m.title,
      era: m.era,
    }));

    room.phase = 'voting';
    room.round = roundNumber;
    room.votes = {};
    room.roundResult = null;
    room.game.guesses = {};
    room.game.currentOptions = options;
    room.roundEndsAt = Date.now() + this.roundDurationMs;
    this._touch(room);
  }

  _applyRevealMovieRound(room) {
    if (room.gameType !== 'movie' || room.phase !== 'voting') return;
    const target = room.game.movies[room.round - 1];
    const correctVoters = Object.entries(room.game.guesses)
      .filter(([, g]) => g.movieId === target.id)
      .sort((a, b) => a[1].at - b[1].at);
    const fastestId = correctVoters[0]?.[0] || null;

    const breakdown = room.players.map((p) => {
      const guess = room.game.guesses[p.id];
      const guessedTitle = guess
        ? MOVIES.find((m) => m.id === guess.movieId)?.title || 'Unknown'
        : null;
      let awarded = 0;
      if (guess?.movieId === target.id) {
        awarded = p.id === fastestId ? 2 : 1;
        p.score += awarded;
      }
      return {
        playerId: p.id,
        name: p.name,
        movieId: guess?.movieId || null,
        guessedTitle,
        correct: guess?.movieId === target.id,
        fastest: p.id === fastestId,
        awarded,
      };
    });

    room.phase = 'reveal';
    room.roundEndsAt = null;
    room.roundResult = {
      round: room.round,
      movie: target,
      fastestId,
      fastestName: room.players.find((p) => p.id === fastestId)?.name || null,
      breakdown,
    };
    this._touch(room);
  }

  /* ---------------- MOST LIKELY TO ---------------- */

  _applyStartMostLikelyRound(room, roundNumber) {
    room.phase = 'voting';
    room.round = roundNumber;
    room.votes = {};
    room.roundResult = null;
    room.roundEndsAt = Date.now() + this.roundDurationMs;
    this._touch(room);
  }

  _applyRevealMostLikelyRound(room) {
    if (room.gameType !== 'mostlikely' || room.phase !== 'voting') return;
    const prompt = room.game.prompts[room.round - 1].text;
    const counts = {};
    for (const p of room.players) counts[p.id] = 0;
    for (const targetId of Object.values(room.votes)) {
      if (counts[targetId] !== undefined) counts[targetId] += 1;
    }

    let maxVotes = 0;
    let majorityTargets = [];
    for (const [pid, cnt] of Object.entries(counts)) {
      if (cnt > maxVotes) {
        maxVotes = cnt;
        majorityTargets = [pid];
      } else if (cnt === maxVotes && cnt > 0) {
        majorityTargets.push(pid);
      }
    }
    const clearMajorityId = majorityTargets.length === 1 ? majorityTargets[0] : null;

    const breakdown = room.players.map((p) => {
      const targetId = room.votes[p.id] ?? null;
      const awarded = clearMajorityId && targetId === clearMajorityId ? 1 : 0;
      p.score += awarded;
      return {
        playerId: p.id,
        name: p.name,
        targetId,
        targetName: room.players.find((x) => x.id === targetId)?.name || null,
        votesReceived: counts[p.id] || 0,
        awarded,
      };
    });

    const winnerPlayer = room.players.find((p) => p.id === clearMajorityId);
    room.phase = 'reveal';
    room.roundEndsAt = null;
    room.roundResult = {
      round: room.round,
      prompt,
      winnerId: clearMajorityId,
      winnerName: winnerPlayer?.name || null,
      tie: !clearMajorityId,
      counts,
      breakdown,
    };
    this._touch(room);
  }

  /* ---------------- WAVELENGTH DIAL ---------------- */

  _applyStartWavelengthRound(room, roundNumber) {
    const order = room.game.psychicOrder;
    const psychicId = order[(roundNumber - 1) % order.length];
    const spectrum = room.game.spectrums[roundNumber - 1];
    const target = crypto.randomInt(5, 96);

    room.phase = 'clue';
    room.round = roundNumber;
    room.votes = {};
    room.roundEndsAt = null;
    room.roundResult = null;
    room.game.current = { psychicId, spectrum, target, clue: '' };
    this._touch(room);
  }

  _applyRevealWavelengthRound(room) {
    if (room.gameType !== 'wavelength' || room.phase !== 'voting') return;
    const cur = room.game.current;
    let psychicBonus = 0;

    const breakdown = room.players.map((p) => {
      if (p.id === cur.psychicId) {
        return { playerId: p.id, name: p.name, isPsychic: true, guess: null, diff: null, awarded: 0 };
      }
      const guess = typeof room.votes[p.id] === 'number' ? room.votes[p.id] : null;
      const diff = guess === null ? null : Math.abs(guess - cur.target);
      let awarded = 0;
      if (diff !== null) {
        if (diff <= 10) awarded = 2;
        else if (diff <= 20) awarded = 1;
        if (diff <= 15) psychicBonus = 1;
      }
      p.score += awarded;
      return { playerId: p.id, name: p.name, isPsychic: false, guess, diff, awarded };
    });

    const psychicEntry = breakdown.find((b) => b.isPsychic);
    const psychicPlayer = room.players.find((p) => p.id === cur.psychicId);
    if (psychicEntry && psychicPlayer) {
      psychicEntry.awarded = psychicBonus;
      psychicPlayer.score += psychicBonus;
    }

    room.phase = 'reveal';
    room.roundEndsAt = null;
    room.roundResult = {
      round: room.round,
      spectrum: cur.spectrum,
      clue: cur.clue,
      target: cur.target,
      psychicId: cur.psychicId,
      psychicName: psychicPlayer?.name || 'Psychic',
      breakdown,
    };
    this._touch(room);
  }

  /* ---------------- BLUFF CHECK ---------------- */

  _applyStartBluffRound(room, roundNumber) {
    const item = room.game.prompts[roundNumber - 1];
    room.phase = 'bluffing';
    room.round = roundNumber;
    room.votes = {};
    room.roundResult = null;
    room.game.current = {
      id: item.id,
      category: item.category,
      prompt: item.prompt,
      answer: item.answer,
      bluffs: {}, // playerId -> text
      options: [], // [{ id, text, authorId, isTruth }]
    };
    room.roundEndsAt = Date.now() + this.roundDurationMs;
    this._touch(room);
  }

  _applyStartBluffVoting(room) {
    if (room.gameType !== 'bluff' || room.phase !== 'bluffing') return;
    const cur = room.game.current;
    const entries = Object.entries(cur.bluffs);
    if (entries.length === 0) {
      room.phase = 'reveal';
      room.roundEndsAt = null;
      room.roundResult = {
        round: room.round,
        category: cur.category,
        prompt: cur.prompt,
        answer: cur.answer,
        options: [{ id: 'truth', text: cur.answer, isTruth: true, authorName: 'Truth', voters: [] }],
        breakdown: room.players.map((p) => ({
          playerId: p.id,
          name: p.name,
          pickedTruth: false,
          fooledCount: 0,
          awarded: 0,
        })),
      };
      this._touch(room);
      return;
    }

    const rawOptions = [
      { id: 'truth', text: cur.answer, authorId: null, isTruth: true },
      ...entries.map(([pid, text]) => ({
        id: `bluff-${pid}`,
        text,
        authorId: pid,
        isTruth: false,
      })),
    ];
    cur.options = shuffleList(rawOptions);
    room.phase = 'voting';
    room.votes = {};
    room.roundEndsAt = Date.now() + this.roundDurationMs;
    this._touch(room);
  }

  _applyRevealBluffRound(room) {
    if (room.gameType !== 'bluff' || room.phase !== 'voting') return;
    const cur = room.game.current;
    const fooledByAuthor = {};
    for (const p of room.players) fooledByAuthor[p.id] = 0;

    const optionVoters = {};
    for (const opt of cur.options) optionVoters[opt.id] = [];

    for (const [voterId, optionId] of Object.entries(room.votes)) {
      const voter = room.players.find((p) => p.id === voterId);
      if (optionVoters[optionId]) optionVoters[optionId].push(voter?.name || 'Player');
      const opt = cur.options.find((o) => o.id === optionId);
      if (opt && !opt.isTruth && opt.authorId && opt.authorId !== voterId) {
        fooledByAuthor[opt.authorId] = (fooledByAuthor[opt.authorId] || 0) + 1;
      }
    }

    const breakdown = room.players.map((p) => {
      const pickedTruth = room.votes[p.id] === 'truth';
      const fooledCount = fooledByAuthor[p.id] || 0;
      const awarded = (pickedTruth ? 2 : 0) + fooledCount;
      p.score += awarded;
      return {
        playerId: p.id,
        name: p.name,
        bluffText: cur.bluffs[p.id] || null,
        pickedTruth,
        fooledCount,
        awarded,
      };
    });

    room.phase = 'reveal';
    room.roundEndsAt = null;
    room.roundResult = {
      round: room.round,
      category: cur.category,
      prompt: cur.prompt,
      answer: cur.answer,
      options: cur.options.map((o) => ({
        id: o.id,
        text: o.text,
        isTruth: o.isTruth,
        authorName: o.isTruth ? 'Truth' : room.players.find((p) => p.id === o.authorId)?.name || 'Player',
        voters: optionVoters[o.id] || [],
      })),
      breakdown,
    };
    this._touch(room);
  }

  /* ---------------- MIND MELD ---------------- */

  _applyStartMindMeldRound(room, roundNumber) {
    const item = room.game.prompts[roundNumber - 1];
    room.phase = 'voting';
    room.round = roundNumber;
    room.votes = {};
    room.roundResult = null;
    room.game.current = { id: item.id, prompt: item.prompt, answers: {} };
    room.roundEndsAt = Date.now() + this.roundDurationMs;
    this._touch(room);
  }

  _normalizeAnswer(raw) {
    return String(raw || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, '')
      .replace(/\s+/g, ' ');
  }

  _applyRevealMindMeldRound(room) {
    if (room.gameType !== 'mindmeld' || room.phase !== 'voting') return;
    const cur = room.game.current;
    const groupsMap = new Map();

    for (const p of room.players) {
      const raw = cur.answers[p.id];
      if (!raw) continue;
      const norm = this._normalizeAnswer(raw);
      if (!norm) continue;
      if (!groupsMap.has(norm)) groupsMap.set(norm, { display: raw, playerIds: [] });
      groupsMap.get(norm).playerIds.push(p.id);
    }

    const matchedIds = new Set();
    const groups = [];
    for (const grp of groupsMap.values()) {
      const matched = grp.playerIds.length >= 2;
      if (matched) {
        for (const pid of grp.playerIds) matchedIds.add(pid);
      }
      groups.push({
        answer: grp.display,
        matched,
        players: grp.playerIds.map((pid) => room.players.find((p) => p.id === pid)?.name || 'Player'),
      });
    }
    groups.sort((a, b) => b.players.length - a.players.length);

    const breakdown = room.players.map((p) => {
      const awarded = matchedIds.has(p.id) ? 2 : 0;
      p.score += awarded;
      return {
        playerId: p.id,
        name: p.name,
        answer: cur.answers[p.id] || null,
        awarded,
      };
    });

    room.phase = 'reveal';
    room.roundEndsAt = null;
    room.roundResult = {
      round: room.round,
      prompt: cur.prompt,
      anyMatch: matchedIds.size > 0,
      groups,
      breakdown,
    };
    this._touch(room);
  }

  /* ---------------- FACT OR FICTION ---------------- */

  _applyStartFactFictionRound(room, roundNumber) {
    room.phase = 'voting';
    room.round = roundNumber;
    room.votes = {};
    room.roundResult = null;
    room.game.guesses = {};
    room.roundEndsAt = Date.now() + this.roundDurationMs;
    this._touch(room);
  }

  _applyRevealFactFictionRound(room) {
    if (room.gameType !== 'factfiction' || room.phase !== 'voting') return;
    const item = room.game.items[room.round - 1];
    const correctVoters = Object.entries(room.game.guesses)
      .filter(([, g]) => g.choice === item.answer)
      .sort((a, b) => a[1].at - b[1].at);
    const fastestId = correctVoters[0]?.[0] || null;

    const breakdown = room.players.map((p) => {
      const guess = room.game.guesses[p.id];
      const correct = Boolean(guess && guess.choice === item.answer);
      const awarded = correct ? (p.id === fastestId ? 2 : 1) : 0;
      p.score += awarded;
      return {
        playerId: p.id,
        name: p.name,
        choice: guess ? guess.choice : null,
        correct,
        fastest: p.id === fastestId,
        awarded,
      };
    });

    room.phase = 'reveal';
    room.roundEndsAt = null;
    room.roundResult = {
      round: room.round,
      statement: item.statement,
      answer: item.answer,
      note: item.note,
      fastestName: room.players.find((p) => p.id === fastestId)?.name || null,
      breakdown,
    };
    this._touch(room);
  }

  /* ---------------- UNIFIED INPUTS & TRANSITIONS ---------------- */

  async submitVote(rawCode, playerId, playerToken, choice) {
    return this.performAction(rawCode, playerId, playerToken, { type: 'vote', choice });
  }

  async performAction(rawCode, playerId, playerToken, payload = {}) {
    return this._mutateRoom(rawCode, (r) => {
      const player = this._getPlayerOrThrow(r, playerId, playerToken);
      player.connected = true;

      if (r.gameType === 'majority') {
        if (r.phase !== 'voting') throw new GameError('NOT_VOTING', 'Voting is closed for this round.', 409);
        const choice = payload.choice;
        if (choice !== 'A' && choice !== 'B') throw new GameError('INVALID_CHOICE', 'Vote must be A or B.', 400);
        if (r.votes[player.id] && r.votes[player.id] !== choice) {
          throw new GameError('ALREADY_VOTED', 'Your vote for this round is already locked in.', 409);
        }
        r.votes[player.id] = choice;
        if (Object.keys(r.votes).length >= r.players.length) {
          this._applyRevealMajorityRound(r);
        } else {
          this._touch(r);
        }
        return;
      }

      if (r.gameType === 'oddword') {
        if (payload.type === 'open_vote') {
          if (r.hostId !== player.id) throw new GameError('HOST_ONLY', 'Only the host can open voting.', 403);
          if (r.phase !== 'discuss') throw new GameError('WRONG_PHASE', 'Not in discussion phase.', 409);
          this._applyOpenOddWordVote(r);
          return;
        }
        if (r.phase !== 'voting') throw new GameError('NOT_VOTING', 'Voting is not open.', 409);
        const targetId = payload.targetId;
        if (!r.players.some((p) => p.id === targetId)) throw new GameError('INVALID_TARGET', 'Select a valid player.', 400);
        r.votes[player.id] = targetId;
        if (Object.keys(r.votes).length >= r.players.length) {
          this._applyRevealOddWordRound(r);
        } else {
          this._touch(r);
        }
        return;
      }

      if (r.gameType === 'mafia') {
        const g = r.game;
        if (!g.aliveIds.includes(player.id)) throw new GameError('ELIMINATED', 'Eliminated players cannot act.', 403);
        if (r.phase === 'night') {
          const targetId = payload.targetId;
          if (!g.aliveIds.includes(targetId)) throw new GameError('INVALID_TARGET', 'Choose an alive player.', 400);
          if (payload.type === 'mafia_target') {
            if (g.roles[player.id] !== 'mafia') throw new GameError('FORBIDDEN', 'Only Mafia can choose a night target.', 403);
            if (g.mafiaIds.includes(targetId)) throw new GameError('INVALID_TARGET', 'Cannot target fellow Mafia.', 400);
            g.nightKillVotes[player.id] = targetId;
          } else if (payload.type === 'detective_inspect') {
            if (g.roles[player.id] !== 'detective') throw new GameError('FORBIDDEN', 'Only the Detective can inspect.', 403);
            if (targetId === player.id) throw new GameError('INVALID_TARGET', 'Inspect another player.', 400);
            if (g.detectiveActedRound === r.round) {
              throw new GameError('ALREADY_ACTED', 'You already inspected someone this night.', 409);
            }
            const target = r.players.find((p) => p.id === targetId);
            g.detectiveActedRound = r.round;
            g.detectiveChecks.push({
              round: r.round,
              targetId,
              targetName: target?.name || 'Unknown',
              isMafia: g.mafiaIds.includes(targetId),
            });
          } else {
            throw new GameError('INVALID_ACTION', 'Invalid night action.', 400);
          }

          if (this._isMafiaNightComplete(r)) this._applyResolveMafiaNight(r);
          else this._touch(r);
          return;
        }

        if (r.phase === 'day_vote') {
          const targetId = payload.targetId;
          if (targetId !== 'skip' && !g.aliveIds.includes(targetId)) {
            throw new GameError('INVALID_TARGET', 'Vote for an alive player or Skip.', 400);
          }
          r.votes[player.id] = targetId;
          if (Object.keys(r.votes).length >= g.aliveIds.length) {
            this._applyResolveMafiaDayVote(r);
          } else {
            this._touch(r);
          }
          return;
        }
        throw new GameError('WRONG_PHASE', 'No action available in this Mafia phase.', 409);
      }

      if (r.gameType === 'movie') {
        if (r.phase !== 'voting') throw new GameError('NOT_VOTING', 'Guessing is closed for this round.', 409);
        const movieId = payload.movieId;
        const valid = r.game.currentOptions?.some((o) => o.id === movieId);
        if (!valid) throw new GameError('INVALID_CHOICE', 'Pick one of the suggested movie options.', 400);
        if (r.game.guesses[player.id]) throw new GameError('ALREADY_VOTED', 'Your guess is already locked in.', 409);
        r.game.guesses[player.id] = { movieId, at: Date.now() };
        r.votes[player.id] = movieId;
        if (Object.keys(r.game.guesses).length >= r.players.length) {
          this._applyRevealMovieRound(r);
        } else {
          this._touch(r);
        }
        return;
      }

      if (r.gameType === 'mostlikely') {
        if (r.phase !== 'voting') throw new GameError('NOT_VOTING', 'Voting is closed.', 409);
        const targetId = payload.targetId;
        if (!r.players.some((p) => p.id === targetId)) throw new GameError('INVALID_TARGET', 'Pick a valid player.', 400);
        r.votes[player.id] = targetId;
        if (Object.keys(r.votes).length >= r.players.length) {
          this._applyRevealMostLikelyRound(r);
        } else {
          this._touch(r);
        }
        return;
      }

      if (r.gameType === 'wavelength') {
        const cur = r.game.current;
        if (r.phase === 'clue') {
          if (player.id !== cur.psychicId) throw new GameError('PSYCHIC_ONLY', 'Only the Psychic can submit the clue.', 403);
          const clue = typeof payload.clue === 'string' ? payload.clue.trim().slice(0, 60) : '';
          if (!clue) throw new GameError('INVALID_CLUE', 'Enter a clue before submitting.', 400);
          cur.clue = clue;
          r.phase = 'voting';
          r.votes = {};
          r.roundEndsAt = Date.now() + this.roundDurationMs;
          this._touch(r);
          return;
        }
        if (r.phase === 'voting') {
          if (player.id === cur.psychicId) throw new GameError('PSYCHIC_CANNOT_GUESS', 'The Psychic watches while others guess!', 403);
          const val = Number(payload.value);
          if (!Number.isFinite(val) || val < 0 || val > 100) {
            throw new GameError('INVALID_DIAL', 'Dial guess must be between 0 and 100.', 400);
          }
          r.votes[player.id] = Math.round(val);
          const guesserCount = r.players.filter((p) => p.id !== cur.psychicId).length;
          if (Object.keys(r.votes).length >= guesserCount) {
            this._applyRevealWavelengthRound(r);
          } else {
            this._touch(r);
          }
          return;
        }
        throw new GameError('WRONG_PHASE', 'Action not allowed right now.', 409);
      }

      if (r.gameType === 'bluff') {
        const cur = r.game.current;
        if (r.phase === 'bluffing') {
          const text = typeof payload.text === 'string' ? payload.text.trim().slice(0, 60) : '';
          if (!text) throw new GameError('INVALID_BLUFF', 'Write a fake answer before submitting.', 400);
          if (this._normalizeAnswer(text) === this._normalizeAnswer(cur.answer)) {
            throw new GameError(
              'TOO_CLOSE_TO_TRUTH',
              'That matches the real answer — write a sneaky fake instead!',
              400,
            );
          }
          cur.bluffs[player.id] = text;
          r.votes[player.id] = 'submitted';
          if (Object.keys(cur.bluffs).length >= r.players.length) {
            this._applyStartBluffVoting(r);
          } else {
            this._touch(r);
          }
          return;
        }
        if (r.phase === 'voting') {
          const optionId = payload.optionId;
          const opt = cur.options.find((o) => o.id === optionId);
          if (!opt) throw new GameError('INVALID_CHOICE', 'Pick one of the listed answers.', 400);
          if (opt.authorId === player.id) {
            throw new GameError('OWN_BLUFF', 'You cannot vote for your own fake answer!', 400);
          }
          r.votes[player.id] = optionId;
          if (Object.keys(r.votes).length >= r.players.length) {
            this._applyRevealBluffRound(r);
          } else {
            this._touch(r);
          }
          return;
        }
        throw new GameError('WRONG_PHASE', 'Action not allowed right now.', 409);
      }

      if (r.gameType === 'mindmeld') {
        if (r.phase !== 'voting') throw new GameError('NOT_VOTING', 'Submissions are closed.', 409);
        const text = typeof payload.text === 'string' ? payload.text.trim().slice(0, 40) : '';
        if (!text) throw new GameError('INVALID_ANSWER', 'Enter a word or short answer.', 400);
        r.game.current.answers[player.id] = text;
        r.votes[player.id] = text;
        if (Object.keys(r.game.current.answers).length >= r.players.length) {
          this._applyRevealMindMeldRound(r);
        } else {
          this._touch(r);
        }
        return;
      }

      if (r.gameType === 'factfiction') {
        if (r.phase !== 'voting') throw new GameError('NOT_VOTING', 'Voting is closed.', 409);
        if (typeof payload.choice !== 'boolean') {
          throw new GameError('INVALID_CHOICE', 'Pick True or False.', 400);
        }
        if (r.game.guesses[player.id]) throw new GameError('ALREADY_VOTED', 'Your answer is locked in.', 409);
        r.game.guesses[player.id] = { choice: payload.choice, at: Date.now() };
        r.votes[player.id] = payload.choice ? 'true' : 'false';
        if (Object.keys(r.game.guesses).length >= r.players.length) {
          this._applyRevealFactFictionRound(r);
        } else {
          this._touch(r);
        }
        return;
      }

      throw new GameError('INVALID_GAME', 'Unsupported game type.', 400);
    });
  }

  async advancePhase(rawCode, playerId, playerToken) {
    return this._mutateRoom(rawCode, (r) => {
      this._getPlayerOrThrow(r, playerId, playerToken);
      if (r.hostId !== playerId) throw new GameError('HOST_ONLY', 'Only the host can advance the game.', 403);

      if (r.gameType === 'mafia') {
        if (r.phase === 'role_reveal') {
          this._applyStartMafiaNight(r);
          return;
        }
        if (r.phase === 'day_discuss') {
          this._applyOpenMafiaDayVote(r);
          return;
        }
        if (r.phase === 'day_result') {
          r.round += 1;
          this._applyStartMafiaNight(r);
          return;
        }
        throw new GameError('WRONG_PHASE', 'Cannot advance Mafia phase right now.', 409);
      }

      if (r.gameType === 'oddword' && r.phase === 'discuss') {
        this._applyOpenOddWordVote(r);
        return;
      }

      if (r.phase !== 'reveal') throw new GameError('WRONG_PHASE', 'Cannot advance right now.', 409);

      if (r.round < r.totalRounds) {
        if (r.gameType === 'majority') this._applyStartMajorityRound(r, r.round + 1);
        else if (r.gameType === 'oddword') this._applyStartOddWordRound(r, r.round + 1);
        else if (r.gameType === 'movie') this._applyStartMovieRound(r, r.round + 1);
        else if (r.gameType === 'mostlikely') this._applyStartMostLikelyRound(r, r.round + 1);
        else if (r.gameType === 'wavelength') this._applyStartWavelengthRound(r, r.round + 1);
        else if (r.gameType === 'bluff') this._applyStartBluffRound(r, r.round + 1);
        else if (r.gameType === 'mindmeld') this._applyStartMindMeldRound(r, r.round + 1);
        else if (r.gameType === 'factfiction') this._applyStartFactFictionRound(r, r.round + 1);
      } else {
        r.phase = 'finished';
        r.roundEndsAt = null;
        this._touch(r);
      }
    });
  }

  async returnToLobby(rawCode, playerId, playerToken) {
    return this._mutateRoom(rawCode, (r) => {
      this._getPlayerOrThrow(r, playerId, playerToken);
      if (r.hostId !== playerId) throw new GameError('HOST_ONLY', 'Only the host can return everyone to the lobby.', 403);
      if (r.phase === 'lobby') throw new GameError('WRONG_PHASE', 'Game is already in the lobby.', 409);

      r.phase = 'lobby';
      r.round = 0;
      r.questions = [];
      r.votes = {};
      r.roundEndsAt = null;
      r.roundResult = null;
      r.stoppedEarly = false;
      r.game = null;
      for (const p of r.players) {
        p.ready = false;
        p.score = 0;
      }
      this._touch(r);
    });
  }

  async stopGameEarly(rawCode, playerId, playerToken) {
    return this._mutateRoom(rawCode, (r) => {
      this._getPlayerOrThrow(r, playerId, playerToken);
      if (r.hostId !== playerId) {
        throw new GameError('HOST_ONLY', 'Only the host can stop the game early.', 403);
      }
      if (r.phase === 'lobby' || r.phase === 'finished') {
        throw new GameError('WRONG_PHASE', 'No active game to stop.', 409);
      }

      r.stoppedEarly = true;
      r.phase = 'finished';
      r.roundEndsAt = null;
      this._pushChat(r, null, 'The host ended the game early.', true);
      this._touch(r);
    });
  }

  async transferHost(rawCode, playerId, playerToken, targetPlayerId) {
    return this._mutateRoom(rawCode, (r) => {
      this._getPlayerOrThrow(r, playerId, playerToken);
      if (r.hostId !== playerId) {
        throw new GameError('HOST_ONLY', 'Only the host can transfer host control.', 403);
      }
      if (!targetPlayerId || targetPlayerId === r.hostId) {
        throw new GameError('ALREADY_HOST', 'Select another player to make host.', 400);
      }
      const target = r.players.find((p) => p.id === targetPlayerId);
      if (!target) {
        throw new GameError('PLAYER_NOT_FOUND', 'That player is not in the room.', 404);
      }

      r.hostId = target.id;
      this._pushChat(r, null, `${target.name} is now the host.`, true);
      this._touch(r);
    });
  }

  async leaveRoom(rawCode, playerId, playerToken) {
    return this._mutateRoom(rawCode, (r) => {
      const player = this._getPlayerOrThrow(r, playerId, playerToken);
      r.players = r.players.filter((p) => p.id !== player.id);
      delete r.votes[player.id];

      if (r.players.length === 0) {
        r.emptySince = Date.now();
        r.phase = 'lobby';
        r.round = 0;
        r.questions = [];
        r.votes = {};
        r.roundEndsAt = null;
        r.roundResult = null;
        r.stoppedEarly = false;
        r.game = null;
        this._touch(r);
        return;
      }

      if (r.hostId === player.id) r.hostId = r.players[0].id;
      if (r.gameType === 'majority' && r.phase === 'voting' && Object.keys(r.votes).length >= r.players.length) {
        this._applyRevealMajorityRound(r);
        return;
      }
      this._touch(r);
    });
  }

  async closeRoom(rawCode, playerId, playerToken) {
    return this._mutateRoom(rawCode, (r) => {
      this._getPlayerOrThrow(r, playerId, playerToken);
      if (r.hostId !== playerId) {
        throw new GameError('HOST_ONLY', 'Only the host can delete this room.', 403);
      }
      return 'DELETE';
    });
  }

  async kickPlayer(rawCode, playerId, playerToken, targetPlayerId) {
    return this._mutateRoom(rawCode, (r) => {
      this._getPlayerOrThrow(r, playerId, playerToken);
      if (r.hostId !== playerId) {
        throw new GameError('HOST_ONLY', 'Only the host can kick players.', 403);
      }
      if (r.phase !== 'lobby' && r.phase !== 'finished') {
        throw new GameError('WRONG_PHASE', 'Players can only be kicked in the lobby.', 409);
      }
      if (!targetPlayerId || targetPlayerId === r.hostId) {
        throw new GameError('CANNOT_KICK_HOST', 'Select another player to kick.', 400);
      }
      const target = r.players.find((p) => p.id === targetPlayerId);
      if (!target) {
        throw new GameError('PLAYER_NOT_FOUND', 'That player is no longer in the room.', 404);
      }

      r.players = r.players.filter((p) => p.id !== targetPlayerId);
      delete r.votes[targetPlayerId];
      if (!Array.isArray(r.kickedIds)) r.kickedIds = [];
      r.kickedIds.push(targetPlayerId);
      if (r.kickedIds.length > 50) r.kickedIds = r.kickedIds.slice(-50);

      this._pushChat(r, null, `${target.name} was removed from the lobby by the host.`, true);
      this._touch(r);
    });
  }

  async getStateForPlayer(rawCode, playerId, playerToken) {
    const code = this._getRoomCodeOrThrow(rawCode);
    const room = await this.store.get(code);
    if (!room) {
      throw new GameError(
        'ROOM_NOT_FOUND',
        `Room "${code}" was not found. Check the code or create a new room.`,
        404,
      );
    }
    this._getPlayerOrThrow(room, playerId, playerToken);

    if (this._expireIfNeeded(room)) {
      const saved = await this.store.save(room, room.version - 1);
      if (saved) {
        this._clearTimer(room.code);
        this.onChange(room.code, room);
      } else {
        const refreshed = await this.store.get(code);
        if (refreshed) return this.serializeForPlayer(refreshed, playerId);
      }
    }
    return this.serializeForPlayer(room, playerId);
  }

  _serializeGamePayload(room, playerId) {
    if (room.gameType === 'majority') return null;

    if (room.gameType === 'oddword' && room.game) {
      const cur = room.game.current;
      const isOdd = cur?.oddPlayerId === playerId;
      return {
        hint: cur?.hint || '',
        yourWord: cur ? (isOdd ? cur.oddWord : cur.normalWord) : '',
      };
    }

    if (room.gameType === 'mafia' && room.game) {
      const g = room.game;
      const yourRole = g.roles[playerId] || 'villager';
      const yourAlive = g.aliveIds.includes(playerId);
      const revealedRoles = {};
      for (const p of room.players) {
        if (!g.aliveIds.includes(p.id) || room.phase === 'finished') {
          revealedRoles[p.id] = g.roles[p.id];
        }
      }
      return {
        yourRole,
        yourAlive,
        mafiaTeammates:
          yourRole === 'mafia'
            ? room.players
                .filter((p) => g.mafiaIds.includes(p.id))
                .map((p) => ({ id: p.id, name: p.name }))
            : [],
        detectiveChecks: yourRole === 'detective' ? g.detectiveChecks : [],
        hasActedNight:
          yourRole === 'mafia'
            ? Boolean(g.nightKillVotes[playerId])
            : yourRole === 'detective'
              ? g.detectiveActedRound === room.round
              : true,
        myNightTarget: yourRole === 'mafia' ? g.nightKillVotes[playerId] || null : null,
        lastNightEvent: g.lastNightEvent,
        lastDayEvent: g.lastDayEvent,
        winningTeam: g.winningTeam,
        revealedRoles,
        aliveIds: [...g.aliveIds],
      };
    }

    if (room.gameType === 'movie' && room.game) {
      const movie = room.game.movies[room.round - 1] || null;
      return {
        vibe: room.game.vibe,
        vibeLabel: MOVIE_VIBES.find((v) => v.id === room.game.vibe)?.label || 'All Crowd Favorites',
        clue: movie
          ? {
              emojis: movie.emojis,
              era: movie.era,
              clue: movie.clue,
              options: room.game.currentOptions || [],
            }
          : null,
        suggestedMovies:
          room.phase === 'finished'
            ? room.game.movies.map((m) => ({
                title: m.title,
                era: m.era,
                emojis: m.emojis,
                pitch: m.pitch,
              }))
            : null,
      };
    }

    if (room.gameType === 'mostlikely' && room.game) {
      return { prompt: room.game.prompts[room.round - 1]?.text || '' };
    }

    if (room.gameType === 'wavelength' && room.game) {
      const cur = room.game.current;
      const isPsychic = cur?.psychicId === playerId;
      const psychic = room.players.find((p) => p.id === cur?.psychicId);
      return {
        psychicId: cur?.psychicId || null,
        psychicName: psychic?.name || 'Psychic',
        isPsychic,
        spectrum: cur?.spectrum || null,
        clue: cur?.clue || '',
        target: isPsychic || room.phase === 'reveal' ? cur?.target : null,
      };
    }

    if (room.gameType === 'bluff' && room.game) {
      const cur = room.game.current;
      return {
        category: cur?.category || '',
        prompt: cur?.prompt || '',
        myBluff: cur?.bluffs?.[playerId] || null,
        options:
          room.phase === 'voting'
            ? cur.options.map((o) => ({
                id: o.id,
                text: o.text,
                isYours: o.authorId === playerId,
              }))
            : [],
      };
    }

    if (room.gameType === 'mindmeld' && room.game) {
      const cur = room.game.current;
      return {
        prompt: cur?.prompt || '',
        myAnswer: cur?.answers?.[playerId] || null,
      };
    }

    if (room.gameType === 'factfiction' && room.game) {
      const item = room.game.items?.[room.round - 1];
      return {
        statement: item?.statement || '',
      };
    }

    return null;
  }

  serializeForPlayer(room, playerId) {
    if (Array.isArray(room.kickedIds) && room.kickedIds.includes(playerId)) {
      throw new GameError('KICKED', 'You were removed from the room by the host.', 403);
    }
    const you = room.players.find((p) => p.id === playerId);
    if (!you) {
      throw new GameError('INVALID_SESSION', 'Player session not found in this room.', 401);
    }

    const question =
      room.gameType === 'majority' && room.round >= 1 && room.round <= room.questions.length
        ? room.questions[room.round - 1]
        : null;

    const scoreboard = [...room.players]
      .sort((a, b) => b.score - a.score || a.joinedAt - b.joinedAt)
      .map((p, index, sorted) => {
        const topScore = sorted[0]?.score ?? 0;
        return {
          id: p.id,
          name: p.name,
          score: p.score,
          isHost: p.id === room.hostId,
          isWinner: p.score === topScore && topScore > 0,
          rank: index + 1,
        };
      });

    const mafiaAlive = room.gameType === 'mafia' && room.game ? room.game.aliveIds : null;

    return {
      code: room.code,
      gameType: room.gameType,
      gameMeta: GAME_CATALOG[room.gameType] || GAME_CATALOG.majority,
      gameOptions: room.gameOptions,
      catalog: Object.values(GAME_CATALOG),
      movieVibes: MOVIE_VIBES,
      roundOptions: ROUND_OPTIONS,
      questionSources: QUESTION_SOURCES,
      customQuestions: (room.customQuestions || []).map((q) => ({
        id: q.id,
        gameType: q.gameType,
        preview: q.preview,
        createdAt: q.createdAt,
      })),
      preserveRoom: Boolean(room.preserveRoom),
      emptySince: room.emptySince || null,
      phase: room.phase,
      round: room.round,
      totalRounds: room.totalRounds,
      stoppedEarly: Boolean(room.stoppedEarly),
      hostId: room.hostId,
      version: room.version,
      now: Date.now(),
      roundEndsAt: room.roundEndsAt,
      canStart: this._canStart(room),
      you: {
        id: you.id,
        name: you.name,
        isHost: you.id === room.hostId,
        ready: you.ready,
        score: you.score,
        alive: mafiaAlive ? mafiaAlive.includes(you.id) : true,
        hasVoted: room.votes[you.id] !== undefined,
        myVote: room.votes[you.id] ?? null,
      },
      players: room.players.map((p) => ({
        id: p.id,
        name: p.name,
        isHost: p.id === room.hostId,
        ready: p.ready,
        score: p.score,
        connected: p.connected,
        alive: mafiaAlive ? mafiaAlive.includes(p.id) : true,
        hasVoted: room.votes[p.id] !== undefined,
      })),
      chat: room.chat,
      question,
      game: this._serializeGamePayload(room, you.id),
      roundResult: room.phase === 'reveal' ? room.roundResult : null,
      scoreboard: room.phase === 'finished' ? scoreboard : null,
    };
  }

  async cleanupExpiredRooms(now = Date.now()) {
    await this.store.cleanupExpired(now, this.roomTtlMs, this.emptyRoomTtlMs);
  }

  async shutdown() {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    await this.store.close();
    await this.questionStore.close();
  }
}
