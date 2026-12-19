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
        if (event === 'state') this.states.push(data);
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
  assert.equal(preview.phase, 'preview');
  assert.deepEqual(startingHost.body[0], [5, 5]);

  host.emit('turn', 'up');
  const moved = await waitFor(() => io.states.find(state => {
    // The first upward step can capture the correct fruit and immediately reveal it.
    if (state.phase !== 'race' && state.phase !== 'reveal') return false;
    const player = state.players.find(candidate => candidate.id === host.id);
    return player?.body[0]?.[1] < startingHost.body[0][1] && player.body[0][0] === startingHost.body[0][0];
  }));
  assert.ok(moved.players.some(player => player.id === host.id));
});
