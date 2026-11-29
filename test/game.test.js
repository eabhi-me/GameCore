import test from 'node:test';
import assert from 'node:assert/strict';
import { GameEngine, GameError } from '../src/gameEngine.js';
import { MemoryRoomStore, MongoRoomStore } from '../src/roomStore.js';
import { MemoryQuestionStore } from '../src/questionStore.js';
import { createAppServer } from '../src/server.js';

function createMockMongoClient() {
  const docs = new Map();
  let indexEnsured = false;

  const collection = {
    async createIndex() {
      indexEnsured = true;
    },
    async findOne(query) {
      const doc = docs.get(query._id);
      return doc ? structuredClone(doc) : null;
    },
    async insertOne(doc) {
      if (docs.has(doc._id)) {
        const err = new Error('Duplicate key');
        err.code = 11000;
        throw err;
      }
      docs.set(doc._id, structuredClone(doc));
      return { insertedId: doc._id };
    },
    async replaceOne(filter, doc) {
      const existing = docs.get(filter._id);
      if (!existing) return { matchedCount: 0, modifiedCount: 0 };
      if (typeof filter.version === 'number' && existing.version !== filter.version) {
        return { matchedCount: 0, modifiedCount: 0 };
      }
      docs.set(filter._id, structuredClone(doc));
      return { matchedCount: 1, modifiedCount: 1 };
    },
    async deleteOne(filter) {
      const existed = docs.delete(filter._id);
      return { deletedCount: existed ? 1 : 0 };
    },
    async deleteMany(filter) {
      let deletedCount = 0;
      const lteDate = filter?.expiresAt?.$lte;
      const nePreserve = filter?.preserveRoom?.$ne;
      if (lteDate instanceof Date) {
        for (const [k, v] of docs.entries()) {
          if (nePreserve === true && v.preserveRoom === true) continue;
          if (v.expiresAt instanceof Date && v.expiresAt.getTime() <= lteDate.getTime()) {
            docs.delete(k);
            deletedCount += 1;
          }
        }
      }
      return { deletedCount };
    },
    async countDocuments() {
      return docs.size;
    },
    find(filter = {}) {
      let items = Array.from(docs.values()).filter((doc) => {
        for (const [k, v] of Object.entries(filter || {})) {
          if (doc[k] !== v) return false;
        }
        return true;
      });
      return {
        sort(spec = {}) {
          const [[field, dir]] = Object.entries(spec);
          if (field) {
            items.sort((a, b) => (a[field] - b[field]) * (dir >= 0 ? 1 : -1));
          }
          return this;
        },
        async toArray() {
          return items.map((d) => structuredClone(d));
        },
      };
    },
  };

  return {
    get indexEnsured() {
      return indexEnsured;
    },
    db() {
      return {
        collection() {
          return collection;
        },
      };
    },
    async close() {},
  };
}

test('GameEngine enforces lobby readiness, host-only start, and 3-round Majority Match scoring', async () => {
  const engine = new GameEngine({ roundDurationMs: 5_000, store: new MemoryRoomStore() });

  const { room: initialRoom, player: host } = await engine.createRoom('Alice');
  const code = initialRoom.code;
  assert.equal(initialRoom.phase, 'lobby');
  assert.equal(code.length, 4);

  await engine.toggleReady(code, host.id, host.token, true);
  await assert.rejects(
    () => engine.startGame(code, host.id, host.token),
    (err) => err instanceof GameError && err.code === 'CANNOT_START',
  );

  const { player: bob } = await engine.joinRoom(code, 'Bob');
  const { player: cara } = await engine.joinRoom(code, 'Cara');

  await engine.toggleReady(code, bob.id, bob.token, true);
  await assert.rejects(
    () => engine.startGame(code, host.id, host.token),
    (err) => err instanceof GameError && err.code === 'CANNOT_START',
  );

  await engine.toggleReady(code, cara.id, cara.token, true);
  await assert.rejects(
    () => engine.startGame(code, bob.id, bob.token),
    (err) => err instanceof GameError && err.code === 'HOST_ONLY',
  );

  let room = await engine.startGame(code, host.id, host.token);
  assert.equal(room.phase, 'voting');
  assert.equal(room.round, 1);

  await assert.rejects(
    () => engine.joinRoom(code, 'Late'),
    (err) => err instanceof GameError && err.code === 'GAME_IN_PROGRESS',
  );

  await engine.submitVote(code, host.id, host.token, 'A');
  const bobStateDuringVote = await engine.getStateForPlayer(code, bob.id, bob.token);
  assert.equal(bobStateDuringVote.phase, 'voting');
  assert.equal(bobStateDuringVote.you.hasVoted, false);
  assert.equal(bobStateDuringVote.players.find((p) => p.id === host.id).hasVoted, true);
  assert.equal(bobStateDuringVote.roundResult, null);

  await engine.submitVote(code, bob.id, bob.token, 'A');
  room = await engine.submitVote(code, cara.id, cara.token, 'B');
  assert.equal(room.phase, 'reveal');
  assert.equal(room.roundResult.majority, 'A');
  assert.equal(room.players.find((p) => p.id === host.id).score, 1);
  assert.equal(room.players.find((p) => p.id === bob.id).score, 1);
  assert.equal(room.players.find((p) => p.id === cara.id).score, 0);

  // Round 2
  room = await engine.advancePhase(code, host.id, host.token);
  assert.equal(room.phase, 'voting');
  assert.equal(room.round, 2);
  await engine.submitVote(code, host.id, host.token, 'B');
  await engine.submitVote(code, bob.id, bob.token, 'B');
  room = await engine.submitVote(code, cara.id, cara.token, 'B');
  assert.equal(room.phase, 'reveal');

  // Round 3
  await engine.advancePhase(code, host.id, host.token);
  await engine.submitVote(code, host.id, host.token, 'A');
  await engine.submitVote(code, bob.id, bob.token, 'B');
  room = await engine.submitVote(code, cara.id, cara.token, 'B');
  assert.equal(room.phase, 'reveal');
  assert.equal(room.players.find((p) => p.id === bob.id).score, 3);

  room = await engine.advancePhase(code, host.id, host.token);
  assert.equal(room.phase, 'finished');
  const finalState = await engine.getStateForPlayer(code, host.id, host.token);
  assert.equal(finalState.scoreboard[0].name, 'Bob');
  assert.equal(finalState.scoreboard[0].isWinner, true);

  room = await engine.returnToLobby(code, host.id, host.token);
  assert.equal(room.phase, 'lobby');
  assert.equal(room.round, 0);
  assert.ok(room.players.every((p) => p.ready === false && p.score === 0));

  await engine.shutdown();
});

