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
const ROUND_COUNT = 10;
const QUESTIONS_PER_RUSH = 2;
const SHELL_STEPS_PER_TICK = 2; // 16 diagonal steps per second at 8 Hz.
const MIN_LENGTH = 10;
const START_LENGTH = MIN_LENGTH;
const penalizedLength = (length, loss) => Math.max(MIN_LENGTH, length - loss);
const SKILLS = ['shell', 'speed'];
const COLORS = ['#3669f6', '#ef4765', '#9451da', '#f58a18'];
const DIRS = { up: [0,-1], down: [0,1], left: [-1,0], right: [1,0] };
const SPAWNS = [[5,5,1],[26,16,-1],[26,5,-1],[5,16,1]];
// Tails bend into the fruit-free wall margin. Reserve the horizontal lanes too.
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

function createGame({ preview = 3000, skills = 5000, race = 15000, reveal = 3000, questions = bank,
  pickFruitCell, rollSkill = () => SKILLS[randomInt(SKILLS.length)] } = {}) {
  if (questions.length < ROUND_COUNT || questions.some(entry =>
    !Array.isArray(entry) || entry.length !== 6 ||
    entry.some(value => typeof value !== 'string' || !value.trim()) ||
    new Set(entry.slice(1, 5)).size !== 4)) {
    throw new Error('Supply at least ten questions with four distinct answers and an explanation each.');
  }
  const app = express();
  app.use(express.static(join(__dirname, 'public')));
  const server = createServer(app);
  const io = new Server(server, { maxHttpBufferSize: 4096 });
  const rooms = new Map();

  function publish(room) {
    const question = room.question;
    const now = Date.now();
    io.to(room.pin).emit('state', {
      pin: room.pin, phase: room.phase, deadline: room.deadline, now,
      round: Math.min(room.index + 1, ROUND_COUNT), total: ROUND_COUNT, width: WIDTH, height: HEIGHT,
      rush: ['ready', 'skills'].includes(room.phase) ? 1 + (room.index + 1) / QUESTIONS_PER_RUSH : null,
      totalRushes: Math.ceil(ROUND_COUNT / QUESTIONS_PER_RUSH),
      reward: question?.reward, tickHz: 1000 / TICK,
      prompt: question?.prompt, fruits: question?.fruits,
      stars: room.stars, shells: room.shells?.map(({ x, y }) => ({ x, y })),
      result: room.phase === 'reveal' ? room.result : undefined,
      players: [...room.players.values()].map(({ id, name, color, score, body, stunned, respawn, online,
        skill, skillRoll, collected, used, boostedUntil, pingMs, pingAt }) =>
        ({ id, name, color, score, body, stunned, respawn, online, skill, skillRoll, collected, used, boostedUntil,
          pingMs: online && now - pingAt < 3000 ? pingMs : null })),
      event: room.event,
    });
  }

  function spawn(room, player) {
    const slots = [SPAWNS[player.slot], ...SPAWNS.filter((_, slot) => slot !== player.slot)];
    for (const [x,y,dx] of slots) {
      const toWall = dx === 1 ? x : WIDTH - 1 - x;
      const towardCorner = y < HEIGHT / 2 ? -1 : 1;
      const body = Array.from({ length: Math.min(START_LENGTH, player.length) }, (_, i) => [
        x - dx * Math.min(i, toWall),
        y + towardCorner * Math.max(0, i - toWall),
      ]);
      const blocked = [...room.players.values()].some(other => other !== player &&
        other.body.some(cell => body.some(part => same(cell, part))));
      if (blocked) continue;
      Object.assign(player, { body, dir: [dx,0], pending: null, respawn: 0, stunned: 0 });
      return;
    }
  }

  function coinRush(room, now) {
    Object.assign(room, { phase: 'ready', deadline: now + preview, event: '', question: null, stars: [] });
    for (const p of room.players.values()) {
      Object.assign(p, { body: [], collected: false, used: false, boostedUntil: 0 });
    }
    const online = [...room.players.values()].filter(p => p.online);
    for (const p of online) spawn(room, p);
    const coinCount = Math.max(1, Math.floor(online.length / 2));
    if (coinCount === 1) {
      // Share the central four cells instead of favoring a fixed spawn slot.
      room.stars.push({ x: WIDTH / 2 - randomInt(2), y: HEIGHT / 2 - randomInt(2) });
    } else {
      // Two contested lanes. Alternate the one-tile advantage each rush.
      const offset = ((room.index + 1) / QUESTIONS_PER_RUSH) % 2;
      const x = Math.floor(WIDTH / 3);
      const y = HEIGHT / 2 - 1 + offset;
      room.stars.push({ x, y }, { x: WIDTH - 1 - x, y: HEIGHT - 1 - y });
    }
  }

  function previewRound(room, now) {
    room.stars = [];
    room.index++;
    if (room.index === ROUND_COUNT) {
      Object.assign(room, { phase: 'finished', question: null, deadline: 0, event: '', shells: [] });
      for (const p of room.players.values()) resetSkill(p);
      return;
    }
    const [prompt, correct, ...rest] = room.deck[room.index];
    const explanation = rest.pop();
    const positions = fruitPositions(room.lastPositions, pickFruitCell);
    room.lastPositions = positions;
    const fruits = shuffle([correct, ...rest]).map((label, i) =>
      ({ letter: 'ABCD'[i], label, ...positions[i] }));
    room.question = { prompt, fruits, correct, explanation,
      reward: room.index === ROUND_COUNT - 1 ? 200 : 100 };
    Object.assign(room, { phase: 'preview', deadline: now + preview, event: '', result: null });
    for (const p of room.players.values()) p.body = [];
    for (const p of room.players.values()) if (p.online) spawn(room, p);
  }

  function revealRound(room, now, winner, points = 0) {
    const { correct, explanation, fruits } = room.question;
    room.result = { letter: fruits.find(f => f.label === correct).letter, correct, explanation,
      winner: winner?.name, points };
    Object.assign(room, { phase: 'reveal', deadline: now + reveal, event: '' });
  }

  function resetSkill(p) {
    Object.assign(p, { collected: false, used: false, skill: null, skillRoll: 0, boostedUntil: 0 });
  }

  function checkShellHits(shell, players, now) {
    for (const p of players) {
      if (p.id === shell.launcher) continue;
      const touching = p.body.some(([x,y]) => x === shell.x && y === shell.y);
      if (!touching) shell.contacts.delete(p.id);
      else if (!shell.contacts.has(p.id)) {
        shell.contacts.add(p.id);
        // A returning shell must not trap a stunned player in a permanent loop.
        if (p.stunned <= now) p.stunned = now + 2000;
      }
    }
  }

  function move(room, now) {
    const players = [...room.players.values()].filter(p => p.online);
    for (const p of players) if (!p.body.length && now >= p.respawn) spawn(room, p);
    for (const shell of room.shells) {
      // Check each tile so a fast shell cannot skip a collision or a wall.
      for (let i = 0; i < SHELL_STEPS_PER_TICK; i++) {
        const hitX = shell.x + shell.dx < 0 || shell.x + shell.dx >= WIDTH;
        const hitY = shell.y + shell.dy < 0 || shell.y + shell.dy >= HEIGHT;
        if (hitX) shell.dx *= -1;
        if (hitY) shell.dy *= -1;
        if (hitX || hitY) shell.launcher = null;
        shell.x += shell.dx;
        shell.y += shell.dy;
        checkShellHits(shell, players, now);
      }
    }
    step(room, players, now, false);
    if (room.phase === 'reveal') return;
    if (players.some(p => p.boostedUntil > now)) step(room, players, now, true);
    if (room.phase === 'skills' && (!room.stars.length || players.every(p => p.collected))) {
      previewRound(room, now);
    }
  }

  function step(room, players, now, extra) {
    const moving = players.filter(p => p.body.length && now >= p.stunned &&
      (!extra || p.boostedUntil > now)).map(p => {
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
        Object.assign(p, { body: [], length: penalizedLength(p.length, 2), respawn: now + 750, skill: null });
        room.event = p.name + ' crashed. Respawning…';
      } else {
        p.body = body;
      }
    }
    for (const shell of room.shells) checkShellHits(shell, players, now);
    for (const { p, head: [x,y] } of moving) {
      if (!p.body.length) continue;
      if (room.phase === 'skills') {
        const index = room.stars.findIndex(s => s.x === x && s.y === y);
        if (index !== -1) {
          room.stars.splice(index, 1);
          p.collected = true;
          if (!p.used) {
            p.skill = rollSkill();
            p.skillRoll++; // A reroll can award the same item twice.
          }
        }
        continue;
      }
      const fruit = room.question.fruits.find(f => f.x === x && f.y === y);
      if (!fruit) continue;
      if (fruit.label === room.question.correct) {
        const points = room.question.reward;
        p.score += points;
        p.length += 2;
        revealRound(room, now, p, points);
        return;
      }
      room.question.fruits = room.question.fruits.filter(f => f !== fruit);
      p.score -= 30;
      p.length = penalizedLength(p.length, 1);
      p.body = p.body.slice(0, p.length);
      p.stunned = Math.max(p.stunned, now + 1000);
      room.event = p.name + ' chose ' + fruit.letter + ' (−30).';
    }
  }

  const timer = setInterval(() => {
    const now = Date.now();
    for (const room of rooms.values()) {
      if (room.phase === 'ready' && now >= room.deadline) {
        Object.assign(room, { phase: 'skills', deadline: now + skills });
      } else if (room.phase === 'skills') {
        if (now >= room.deadline) previewRound(room, now);
        else move(room, now);
      } else if (room.phase === 'preview' && now >= room.deadline) {
        Object.assign(room, { phase: 'race', deadline: room.deadline + race });
      } else if (room.phase === 'race') {
        if (now >= room.deadline) revealRound(room, room.deadline);
        else move(room, now);
      } else if (room.phase === 'reveal' && now >= room.deadline) {
        const completed = room.index + 1;
        if (completed < ROUND_COUNT && completed % QUESTIONS_PER_RUSH === 0) coinRush(room, room.deadline);
        else previewRound(room, room.deadline);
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
      player = { id: socket.id, name, slot: 0, color: COLORS[0], score: 0, length: START_LENGTH, body: [], online: true };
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
      player = { id: socket.id, name, slot, color: COLORS[slot], score: 0, length: START_LENGTH, body: [], online: true };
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
      Object.assign(room, { index: -1, lastPositions: [], shells: [] });
      for (const p of online) {
        resetSkill(p);
        Object.assign(p, { score: 0, length: START_LENGTH, body: [] });
      }
      coinRush(room, Date.now());
      room.deck = shuffle(questions).slice(0, ROUND_COUNT);
      publish(room);
    });
    socket.on('useSkill', () => {
      const now = Date.now();
      if (!alreadyInRoom() || !['skills','race'].includes(room.phase) || now >= room.deadline ||
          !player?.skill || !player.body.length || now < player.stunned) return;
      if (player.skill === 'shell') {
        const [x,y] = player.body[0];
        // Fire forward at 45 degrees, angling toward the center on the other axis.
        const dx = player.dir[0] || (x < WIDTH / 2 ? 1 : -1);
        const dy = player.dir[1] || (y < HEIGHT / 2 ? 1 : -1);
        room.shells.push({ x, y, dx, dy, launcher: player.id, contacts: new Set() });
      } else if (player.skill === 'speed') player.boostedUntil = now + 1000;
      player.skill = null;
      player.used = true;
      publish(room);
    });
    socket.on('turn', direction => {
      if (!alreadyInRoom() || !['ready','skills','preview','race'].includes(room.phase) || !player?.body.length ||
        player.pending || typeof direction !== 'string' || !Object.hasOwn(DIRS, direction)) return;
      const next = DIRS[direction];
      if (player.dir[0]*next[0] + player.dir[1]*next[1] === 0) player.pending = next;
    });
    socket.on('latency', (previousMs, ack) => {
      // The previous round trip travels with the next probe. Older clients send only an ack.
      if (typeof previousMs === 'function') return previousMs();
      if (typeof ack !== 'function') return;
      if (alreadyInRoom() && player?.online) {
        player.pingMs = Number.isInteger(previousMs) && previousMs >= 0 && previousMs <= 1500 ? previousMs : null;
        player.pingAt = Date.now();
      }
      ack();
    });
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
module.exports = { createGame, fruitPositions, penalizedLength };

