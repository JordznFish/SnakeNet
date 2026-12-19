'use strict';

const byId = id => document.getElementById(id);
const screens = ['home', 'lobby', 'game', 'finished'];
const socket = io();
const queryPin = new URLSearchParams(location.search).get('pin');
let identity;
let state;
let activeScreen = 'home';
let busy = false;
let seen;
let scoreSignature;
let lastRtt;
let received = 0;

if (/^[0-9]{6}$/.test(queryPin ?? '')) byId('pin').value = queryPin;

function setText(id, value) {
  const node = byId(id);
  if (node.textContent !== value) node.textContent = value;
}

function screen(id) {
  activeScreen = id;
  for (const name of screens) byId(name).hidden = id !== name;
  byId('leave').hidden = id === 'home';
}

function notice(message = '') {
  setText('notice', message);
  byId('notice').hidden = !message;
}

function setConnection() {
  byId('connection').dataset.connected = String(socket.connected);
  byId('connection').lastElementChild.textContent = socket.connected ? 'Connected' : 'Connecting…';
  byId('create').disabled = byId('join').disabled = busy || !socket.connected;
}

function reset(message) {
  identity = state = seen = scoreSignature = undefined;
  busy = false;
  screen('home');
  notice(message);
  setConnection();
}

function enter(event, data, role) {
  if (busy || !socket.connected) return;
  busy = true;
  setConnection();
  notice();
  socket.timeout(3500).emit(event, data, (error, response) => {
    busy = false;
    if (error || response?.error) {
      notice(response?.error ?? 'The room server did not respond. Try again.');
    } else {
      identity = { id: response.id, role };
    }
    setConnection();
  });
}

byId('create').onclick = () => enter('create', { name: byId('host-name').value.trim() }, 'host');
byId('join-form').onsubmit = event => {
  event.preventDefault();
  enter('join', { pin: byId('pin').value.trim(), name: byId('name').value.trim() }, 'player');
};
byId('leave').onclick = byId('done').onclick = () => {
  socket.disconnect();
  reset();
  socket.connect();
};
for (const id of ['start', 'replay']) byId(id).onclick = () => socket.emit('start');

byId('copy').onclick = async () => {
  const input = byId('invite-link');
  input.select();
  try {
    if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(input.value);
    else if (!document.execCommand('copy')) throw new Error('Copy unavailable');
    setText('copy-status', 'Link copied.');
  } catch {
    setText('copy-status', 'Link selected. Copy it to share.');
  }
};

socket.on('connect', () => { setConnection(); ping(); });
socket.on('disconnect', () => {
  if (identity) reset('Connection lost. Return to the lobby to join or host a new match.');
  lastRtt = undefined;
  setText('rtt', '—');
  setText('transport', '—');
  setConnection();
});
socket.on('closed', () => reset('The host closed the room.'));
socket.on('state', next => {
  if (!identity) return;
  state = next;
  received = performance.now();
  render();
});

function ping() {
  if (!socket.connected) return;
  const start = performance.now();
  socket.timeout(1500).emit('latency', error => {
    if (error) return;
    lastRtt = Math.round(performance.now() - start);
    setText('rtt', lastRtt + ' ms');
    setText('transport', socket.io.engine.transport.name === 'websocket' ? 'WebSocket' : 'HTTP polling');
  });
}
setInterval(ping, 2000);

function onlineCount() {
  return state.players.filter(player => player.online).length;
}

function renderLobby() {
  const hosting = identity.role === 'host';
  const count = onlineCount();
  setText('room-pin', state.pin);
  setText('invite-instructions', hosting ? 'Share this PIN with the players.' : 'Give the host a moment to start the match.');
  byId('invite').hidden = !hosting;
  byId('local-hint').hidden = !hosting || !['localhost', '127.0.0.1'].includes(location.hostname);
  const url = new URL(location.pathname, location.origin);
  url.searchParams.set('pin', state.pin);
  byId('invite-link').value = url.href;
  setText('lobby-count', count + ' / 4');
  setText('lobby-status', count < 2 ? 'At least two players are needed to start.' : hosting ? 'Ready to start.' : 'Waiting for the host.');
  byId('start').hidden = !hosting;
  byId('start').disabled = count < 2;
  byId('roster').replaceChildren(...state.players.map(player => playerRow(player)));
}

