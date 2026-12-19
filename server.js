'use strict';

const express = require('express');
const { createServer } = require('node:http');
const { randomInt } = require('node:crypto');
const { networkInterfaces } = require('node:os');
const { join } = require('node:path');
const { Server } = require('socket.io');
const bank = require('./questions');

const WIDTH = 32;
const HEIGHT = 22;
const TICK = 125;
const ROUND_COUNT = 5;
const COLORS = ['#68f4bd', '#8cbbff', '#ff9bb6', '#ffe181'];
const DIRS = { up: [0,-1], down: [0,1], left: [-1,0], right: [1,0] };
const SPAWNS = [[5,5,1],[26,16,-1],[26,5,-1],[5,16,1]];
// All snakes spawn horizontally. Reserve both lanes for bodies, straight runs and respawns.
const SPAWN_ROWS = new Set(SPAWNS.map(([, y]) => y));
const same = (a,b) => a[0] === b[0] && a[1] === b[1];
const shuffle = items => {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
};

function fruitPositions(previous = [], pick = cells => cells[randomInt(cells.length)]) {
  const quadrants = [[], [], [], []];
  for (let y = 2; y < HEIGHT - 2; y++) {
    if (SPAWN_ROWS.has(y)) continue;
    for (let x = 2; x < WIDTH - 2; x++) {
      if (previous.some(f => f.x === x && f.y === y)) continue;
      const quadrant = (y >= HEIGHT / 2 ? 2 : 0) + (x >= WIDTH / 2 ? 1 : 0);
      quadrants[quadrant].push({ x, y });
    }
  }
  const positions = [];
  for (const cells of quadrants) {
    const valid = cells.filter(cell => positions.every(other =>
      Math.hypot(cell.x - other.x, cell.y - other.y) >= 5));
    positions.push(pick(valid));
  }
  return positions;
}