test('GameEngine awards 0 points on a tie and reveals automatically when round timer expires', async () => {
  const engine = new GameEngine({ roundDurationMs: 80, store: new MemoryRoomStore() });
  const { room: created, player: p1 } = await engine.createRoom('One');
  const code = created.code;
  const { player: p2 } = await engine.joinRoom(code, 'Two');
  await engine.toggleReady(code, p1.id, p1.token, true);
  await engine.toggleReady(code, p2.id, p2.token, true);
  await engine.startGame(code, p1.id, p1.token);

  await engine.submitVote(code, p1.id, p1.token, 'A');
  let room = await engine.submitVote(code, p2.id, p2.token, 'B');
  assert.equal(room.phase, 'reveal');
  assert.equal(room.roundResult.majority, 'tie');
  assert.equal(room.players.find((p) => p.id === p1.id).score, 0);

  await engine.advancePhase(code, p1.id, p1.token);
  room = await engine.submitVote(code, p1.id, p1.token, 'A');
  assert.equal(room.phase, 'voting');

  await new Promise((r) => setTimeout(r, 150));
  const afterTimeout = await engine.getStateForPlayer(code, p1.id, p1.token);
  assert.equal(afterTimeout.phase, 'reveal');
  assert.equal(afterTimeout.roundResult.majority, 'A');
  assert.equal(afterTimeout.you.score, 1);

  await engine.shutdown();
});

test('HTTP + SSE server syncs two players, validates errors, and recovers on reconnect', async () => {
  const { server, closeAll } = createAppServer({ roundDurationMs: 5_000, disconnectGraceMs: 200, store: new MemoryRoomStore() });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const missingRes = await fetch(`${base}/api/rooms/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'ZZZZ', name: 'Guest' }),
    });
    assert.equal(missingRes.status, 404);
    const missingBody = await missingRes.json();
    assert.equal(missingBody.error.code, 'ROOM_NOT_FOUND');

    const createRes = await fetch(`${base}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'HostPlayer' }),
    });
    assert.equal(createRes.status, 201);
    const hostAuth = await createRes.json();

    const sseAbort = new AbortController();
    const sseRes = await fetch(
      `${base}/api/rooms/${hostAuth.roomCode}/events?playerId=${hostAuth.playerId}&playerToken=${hostAuth.playerToken}`,
      { signal: sseAbort.signal },
    );
    assert.equal(sseRes.status, 200);
    const reader = sseRes.body.getReader();
    const decoder = new TextDecoder();

    let sseBuffer = '';
    const waitForSseState = async (predicate) => {
      const deadline = Date.now() + 3000;
      while (Date.now() < deadline) {
        const blocks = sseBuffer.split('\n\n');
        sseBuffer = blocks.pop() || '';
        for (const block of blocks) {
          const dataLine = block.split('\n').find((l) => l.startsWith('data: '));
          if (dataLine) {
            const parsed = JSON.parse(dataLine.slice(6));
            if (predicate(parsed)) return parsed;
          }
        }
        const { value, done } = await reader.read();
        if (done) break;
        sseBuffer += decoder.decode(value, { stream: true });
      }
      throw new Error('Timed out waiting for expected SSE state');
    };

    const initial = await waitForSseState((s) => s.players.length === 1);
    assert.equal(initial.code, hostAuth.roomCode);

    const joinRes = await fetch(`${base}/api/rooms/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: hostAuth.roomCode, name: 'GuestPlayer' }),
    });
    assert.equal(joinRes.status, 200);
    const guestAuth = await joinRes.json();

    const afterJoin = await waitForSseState((s) => s.players.length === 2);
    assert.equal(afterJoin.players[1].name, 'GuestPlayer');

    const reconnectRes = await fetch(`${base}/api/rooms/${hostAuth.roomCode}/reconnect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        playerId: guestAuth.playerId,
        playerToken: guestAuth.playerToken,
      }),
    });
    assert.equal(reconnectRes.status, 200);
    const reconnected = await reconnectRes.json();
    assert.equal(reconnected.state.you.name, 'GuestPlayer');
    assert.equal(reconnected.state.code, hostAuth.roomCode);

    sseAbort.abort();
  } finally {
    await closeAll();
  }
});