function playerRow(player, place) {
  const row = document.createElement('li');
  if (place !== undefined) {
    const rank = document.createElement('span');
    rank.className = 'rank';
    rank.textContent = place;
    row.append(rank);
  }
  const dot = document.createElement('span');
  dot.className = 'player-dot';
  dot.style.backgroundColor = player.color;
  const name = document.createElement('span');
  name.className = 'player-name';
  name.textContent = player.name + (player.id === identity.id ? ' (you)' : '') + (player.online ? '' : ' · offline');
  row.append(dot, name);
  if (place !== undefined) {
    const points = document.createElement('strong');
    points.textContent = player.score;
    row.append(points);
  }
  return row;
}

function scores(id) {
  const sorted = [...state.players].sort((a, b) => b.score - a.score);
  let place = 1;
  byId(id).replaceChildren(...sorted.map((player, i) => {
    if (i && sorted[i - 1].score !== player.score) place = i + 1;
    return playerRow(player, place);
  }));
  return sorted;
}

function renderAnswers() {
  byId('answers').replaceChildren(...state.fruits.map(fruit => {
    const item = document.createElement('div');
    item.className = 'answer';
    item.classList.toggle('correct', fruit.letter === state.result?.letter);
    const badge = document.createElement('b');
    badge.textContent = fruit.letter;
    const label = document.createElement('span');
    label.textContent = fruit.label;
    item.append(badge, label);
    return item;
  }));
}

function renderSkill(player) {
  const button = byId('skill');
  const active = ['skills', 'race'].includes(state.phase);
  const kind = player.skill || (player.double ? 'gold' : player.boostedUntil > state.now ? 'speed' : 'star');
  const names = { shell: 'Ricochet', speed: 'Speed ×2', gold: 'Points ×2', star: player.used ? 'Used' : player.collected ? 'Lost' : 'No skill' };
  const hints = { shell: 'Stun for 2s', speed: 'Boost for 1s', gold: 'Next correct answer' };
  button.disabled = !player.skill || !active || !player.body.length || player.stunned > state.now;
  setText('skill-name', names[kind]);
  setText('skill-key', player.skill ? (button.disabled ? 'On hold' : 'Space / Tap') :
    player.double ? 'Next correct' : kind === 'speed' ? 'Active' : state.round ? '—' : 'One per match');
  button.title = hints[kind] || (player.used ? 'Skill already used' : 'Grab another star to reroll');
  const c = byId('skill-icon').getContext('2d');
  c.clearRect(0, 0, 80, 80);
  c.globalAlpha = kind === 'star' ? .4 : 1;
  drawToken(c, kind, 40, 40, 80);
}

function renderGame() {
  const phaseNames = { ready: 'Ready', skills: 'Collect', preview: 'Read', race: 'Race', reveal: 'Reveal' };
  const phaseKey = state.round + ':' + state.phase + ':' + state.fruits?.length;
  const player = state.players.find(p => p.id === identity.id);
  const result = state.result;
  document.body.dataset.role = identity.role;
  setText('round-label', !state.round ? 'Star rush' : 'Question ' + state.round + ' / ' + state.total + (state.reward === 200 ? ' · Double points' : ''));
  setText('phase', phaseNames[state.phase]);
  setText('question', state.prompt ?? 'Grab a star. Steal another to reroll!');
  setText('game-pin', 'Room ' + state.pin);
  setText('arena-status', state.event || {ready:'Plan your route to a star.', skills: player?.used ? 'Steal stars to deny rivals. No extra uses!' : 'One slot. Use Space or tap once per match. Crashing loses your skill.', preview:'Plan your route.', race:'Catch the correct fruit.', reveal:'Answer revealed.'}[state.phase]);
  byId('controller').hidden = !player;
  if (player) {
    renderSkill(player);
    const condition = player.respawn > state.now ? ' · Respawning' : player.stunned > state.now ? ' · Paused' : '';
    byId('player-status').style.color = player.color;
    setText('player-status', player.name + ' · ' + player.score + ' points' + condition);
  }
  for (const button of directionButtons) button.disabled = !canSteer();
  const signature = JSON.stringify(state.players.map(p => [p.id, p.score, p.online]));
  if (scoreSignature !== signature) {
    scoreSignature = signature;
    scores('scores');
  }
  if (seen !== phaseKey) {
    seen = phaseKey;
    if (state.fruits) renderAnswers();
    else byId('answers').innerHTML = '<p>🐚 Ricochet · Stun for 2s</p><p>🍄 Red · Double speed for 1s</p><p>✨ Gold · Double your next correct score</p>';
    byId('reveal').hidden = !result;
    if (result) {
      setText('revealed-answer', result.letter + ' · ' + result.correct);
      setText('result', result.winner ? result.winner + ' captured it · +' + result.points + ' points' : 'Time ran out.');
      setText('explanation', result.explanation);
    }
  }
  draw(byId('board'), state);
  clock();
}

