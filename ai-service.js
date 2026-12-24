/* Turns notes into a topic: board lesson, key points, quiz and Q&A.
 * Works offline. Gemini or Groq are used only if the user adds a key. */
(function () {
  const DEFAULTS = { gemini: 'gemini-4-hydrogen', groq: 'openai/gpt-oss-120b' };
  const cut = (s, n) => s.length > n ? s.slice(0, n - 1) + '…' : s;
  const words = s => (s.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || [])
    .filter(w => !/^(the|and|for|are|what|how|why|with|that|this|does|from)$/.test(w));
  const split = text => text.replace(/^[#>*\-•\s]+/gm, '')
    .split(/(?<=[.!?])\s+|\n+/).map(s => s.trim()).filter(s => s.length > 8);

  // Turns pasted LaTeX such as $\text{H}_2$ into readable text (H₂).
  const clean = s => s.replace(/\\(?:text|mathrm)\{([^}]*)\}/g, '$1')
    .replace(/\\[dt]?frac\{([^{}]*)\}\{([^{}]*)\}/g, '($1)/($2)')
    .replace(/\\(?:long)?rightarrow/g, '→').replace(/\\times/g, '×').replace(/\\approx/g, '≈')
    .replace(/\\Delta/g, 'Δ').replace(/\\eta/g, 'η').replace(/\\circ/g, '°').replace(/\\tfrac12|\\tfrac\{1\}\{2\}/g, '½')
    .replace(/_\{?(\d)\}?/g, (m, d) => '₀₁₂₃₄₅₆₇₈₉'[d]).replace(/\^\{?\+\}?/g, '⁺').replace(/\^\{?-\}?/g, '⁻')
    .replace(/\\[a-z]+/gi, ' ').replace(/[${}^]/g, '');

  // Keeps only AI drawing actions that the board can safely draw.
  const NEEDS = { write: 'xy', label: 'xy', equationStep: 'xy', underline: 'xyw', box: 'xywh',
    highlight: 'xywh', circle: 'xyr', line: '', arrow: '', clear: '' };
  function valid(a) {
    if (!a || !(a.type in NEEDS)) return false;
    const num = Number.isFinite;
    if ((a.type === 'line' || a.type === 'arrow') && !(Array.isArray(a.points) && a.points.length > 1
      && a.points.every(p => num(p?.[0]) && num(p?.[1])))) return [a.x1, a.y1, a.x2, a.y2].every(num);
    if (/write|label|equationStep/.test(a.type) && typeof a.text !== 'string') return false;
    return [...NEEDS[a.type]].every(k => num(a[k]));
  }

  // Sort one sentence into a key-point category and pick its term.
  function classify(s) {
    const def = s.match(/^(.{2,40}?)(?:\s*:\s+|\s+(?:is|are|means|refers to)\s+)(.+)/i);
    const term = def ? def[1] : words(s).slice(0, 3).join(' ') || cut(s, 24);
    const cat = /for example|e\.g\.|\bexample\b|such as/i.test(s) ? 'ex'
      : /mistake|never|avoid|don['’]t|do not|confus/i.test(s) ? 'mistake'
      : /=/.test(s) ? 'concept' : def ? 'def' : 'concept';
    return { cat, term, text: s, detail: def ? def[2] : s };
  }

  // Draws up to three "term → meaning" rows as a labelled sketch.
  function sketch(title, rows) {
    const a = [{ type: 'write', text: cut(title, 40), x: 60, y: 80, size: 56, color: '#bae6fd' },
      { type: 'underline', x: 60, y: 102, w: 500, color: '#38bdf8' }];
    rows.slice(0, 3).forEach((r, i) => {
      const y = 230 + i * 180, color = ['#38bdf8', '#fde68a', '#fda4af'][i];
      a.push({ type: 'box', x: 50, y: y - 55, w: 390, h: 90, color },
        { type: 'write', text: cut(r.term, 19), x: 68, y: y + 5, size: 40, color },
        { type: 'arrow', x1: 455, y1: y - 10, x2: 535, y2: y - 10 });
      if (r.detail.includes('=')) {
        a.push({ type: 'equationStep', text: cut(r.detail, 36), x: 565, y: y + 8, size: 52 });
        return;
      }
      const lines = [''];
      r.detail.split(' ').forEach(w => {
        if ((lines.at(-1) + w).length > 38) lines.push('');
        lines[lines.length - 1] += w + ' ';
      });
      lines.slice(0, 2).forEach((line, n) => a.push({ type: 'write', x: 555, y: y - 12 + n * 48, size: 36,
        text: n === 1 && lines.length > 2 ? line.trim() + '…' : line.trim() }));
    });
    return a;
  }
  const scene = (title, rows, narration, i) => ({ id: 's' + i, title, narration,
    estimatedDuration: Math.max(10, Math.round(narration.length / 13)), actions: sketch(title, rows) });

  // Multiple-choice from terms, then True/False by swapping terms.
  function makeQuiz(points) {
    const shuffle = list => list.map(v => [Math.random(), v]).sort((a, b) => a[0] - b[0]).map(v => v[1]);
    return points.slice(0, 10).map((p, i) => {
      const others = shuffle(points.filter(o => o.term !== p.term).map(o => o.term)).slice(0, 3);
      const base = { pointId: p.id, scene: p.scene, tag: p.term };
      if (i % 2 === 0 && p.cat === 'def' && others.length > 1) {
        const options = shuffle([p.term, ...others]);
        return { ...base, q: 'Which term matches: ' + p.detail, options,
          answer: options.indexOf(p.term), why: 'Your notes say: ' + p.text };
      }
      const swap = i % 3 === 1 && others[0] && p.text.toLowerCase().includes(p.term.toLowerCase());
      const statement = swap ? p.text.replace(new RegExp(p.term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), () => others[0]) : p.text;
      return { ...base, q: 'True or false: ' + statement, options: ['True', 'False'], answer: swap ? 1 : 0,
        why: (swap ? 'The term was swapped. ' : 'This matches your notes. ') + p.text };
    });
  }

  function offline(title, notes) {
    const all = split(notes).slice(0, 60);
    if (!all.length) throw new Error('Add at least one full sentence of notes.');
    const points = all.map((s, i) => ({ id: 'p' + i, scene: Math.min(7, Math.floor(i / 3)), ...classify(s) }));
    const scenes = [];
    for (let i = 0; i < Math.min(points.length, 24); i += 3) {
      const group = points.slice(i, i + 3);
      scenes.push(scene(cut(group[0].term, 36), group, group.map(p => p.text).join(' '), scenes.length));
    }
    const suggestions = [...points.filter(p => p.cat === 'def').slice(0, 2).map(p => 'What is ' + p.term + '?'),
      'Explain ' + points[0].term, 'Give me an example'];
    return { title, notes, lesson: { scenes }, points, quiz: makeQuiz(points), suggestions };
  }

  async function ask(prompt, s) {
    const model = s.model || DEFAULTS[s.provider];
    const gemini = s.provider === 'gemini';
    const send = () => fetch(gemini
      ? `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`
      : 'https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json',
        ...(gemini ? { 'x-goog-api-key': s.key } : { Authorization: 'Bearer ' + s.key }) },
      body: JSON.stringify(gemini
        ? { contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json' } }
        : { model, messages: [{ role: 'user', content: prompt }], response_format: { type: 'json_object' } })
    });
    let res = await send();
    for (const wait of [3000, 8000, 15000]) { // busy server: wait, then try again
      if (res.status !== 503) break;
      await new Promise(done => setTimeout(done, wait));
      res = await send();
    }
    if (!res.ok) throw new Error(`AI request failed (${res.status}). ` + (res.status === 503 ? 'The AI server is busy. Try again in a few minutes.'
      : res.status === 429 ? 'Usage limit reached. Wait, then try again.' : 'Check the key and model ID.'));
    const data = await res.json();
    const text = gemini ? data.candidates[0].content.parts.filter(p => !p.thought).map(p => p.text || '').join('')
      : data.choices[0].message.content;
    return JSON.parse(text.replace(/```json|```/g, '').trim());
  }
  const usesAI = s => s.key && DEFAULTS[s.provider];

  async function build(title, rawNotes, settings) {
    const notes = clean(rawNotes);
    const basic = offline(title, notes);
    if (!usesAI(settings)) return { topic: basic, warning: 'No AI key and provider are saved, so this lesson was built offline. It can only rearrange your text, not explain it.' };
    try {
      const d = await ask(`You are a patient teacher at a whiteboard. TEACH the notes below to a student in your own simple words. Never copy sentences from the notes. Explain why and how, with an everyday analogy.
Reply with JSON only: {"scenes":[{"title":"","narration":"5-7 short spoken sentences","actions":[]}],"points":[{"cat":"def|concept|ex|mistake","term":"","text":""}],"quiz":[{"q":"","options":[""],"answer":0,"why":"","point":0,"scene":0}]}
Give 5-6 scenes, 12 points, 8 questions.
Each scene's actions DRAW the idea as a labelled picture on a 1280x720 board (apparatus, particle movement, graph, before/after, or equation steps). Do not make rows of boxed text or a flowchart.
Action formats: {"type":"write|label|equationStep","text":"max 30 characters","x":0,"y":0,"size":36} {"type":"line|arrow","x1":0,"y1":0,"x2":0,"y2":0} {"type":"box|highlight","x":0,"y":0,"w":0,"h":0} {"type":"circle","x":0,"y":0,"r":0} {"type":"underline","x":0,"y":0,"w":0}. Any may add "color":"#38bdf8", "#fde68a" or "#fda4af".
Use 15-30 actions per scene, in the order a teacher would draw them. Keep everything inside the board, the title at y=70, and labels clear of shapes and each other. Plain Unicode, no LaTeX.
NOTES:
${notes.slice(0, 12000)}`, settings);
      const scenes = d.scenes.map((x, i) => {
        const actions = x.actions.filter(valid);
        if (actions.length < 3) throw new Error('The AI drawing was incomplete.');
        const narration = String(x.narration);
        return { id: 's' + i, title: String(x.title), narration, actions, estimatedDuration: Math.max(14, Math.round(narration.length / 13)) };
      });
      const points = d.points.map((p, i) => ({ id: 'p' + i, cat: p.cat, term: String(p.term), text: String(p.text), detail: String(p.text), scene: Math.min(i, scenes.length - 1) }));
      const quiz = d.quiz.filter(q => q.options[q.answer] !== undefined).map(q => {
        const p = points[q.point] || points[0];
        return { q: q.q, options: q.options, answer: q.answer, why: q.why, pointId: p.id, tag: p.term, scene: Math.min(q.scene || 0, scenes.length - 1) };
      });
      if (!scenes.length || !points.length || !quiz.length) throw new Error('The AI reply was incomplete.');
      return { topic: { ...basic, lesson: { scenes }, points, quiz } };
    } catch (e) {
      return { topic: basic, warning: e.message + ' Built offline instead.' };
    }
  }

  async function answer(topic, q, settings) {
    const ready = (topic.canned || []).find(c => c.q === q);
    if (ready) return ready;
    let note = '';
    if (usesAI(settings)) {
      try {
        const d = await ask(`Explain the answer in your own simple words, based on the notes, without copying sentences. No LaTeX. JSON only: {"answer":"short","rows":[{"term":"","detail":""}]} (max 3 rows).\nNOTES:\n${topic.notes.slice(0, 12000)}\nQUESTION: ${q}`, settings);
        return { q, a: String(d.answer), visual: { title: q, actions: sketch(q, d.rows.map(r => ({ term: String(r.term), detail: String(r.detail) }))) } };
      } catch (e) { note = ` (${e.message} This answer is offline.)`; }
    }
    const want = words(q);
    let hits = topic.points.map(p => ({ p, n: words(p.text).filter(w => want.includes(w)).length
      + (/example/i.test(q) && p.cat === 'ex' ? 2 : 0) + (/mistake/i.test(q) && p.cat === 'mistake' ? 2 : 0) }))
      .filter(h => h.n).sort((a, b) => b.n - a.n).slice(0, 3).map(h => h.p);
    const a = hits.length ? hits.slice(0, 2).map(p => p.text).join(' ') : 'I couldn’t find that in your notes. Try a term from Key Points.';
    if (!hits.length) hits = [{ term: 'Not found', detail: 'Try a term from your notes' }];
    return { q, a: a + note, visual: { title: q, actions: sketch(q, hits) } };
  }

  function demoTopic() {
    const d = window.StudyBoard.demo, v = d.visuals;
    // [category, term, text, scene]
    const points = [
      ['def', 'Voltage', 'Voltage is the energy given to each unit of charge, measured in volts.', 1],
      ['def', 'Current', 'Current is the rate of flow of charge, measured in amperes.', 1],
      ['def', 'Resistance', 'Resistance is the opposition to current, measured in ohms.', 1],
      ['concept', 'Ohm’s law', 'Ohm’s law: V = I × R for an ohmic conductor at constant temperature.', 2],
      ['concept', 'Series', 'Series resistors share one current and R = R₁ + R₂.', 4],
      ['concept', 'Parallel', 'Parallel resistors share one voltage and 1/R = 1/R₁ + 1/R₂.', 4],
      ['ex', 'Finding current', 'Example: 12 V across 4 Ω gives I = 12 ÷ 4 = 3 A.', 2],
      ['ex', 'Graph slope', 'Example: on a graph of V against I, a slope of 6 means R = 6 Ω.', 3],
      ['mistake', 'Using up current', 'A resistor does not use up current; the same current enters and leaves it.', 0],
      ['mistake', 'Adding parallel', 'Do not simply add parallel resistances; add their reciprocals.', 4]
    ].map(([cat, term, text, scene], i) => ({ id: 'p' + i, cat, term, text, detail: text, scene }));
    const Q = (q, options, answer, why, p) => ({ q, options, answer, why, pointId: 'p' + p, tag: points[p].term, scene: points[p].scene });
    const quiz = [
      Q('What is the unit of resistance?', ['Volt', 'Ampere', 'Ohm', 'Watt'], 2, 'Ohms measure resistance. Volts measure voltage, amperes current and watts power.', 2),
      Q('A 9 V battery drives 3 Ω. What is the current?', ['27 A', '3 A', '0.33 A', '12 A'], 1, 'I = V ÷ R = 3 A. 27 multiplies, 0.33 inverts the division and 12 adds.', 3),
      Q('True or false: a resistor uses up current.', ['True', 'False'], 1, 'False. Charge is conserved; the resistor transfers energy, not current.', 8),
      Q('4 Ω and 6 Ω in series give:', ['2.4 Ω', '10 Ω', '24 Ω', '2 Ω'], 1, 'Series resistances add to 10 Ω. 2.4 Ω is the parallel result; 24 multiplies and 2 subtracts.', 4),
      Q('True or false: adding a parallel branch lowers total resistance.', ['True', 'False'], 0, 'True. Another path lets more current flow at the same voltage.', 5),
      Q('A steeper V against I line means:', ['More resistance', 'Less resistance', 'No resistance'], 0, 'The slope is V ÷ I = R, so steeper means more, not less or none.', 7)
    ];
    const C = (q, a, visual) => ({ q, a, visual });
    const canned = [
      C('How do I find the current?', 'Divide voltage by resistance. For 12 V and 4 Ω, I = 3 A.', v.current),
      C('What does the V–I graph show?', 'A straight line through the origin. Its slope is the resistance.', v.graph),
      C('Series or parallel: what changes?', 'Series shares current and adds resistance. Parallel shares voltage and lowers total resistance.', v.compare),
      C('What makes a complete circuit?', 'A closed loop with a source, wires and a component such as a resistor.', v.circuit)
    ];
    return { title: d.title, notes: points.map(p => p.text).join('\n'), lesson: d.lesson, points, quiz, canned, suggestions: canned.map(c => c.q) };
  }

  window.StudyAI = { build, answer, demoTopic, DEFAULTS };
})();