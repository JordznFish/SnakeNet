'use strict';

function monitorConnection(socket) {
  const element = id => document.getElementById(id);
  const panel = element('monitor');
  const mobile = matchMedia('(max-width: 760px)');
  panel.open = !mobile.matches;
  mobile.addEventListener('change', () => { panel.open = !mobile.matches; });

  const encoder = new TextEncoder();
  const history = [];
  let previousMs = null;
  let lastSample = 0;
  let downloaded = 0;
  let uploaded = 0;
  let rateStart = 0;

  function showPing(node, ms) {
    node.textContent = ms == null ? '—' : ms + ' ms';
    node.dataset.quality = ms == null ? '' : ms < 50 ? 'good' : ms < 150 ? 'fair' : 'slow';
  }

  function plot(now) {
    const canvas = element('net-history');
    const ctx = canvas.getContext('2d');
    const ceiling = Math.max(10, ...history.map(point => point.ms ?? 0));
    element('net-scale').textContent = '0–' + ceiling + ' ms';
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#c9e2cb';
    for (const y of [5, 45, 85]) ctx.fillRect(0, y, canvas.width, 2);
    ctx.strokeStyle = ctx.fillStyle = '#177852';
    ctx.lineWidth = 4;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    let last;
    for (const point of history) {
      if (point.ms == null) { last = undefined; continue; }
      const x = 596 - (now - point.at) * 592 / 30000;
      const y = 85 - point.ms * 80 / ceiling;
      if (last && point.at - last.at < 2000) ctx.lineTo(x, y);
      else ctx.moveTo(x, y);
      ctx.fillRect(x - 3, y - 3, 6, 6);
      last = point;
    }
    ctx.stroke();
  }

  function probe() {
    const start = performance.now();
    const engine = socket.io.engine;
    const transport = engine.transport.name === 'websocket' ? 'WebSocket' : 'HTTP polling';
    for (const id of ['transport', 'net-transport']) element(id).textContent = transport;
    socket.timeout(1500).emit('latency', previousMs, error => {
      if (!socket.connected || engine !== socket.io.engine || start <= lastSample) return;
      const ms = error ? null : Math.round(performance.now() - start);
      const jitter = ms == null || previousMs == null || start - lastSample >= 2000
        ? null : Math.abs(ms - previousMs);
      element('net-jitter').textContent = jitter == null ? '—' : jitter + ' ms';
      showPing(element('rtt'), ms);
      showPing(element('net-rtt'), ms);
      previousMs = ms;
      lastSample = start;
      history.push({ at: start, ms });
      while (history[0].at < start - 30000) history.shift();
      if (panel.open && !element('game').hidden) plot(start);
    });
  }

  // Count Socket.IO messages, including acknowledgements, before transport framing.
  function messageBytes(packet) {
    if (packet.type !== 'message') return 0;
    return typeof packet.data === 'string' ? encoder.encode(packet.data).length : packet.data.byteLength;
  }

  socket.on('connect', () => {
    const engine = socket.io.engine;
    engine.on('packet', packet => { downloaded += messageBytes(packet); });
    engine.on('packetCreate', packet => { uploaded += messageBytes(packet); });
    downloaded = uploaded = 0;
    rateStart = performance.now();
    probe();
  });
  socket.on('disconnect', () => {
    history.length = 0;
    previousMs = null;
    for (const id of ['rtt', 'net-rtt', 'transport', 'net-transport', 'net-jitter', 'net-down', 'net-up']) {
      element(id).textContent = '—';
    }
    plot(performance.now());
  });
  panel.addEventListener('toggle', () => { if (panel.open) plot(performance.now()); });
  setInterval(() => {
    if (!socket.connected) return;
    const now = performance.now();
    const elapsed = now - rateStart;
    // Decimal KB per second equals bytes per millisecond.
    const rate = bytes => (bytes / elapsed).toFixed(2) + ' KB/s';
    element('net-down').textContent = rate(downloaded);
    element('net-up').textContent = rate(uploaded);
    downloaded = uploaded = 0;
    rateStart = now;
    if (now - lastSample > 3000) previousMs = null;
    probe();
  }, 1000);
  return { showPing };
}