function render() {
  if (state.phase === 'lobby') {
    screen('lobby');
    renderLobby();
  } else if (state.phase === 'finished') {
    screen('finished');
    const ranked = scores('final-scores');
    const winners = ranked.filter(p => p.score === ranked[0].score);
    setText('winner', winners.length === 1 ? winners[0].name + ' wins!' : 'Tied for first · ' + winners.map(p => p.name).join(', '));
    byId('replay').hidden = identity.role !== 'host';
    byId('replay').disabled = onlineCount() < 2;
    setText('replay-status', onlineCount() < 2 ? 'A new match needs at least two connected players.' : '');
    seen = scoreSignature = undefined;
  } else {
    screen('game');
    renderGame();
  }
}

function clock() {
  if (activeScreen !== 'game' || !state) return;
  const remaining = Math.max(0, state.deadline - state.now - (performance.now() - received));
  setText('timer', String(Math.ceil(remaining / 1000)).padStart(2, '0') + 's');
  byId('timer').classList.toggle('urgent', state.phase === 'race' && remaining <= 4000);
}
setInterval(clock, 100);

function canSteer() {
  return socket.connected && state?.players.some(player => player.id === identity?.id && player.online) &&
    ['ready', 'skills', 'race', 'preview'].includes(state?.phase);
}

const directionButtons = [...document.querySelectorAll('[data-direction]')];
for (const button of directionButtons) {
  button.addEventListener('pointerdown', event => {
    if (event.button === 0 && canSteer()) socket.emit('turn', button.dataset.direction);
  });
  button.addEventListener('click', event => {
    if (event.detail === 0 && canSteer()) socket.emit('turn', button.dataset.direction);
  });
}
byId('skill').onclick = () => socket.emit('useSkill');
const keys = { ArrowUp:'up', ArrowDown:'down', ArrowLeft:'left', ArrowRight:'right', w:'up', s:'down', a:'left', d:'right' };
document.addEventListener('keydown', event => {
  if (event.code === 'Space' && activeScreen === 'game') {
    event.preventDefault();
    if (!event.repeat) byId('skill').click();
    return;
  }
  const direction = keys[event.key] ?? keys[event.key.toLowerCase()];
  if (!direction || !canSteer() || event.ctrlKey || event.metaKey || event.altKey) return;
  event.preventDefault();
  if (!event.repeat) socket.emit('turn', direction);
});

