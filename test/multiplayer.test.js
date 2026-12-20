'use strict';

const assert = require('node:assert/strict');
const { once } = require('node:events');
const { test } = require('node:test');
const { io: connect } = require('socket.io-client');
const { createGame, penalizedLength } = require('../server');
const bank = require('../questions');

test('length penalties can only remove growth above ten segments', () => {
  assert.equal(penalizedLength(10, 1), 10);
  assert.equal(penalizedLength(10, 2), 10);
  assert.equal(penalizedLength(11, 2), 10);
  assert.equal(penalizedLength(12, 1), 11);
  assert.equal(penalizedLength(14, 2), 12);
});

function observe(socket) {
  const states = [];
  socket.on('state', state => states.push(state));
  return {
    socket,
    latest: () => states.at(-1),
    state(predicate) {
      const buffered = states.find(predicate);
      if (buffered) return Promise.resolve(buffered);
      return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          socket.off('state', onState);
          reject(new Error('Expected state did not arrive. Last state: ' + JSON.stringify(states.at(-1))));
        }, 5000);
        function onState(state) {
          if (!predicate(state)) return;
          clearTimeout(timeout);
          socket.off('state', onState);
          resolve(state);
        }
        socket.on('state', onState);
      });
    },
    ack: (event, ...args) => socket.timeout(2500).emitWithAck(event, ...args),
  };
}

const phase = (name, round) => state => state.phase === name && state.round === round;
const findPlayer = (state, id) => state.players.find(player => player.id === id);

function checkHiddenAnswer(state) {
  assert.equal(Object.hasOwn(state, 'result'), false);
  assert.equal(Object.hasOwn(state, 'correct'), false);
  assert.equal(Object.hasOwn(state, 'explanation'), false);
  assert.deepEqual(state.fruits.map(fruit => fruit.letter), ['A', 'B', 'C', 'D']);
  assert.equal(new Set(state.fruits.map(fruit => fruit.label)).size, 4);
  assert.equal(new Set(state.fruits.map(fruit => fruit.x + ',' + fruit.y)).size, 4);
  for (const fruit of state.fruits) assert.deepEqual(Object.keys(fruit).sort(), ['label', 'letter', 'x', 'y']);
}

function nearestPlayer(state, fruit) {
  const distance = ({ body: [[x,y]] }) => Math.abs(x - fruit.x) + Math.abs(y - fruit.y);
  return [...state.players].sort((a, b) => distance(a) - distance(b))[0];
}

async function steerToFruit(client, round, fruit) {
  const aligned = await client.state(state =>
    phase('race', round)(state) && findPlayer(state, client.socket.id).body[0]?.[0] === fruit.x);
  const [, y] = findPlayer(aligned, client.socket.id).body[0];
  client.socket.emit('turn', fruit.y < y ? 'up' : 'down');
}

