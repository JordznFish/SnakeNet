'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const Module = require('node:module');
const { test } = require('node:test');

class FakeIO extends EventEmitter {
  constructor() {
    super();
    this.states = [];
  }

  to() {
    return {
      emit: (event, data) => {
        if (event === 'state') this.states.push(structuredClone(data));
      },
    };
  }

  in() {
    return { socketsLeave() {} };
  }
}

class FakeSocket extends EventEmitter {
  constructor(id) {
    super();
    this.id = id;
  }

  join() {}
}

function loadGameWithoutInstalledPackages() {
  const originalLoad = Module._load;
  Module._load = function(request, parent, isMain) {
    if (request === 'express') {
      const express = () => {
        const app = () => {};
        app.use = () => {};
        return app;
      };
      express.static = () => () => {};
      return express;
    }
    if (request === 'socket.io') return { Server: FakeIO };
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    return require('../server');
  } finally {
    Module._load = originalLoad;
  }
}

function emitWithAck(socket, event, data) {
  let response;
  socket.emit(event, data, value => { response = value; });
  return response;
}

function waitFor(predicate, timeout = 1500) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const timer = setInterval(() => {
      const value = predicate();
      if (value) {
        clearInterval(timer);
        resolve(value);
      } else if (Date.now() - started >= timeout) {
        clearInterval(timer);
        reject(new Error('Timed out waiting for the host player to move.'));
      }
    }, 20);
  });
}

test('room creator is the first player and can steer', async t => {
  const { createGame } = loadGameWithoutInstalledPackages();
  const { server, io } = createGame({ preview: 0, race: 1000, reveal: 1000 });
  t.after(() => server.emit('close'));

  const host = new FakeSocket('host');
  const guest = new FakeSocket('guest');
  io.emit('connection', host);
  io.emit('connection', guest);

  assert.match(emitWithAck(host, 'create', { name: '' }).error, /name/i);
  assert.equal(emitWithAck(host, 'create', { name: 'Host' }).id, host.id);

  const lobby = io.states.at(-1);
  assert.equal(lobby.phase, 'lobby');
  assert.deepEqual(lobby.players.map(player => player.name), ['Host']);

  host.emit('start');
  assert.equal(io.states.at(-1).phase, 'lobby');

  assert.equal(emitWithAck(guest, 'join', { pin: lobby.pin, name: 'Guest' }).id, guest.id);
  host.emit('start');
  const preview = io.states.at(-1);
  const startingHost = preview.players.find(player => player.id === host.id);
  assert.equal(preview.phase, 'ready');
  assert.deepEqual(startingHost.body[0], [5, 5]);

  host.emit('turn', 'up');
  const moved = await waitFor(() => io.states.find(state => {
    // Players can queue a turn during the opening countdown.
    if (state.phase !== 'skills') return false;
    const player = state.players.find(candidate => candidate.id === host.id);
    return player?.body[0]?.[1] < startingHost.body[0][1] && player.body[0][0] === startingHost.body[0][0];
  }));
  assert.ok(moved.players.some(player => player.id === host.id));
});

function skillMatch(t, skill, count = 4) {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: 10000 });
  const { createGame } = loadGameWithoutInstalledPackages();
  const { server, io } = createGame({
    preview: 125, rollSkill: typeof skill === 'function' ? skill : () => skill,
    pickFruitCell: cells => cells.find(c => [10,21].includes(c.x) && [3,18].includes(c.y)) ?? cells[0],
  });
  t.after(() => server.emit('close'));
  const state = () => io.states.at(-1);
  function tick(steps = 1) {
    for (let i = 0; i < steps; i++) t.mock.timers.tick(125);
  }
  const clients = Array.from({ length: count }, (_, i) => {
    const socket = new FakeSocket('P' + i);
    io.emit('connection', socket);
    emitWithAck(socket, i ? 'join' : 'create', { name: socket.id, pin: state()?.pin });
    return socket;
  });
  clients[0].emit('start');
  tick();
  assert.equal(state().phase, 'skills');
  assert.equal(state().stars.length, Math.floor(count / 2));
  tick(5);
  return { clients, state, tick };
}

for (const count of [2, 3]) {
  test(count + ' players compete for a single central coin', t => {
    const { clients: [host], state, tick } = skillMatch(t, 'shell', count);
    const [coin] = state().stars;
    assert.ok([15,16].includes(coin.x) && [10,11].includes(coin.y));
    host.emit('turn', 'down');
    tick(coin.y - 5);
    host.emit('turn', 'right');
    tick(coin.x - 10);
    assert.equal(state().phase, 'preview');
    assert.equal(state().players[0].skill, 'shell');
    assert.ok(state().players.slice(1).every(p => !p.skill));
  });
}