test('Odd Word Out enforces 3+ players, deals secret words, syncs chat, and scores votes', async () => {
  const engine = new GameEngine({ roundDurationMs: 5_000, store: new MemoryRoomStore() });
  const { room: created, player: p1 } = await engine.createRoom('Alice');
  const code = created.code;
  const { player: p2 } = await engine.joinRoom(code, 'Bob');
  await engine.selectGame(code, p1.id, p1.token, 'oddword');
  await engine.toggleReady(code, p1.id, p1.token, true);
  await engine.toggleReady(code, p2.id, p2.token, true);

  await assert.rejects(
    () => engine.startGame(code, p1.id, p1.token),
    (err) => err instanceof GameError && err.code === 'CANNOT_START',
  );

  const { player: p3 } = await engine.joinRoom(code, 'Cara');
  await engine.toggleReady(code, p3.id, p3.token, true);
  let room = await engine.startGame(code, p1.id, p1.token);

  assert.equal(room.phase, 'discuss');
  const words = await Promise.all(
    [p1, p2, p3].map(async (p) => (await engine.getStateForPlayer(code, p.id, p.token)).game.yourWord),
  );
  assert.equal(new Set(words).size, 2);

  room = await engine.sendChat(code, p1.id, p1.token, 'My clue is hot mug');
  assert.ok(room.chat.some((m) => m.text === 'My clue is hot mug'));

  room = await engine.advancePhase(code, p1.id, p1.token);
  assert.equal(room.phase, 'voting');
  const oddId = room.game.current.oddPlayerId;
  const normals = [p1, p2, p3].filter((p) => p.id !== oddId);
  const oddPlayer = [p1, p2, p3].find((p) => p.id === oddId);

  await engine.performAction(code, normals[0].id, normals[0].token, { type: 'vote', targetId: oddId });
  await engine.performAction(code, normals[1].id, normals[1].token, { type: 'vote', targetId: oddId });
  room = await engine.performAction(code, oddPlayer.id, oddPlayer.token, {
    type: 'vote',
    targetId: normals[0].id,
  });

  assert.equal(room.phase, 'reveal');
  assert.equal(room.roundResult.caught, true);
  assert.equal(room.players.find((p) => p.id === normals[0].id).score, 2);
  assert.equal(room.players.find((p) => p.id === oddPlayer.id).score, 0);

  await engine.shutdown();
});

test('Mafia assigns roles for 4+ players, runs night actions, day discussion, and town win', async () => {
  const engine = new GameEngine({ roundDurationMs: 5_000, store: new MemoryRoomStore() });
  const { room: created, player: p1 } = await engine.createRoom('A');
  const code = created.code;
  const { player: p2 } = await engine.joinRoom(code, 'B');
  const { player: p3 } = await engine.joinRoom(code, 'C');
  await engine.selectGame(code, p1.id, p1.token, 'mafia');
  for (const p of [p1, p2, p3]) await engine.toggleReady(code, p.id, p.token, true);
  await assert.rejects(
    () => engine.startGame(code, p1.id, p1.token),
    (err) => err instanceof GameError && err.code === 'CANNOT_START',
  );

  const { player: p4 } = await engine.joinRoom(code, 'D');
  await engine.toggleReady(code, p4.id, p4.token, true);
  let room = await engine.startGame(code, p1.id, p1.token);
  assert.equal(room.phase, 'role_reveal');

  const all = [p1, p2, p3, p4];
  const mafia = all.find((p) => room.game.roles[p.id] === 'mafia');
  const detective = all.find((p) => room.game.roles[p.id] === 'detective');
  const villagers = all.filter((p) => room.game.roles[p.id] === 'villager');
  assert.ok(mafia && detective && villagers.length === 2);

  room = await engine.advancePhase(code, p1.id, p1.token);
  assert.equal(room.phase, 'night');
  await engine.performAction(code, mafia.id, mafia.token, {
    type: 'mafia_target',
    targetId: villagers[0].id,
  });
  room = await engine.performAction(code, detective.id, detective.token, {
    type: 'detective_inspect',
    targetId: mafia.id,
  });

  assert.equal(room.phase, 'day_discuss');
  assert.equal(room.game.lastNightEvent.victimId, villagers[0].id);
  const detState = await engine.getStateForPlayer(code, detective.id, detective.token);
  assert.equal(detState.game.detectiveChecks[0].isMafia, true);

  await engine.advancePhase(code, p1.id, p1.token);
  await engine.performAction(code, detective.id, detective.token, { type: 'vote', targetId: mafia.id });
  await engine.performAction(code, villagers[1].id, villagers[1].token, { type: 'vote', targetId: mafia.id });
  room = await engine.performAction(code, mafia.id, mafia.token, {
    type: 'vote',
    targetId: villagers[1].id,
  });

  assert.equal(room.phase, 'finished');
  assert.equal(room.game.winningTeam, 'town');
  await engine.shutdown();
});