function createGame({ preview = 3000, race = 15000, reveal = 3000, questions = bank, pickFruitCell } = {}) {
  if (questions.length < ROUND_COUNT || questions.some(entry =>
    !Array.isArray(entry) || entry.length !== 6 ||
    entry.some(value => typeof value !== 'string' || !value.trim()) ||
    new Set(entry.slice(1, 5)).size !== 4)) {
    throw new Error('Supply at least five questions with four distinct answers and an explanation each.');
  }
  const app = express();
  app.use(express.static(join(__dirname, 'public')));
  const server = createServer(app);
  const io = new Server(server, { maxHttpBufferSize: 4096 });
  const rooms = new Map();

  function publish(room) {
    const question = room.question;
    io.to(room.pin).emit('state', {
      pin: room.pin, phase: room.phase, deadline: room.deadline, now: Date.now(),
      round: Math.min(room.index + 1, ROUND_COUNT), total: ROUND_COUNT, width: WIDTH, height: HEIGHT,
      reward: question?.reward, tickHz: 1000 / TICK,
      prompt: question?.prompt, fruits: question?.fruits,
      result: room.phase === 'reveal' ? room.result : undefined,
      players: [...room.players.values()].map(({ id, name, color, score, body, stunned, respawn, online }) =>
        ({ id, name, color, score, body, stunned, respawn, online })),
      event: room.event,
    });
  }

  function spawn(room, player) {
    const slots = [SPAWNS[player.slot], ...SPAWNS.filter((_, slot) => slot !== player.slot)];
    for (const [x,y,dx] of slots) {
      const body = Array.from({ length: Math.min(5, player.length) }, (_, i) => [x - dx*i,y]);
      const blocked = [...room.players.values()].some(other => other !== player &&
        other.body.some(cell => body.some(part => same(cell, part))));
      if (blocked) continue;
      Object.assign(player, { body, dir: [dx,0], pending: null, respawn: 0, stunned: 0 });
      return;
    }
  }

  function previewRound(room, now) {
    room.index++;
    if (room.index === ROUND_COUNT) {
      Object.assign(room, { phase: 'finished', question: null, deadline: 0, event: '' });
      return;
    }
    const [prompt, correct, ...rest] = room.deck[room.index];
    const explanation = rest.pop();
    const positions = fruitPositions(room.question?.positions, pickFruitCell);
    const fruits = shuffle([correct, ...rest]).map((label, i) =>
      ({ letter: 'ABCD'[i], label, ...positions[i] }));
    room.question = { prompt, positions, fruits, correct, explanation,
      reward: room.index === ROUND_COUNT - 1 ? 200 : 100 };
    Object.assign(room, { phase: 'preview', deadline: now + preview, event: '', result: null });
    for (const p of room.players.values()) p.body = [];
    for (const p of room.players.values()) if (p.online) spawn(room, p);
  }

  function revealRound(room, now, winner) {
    const { correct, explanation, fruits, reward } = room.question;
    room.result = { letter: fruits.find(f => f.label === correct).letter, correct, explanation,
      winner: winner?.name, points: winner ? reward : 0 };
    Object.assign(room, { phase: 'reveal', deadline: now + reveal, event: '' });
  }

  function move(room, now) {
    const players = [...room.players.values()].filter(p => p.online);
    for (const p of players) if (!p.body.length && now >= p.respawn) spawn(room, p);
    const moving = players.filter(p => p.body.length && now >= p.stunned).map(p => {
      p.dir = p.pending ?? p.dir;
      p.pending = null;
      const head = [p.body[0][0] + p.dir[0], p.body[0][1] + p.dir[1]];
      return { p, head, body: [head, ...p.body].slice(0, p.length) };
    });
    const stationary = players.filter(p => !moving.some(step => step.p === p));
    const crashed = moving.filter(step => {
      const { p, head: [x,y], head, body } = step;
      return x < 0 || x >= WIDTH || y < 0 || y >= HEIGHT ||
        body.slice(1).some(cell => same(cell, head)) ||
        stationary.some(other => other.body.some(cell => same(cell, head))) ||
        moving.some(other => other.p !== p && (other.body.some(cell => same(cell, head)) ||
          (same(head, other.p.body[0]) && same(other.head, p.body[0]))));
    });
    for (const step of moving) {
      const { p, body } = step;
      if (crashed.includes(step)) {
        Object.assign(p, { body: [], length: Math.max(2, p.length - 2), respawn: now + 750 });
        room.event = p.name + ' crashed. Respawning…';
      } else {
        p.body = body;
      }
    }
    for (const { p, head: [x,y] } of moving) {
      if (!p.body.length) continue;
      const fruit = room.question.fruits.find(f => f.x === x && f.y === y);
      if (!fruit) continue;
      if (fruit.label === room.question.correct) {
        p.score += room.question.reward;
        p.length += 2;
        revealRound(room, now, p);
        return;
      }
      room.question.fruits = room.question.fruits.filter(f => f !== fruit);
      p.score -= 30;
      p.length = Math.max(2, p.length - 1);
      p.body = p.body.slice(0, p.length);
      p.stunned = now + 1000;
      room.event = p.name + ' chose ' + fruit.letter + ' (−30).';
    }
  }

  const timer = setInterval(() => {
    const now = Date.now();
    for (const room of rooms.values()) {
      if (room.phase === 'preview' && now >= room.deadline) {
        Object.assign(room, { phase: 'race', deadline: room.deadline + race });
      } else if (room.phase === 'race') {
        if (now >= room.deadline) revealRound(room, room.deadline);
        else move(room, now);
      } else if (room.phase === 'reveal' && now >= room.deadline) {
        previewRound(room, room.deadline);
      } else if (room.phase === 'lobby' || room.phase === 'finished') continue;
      publish(room);
    }
  }, TICK);
  server.on('close', () => clearInterval(timer));

  io.on('connection', socket => {
    let room;
    let player;
    function alreadyInRoom() {
      return room && rooms.get(room.pin) === room;
    }
    socket.on('create', (data, ack) => {
      if (typeof ack !== 'function') return;
      if (alreadyInRoom()) return ack({ error: 'You already have a room.' });
      if (rooms.size >= 100) return ack({ error: 'The server has reached its room limit.' });
      const name = typeof data?.name === 'string' && data.name.trim();
      if (!name || name.length > 18) return ack({ error: 'Enter a name of 1–18 characters.' });
      let pin;
      do { pin = String(randomInt(100000, 1000000)); } while (rooms.has(pin));
      room = { pin, host: socket.id, players: new Map(), phase: 'lobby', index: -1 };
      player = { id: socket.id, name, slot: 0, color: COLORS[0], score: 0, length: 3, body: [], online: true };
      room.players.set(player.id, player);
      rooms.set(pin, room);
      socket.join(pin);
      ack({ id: socket.id });
      publish(room);
    });
    socket.on('join', (data, ack) => {
      if (typeof ack !== 'function') return;
      if (alreadyInRoom()) return ack({ error: 'You already have a room.' });
      const target = typeof data?.pin === 'string' && rooms.get(data.pin.trim());
      const name = typeof data?.name === 'string' && data.name.trim();
      if (!target) return ack({ error: 'Room PIN was not found.' });
      if (target.phase !== 'lobby') return ack({ error: 'This match has already started.' });
      if (target.players.size >= 4) return ack({ error: 'This room is full.' });
      if (!name || name.length > 18) return ack({ error: 'Enter a name of 1–18 characters.' });
      if ([...target.players.values()].some(p => p.name.toLowerCase() === name.toLowerCase())) {
        return ack({ error: 'That name is already taken.' });
      }
      const slot = SPAWNS.findIndex((_, i) => ![...target.players.values()].some(p => p.slot === i));
      room = target;
      player = { id: socket.id, name, slot, color: COLORS[slot], score: 0, length: 3, body: [], online: true };
      room.players.set(player.id, player);
      socket.join(room.pin);
      ack({ id: player.id });
      publish(room);
    });
    socket.on('start', () => {
      if (room?.host !== socket.id || !['lobby', 'finished'].includes(room.phase)) return;
      const online = [...room.players.values()].filter(p => p.online);
      if (online.length < 2) return;
      room.players = new Map(online.map(p => [p.id, p]));
      for (const p of online) Object.assign(p, { score: 0, length: 3 });
      room.index = -1;
      room.deck = shuffle(questions).slice(0, ROUND_COUNT);
      previewRound(room, Date.now());
      publish(room);
    });
    socket.on('turn', direction => {
      if (!alreadyInRoom() || !['preview','race'].includes(room.phase) || !player?.body.length ||
        player.pending || typeof direction !== 'string' || !Object.hasOwn(DIRS, direction)) return;
      const next = DIRS[direction];
      if (player.dir[0]*next[0] + player.dir[1]*next[1] === 0) player.pending = next;
    });
    socket.on('latency', ack => { if (typeof ack === 'function') ack(); });
    socket.on('disconnect', () => {
      if (!alreadyInRoom()) return;
      if (room.host === socket.id) {
        rooms.delete(room.pin);
        io.to(room.pin).emit('closed');
        io.in(room.pin).socketsLeave(room.pin);
      } else if (player) {
        if (room.phase === 'lobby') room.players.delete(player.id);
        else Object.assign(player, { online: false, body: [] });
        publish(room);
      }
    });
  });
  return { server, io };
}

if (require.main === module) {
  const port = Number(process.env.PORT ?? 3000);
  const bind = process.env.HOST ?? '0.0.0.0';
  const { server } = createGame();
  server.listen(port, bind, () => {
    const activePort = server.address().port;
    console.log('Host: http://' + (bind === '0.0.0.0' ? 'localhost' : bind) + ':' + activePort);
    if (bind === '0.0.0.0') {
      for (const address of Object.values(networkInterfaces()).flat()) {
        if (address.family === 'IPv4' && !address.internal) {
          console.log('Players: http://' + address.address + ':' + activePort);
        }
      }
    }
  });
}
module.exports = { createGame, fruitPositions };

