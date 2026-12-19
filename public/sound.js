'use strict';

function createSound(button) {
  let audio;
  let enabled = true;
  try { enabled = localStorage.getItem('snakenet.sound') !== 'off'; } catch {}
  button.setAttribute('aria-pressed', String(enabled));

  function unlock() {
    if (!enabled || !window.AudioContext) return;
    audio ??= new AudioContext();
    if (audio.state === 'suspended') audio.resume().catch(() => {});
  }
  document.addEventListener('pointerdown', unlock);
  document.addEventListener('keydown', unlock);

  function play(notes, duration = .075, type = 'sine') {
    if (!enabled || audio?.state !== 'running' || document.hidden) return;
    notes.forEach((hz, index) => {
      const start = audio.currentTime + index * duration;
      const oscillator = audio.createOscillator();
      const gain = audio.createGain();
      oscillator.type = type;
      oscillator.frequency.value = hz;
      gain.gain.setValueAtTime(0,start);
      gain.gain.linearRampToValueAtTime(.085,start+.008);
      gain.gain.exponentialRampToValueAtTime(.0001,start+duration*1.8);
      oscillator.connect(gain).connect(audio.destination);
      oscillator.start(start);
      oscillator.stop(start+duration*1.8);
    });
  }

  button.onclick = () => {
    enabled = !enabled;
    button.setAttribute('aria-pressed', String(enabled));
    try { localStorage.setItem('snakenet.sound', enabled ? 'on' : 'off'); } catch {}
    if (enabled) {
      unlock();
      play([523,784]);
    } else if (audio) {
      audio.close().catch(() => {});
      audio = null;
    }
  };

  function update(old, next, id) {
    if (!enabled || !old) return;
    if (next.phase !== old.phase) {
      if (next.phase === 'finished') play([392,523,659,784,1047],.12,'triangle');
      if (next.phase === 'skills' || next.phase === 'race') play([523,784],.08);
      if (next.phase === 'reveal') play(next.result.winner ? [659,784,1047] : [392,330],.1);
      if (next.phase === 'preview' || next.phase === 'ready') play([440]);
      return;
    }
    if (['ready','preview'].includes(next.phase)) {
      if (Math.ceil((old.deadline-old.now)/1000) > Math.ceil((next.deadline-next.now)/1000)) play([440]);
      return;
    }
    if (!['skills','race'].includes(next.phase)) return;
    const p = next.players.find(p => p.id === id);
    const before = old.players.find(p => p.id === id);
    if (!before || !p) return;
    if (before.body.length && !p.body.length) play([294,196,98],.075,'triangle');
    else if (!before.body.length && p.body.length) play([392,523]);
    else if (p.score < before.score) play([330,220],.12,'triangle');
    else if (p.stunned > before.stunned) play([247,165,247],.085,'triangle');
    else if (p.used && !before.used) play([440,659,880,1319],.055,'triangle');
    else if (next.stars.length < old.stars.length && old.stars.some(s =>
      s.x === p.body[0]?.[0] && s.y === p.body[0]?.[1])) play([784,1175],.07);
  }
  return { update };
}