test('Movie Match, Most Likely To, and Wavelength Dial complete and score accurately', async () => {
  const engine = new GameEngine({ roundDurationMs: 5_000, store: new MemoryRoomStore() });
  const { room: created, player: p1 } = await engine.createRoom('Host');
  const code = created.code;
  const { player: p2 } = await engine.joinRoom(code, 'Friend');

  await engine.selectGame(code, p1.id, p1.token, 'movie', { movieVibe: 'action' });
  await engine.toggleReady(code, p1.id, p1.token, true);
  await engine.toggleReady(code, p2.id, p2.token, true);
  let room = await engine.startGame(code, p1.id, p1.token);
  assert.equal(room.phase, 'voting');
  assert.equal(room.game.movies.every((m) => m.vibe === 'action'), true);

  const targetMovieId = room.game.movies[0].id;
  await engine.performAction(code, p1.id, p1.token, { type: 'guess', movieId: targetMovieId });
  room = await engine.performAction(code, p2.id, p2.token, { type: 'guess', movieId: targetMovieId });
  assert.equal(room.phase, 'reveal');
  assert.equal(room.players.find((p) => p.id === p1.id).score, 2);
  assert.equal(room.players.find((p) => p.id === p2.id).score, 1);

  await engine.returnToLobby(code, p1.id, p1.token);

  await engine.selectGame(code, p1.id, p1.token, 'mostlikely');
  await engine.toggleReady(code, p1.id, p1.token, true);
  await engine.toggleReady(code, p2.id, p2.token, true);
  await engine.startGame(code, p1.id, p1.token);
  await engine.performAction(code, p1.id, p1.token, { type: 'vote', targetId: p2.id });
  room = await engine.performAction(code, p2.id, p2.token, { type: 'vote', targetId: p2.id });
  assert.equal(room.phase, 'reveal');
  assert.equal(room.players.find((p) => p.id === p1.id).score, 1);
  assert.equal(room.players.find((p) => p.id === p2.id).score, 1);

  await engine.returnToLobby(code, p1.id, p1.token);

  await engine.selectGame(code, p1.id, p1.token, 'wavelength');
  await engine.toggleReady(code, p1.id, p1.token, true);
  await engine.toggleReady(code, p2.id, p2.token, true);
  room = await engine.startGame(code, p1.id, p1.token);
  assert.equal(room.phase, 'clue');

  const psychic = room.game.current.psychicId === p1.id ? p1 : p2;
  const guesser = psychic.id === p1.id ? p2 : p1;
  assert.equal((await engine.getStateForPlayer(code, guesser.id, guesser.token)).game.target, null);

  room = await engine.performAction(code, psychic.id, psychic.token, {
    type: 'clue',
    clue: 'Warm coffee',
  });
  assert.equal(room.phase, 'voting');
  room = await engine.performAction(code, guesser.id, guesser.token, {
    type: 'dial',
    value: room.game.current.target,
  });
  assert.equal(room.phase, 'reveal');
  assert.equal(room.players.find((p) => p.id === guesser.id).score, 2);
  assert.equal(room.players.find((p) => p.id === psychic.id).score, 1);

  await engine.shutdown();
});

test('MongoRoomStore shares room state across independent serverless GameEngine instances and expires timers lazily', async () => {
  const mockClient = createMockMongoClient();
  const storeA = new MongoRoomStore({ uri: 'mongodb://mock/gamecore', client: mockClient });
  const storeB = new MongoRoomStore({ uri: 'mongodb://mock/gamecore', client: mockClient });

  const instanceA = new GameEngine({ store: storeA, roundDurationMs: 60 });
  const instanceB = new GameEngine({ store: storeB, roundDurationMs: 60 });
  await instanceA.init();
  await instanceB.init();

  assert.equal(mockClient.indexEnsured, true);

  // Instance A creates room; Instance B joins and readies up
  const { room, player: host } = await instanceA.createRoom('Alice');
  const { player: guest } = await instanceB.joinRoom(room.code, 'Bob');
  await instanceA.toggleReady(room.code, host.id, host.token, true);
  await instanceB.toggleReady(room.code, guest.id, guest.token, true);

  // Instance A starts game and Alice votes; Instance B sees Alice's hasVoted state
  await instanceA.startGame(room.code, host.id, host.token);
  await instanceA.submitVote(room.code, host.id, host.token, 'A');
  const bState = await instanceB.getStateForPlayer(room.code, guest.id, guest.token);
  assert.equal(bState.phase, 'voting');
  assert.equal(bState.players.find((p) => p.id === host.id).hasVoted, true);

  // Wait past 60ms without relying on Instance A's timer; Instance B lazily resolves timeout on read!
  await new Promise((r) => setTimeout(r, 100));
  const resolved = await instanceB.getStateForPlayer(room.code, guest.id, guest.token);
  assert.equal(resolved.phase, 'reveal');
  assert.equal(resolved.roundResult.majority, 'A');
  assert.equal(resolved.players.find((p) => p.id === host.id).score, 1);

  await instanceA.shutdown();
  await instanceB.shutdown();
});