function drawToken(c, kind, x, y, size) {
  c.save();
  c.translate(x, y);
  c.scale(size / 32, size / 32);
  c.lineWidth = 1.5;
  c.strokeStyle = '#102026';
  c.lineJoin = 'round';
  function shape(path, color) {
    const outline = new Path2D(path);
    c.fillStyle = color;
    c.fill(outline);
    c.stroke(outline);
  }
  if (kind === 'star') {
    shape('M0 -15 L4 -5 15 -4 7 3 9 14 0 8 -9 14 -7 3 -15 -4 -4 -5 Z', '#ffc345');
    shape('M0 -9 L3 -2 8 -2 0 4 -6 -2 -3 -2 Z', '#fff3bc');
  } else if (kind === 'shell') {
    shape('M-14 6 Q-12 -13 0 -13 Q12 -13 14 6 Z', '#50dfca');
    shape('M-6 -6 L0 -10 6 -6 4 2 -4 2 Z', '#168781');
    shape('M-15 5 Q0 1 15 5 L13 10 Q0 14 -13 10 Z', '#dbfff0');
  } else {
    shape('M-5 -2 L5 -2 Q12 14 0 14 Q-12 14 -5 -2', '#fff3d7');
    shape('M-14 2 C-15 -19 15 -19 14 2 Q0 6 -14 2', kind === 'speed' ? '#ff504e' : '#ffc438');
    c.fillStyle = '#fff';
    c.font = 'bold 12px system-ui';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(kind === 'speed' ? '»' : '×2', 0, -4);
  }
  c.restore();
}

function draw(canvas, frame) {
  const c = canvas.getContext('2d');
  const { width, height } = canvas;
  const step = width / frame.width;
  c.fillStyle = '#0b191b';
  c.fillRect(0, 0, width, height);
  c.strokeStyle = '#193031';
  c.lineWidth = 1;
  c.beginPath();
  for (let x = step; x < width; x += step) { c.moveTo(x + .5, 0); c.lineTo(x + .5, height); }
  for (let y = step; y < height; y += step) { c.moveTo(0, y + .5); c.lineTo(width, y + .5); }
  c.stroke();

  for (const player of frame.players) {
    c.fillStyle = player.stunned > frame.now ? '#fff19a' : player.color;
    player.body.forEach(([x,y], i) => {
      c.globalAlpha = i === 0 ? 1 : .63;
      c.beginPath();
      c.roundRect(x*step+2, y*step+2, step-4, step-4, 5);
      c.fill();
    });
    c.globalAlpha = 1;
    if (player.body.length) {
      const [x,y] = player.body[0];
      c.fillStyle = '#0b191b';
      c.fillRect((x+.29)*step, (y+.39)*step, 4, 5);
      c.fillRect((x+.57)*step, (y+.39)*step, 4, 5);
    }
  }

  for (const star of frame.stars ?? []) drawToken(c, 'star', (star.x+.5)*step, (star.y+.5)*step, step);
  for (const fruit of frame.fruits ?? []) {
    const x = (fruit.x + .5)*step;
    const y = (fruit.y + .5)*step;
    const correct = fruit.letter === frame.result?.letter;
    const highlighted = correct ? '#68f4bd' : '#ffbd80';
    c.fillStyle = highlighted;
    c.beginPath();
    c.roundRect(x - 12, y - 11, 24, 23, 8);
    c.fill();
    c.fillRect(x - 1, y - 15, 3, 5);
    c.fillStyle = '#221b14';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = 'bold 16px system-ui';
    c.fillText(fruit.letter, x, y + 1);

    const label = fruit.letter + ' · ' + fruit.label;
    c.font = 'bold 19px system-ui';
    const pill = Math.min(290, c.measureText(label).width + 20);
    c.fillStyle = '#132526';
    c.beginPath();
    c.roundRect(x - pill/2, y - 48, pill, 29, 7);
    c.fill();
    c.fillStyle = highlighted;
    c.fillText(label, x, y - 33, pill - 12);
  }
  for (const shell of frame.shells ?? []) drawToken(c, 'shell', (shell.x+.5)*step, (shell.y+.5)*step, step);
}

draw(byId('demo-board'), {
  width: 32, height: 14,
  players: [
    { color:'#68f4bd', body:[[13,5],[12,5],[11,5],[10,5],[10,6],[10,7],[9,7],[8,7],[7,7],[7,8],[7,9],[6,9]] },
    { color:'#8cbbff', body:[[23,9],[24,9],[25,9],[25,8],[25,7],[24,7],[23,7],[22,7],[22,6],[22,5]] },
  ],
  fruits: [{ x:16,y:4,letter:'A',label:'TCP' }, { x:18,y:10,letter:'B',label:'UDP' }],
});