test('playing host and three guests complete a server-authoritative ten-question match', { timeout: 55000 }, async t => {
  // Keep the scripted steering routes reachable while exercising the placement rules.
  function pickFruitCell(cells) {
    const x = cells[0].x < 16 ? 10 : 21;
    const y = cells[0].y < 11 ? 3 : 18;
    return cells.find(c => c.x === x && c.y === y) ??
      cells.find(c => c.x === x && c.y === y + 1);
  }
  const { server, io } = createGame({ preview: 250, skills: 500, race: 3250, reveal: 250, pickFruitCell });
  const clients = [];
  t.after(async () => {
    for (const client of clients) client.socket.disconnect();
    await io.close();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port;

  async function connectClient() {
    const socket = connect(url, { transports: ['websocket'], forceNew: true, reconnection: false });
    const client = observe(socket);
    clients.push(client);
    await once(socket, 'connect');
    return client;
  }

  const [host, ...guests] = await Promise.all(Array.from({ length: 5 }, connectClient));
  assert.equal((await fetch(url + '/questions.js')).status, 404);
  assert.equal((await fetch(url + '/server.js')).status, 404);

  assert.match((await host.ack('create', { name: '' })).error, /name/i);
  const created = await host.ack('create', { name: 'Host' });
  assert.equal(created.id, host.socket.id);
  const initialLobby = await host.state(state => phase('lobby', 0)(state) && state.players.length === 1);
  const { pin } = initialLobby;
  assert.match(pin, /^\d{6}$/);
  assert.equal(findPlayer(initialLobby, host.socket.id).name, 'Host');
  host.socket.emit('start');
  await host.ack('latency');
  assert.equal(host.latest().phase, 'lobby');
  const rejected = guests.at(-1);
  assert.match((await rejected.ack('join', { pin: '000000', name: 'Guest' })).error, /PIN/i);

  for (const [i, guest] of guests.slice(0, 3).entries()) {
    assert.equal((await guest.ack('join', { pin, name: 'P' + (i + 2) })).id, guest.socket.id);
  }
  assert.equal((await host.state(state => phase('lobby', 0)(state) && state.players.length === 4)).players.length, 4);
  assert.match((await rejected.ack('join', { pin, name: 'P5' })).error, /full/i);
  assert.equal(rejected.latest(), undefined);

  guests[0].socket.emit('start');
  await guests[0].ack('latency');
  assert.equal(guests[0].latest().phase, 'lobby');
  await guests[0].ack('latency', 82);
  await guests[1].ack('latency', -1);
  await host.ack('latency', 0);
  host.socket.emit('start');

  const opening = await host.state(phase('skills', 0));
  assert.equal(opening.stars.length, 2);
  const occupied = new Set();
  for (const { body } of opening.players) {
    assert.equal(body.length, 10);
    body.forEach(([x,y], i) => {
      assert.ok(x >= 0 && x < opening.width && y >= 0 && y < opening.height);
      assert.ok(!occupied.has(x + ',' + y));
      occupied.add(x + ',' + y);
      if (i) assert.equal(Math.abs(body[i-1][0] - x) + Math.abs(body[i-1][1] - y), 1);
    });
  }
  assert.equal(opening.fruits, undefined);
  assert.deepEqual(opening.players.map(p => p.pingMs), [0, 82, null, null]);
  assert.equal(opening.tickHz, 8);
  const activePlayers = [host, ...guests.slice(0, 3)];
  const scores = new Map(activePlayers.map(client => [client.socket.id, 0]));
  const prompts = new Set();
  const activeClients = activePlayers;
  let previous = [];
  for (let round = 1; round <= 10; round++) {
    if (round % 2 === 1) {
      const rush = await host.state(phase('skills', round - 1));
      assert.equal(rush.rush, (round + 1) / 2);
      assert.equal(rush.totalRushes, 5);
      assert.equal(rush.stars.length, 2);
      assert.equal(rush.fruits, undefined);
    }
    const preview = await host.state(phase('preview', round));
    assert.equal(preview.total, 10);
    assert.deepEqual(preview.stars, []);
    if (round === 3) assert.ok(preview.players.every(p => p.pingMs === null));
    checkHiddenAnswer(preview);
    for (const fruit of preview.fruits) {
      assert.ok(!previous.some(f => f.x === fruit.x && f.y === fruit.y));
    }
    previous = preview.fruits;
    assert.ok(!prompts.has(preview.prompt));
    prompts.add(preview.prompt);
    const [, answer, ...distractorsAndExplanation] = bank.find(([prompt]) => prompt === preview.prompt);
    const explanation = distractorsAndExplanation.pop();
    assert.deepEqual(preview.fruits.map(fruit => fruit.label).sort(), [answer, ...distractorsAndExplanation].sort());
    const correct = preview.fruits.find(fruit => fruit.label === answer);

    if (round === 1) {
      const first = findPlayer(preview, guests[0].socket.id);
      guests[0].socket.emit('turn', 'left');
      guests[0].socket.emit('turn', { toString: null });
      await guests[0].ack('latency');
      const hostingPlayer = findPlayer(preview, host.socket.id);
      const guestMoved = await host.state(state => phase('race', round)(state) &&
        findPlayer(state, first.id).body[0]?.[0] === first.body[0][0] - 1);
      assert.equal(findPlayer(guestMoved, first.id).body[0][1], first.body[0][1]);

      // Deliberately turn after the guest has moved. Separate clients need not
      // send commands on the same tick.
      host.socket.emit('turn', 'down');
      const hostMoved = await host.state(state => phase('race', round)(state) &&
        findPlayer(state, hostingPlayer.id).body[0]?.[1] === hostingPlayer.body[0][1] + 1);
      const [head, neck] = findPlayer(hostMoved, hostingPlayer.id).body;
      assert.deepEqual(neck, [head[0], head[1] - 1]);
      host.socket.emit('turn', 'right');
    }

    const race = await host.state(phase('race', round));
    checkHiddenAnswer(race);

    let winner;
    let reward = 0;
    if (round === 1 || round === 10) {
      winner = nearestPlayer(preview, correct);
      const client = activePlayers.find(candidate => candidate.socket.id === winner.id);
      await steerToFruit(client, round, correct);
      reward = round === 10 ? 200 : 100;
      scores.set(winner.id, scores.get(winner.id) + reward);
    } else if (round === 2) {
      // Check penalties on snakes that haven't earned growth in round one.
      const wrong = preview.fruits.find(fruit => fruit.label !== answer && nearestPlayer(preview, fruit).score === 0);
      const player = nearestPlayer(preview, wrong);
      const client = activePlayers.find(candidate => candidate.socket.id === player.id);
      await steerToFruit(client, round, wrong);
      scores.set(player.id, scores.get(player.id) - 30);
      const penalized = await host.state(state => phase('race', round)(state) &&
        findPlayer(state, player.id).score === scores.get(player.id));
      const afterPenalty = findPlayer(penalized, player.id);
      assert.equal(afterPenalty.body.length, 10);
      assert.ok(afterPenalty.stunned > penalized.now);
      const next = await host.state(state => phase('race', round)(state) && state.now > penalized.now);
      assert.deepEqual(findPlayer(next, player.id).body, afterPenalty.body);
      const remaining = preview.fruits.filter(f => f.letter !== wrong.letter);
      for (const participant of activeClients) {
        const updated = await participant.state(state => state.now === penalized.now && phase('race', round)(state));
        assert.deepEqual(updated.fruits, remaining);
      }
      assert.deepEqual(next.fruits, remaining);

      // The two snakes in the other row keep moving toward one another.
      const other = preview.players.find(other =>
        other.body[0][1] !== player.body[0][1] && other.score === 0);
      const collision = await host.state(state => phase('race', round)(state) &&
        findPlayer(state, other.id).respawn > state.now);
      assert.deepEqual(findPlayer(collision, other.id).body, []);
      const respawned = await host.state(state => phase('race', round)(state) &&
        state.now > collision.now && findPlayer(state, other.id).body.length > 0);
      assert.equal(findPlayer(respawned, other.id).body.length, 10);
      assert.equal(findPlayer(respawned, other.id).score, scores.get(other.id));
    }

    const result = await host.state(phase('reveal', round));
    assert.equal(result.result.correct, answer);
    assert.equal(result.result.letter, correct.letter);
    assert.equal(result.result.explanation, explanation);
    assert.equal(result.result.points, reward);
    assert.equal(result.result.winner, winner?.name);
    for (const client of activeClients) {
      const received = await client.state(state => phase('reveal', round)(state) && state.now === result.now);
      assert.deepEqual(received, result);
    }
    for (const player of result.players) assert.equal(player.score, scores.get(player.id));
  }

  const finished = await host.state(phase('finished', 10));
  assert.equal(finished.players.length, 4);
  assert.equal(finished.players.reduce((sum, player) => sum + player.score, 0), 270);
  assert.equal(finished.fruits, undefined);
  host.socket.emit('start');
  const replay = await host.state(state => state.phase === 'ready' && state.now >= finished.now);
  assert.ok(replay.players.every(p => p.body.length === 10));
  const playerClosed = once(guests[0].socket, 'closed');
  host.socket.disconnect();
  await playerClosed;
});