test('Host can kick an unready player via /kick and immediately start the game, while kicked player receives KICKED', async () => {
  const { server, closeAll } = createAppServer({
    roundDurationMs: 5_000,
    disconnectGraceMs: 200,
    store: new MemoryRoomStore(),
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const createRes = await fetch(`${base}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Host' }),
    });
    const hostAuth = await createRes.json();

    const p2Res = await fetch(`${base}/api/rooms/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: hostAuth.roomCode, name: 'ReadyFriend' }),
    });
    const p2Auth = await p2Res.json();

    const p3Res = await fetch(`${base}/api/rooms/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: hostAuth.roomCode, name: 'AFKPerson' }),
    });
    const p3Auth = await p3Res.json();

    // Open SSE for AFKPerson to verify real-time kicked event
    const sseAbort = new AbortController();
    const sseRes = await fetch(
      `${base}/api/rooms/${hostAuth.roomCode}/events?playerId=${p3Auth.playerId}&playerToken=${p3Auth.playerToken}`,
      { signal: sseAbort.signal },
    );
    const reader = sseRes.body.getReader();
    const decoder = new TextDecoder();

    // Host and ReadyFriend ready up, AFKPerson does not -> cannot start yet
    await fetch(`${base}/api/rooms/${hostAuth.roomCode}/ready`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId: hostAuth.playerId, playerToken: hostAuth.playerToken, ready: true }),
    });
    await fetch(`${base}/api/rooms/${hostAuth.roomCode}/ready`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId: p2Auth.playerId, playerToken: p2Auth.playerToken, ready: true }),
    });

    // Non-host cannot kick
    const forbiddenKick = await fetch(`${base}/api/rooms/${hostAuth.roomCode}/kick`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        playerId: p2Auth.playerId,
        playerToken: p2Auth.playerToken,
        targetId: p3Auth.playerId,
      }),
    });
    assert.equal(forbiddenKick.status, 403);

    // Host kicks AFKPerson -> canStart becomes true immediately
    const kickRes = await fetch(`${base}/api/rooms/${hostAuth.roomCode}/kick`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        playerId: hostAuth.playerId,
        playerToken: hostAuth.playerToken,
        targetId: p3Auth.playerId,
      }),
    });
    assert.equal(kickRes.status, 200);
    const afterKick = await kickRes.json();
    assert.equal(afterKick.state.players.length, 2);
    assert.equal(afterKick.state.canStart.ok, true);

    // AFKPerson receives event: kicked over SSE and 403 KICKED on state poll
    let sseText = '';
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline && !sseText.includes('event: kicked')) {
      const { value, done } = await reader.read();
      if (done) break;
      sseText += decoder.decode(value, { stream: true });
    }
    assert.match(sseText, /event: kicked/);

    const kickedStateRes = await fetch(
      `${base}/api/rooms/${hostAuth.roomCode}/state?playerId=${p3Auth.playerId}&playerToken=${p3Auth.playerToken}`,
    );
    assert.equal(kickedStateRes.status, 403);
    const kickedBody = await kickedStateRes.json();
    assert.equal(kickedBody.error.code, 'KICKED');

    // Host can now start the game immediately
    const startRes = await fetch(`${base}/api/rooms/${hostAuth.roomCode}/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId: hostAuth.playerId, playerToken: hostAuth.playerToken }),
    });
    assert.equal(startRes.status, 200);
    const started = await startRes.json();
    assert.equal(started.state.phase, 'voting');

    sseAbort.abort();
  } finally {
    await closeAll();
  }
});

