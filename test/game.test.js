import test from 'node:test';
import assert from 'node:assert/strict';
import { GameEngine, GameError } from '../src/gameEngine.js';
import { MemoryRoomStore, MongoRoomStore } from '../src/roomStore.js';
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
      const lt = filter?.updatedAt?.$lt;
      if (typeof lt === 'number') {
        for (const [k, v] of docs.entries()) {
          if (v.updatedAt < lt) {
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