test('all pickups end coin rush early and unused skills carry across questions', t => {
  const { clients, state, tick } = skillMatch(t, 'shell', 4);
  clients.forEach((s, i) => s.emit('turn', ['down', 'up', 'down', 'up'][i]));
  tick(5);
  assert.equal(state().phase, 'preview');
  assert.equal(state().round, 1);
  assert.deepEqual(state().stars, []);
  assert.deepEqual(state().players.map(p => p.skill), ['shell', 'shell', null, null]);
  const answer = require('../questions').find(q => q[0] === state().prompt)[1];
  const fruit = state().fruits.find(f => f.label === answer);
  const i = state().players.findIndex(p =>
    Math.abs(p.body[0][0] - fruit.x) === 5 && Math.abs(p.body[0][1] - fruit.y) === 2);
  clients[0].emit('useSkill');
  assert.equal(state().players[0].skill, 'shell');
  tick();
  tick(5);
  clients[i].emit('turn', fruit.y === 3 ? 'up' : 'down');
  tick(2);
  assert.equal(state().result.points, 100);
  assert.equal(state().players[i].score, 100);
  tick(24);
  assert.equal(state().round, 2);
  assert.equal(state().players[0].skill, 'shell');
});

for (const useFirst of [false, true]) {
  test(useFirst ? 'stealing after use does not refill the slot' : 'stealing the last star rerolls the held skill', t => {
    const rolls = ['shell', 'speed'];
    const { clients: [host], state, tick } = skillMatch(t, () => rolls.shift());
    host.emit('turn', 'down');
    tick(5);
    assert.equal(state().players[0].skill, 'shell');
    assert.deepEqual(state().stars, [{ x: 21, y: 11 }]);
    if (useFirst) host.emit('useSkill');
    host.emit('turn', 'right');
    tick(11);
    host.emit('turn', 'down');
    tick();
    assert.equal(state().phase, 'preview');
    assert.deepEqual(state().stars, []);
    assert.equal(state().players[1].collected, false);
    assert.equal(state().players[0].skill, useFirst ? null : 'speed');
    assert.equal(state().players[0].skillRoll, useFirst ? 1 : 2);
    tick();
    host.emit('useSkill');
    assert.equal(state().shells.length, useFirst ? 1 : 0);
    assert.equal(state().players[0].boostedUntil > state().now, !useFirst);
  });
}

test('death removes the held skill and a timeout clears remaining stars', t => {
  const { clients: [host], state, tick } = skillMatch(t, 'shell');
  host.emit('turn', 'down');
  tick(5);
  assert.equal(state().players[0].skill, 'shell');
  tick(12);
  const p = state().players[0];
  assert.equal(p.skill, null);
  assert.equal(p.collected, true);
  assert.deepEqual(p.body, []);
  host.emit('useSkill');
  tick(18);
  assert.equal(state().phase, 'preview');
  assert.deepEqual(state().stars, []);
  assert.deepEqual(state().shells, []);
});

test('a diagonal shell stuns for two seconds, reflects on each axis and persists', t => {
  const { clients: [host, guest], state, tick } = skillMatch(t, 'shell');
  host.emit('turn', 'down');
  guest.emit('turn', 'down');
  tick(2);
  guest.emit('turn', 'left');
  tick(3);
  host.emit('useSkill');
  host.emit('useSkill');
  tick();
  assert.deepEqual(state().shells, [{ x: 12, y: 12 }]);
  tick(3);
  assert.equal(state().players[1].stunned - state().now, 2000);
  const body = state().players[1].body;
  tick();
  assert.deepEqual(state().shells, [{ x: 20, y: 20 }]);
  tick();
  assert.deepEqual(state().shells, [{ x: 22, y: 20 }]);
  tick(5);
  assert.deepEqual(state().shells, [{ x: 30, y: 10 }]);
  tick(8);
  assert.deepEqual(state().players[1].body, body);
  tick();
  assert.notDeepEqual(state().players[1].body, body);
  tick(10);
  assert.equal(state().phase, 'preview');
  assert.equal(state().shells.length, 1);
  for (let i = 0; i < 300 && state().rush !== 2; i++) tick();
  assert.equal(state().rush, 2);
  assert.equal(state().phase, 'ready');
  assert.equal(state().shells.length, 1);
  assert.equal(state().players[0].used, false);
  // The persistent shell can stun the host on the way to the second coin.
  for (let i = 0; i < 35 && state().players[0].body[0]?.[0] !== 10; i++) tick();
  host.emit('turn', 'down');
  tick(6);
  assert.equal(state().players[0].skillRoll, 2);
  host.emit('useSkill');
  assert.equal(state().shells.length, 2);
});

test('speed lasts one second and cannot be triggered twice', t => {
  const { clients: [host], state, tick } = skillMatch(t, 'speed');
  host.emit('turn', 'down');
  tick(5);
  host.emit('turn', 'right');
  t.mock.timers.tick(1);
  host.emit('useSkill');
  const until = state().players[0].boostedUntil;
  assert.equal(until - state().now, 1000);
  t.mock.timers.tick(124);
  tick(3);
  host.emit('useSkill');
  assert.equal(state().players[0].boostedUntil, until);
  tick(4);
  assert.deepEqual(state().players[0].body[0], [26, 10]);
  tick();
  assert.deepEqual(state().players[0].body[0], [27, 10]);
});