test('Host transfer, configurable rounds (5), early stop (/stop), and new games (Bluff Check, Mind Meld, Fact or Fiction) work cleanly', async () => {
  const { server, closeAll } = createAppServer({
    roundDurationMs: 5_000,
    disconnectGraceMs: 200,
    store: new MemoryRoomStore(),
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const p1 = await (
      await fetch(`${base}/api/rooms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Alice' }),
      })
    ).json();
    const p2 = await (
      await fetch(`${base}/api/rooms/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: p1.roomCode, name: 'Bob' }),
      })
    ).json();

    // Non-host cannot transfer host
    const badTransfer = await fetch(`${base}/api/rooms/${p1.roomCode}/host`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId: p2.playerId, playerToken: p2.playerToken, targetId: p1.playerId }),
    });
    assert.equal(badTransfer.status, 403);

    // Alice transfers host to Bob
    const transferRes = await fetch(`${base}/api/rooms/${p1.roomCode}/host`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId: p1.playerId, playerToken: p1.playerToken, targetId: p2.playerId }),
    });
    assert.equal(transferRes.status, 200);
    const transferred = await transferRes.json();
    assert.equal(transferred.state.hostId, p2.playerId);

    // Bob configures Bluff Check with 5 rounds
    const cfgRes = await fetch(`${base}/api/rooms/${p1.roomCode}/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        playerId: p2.playerId,
        playerToken: p2.playerToken,
        gameType: 'bluff',
        gameOptions: { rounds: 5 },
      }),
    });
    assert.equal(cfgRes.status, 200);
    const cfg = await cfgRes.json();
    assert.equal(cfg.state.gameOptions.rounds, 5);

    await fetch(`${base}/api/rooms/${p1.roomCode}/ready`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId: p1.playerId, playerToken: p1.playerToken, ready: true }),
    });
    await fetch(`${base}/api/rooms/${p1.roomCode}/ready`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId: p2.playerId, playerToken: p2.playerToken, ready: true }),
    });

    const startRes = await fetch(`${base}/api/rooms/${p1.roomCode}/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId: p2.playerId, playerToken: p2.playerToken }),
    });
    const started = await startRes.json();
    assert.equal(started.state.totalRounds, 5);
    assert.equal(started.state.phase, 'bluffing');

    // Submit bluffs -> voting -> reveal
    await fetch(`${base}/api/rooms/${p1.roomCode}/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId: p1.playerId, playerToken: p1.playerToken, type: 'bluff', text: 'Seven' }),
    });
    const afterBluffs = await (
      await fetch(`${base}/api/rooms/${p1.roomCode}/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playerId: p2.playerId, playerToken: p2.playerToken, type: 'bluff', text: 'Zero' }),
      })
    ).json();
    assert.equal(afterBluffs.state.phase, 'voting');

    // Alice picks Truth (+2), Bob picks Alice's bluff (Alice +1 fooled)
    const aliceBluffOpt = afterBluffs.state.game.options.find((o) => !o.isYours && o.id !== 'truth');
    await fetch(`${base}/api/rooms/${p1.roomCode}/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId: p1.playerId, playerToken: p1.playerToken, type: 'vote', optionId: 'truth' }),
    });
    const bluffReveal = await (
      await fetch(`${base}/api/rooms/${p1.roomCode}/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          playerId: p2.playerId,
          playerToken: p2.playerToken,
          type: 'vote',
          optionId: aliceBluffOpt.id,
        }),
      })
    ).json();
    assert.equal(bluffReveal.state.phase, 'reveal');
    assert.equal(bluffReveal.state.players.find((p) => p.id === p1.playerId).score, 3);

    // Bob (new host) stops the 5-round game early after Round 1
    const stopRes = await fetch(`${base}/api/rooms/${p1.roomCode}/stop`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId: p2.playerId, playerToken: p2.playerToken }),
    });
    assert.equal(stopRes.status, 200);
    const stopped = await stopRes.json();
    assert.equal(stopped.state.phase, 'finished');
    assert.equal(stopped.state.stoppedEarly, true);
    assert.equal(stopped.state.scoreboard[0].name, 'Alice');

    // Return to lobby, test Mind Meld and Fact or Fiction
    await fetch(`${base}/api/rooms/${p1.roomCode}/replay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId: p2.playerId, playerToken: p2.playerToken }),
    });
    await fetch(`${base}/api/rooms/${p1.roomCode}/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId: p2.playerId, playerToken: p2.playerToken, gameType: 'mindmeld' }),
    });
    await fetch(`${base}/api/rooms/${p1.roomCode}/ready`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId: p1.playerId, playerToken: p1.playerToken, ready: true }),
    });
    await fetch(`${base}/api/rooms/${p1.roomCode}/ready`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId: p2.playerId, playerToken: p2.playerToken, ready: true }),
    });
    await fetch(`${base}/api/rooms/${p1.roomCode}/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId: p2.playerId, playerToken: p2.playerToken }),
    });
    await fetch(`${base}/api/rooms/${p1.roomCode}/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId: p1.playerId, playerToken: p1.playerToken, type: 'answer', text: 'Apple' }),
    });
    const mmReveal = await (
      await fetch(`${base}/api/rooms/${p1.roomCode}/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playerId: p2.playerId, playerToken: p2.playerToken, type: 'answer', text: ' apple ' }),
      })
    ).json();
    assert.equal(mmReveal.state.phase, 'reveal');
    assert.equal(mmReveal.state.roundResult.anyMatch, true);
    assert.equal(mmReveal.state.players.every((p) => p.score === 2), true);

    // Stop early & play Fact or Fiction
    await fetch(`${base}/api/rooms/${p1.roomCode}/stop`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId: p2.playerId, playerToken: p2.playerToken }),
    });
    await fetch(`${base}/api/rooms/${p1.roomCode}/replay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId: p2.playerId, playerToken: p2.playerToken }),
    });
    await fetch(`${base}/api/rooms/${p1.roomCode}/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId: p2.playerId, playerToken: p2.playerToken, gameType: 'factfiction' }),
    });
    await fetch(`${base}/api/rooms/${p1.roomCode}/ready`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId: p1.playerId, playerToken: p1.playerToken, ready: true }),
    });
    await fetch(`${base}/api/rooms/${p1.roomCode}/ready`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId: p2.playerId, playerToken: p2.playerToken, ready: true }),
    });
    await fetch(`${base}/api/rooms/${p1.roomCode}/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId: p2.playerId, playerToken: p2.playerToken }),
    });
    await fetch(`${base}/api/rooms/${p1.roomCode}/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId: p1.playerId, playerToken: p1.playerToken, type: 'vote', choice: true }),
    });
    const ffReveal = await (
      await fetch(`${base}/api/rooms/${p1.roomCode}/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playerId: p2.playerId, playerToken: p2.playerToken, type: 'vote', choice: false }),
      })
    ).json();
    assert.equal(ffReveal.state.phase, 'reveal');
    assert.equal(ffReveal.state.players.some((p) => p.score === 2), true);
  } finally {
    await closeAll();
  }
});

