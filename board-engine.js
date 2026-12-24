/* Study Buddy board engine.
 *
 * LESSON SCRIPT (plain JSON, board size 1280 x 720)
 * { scenes: [ { id, title, narration, estimatedDuration (seconds), actions: [...] } ] }
 * Actions are drawn in order. All accept optional "color".
 *   write | label | equationStep : { text, x, y, size }
 *   underline : { x, y, w }          box | highlight : { x, y, w, h }
 *   circle    : { x, y, r }          line | arrow    : { x1, y1, x2, y2 }
 *   line may use { points: [[x,y], ...] } for sketches.   clear : {}
 */
(function () {
  const W = 1280, H = 720, BG = '#13222c';
  const CHALK = '#eef7ff', SKY = '#38bdf8', PALE = '#bae6fd', YELLOW = '#fde68a', PINK = '#fda4af';
  const TEXT = ['write', 'label', 'equationStep'];
  const clamp = v => Math.max(0, Math.min(1, v));

  // Draw the first fraction p of a path made of straight segments.
  function stroke(ctx, pts, p) {
    const lens = pts.slice(1).map((b, i) => Math.hypot(b[0] - pts[i][0], b[1] - pts[i][1]));
    let left = lens.reduce((a, b) => a + b, 0) * p;
    let tip = pts[0];
    ctx.beginPath();
    ctx.moveTo(...tip);
    for (let i = 0; i < lens.length && left > 0; i++) {
      const f = Math.min(1, left / (lens[i] || 1));
      tip = [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * f, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * f];
      ctx.lineTo(...tip);
      left -= lens[i];
    }
    ctx.stroke();
    return tip;
  }

  function drawAction(ctx, a, p) {
    const color = a.color || CHALK;
    ctx.save();
    ctx.strokeStyle = ctx.fillStyle = color;
    ctx.lineWidth = 5;
    ctx.lineCap = ctx.lineJoin = 'round';
    let tip = null;
    if (TEXT.includes(a.type)) {
      let size = a.size || (a.type === 'label' ? 34 : 48);
      const setFont = () => ctx.font = `${size}px Kalam, "Comic Sans MS", cursive`;
      setFont();
      while (ctx.measureText(a.text).width > W - a.x - 30 && size > 18) { size -= 2; setFont(); }
      const width = ctx.measureText(a.text).width;
      ctx.beginPath();
      ctx.rect(a.x - 5, a.y - size, width * p + 5, size * 1.5);
      ctx.clip();
      ctx.fillText(a.text, a.x, a.y);
      tip = [a.x + width * p, a.y - size * 0.3];
    } else if (a.type === 'highlight') {
      ctx.globalAlpha = 0.2;
      ctx.fillStyle = a.color || YELLOW;
      ctx.fillRect(a.x, a.y, a.w * p, a.h);
    } else if (a.type === 'circle') {
      ctx.beginPath();
      ctx.arc(a.x, a.y, a.r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * p);
      ctx.stroke();
    } else if (a.type === 'underline') {
      tip = stroke(ctx, [[a.x, a.y], [a.x + a.w / 2, a.y + 6], [a.x + a.w, a.y]], p);
    } else if (a.type === 'box') {
      const { x, y, w, h } = a;
      tip = stroke(ctx, [[x, y], [x + w, y + 3], [x + w - 2, y + h], [x + 3, y + h - 2], [x, y]], p);
    } else if (a.type === 'line' || a.type === 'arrow') {
      const pts = a.points || [[a.x1, a.y1], [a.x2, a.y2]];
      tip = stroke(ctx, pts, p);
      if (a.type === 'arrow' && p === 1) {
        const [s, e] = pts.slice(-2);
        const ang = Math.atan2(e[1] - s[1], e[0] - s[0]);
        const wing = d => [e[0] - 22 * Math.cos(ang + d), e[1] - 22 * Math.sin(ang + d)];
        stroke(ctx, [wing(0.5), e, wing(-0.5)], 1);
      }
    }
    // Chalk tip follows whatever is being drawn.
    if (tip && p < 1) {
      ctx.fillStyle = PALE;
      ctx.beginPath();
      ctx.arc(tip[0], tip[1], 7, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // Redraws a scene at progress 0..1, so scrubbing and replay are exact.
  function render(ctx, actions, progress) {
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, W, H);
    const weight = a => TEXT.includes(a.type) ? Math.max(8, a.text.length) : 10;
    let budget = actions.reduce((s, a) => s + weight(a), 0) * clamp(progress);
    for (const a of actions) {
      if (budget <= 0) break;
      const p = clamp(budget / weight(a));
      if (a.type === 'clear') { ctx.fillStyle = BG; ctx.fillRect(0, 0, W * p, H); }
      else drawAction(ctx, a, p);
      budget -= weight(a);
    }
  }

  /* ---------- Lesson player (uses the Whiteboard page controls) ---------- */
  function createPlayer(opts = {}) {
    const $ = id => document.getElementById(id);
    const ctx = $('boardCanvas').getContext('2d');
    const synth = window.speechSynthesis;
    let scenes = [], index = 0, t = 0, last = 0, playing = false, muted = !synth;
    let speed = 1, spoken = -1, speaking = false, deadline = 0, wipe = 1, utterance, frame = 0;

    if (!synth) $('speechNotice').textContent = 'Voiceover is not supported in this browser. Captions still play.';

    const length = s => s.estimatedDuration || 15;
    // Split narration into sentences, each given a start time by its share of characters.
    function cues(s) {
      const parts = (s.narration || '').match(/(?:[^.!?]|[.!?](?!\s|$))+[.!?]*/g) || [''];
      const total = parts.join('').length || 1;
      let used = 0;
      return parts.map(text => {
        const start = used / total * length(s);
        used += text.length;
        return { text: text.trim(), start };
      });
    }
    function hush() { if (synth) synth.cancel(); utterance = null; speaking = false; spoken = -1; }

    function speak(text) {
      utterance = new SpeechSynthesisUtterance(text);
      utterance.rate = speed;
      const mine = utterance;
      mine.onend = mine.onerror = () => { if (utterance === mine) speaking = false; };
      speaking = true;
      deadline = performance.now() + text.length * 120 / speed + 3000; // if onend never fires
      synth.speak(mine);
    }

    function draw() {
      const s = scenes[index];
      if (!s) return;
      render(ctx, s.actions, t / (length(s) * 0.9));
      if (wipe < 1 && index > 0) { // eraser sweeps the previous board away
        ctx.save();
        ctx.beginPath();
        ctx.rect(W * wipe, 0, W, H);
        ctx.clip();
        render(ctx, scenes[index - 1].actions, 1);
        ctx.restore();
        ctx.fillStyle = PALE;
        ctx.fillRect(W * wipe - 8, 0, 16, H);
      }
      const list = cues(s);
      const cue = list.filter(c => c.start <= t).pop() || list[0];
      $('captions').textContent = cue.text;
      const before = scenes.slice(0, index).reduce((a, x) => a + length(x), 0);
      const total = scenes.reduce((a, x) => a + length(x), 0);
      $('scrubber').value = (before + t) / total * 1000;
    }

    function markChapter() {
      $('chapterList').querySelectorAll('button').forEach((b, i) =>
        b.toggleAttribute('aria-current', i === index));
    }
    function goTo(i, time = 0, animate = false) {
      if (!scenes.length) return;
      index = Math.max(0, Math.min(scenes.length - 1, i));
      t = time;
      wipe = animate ? 0 : 1;
      hush();
      markChapter();
      draw();
      if (opts.onSceneChange) opts.onSceneChange(index);
    }
    function setPlaying(on) {
      playing = on && scenes.length > 0;
      $('playBtn').textContent = playing ? 'Pause' : 'Play';
      hush();
      cancelAnimationFrame(frame); // never run two loops
      if (playing) { last = performance.now(); frame = requestAnimationFrame(tick); }
    }
    function tick(now) {
      if (!playing) return;
      const dt = Math.max(0, Math.min(0.1, (now - last) / 1000));
      last = now;
      if (speaking && now > deadline) speaking = false;
      if (wipe < 1) wipe = Math.min(1, wipe + dt * 1.8 * speed);
      else {
        const list = cues(scenes[index]);
        const current = list.filter(c => c.start <= t).length - 1;
        if (!muted && current !== spoken && !speaking) { spoken = current; speak(list[current].text); }
        // Hold the drawing at the next sentence until the voice catches up.
        const limit = !muted && speaking && list[spoken + 1] ? list[spoken + 1].start - 0.01 : length(scenes[index]);
        t = Math.max(t, Math.min(t + dt * speed, limit));
        if (t >= length(scenes[index]) && !speaking) {
          if (index < scenes.length - 1) goTo(index + 1, 0, true);
          else setPlaying(false);
        }
      }
      draw();
      if (playing) frame = requestAnimationFrame(tick);
    }

    $('playBtn').onclick = () => {
      if (!playing && index === scenes.length - 1 && t >= length(scenes[index] || {})) goTo(0);
      setPlaying(!playing);
    };
    $('prevSceneBtn').onclick = () => goTo(index - 1);
    $('nextSceneBtn').onclick = () => goTo(index + 1, 0, true);
    $('replayBtn').onclick = () => { goTo(index); setPlaying(true); };
    $('muteBtn').onclick = e => {
      if (!synth) return;
      muted = !muted;
      hush();
      e.target.textContent = muted ? 'Unmute' : 'Mute';
      e.target.setAttribute('aria-pressed', muted);
    };
    $('speedSelect').onchange = e => { speed = Number(e.target.value); hush(); };
    $('scrubber').oninput = e => {
      let time = e.target.value / 1000 * scenes.reduce((a, s) => a + length(s), 0);
      let i = 0;
      while (i < scenes.length - 1 && time >= length(scenes[i])) time -= length(scenes[i++]);
      goTo(i, time);
    };
    addEventListener('hashchange', () => { if (location.hash !== '#whiteboard') setPlaying(false); });

    return {
      goTo,
      play: () => setPlaying(true),
      pause: () => setPlaying(false),
      load(lesson, start = 0) {
        setPlaying(false);
        scenes = lesson.scenes;
        $('chapterList').replaceChildren(...scenes.map((s, i) => {
          const li = document.createElement('li'), b = document.createElement('button');
          b.textContent = s.title;
          b.onclick = () => goTo(i);
          li.append(b);
          return li;
        }));
        goTo(start);
        if (document.fonts) document.fonts.ready.then(draw);
      }
    };
  }

  /* ---------- Mini board for Visual Q&A answers ---------- */
  function renderMini(container, visual) {
    const canvas = document.createElement('canvas'), button = document.createElement('button');
    canvas.width = W;
    canvas.height = H;
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', visual.title || 'Animated explanation');
    button.textContent = 'Replay visual';
    const ctx = canvas.getContext('2d');
    let frame = 0;
    function play() {
      cancelAnimationFrame(frame);
      const start = performance.now();
      const step = now => {
        const p = clamp((now - start) / 1000 / (visual.estimatedDuration || 6));
        render(ctx, visual.actions, p);
        if (p < 1) frame = requestAnimationFrame(step);
      };
      frame = requestAnimationFrame(step);
    }
    button.onclick = play;
    container.append(canvas, button);
    play();
  }

  /* ---------- Demo topic: Ohm's Law ---------- */
  const T = (text, x, y, size, color) => ({ type: 'write', text, x, y, size, color });
  const E = (text, x, y, color) => ({ type: 'equationStep', text, x, y, size: 56, color });
  const L = (points, color) => ({ type: 'line', points, color });
  const A = (x1, y1, x2, y2, color) => ({ type: 'arrow', x1, y1, x2, y2, color });
  const B = (x, y, w, h, color, type = 'box') => ({ type, x, y, w, h, color });
  const U = (x, y, w, color) => ({ type: 'underline', x, y, w, color });
  const zigzag = (x, y) => L([[x, y], [x + 20, y - 30], [x + 60, y + 30], [x + 100, y - 30],
    [x + 140, y + 30], [x + 180, y - 30], [x + 220, y + 30], [x + 240, y]], YELLOW);
  const scene = (id, title, estimatedDuration, narration, actions) =>
    ({ id, title, estimatedDuration, narration, actions });

  const scenes = [
    scene('circuit', 'A basic circuit', 18,
      'A circuit is a closed loop that lets charge flow. The battery provides the push. The resistor opposes the flow. Conventional current leaves the positive terminal and travels around the loop.',
      [T('A basic circuit', 80, 90, 60, PALE), U(80, 110, 420, SKY),
       L([[200, 360], [200, 230], [480, 230]]), zigzag(480, 230),
       L([[720, 230], [1000, 230], [1000, 530], [200, 530], [200, 400]]),
       L([[150, 360], [250, 360]], SKY), L([[175, 400], [225, 400]], SKY),
       T('+', 265, 355, 48), T('battery (V)', 250, 420, 40, SKY), T('resistor (R)', 505, 320, 40, YELLOW),
       A(760, 195, 940, 195, PINK), T('current I', 780, 170, 40, PINK)]),
    scene('quantities', 'Voltage, current, resistance', 18,
      'Voltage is the energy given to each unit of charge, measured in volts. Current is the rate of flow of charge, measured in amperes. Resistance is opposition to current, measured in ohms.',
      [T('Three quantities', 80, 90, 60, PALE),
       { type: 'circle', x: 140, y: 210, r: 55, color: SKY }, T('V', 120, 232, 64, SKY),
       T('Voltage: energy per charge, volts (V)', 240, 228, 44),
       { type: 'circle', x: 140, y: 370, r: 55, color: PINK }, T('I', 130, 392, 64, PINK),
       T('Current: flow of charge, amperes (A)', 240, 388, 44),
       { type: 'circle', x: 140, y: 530, r: 55, color: YELLOW }, T('R', 120, 552, 64, YELLOW),
       T('Resistance: opposes current, ohms (Ω)', 240, 548, 44)]),
    scene('law', 'Ohm’s law and an example', 20,
      'Ohm’s law says voltage equals current times resistance, at constant temperature. Suppose a twelve volt battery drives a four ohm resistor. Rearrange to get current equals voltage over resistance. The current is three amperes.',
      [T('Ohm’s law', 80, 90, 60, PALE), E('V = I × R', 100, 220, SKY), B(75, 150, 350, 100, SKY),
       T('Given: V = 12 V, R = 4 Ω', 100, 350, 46),
       E('I = V ÷ R', 100, 450), E('I = 12 ÷ 4', 100, 545), E('I = 3 A', 100, 640, YELLOW),
       B(85, 585, 260, 75, YELLOW, 'highlight'),
       L([[950, 180], [760, 500], [1140, 500], [950, 180]], PALE), L([[850, 350], [1050, 350]]),
       L([[950, 350], [950, 500]]), T('V', 932, 310, 60, SKY), T('I', 860, 450, 60, PINK),
       T('R', 1020, 450, 60, YELLOW), T('cover what you want', 790, 570, 36)]),
    scene('graph', 'The V–I graph', 16,
      'Plot voltage against current for an ohmic resistor. You get a straight line through the origin. The slope is the resistance. A steeper line means a larger resistance.',
      [T('Voltage against current', 80, 90, 60, PALE),
       A(200, 620, 1050, 620), A(200, 620, 200, 150), T('I (A)', 1070, 635, 40), T('V (volts)', 120, 135, 40),
       L([[200, 620], [850, 230]], SKY), T('R = 6 Ω', 870, 240, 40, SKY),
       L([[200, 620], [950, 430]], PINK), T('R = 3 Ω', 970, 430, 40, PINK),
       T('slope = V ÷ I = R', 620, 560, 46, YELLOW)]),
    scene('compare', 'Series and parallel', 20,
      'In series, there is one path, so the same current flows through every resistor and resistances add. In parallel, there are several branches with the same voltage, and the total resistance becomes smaller.',
      [T('Series', 220, 100, 60, SKY), T('Parallel', 850, 100, 60, PINK), L([[640, 50], [640, 680]], PALE),
       L([[50, 300], [80, 300]]), zigzag(80, 300), zigzag(320, 300), L([[560, 300], [590, 300]]),
       T('one path, same current', 100, 430, 40), E('R = R₁ + R₂', 140, 560, SKY),
       L([[700, 280], [780, 280], [780, 200], [860, 200]]), zigzag(860, 200),
       L([[1100, 200], [1180, 200], [1180, 360], [1100, 360]]), zigzag(860, 360),
       L([[860, 360], [780, 360], [780, 280]]), L([[1180, 280], [1240, 280]]),
       T('same voltage per branch', 760, 450, 40), E('1/R = 1/R₁ + 1/R₂', 730, 560, PINK)])
  ];

  const mini = (title, actions) => ({ title, estimatedDuration: 6, actions });
  const demo = {
    title: 'Ohm’s Law & Basic Electric Circuits',
    lesson: { scenes },
    visuals: {
      current: mini('Finding current', scenes[2].actions.slice(0, 8)),
      graph: mini('V–I graph', scenes[3].actions),
      compare: mini('Series and parallel', scenes[4].actions),
      circuit: mini('Circuit diagram', scenes[0].actions)
    }
  };

  window.StudyBoard = { createPlayer, renderMini, render, demo };

  // Preview mode: until app.js defines window.StudyApp, show the demo lesson.
  addEventListener('DOMContentLoaded', () => {
    if (!window.StudyApp) createPlayer().load(demo.lesson);
  });
})();
