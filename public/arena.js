'use strict';

function createArena(board, demo) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const compact = matchMedia('(max-width: 760px)');
  const grass = document.createElement('canvas');
  grass.width = 960;
  grass.height = 660;
  const lawn = grass.getContext('2d');
  for (let y = 0; y < 22; y++) {
    for (let x = 0; x < 32; x++) {
      lawn.fillStyle = (x+y)%2 ? '#d7d9cd' : '#e1e3d9';
      lawn.fillRect(x*30, y*30, 30, 30);
      if ((x*37+y*23)%31 === 7) {
        lawn.fillStyle = '#736d7a21';
        lawn.fillRect(x*30+9,y*30+12,3,5);
        lawn.fillRect(x*30+15,y*30+10,3,5);
      }
    }
  }

  let current, previous, started, request;
  let screenName = 'home';
  let bursts = [];
  const mix = (a,b,t) => a + (b-a)*t;
  const center = n => (n+.5)*30;
  function update(old, next) {
    const sameRound = old && old.round === next.round && old.rush === next.rush && old.pin === next.pin && next.phase !== 'finished';
    if (!sameRound) bursts = [];
    previous = sameRound ? old : null;
    current = next;
    started = performance.now();
    if (previous && !reduced.matches) {
      for (const p of next.players) {
        const before = old.players.find(o => o.id === p.id);
        if (!before || !p.online) continue;
        const crash = before.body.length && !p.body.length;
        const spawn = !before.body.length && p.body.length;
        const pickup = p.score !== before.score || p.used !== before.used ||
          (next.stars?.length < old.stars?.length && old.stars.some(s => s.x === p.body[0]?.[0] && s.y === p.body[0]?.[1]));
        if (crash || spawn || pickup) {
          const [x,y] = (crash ? before : p).body[0];
          bursts.push({ x:center(x), y:center(y), color:pickup ? '#ffdc44' : p.color, at:started });
        }
      }
    }
    if (reduced.matches && screenName === 'game') paint(started);
  }

  function disc(c, x, y, r, color) {
    c.fillStyle = color;
    c.beginPath();
    c.arc(x,y,r,0,Math.PI*2);
    c.fill();
  }

  function snake(c, player, before, t, time) {
    if (!player.body.length) return;
    const [head, neck] = player.body;
    const old = before?.body;
    const travel = old?.length ? Math.abs(old[0][0]-head[0])+Math.abs(old[0][1]-head[1]) : 0;
    // Trim the old tail and extend the new head along the actual grid path.
    let body = player.body;
    if (t < 1 && travel && travel <= 2 && old.length === body.length) {
      const path = body.slice(0,travel).concat(old);
      const offset = (1-t)*travel;
      const start = Math.floor(offset);
      const f = offset-start;
      const at = i => path[i].map((v,j) => mix(v,path[i+1]?.[j] ?? v,f));
      body = [at(start), ...path.slice(start+1,start+body.length), at(start+body.length-1)];
    }
    const pts = body.map(([x,y]) => [center(x),center(y)]);
    const [x,y] = pts[0];
    const stunned = player.stunned > current?.now;
    c.save();
    c.lineCap = c.lineJoin = 'round';
    c.beginPath();
    c.moveTo(x,y);
    for (let i=1; i<pts.length-1; i++) {
      const [a,b] = pts[i], [d,e] = pts[i+1];
      c.quadraticCurveTo(a,b,(a+d)/2,(b+e)/2);
    }
    c.lineTo(...pts.at(-1));
    c.lineWidth = 26;
    c.strokeStyle = '#22493755';
    c.shadowColor = '#35502945';
    c.shadowOffsetY = 4;
    c.stroke();
    c.shadowColor = 'transparent';
    c.lineWidth = 23;
    c.strokeStyle = player.color;
    c.stroke();
    c.translate(x,y);
    c.rotate(Math.atan2(head[1]-neck[1],head[0]-neck[0]));
    if (!stunned && time%2200 < 310 && time > 0) {
      c.strokeStyle = '#d5385e';
      c.lineWidth = 2.5;
      c.stroke(new Path2D('M10 0H21L25 -3M21 0L25 3'));
    }
    disc(c,0,0,15,player.color);
    for (const side of [-1,1]) {
      disc(c,4,side*7.4,6.3,'#fff');
      disc(c,stunned ? 3 : 6,side*7.4,3.35,'#162c54');
      disc(c,6.8,side*7.4-1.3,1,'white');
    }
    if (stunned) {
      c.rotate(time/220);
      for (let i=0;i<3;i++) {
        c.rotate(2*Math.PI/3);
        drawToken(c,'star',21,0,12);
      }
    }
    c.restore();
  }

  function fruit(c, item, correct, time, showLabel) {
    const colors = { A:'#dc3453', B:'#8749ce', C:'#e4740e', D:'#276cc7' };
    const x = center(item.x), y = center(item.y);
    c.save();
    c.translate(x,y);
    if (correct) disc(c,0,0,23,'#fff8b5');
    c.fillStyle = '#47792266';
    c.beginPath();
    c.ellipse(0,14,13,3,0,0,Math.PI*2);
    c.fill();
    c.translate(0,Math.sin(time/340+item.x)*1.5);
    if (item.label && compact.matches) c.scale(1.45,1.45);
    c.fillStyle = '#247540';
    c.fill(new Path2D('M0 -8 Q-1 -23 13 -21 Q12 -10 0 -10 M-2 -9 L-6 -18 -3 -19 1 -9'));
    const apple = new Path2D('M0 -11 C-20 -20 -18 9 -7 13 Q-4 15 0 13 C16 19 23 -19 0 -11');
    c.strokeStyle = 'white';
    c.lineWidth = 2;
    c.stroke(apple);
    c.fillStyle = colors[item.letter];
    c.fill(apple);
    disc(c,-9,-6,2.2,'#ffffffaa');
    c.fillStyle = '#fff';
    c.font = '900 18px system-ui';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(item.letter,0,1);
    c.restore();
    if (!showLabel) return;
    c.font = 'bold 18px system-ui';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    const w = Math.min(270,c.measureText(item.label).width+24);
    const cx = Math.max(w/2+3, Math.min(board.width-w/2-3,x));
    c.fillStyle = correct ? '#126548' : '#183757ed';
    c.beginPath();
    c.roundRect(cx-w/2,y-53,w,29,13);
    c.fill();
    c.fillStyle = 'white';
    c.fillText(item.label,cx,y-39,w-16);
  }

  // A shell can bounce halfway through a tick and return to the same coordinate.
  function shellAxis(from, to, size, t) {
    if (from !== to) return mix(from, to, t);
    const wall = from === 1 ? 0 : from === size-2 ? size-1 : from;
    return mix(from, wall, 1-Math.abs(2*t-1));
  }

  function paint(now) {
    const time = reduced.matches ? 0 : now;
    if (screenName === 'home') {
      const c = demo.getContext('2d');
      c.save();
      c.clearRect(0,0,demo.width,demo.height);
      c.scale(1.6,1.6);
      const wiggle = Math.sin(time/850)*.35;
      snake(c,{color:'#3669f6',body:[[6+wiggle,1],[5,1],[4,1],[4,2],[3,2],[2,2],[2,1],[1,1]]},null,1,time);
      snake(c,{color:'#ef4765',body:[[13-wiggle,1],[14,1],[15,1],[15,0],[16,0],[17,0],[17,1],[18,1]]},null,1,time+500);
      for (const x of [8,11]) drawToken(c,'coin',center(x),center(1)+Math.sin(time/240+x)*3,37);
      c.restore();
    } else if (screenName === 'game' && current) {
      const c = board.getContext('2d');
      const t = reduced.matches ? 1 : Math.min(1,Math.max(0,now-started)*current.tickHz/1000);
      c.drawImage(grass,0,0);
      for (const s of current.stars) drawToken(c,'coin',center(s.x),center(s.y)+Math.sin(time/220+s.x)*2,compact.matches ? 44 : 34);
      for (const f of current.fruits ?? []) fruit(c,f,f.letter===current.result?.letter,time,!compact.matches);
      for (const p of current.players) snake(c,p,previous?.players.find(o=>o.id===p.id),t,time);
      current.shells.forEach((s,i) => {
        const old = previous?.shells[i] ?? s;
        const moving = old.x !== s.x || old.y !== s.y;
        const x = moving ? shellAxis(old.x,s.x,current.width,t) : s.x;
        const y = moving ? shellAxis(old.y,s.y,current.height,t) : s.y;
        drawToken(c,'shell',center(x),center(y),30);
      });
      bursts = bursts.filter(b => now-b.at < 420);
      for (const b of bursts) {
        const progress = (now-b.at)/420;
        const radius = 12+progress*38;
        for (let i=0;i<12;i++) {
          const angle = i*Math.PI/6;
          disc(c,b.x+radius*Math.cos(angle),b.y+radius*Math.sin(angle),4*(1-progress),i%2 ? 'white' : b.color);
        }
      }
    }
  }

  function animate(now) {
    paint(now);
    if (!reduced.matches && (screenName==='home' || screenName==='game')) request = requestAnimationFrame(animate);
  }
  function screen(name) {
    cancelAnimationFrame(request);
    screenName = name;
    request = requestAnimationFrame(animate);
  }
  reduced.addEventListener('change', () => screen(screenName));
  document.getElementById('coin').addEventListener('load', () => paint(performance.now()));
  screen('home');
  return { update, screen };
}