test('Room retention defaults to auto-delete 24h after all players leave, supports preserveRoom, and allows host /close', async () => {
  const oneDayMs = 24 * 60 * 60 * 1000;
  const mockClient = createMockMongoClient();
  const store = new MongoRoomStore({ uri: 'mongodb://mock/gamecore', client: mockClient });
  const engine = new GameEngine({ store, emptyRoomTtlMs: oneDayMs, roomTtlMs: oneDayMs });
  await engine.init();

  // 1. Default room: preserveRoom=false -> empty after all leave -> auto-deleted after 24h
  const { room: autoRoom, player: p1 } = await engine.createRoom('Alice');
  assert.equal(autoRoom.preserveRoom, false);
  const { player: p2 } = await engine.joinRoom(autoRoom.code, 'Bob');
  await engine.leaveRoom(autoRoom.code, p1.id, p1.token);
  await engine.leaveRoom(autoRoom.code, p2.id, p2.token);

  const emptyDoc = await store.get(autoRoom.code);
  assert.equal(emptyDoc.players.length, 0);
  assert.equal(typeof emptyDoc.emptySince, 'number');

  // Before 24h: room still exists
  await engine.cleanupExpiredRooms(emptyDoc.emptySince + oneDayMs - 1000);
  assert.ok(await store.get(autoRoom.code));

  // At 24h+: auto-deleted
  await engine.cleanupExpiredRooms(emptyDoc.emptySince + oneDayMs + 1000);
  assert.equal(await store.get(autoRoom.code), null);

  // 2. Preserved room: preserveRoom=true -> survives past 24h -> next joiner becomes host
  const { room: keptRoom, player: hostA } = await engine.createRoom('Keeper');
  await engine.selectGame(keptRoom.code, hostA.id, hostA.token, 'majority', { preserveRoom: true });
  await engine.leaveRoom(keptRoom.code, hostA.id, hostA.token);
  const keptEmpty = await store.get(keptRoom.code);
  assert.equal(keptEmpty.preserveRoom, true);

  await engine.cleanupExpiredRooms(keptEmpty.emptySince + oneDayMs * 7);
  assert.ok(await store.get(keptRoom.code));

  const { room: rejoinedRoom, player: newcomer } = await engine.joinRoom(keptRoom.code, 'Newcomer');
  assert.equal(rejoinedRoom.hostId, newcomer.id);
  assert.equal(rejoinedRoom.emptySince, null);

  await engine.shutdown();

  // 3. Host /close deletes room immediately and emits event: closed over SSE
  const { server, closeAll } = createAppServer({ store: new MemoryRoomStore() });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const h = await (
      await fetch(`${base}/api/rooms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Host' }),
      })
    ).json();
    const g = await (
      await fetch(`${base}/api/rooms/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: h.roomCode, name: 'Guest' }),
      })
    ).json();

    const sseAbort = new AbortController();
    const sseRes = await fetch(
      `${base}/api/rooms/${h.roomCode}/events?playerId=${g.playerId}&playerToken=${g.playerToken}`,
      { signal: sseAbort.signal },
    );
    const reader = sseRes.body.getReader();
    const decoder = new TextDecoder();

    // Guest cannot /close
    const forbidden = await fetch(`${base}/api/rooms/${h.roomCode}/close`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId: g.playerId, playerToken: g.playerToken }),
    });
    assert.equal(forbidden.status, 403);

    // Host closes & deletes room
    const closedRes = await fetch(`${base}/api/rooms/${h.roomCode}/close`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId: h.playerId, playerToken: h.playerToken }),
    });
    assert.equal(closedRes.status, 200);

    let sseText = '';
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline && !sseText.includes('event: closed')) {
      const { value, done } = await reader.read();
      if (done) break;
      sseText += decoder.decode(value, { stream: true });
    }
    assert.match(sseText, /event: closed/);

    const missing = await fetch(
      `${base}/api/rooms/${h.roomCode}/state?playerId=${g.playerId}&playerToken=${g.playerToken}`,
    );
    assert.equal(missing.status, 404);
    sseAbort.abort();
  } finally {
    await closeAll();
  }
});

