import crypto from 'node:crypto';
import { pickQuestions } from './questions.js';
import {
  GAME_CATALOG,
  MOVIES,
  MOVIE_VIBES,
  MOST_LIKELY_PROMPTS,
  SPECTRUMS,
  WORD_PAIRS,
  pickFromPool,
  shuffleList,
} from './gameData.js';
import { createRoomStore } from './roomStore.js';

export const TOTAL_ROUNDS = 3;
export const DEFAULT_ROUND_DURATION_MS = 25_000;
export const ROOM_TTL_MS = 2 * 60 * 60 * 1000;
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
    this.onChange = options.onChange ?? (() => {});
    this.store =
      options.store ||
      createRoomStore({
        mongoUri: options.mongoUri,
        dbName: options.dbName,
        ttlMs: this.roomTtlMs,
        mongoClient: options.mongoClient,
      });
    /** @type {Map<string, NodeJS.Timeout>} */
    this.timers = new Map();
  }

  async init() {
    await this.store.init();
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
        gameOptions: { movieVibe: 'all' },
        phase: 'lobby',
        round: 0,
        totalRounds: TOTAL_ROUNDS,
        players: [host],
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
      if (!GAME_CATALOG[gameType]) {
        throw new GameError('INVALID_GAME', 'Selected game is not supported.', 400);
      }
      r.gameType = gameType;
      if (gameOptions && typeof gameOptions.movieVibe === 'string') {
        if (MOVIE_VIBES.some((v) => v.id === gameOptions.movieVibe)) {
          r.gameOptions.movieVibe = gameOptions.movieVibe;
        }
      }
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
    return { ok: true, reason: 'Everyone is ready' };
  }

  async startGame(rawCode, playerId, playerToken) {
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
      const recentSet = new Set(r.recentQuestionIds || []);

      if (r.gameType === 'majority') {
        const chosen = pickQuestions(TOTAL_ROUNDS, recentSet);
        for (const q of chosen) recentSet.add(q.id);
        if (recentSet.size >= 15) {
          recentSet.clear();
          for (const q of chosen) recentSet.add(q.id);
        }
        r.recentQuestionIds = [...recentSet];
        r.totalRounds = TOTAL_ROUNDS;
        r.questions = chosen;
        r.game = null;
        this._applyStartMajorityRound(r, 1);
        return;
      }

      if (r.gameType === 'oddword') {
        const pairs = pickFromPool(WORD_PAIRS, TOTAL_ROUNDS, recentSet);
        for (const p of pairs) recentSet.add(p.id);
        r.recentQuestionIds = [...recentSet];
        r.totalRounds = TOTAL_ROUNDS;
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
        const picked = pickFromPool(matching, TOTAL_ROUNDS, recentSet);
        for (const m of picked) recentSet.add(m.id);
        r.recentQuestionIds = [...recentSet];
        r.totalRounds = picked.length;
        r.game = { vibe, movies: picked, guesses: {} };
        this._applyStartMovieRound(r, 1);
        return;
      }

      if (r.gameType === 'mostlikely') {
        const promptObjects = MOST_LIKELY_PROMPTS.map((text, idx) => ({ id: `ml-${idx}`, text }));
        const picked = pickFromPool(promptObjects, TOTAL_ROUNDS, recentSet);
        for (const p of picked) recentSet.add(p.id);
        r.recentQuestionIds = [...recentSet];
        r.totalRounds = TOTAL_ROUNDS;
        r.game = { prompts: picked };
        this._applyStartMostLikelyRound(r, 1);
        return;
      }

      if (r.gameType === 'wavelength') {
        const picked = pickFromPool(SPECTRUMS, TOTAL_ROUNDS, recentSet);
        for (const s of picked) recentSet.add(s.id);
        r.recentQuestionIds = [...recentSet];
        r.totalRounds = TOTAL_ROUNDS;
        r.game = {
          spectrums: picked,
          psychicOrder: shuffleList(r.players.map((p) => p.id)),
        };
        this._applyStartWavelengthRound(r, 1);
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
      r.game = null;
      for (const p of r.players) {
        p.ready = false;
        p.score = 0;
      }
      this._touch(r);
    });
  }

  async leaveRoom(rawCode, playerId, playerToken) {
    return this._mutateRoom(rawCode, (r) => {
      const player = this._getPlayerOrThrow(r, playerId, playerToken);
      r.players = r.players.filter((p) => p.id !== player.id);
      delete r.votes[player.id];

      if (r.players.length === 0) return 'DELETE';

      if (r.hostId === player.id) r.hostId = r.players[0].id;
      if (r.gameType === 'majority' && r.phase === 'voting' && Object.keys(r.votes).length >= r.players.length) {
        this._applyRevealMajorityRound(r);
        return;
      }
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

    return null;
  }

  serializeForPlayer(room, playerId) {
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
      phase: room.phase,
      round: room.round,
      totalRounds: room.totalRounds,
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
    await this.store.cleanupExpired(now - this.roomTtlMs);
  }

  async shutdown() {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    await this.store.close();
  }
}