test('Anonymous custom questions, question sources, and single-account Admin CRUD work end-to-end', async () => {
  const questionStore = new MemoryQuestionStore();
  const { server, closeAll } = createAppServer({
    roundDurationMs: 4000,
    store: new MemoryRoomStore(),
    questionStore,
    adminConfig: {
      username: 'admin',
      password: 'secret-admin-password',
      secret: 'unit-test-secret',
    },
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    // 1. Create room and join guest
    const hostRes = await fetch(`${base}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'HostA' }),
    });
    assert.equal(hostRes.status, 201);
    const host = await hostRes.json();

    const guestRes = await fetch(`${base}/api/rooms/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: host.roomCode, name: 'GuestB' }),
    });
    assert.equal(guestRes.status, 200);
    const guest = await guestRes.json();

    // Select Most Likely To (allowCustomQuestions starts false)
    const selectRes = await fetch(`${base}/api/rooms/${host.roomCode}/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        playerId: host.playerId,
        playerToken: host.playerToken,
        gameType: 'mostlikely',
        gameOptions: { rounds: 3 },
      }),
    });
    assert.equal(selectRes.status, 200);

    // Guest is blocked from submitting custom questions until host enables it
    const blockedSub = await fetch(`${base}/api/rooms/${host.roomCode}/questions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        playerId: guest.playerId,
        playerToken: guest.playerToken,
        gameType: 'mostlikely',
        data: { prompt: 'Who brings snacks to every call?' },
      }),
    });
    assert.equal(blockedSub.status, 403);
    const blockedBody = await blockedSub.json();
    assert.equal(blockedBody.error.code, 'CUSTOM_QUESTIONS_DISABLED');

    // Host enables anonymous custom questions + room_only mode
    const cfgRes = await fetch(`${base}/api/rooms/${host.roomCode}/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        playerId: host.playerId,
        playerToken: host.playerToken,
        gameOptions: { allowCustomQuestions: true, questionSource: 'room_only' },
      }),
    });
    assert.equal(cfgRes.status, 200);

    // Cannot start room_only before any room questions exist
    await fetch(`${base}/api/rooms/${host.roomCode}/ready`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId: host.playerId, playerToken: host.playerToken, ready: true }),
    });
    await fetch(`${base}/api/rooms/${host.roomCode}/ready`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId: guest.playerId, playerToken: guest.playerToken, ready: true }),
    });
    const emptyStart = await fetch(`${base}/api/rooms/${host.roomCode}/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId: host.playerId, playerToken: host.playerToken }),
    });
    assert.equal(emptyStart.status, 409);

    // Guest submits 1 anonymous question
    const qRes = await fetch(`${base}/api/rooms/${host.roomCode}/questions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        playerId: guest.playerId,
        playerToken: guest.playerToken,
        gameType: 'mostlikely',
        data: { prompt: 'Who forgets they are unmuted on Zoom?' },
      }),
    });
    assert.equal(qRes.status, 200);
    const qBody = await qRes.json();
    assert.equal(qBody.state.customQuestions.length, 1);
    assert.equal(qBody.state.customQuestions[0].gameType, 'mostlikely');
    assert.equal(qBody.state.customQuestions[0].preview, 'Who forgets they are unmuted on Zoom?');
    assert.equal(qBody.state.customQuestions[0].playerId, undefined);
    assert.equal(qBody.state.customQuestions[0].displayName, undefined);

    // State exposes only anonymous preview + id, zero author metadata
    const stateRes = await fetch(
      `${base}/api/rooms/${host.roomCode}/state?playerId=${host.playerId}&playerToken=${host.playerToken}`,
    );
    const stateData = await stateRes.json();
    assert.equal(stateData.state.customQuestions.length, 1);
    assert.equal(stateData.state.customQuestions[0].preview, 'Who forgets they are unmuted on Zoom?');
    assert.equal('playerId' in stateData.state.customQuestions[0], false);
    assert.equal('author' in stateData.state.customQuestions[0], false);

    // Start in room_only mode -> caps totalRounds to 1 and uses our custom prompt
    const started = await fetch(`${base}/api/rooms/${host.roomCode}/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId: host.playerId, playerToken: host.playerToken }),
    });
    assert.equal(started.status, 200);
    const startedData = await started.json();
    assert.equal(startedData.state.totalRounds, 1);
    assert.equal(startedData.state.game.prompt, 'Who forgets they are unmuted on Zoom?');

    // Admin endpoints require authentication
    const unauthAdmin = await fetch(`${base}/api/admin/questions`);
    assert.equal(unauthAdmin.status, 401);

    const badLogin = await fetch(`${base}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'wrong' }),
    });
    assert.equal(badLogin.status, 401);

    const goodLogin = await fetch(`${base}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'secret-admin-password' }),
    });
    assert.equal(goodLogin.status, 200);
    const loginPayload = await goodLogin.json();
    assert.equal(loginPayload.authenticated, true);
    assert.ok(loginPayload.token);

    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${loginPayload.token}`,
    };

    // Admin lists stored custom questions
    const listRes = await fetch(`${base}/api/admin/questions?gameType=mostlikely`, {
      headers: authHeaders,
    });
    assert.equal(listRes.status, 200);
    const listPayload = await listRes.json();
    assert.equal(listPayload.questions.length, 1);
    const storedId = listPayload.questions[0].id;
    assert.equal(listPayload.questions[0].data.prompt, 'Who forgets they are unmuted on Zoom?');

    // Admin edits the stored question
    const patchRes = await fetch(`${base}/api/admin/questions/${storedId}`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({
        data: { prompt: 'Who always sends a 3-word reply?' },
        enabled: true,
      }),
    });
    assert.equal(patchRes.status, 200);
    const patchPayload = await patchRes.json();
    assert.equal(patchPayload.question.data.prompt, 'Who always sends a 3-word reply?');

    // A second room using questionSource='custom' picks up the edited persistent question!
    const host2 = await (
      await fetch(`${base}/api/rooms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'HostTwo' }),
      })
    ).json();
    const guest2 = await (
      await fetch(`${base}/api/rooms/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: host2.roomCode, name: 'GuestTwo' }),
      })
    ).json();
    await fetch(`${base}/api/rooms/${host2.roomCode}/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        playerId: host2.playerId,
        playerToken: host2.playerToken,
        gameType: 'mostlikely',
        gameOptions: { rounds: 3, questionSource: 'custom' },
      }),
    });
    await fetch(`${base}/api/rooms/${host2.roomCode}/ready`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId: host2.playerId, playerToken: host2.playerToken, ready: true }),
    });
    await fetch(`${base}/api/rooms/${host2.roomCode}/ready`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId: guest2.playerId, playerToken: guest2.playerToken, ready: true }),
    });
    const start2 = await (
      await fetch(`${base}/api/rooms/${host2.roomCode}/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playerId: host2.playerId, playerToken: host2.playerToken }),
      })
    ).json();
    assert.equal(start2.state.totalRounds, 1);
    assert.equal(start2.state.game.prompt, 'Who always sends a 3-word reply?');

    // Admin disables and then deletes the question
    const disableRes = await fetch(`${base}/api/admin/questions/${storedId}`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ enabled: false }),
    });
    assert.equal(disableRes.status, 200);
    assert.equal((await disableRes.json()).question.enabled, false);

    const delRes = await fetch(`${base}/api/admin/questions/${storedId}`, {
      method: 'DELETE',
      headers: authHeaders,
    });
    assert.equal(delRes.status, 200);

    const afterDel = await (
      await fetch(`${base}/api/admin/questions`, { headers: authHeaders })
    ).json();
    assert.equal(afterDel.questions.length, 0);

    // Mixed and Built-in modes still start cleanly with 0 custom questions
    const host3 = await (
      await fetch(`${base}/api/rooms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'HostThree' }),
      })
    ).json();
    const guest3 = await (
      await fetch(`${base}/api/rooms/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: host3.roomCode, name: 'GuestThree' }),
      })
    ).json();
    await fetch(`${base}/api/rooms/${host3.roomCode}/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        playerId: host3.playerId,
        playerToken: host3.playerToken,
        gameType: 'mostlikely',
        gameOptions: { rounds: 3, questionSource: 'mixed' },
      }),
    });
    await fetch(`${base}/api/rooms/${host3.roomCode}/ready`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId: host3.playerId, playerToken: host3.playerToken, ready: true }),
    });
    await fetch(`${base}/api/rooms/${host3.roomCode}/ready`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId: guest3.playerId, playerToken: guest3.playerToken, ready: true }),
    });
    const startMixed = await (
      await fetch(`${base}/api/rooms/${host3.roomCode}/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playerId: host3.playerId, playerToken: host3.playerToken }),
      })
    ).json();
    assert.equal(startMixed.state.totalRounds, 3);
    assert.ok(startMixed.state.game.prompt);
  } finally {
    await closeAll();
  }
});
