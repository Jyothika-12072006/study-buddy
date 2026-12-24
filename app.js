/* Study Buddy app: state, saving and the six pages. */
window.StudyApp = true;
(function () {
  const $ = id => document.getElementById(id);
  const all = sel => [...document.querySelectorAll(sel)];
  const el = (tag, text = '', cls = '') => Object.assign(document.createElement(tag), { textContent: text, className: cls });
  const btn = (text, onclick, cls) => Object.assign(el('button', text, cls), { onclick, type: 'button' });

  /* ---------- Saved state ---------- */
  const read = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
  function write(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); }
    catch { $('topicProgressText').textContent = 'Storage is full or blocked. Export a backup.'; }
  }
  const prep = t => Object.assign(t, {
    id: t.id || 't' + Date.now(), qa: t.qa || [], attempts: t.attempts || [], seen: t.seen || {},
    mastered: t.mastered || {}, card: t.card || 0, scene: t.scene || 0, page: t.page || 'library', studied: t.studied || Date.now()
  });
  let topics = read('sb.topics', null) || [prep(StudyAI.demoTopic())];
  let topic = topics.find(t => t.id === read('sb.active')) || topics[0];
  let settings = read('sb.settings', { provider: 'offline', key: '', model: '' });
  const save = () => { write('sb.topics', topics); write('sb.active', topic?.id); progress(); };
  const best = t => Math.max(0, ...t.attempts.filter(a => !a.retry).map(a => Math.round(a.score / a.total * 100)));
  function percent(t) {
    const part = (n, of) => of ? Math.min(1, n / of) : 0;
    return Math.round(25 * (part(Object.keys(t.seen).length, t.lesson.scenes.length)
      + part(t.points.filter(p => p.got).length, t.points.length)
      + part(Object.values(t.mastered).filter(Boolean).length, t.points.length) + best(t) / 100));
  }
  function progress() {
    const n = topic ? percent(topic) : 0;
    $('activeTopicTitle').textContent = topic?.title || 'No topic selected';
    $('topicProgress').value = n;
    $('topicProgressText').textContent = n + '% complete';
  }

  const player = StudyBoard.createPlayer({ onSceneChange(i) {
    if (!topic) return;
    topic.scene = i;
    if (location.hash === '#whiteboard') topic.seen[i] = true;
    save();
  } });

  function open(t) {
    topic = t;
    quizRun = null;
    order = null;
    player.load(t ? t.lesson : { scenes: [] }, t?.scene);
    save();
    renderAll();
  }
  const go = page => { if (location.hash === '#' + page) route(); else location.hash = page; };

  /* ---------- Library ---------- */
  function library() {
    const resume = topic && topic.page !== 'library';
    $('resumeBanner').hidden = !resume;
    if (resume) $('resumeText').textContent = `${topic.title}, ${topic.page} page`;
    $('sessionGrid').replaceChildren(...topics.map(t => {
      const card = el('div', '', 'card session'), bar = Object.assign(el('progress'), { max: 100, value: percent(t) });
      const row = el('div', '', 'row');
      row.append(
        btn('Continue Learning', () => { const page = t.page === 'library' ? 'whiteboard' : t.page; open(t); go(page); }, 'primary'),
        btn('Rename', () => { const name = prompt('New title', t.title)?.trim(); if (name) { t.title = name; save(); library(); } }),
        btn('Delete', () => {
          if (!confirm(`Delete “${t.title}” and its progress?`)) return;
          topics = topics.filter(x => x !== t);
          if (topic === t) open(topics[0]); else { save(); library(); }
        }));
      card.append(el('h2', t.title), el('p', `Last studied ${new Date(t.studied).toLocaleDateString()}. Last page: ${t.page}. Best quiz: ${best(t)}%`, 'muted'), bar, row);
      return card;
    }));
    if (!topics.length) $('sessionGrid').append(el('p', 'No sessions yet. Add notes above to create one.', 'muted'));
  }
  $('resumeBtn').onclick = () => go(topic.page);

  let tab = 'upload';
  all('[role="tab"]').forEach(b => b.onclick = () => {
    tab = b.dataset.tab;
    all('[role="tab"]').forEach(x => x.setAttribute('aria-selected', x === b));
    all('.tab-panel').forEach(p => p.hidden = p.dataset.panel !== tab);
  });
  const status = (text, state = 'done') => $('processSteps').append(el('li', text, state));
  async function extract(box, job) {
    box.value = '';
    $('createBtn').disabled = true;
    $('processSteps').replaceChildren();
    status('Reading your file…', 'working');
    try {
      box.value = (await job()).trim();
      status(box.value ? 'Text ready. Check it, then create the session.' : 'No text found. Try a clearer file, or use the Photo tab for scans.');
    } catch (e) { status('Could not read the file: ' + e.message + '. Check your connection or paste the text.'); }
    $('createBtn').disabled = false;
  }
  $('fileInput').onchange = e => {
    const file = e.target.files[0];
    if (file) extract($('filePreview'), async () => {
      if (!/\.pdf$/i.test(file.name)) return file.text();
      pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
      const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false }).promise;
      let text = '';
      for (let n = 1; n <= pdf.numPages; n++) {
        const items = (await (await pdf.getPage(n)).getTextContent()).items;
        text += items.map(i => i.str + (i.hasEOL ? '\n' : ' ')).join('') + '\n';
      }
      return text;
    });
  };
  $('photoInput').onchange = e => {
    const file = e.target.files[0];
    if (file) extract($('ocrPreview'), async () => (await Tesseract.recognize(file, 'eng')).data.text);
  };

  const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
  let mic = null;
  if (!Speech) { $('micBtn').disabled = true; $('micStatus').textContent = 'Dictation is not supported here. Try Chrome, or paste your notes.'; }
  $('micBtn').onclick = () => {
    if (mic) return mic.stop();
    const before = $('dictateText').value;
    mic = new Speech();
    mic.continuous = mic.interimResults = true;
    mic.onresult = e => $('dictateText').value = (before + ' ' + [...e.results].map(r => r[0].transcript.trim() + (r.isFinal ? '.' : '')).join(' ')).trim();
    mic.onerror = e => $('micStatus').textContent = 'Microphone problem: ' + e.error;
    mic.onend = () => { mic = null; $('micBtn').textContent = 'Start dictation'; $('micBtn').setAttribute('aria-pressed', false); };
    mic.start();
    $('micBtn').textContent = 'Stop dictation';
    $('micBtn').setAttribute('aria-pressed', true);
    $('micStatus').textContent = 'Listening…';
  };

  $('createBtn').onclick = async () => {
    const notes = $({ upload: 'filePreview', photo: 'ocrPreview', paste: 'pasteInput', dictate: 'dictateText' }[tab]).value.trim();
    const title = $('topicTitle').value.trim() || notes.split(/[\n.]/)[0].slice(0, 50);
    $('processSteps').replaceChildren();
    if (!notes) return status('Add some notes first.');
    $('createBtn').disabled = true;
    try {
      status('Notes received');
      status('Building lesson, key points and quiz…', 'working');
      const result = await StudyAI.build(title, notes, settings);
      const t = prep(result.topic);
      topics.unshift(t);
      if (result.warning) { status(result.warning); alert(result.warning); }
      status('Study session saved');
      open(t);
      go('whiteboard');
    } catch (e) { status(e.message); }
    $('createBtn').disabled = false;
  };

  /* ---------- Visual Q&A ---------- */
  function addMessage(item) {
    const reply = el('div', '', 'msg');
    reply.append(el('p', item.a));
    $('chatLog').append(el('div', item.q, 'msg user'), reply);
    StudyBoard.renderMini(reply, item.visual);
  }
  async function askQuestion(q) {
    const t = topic;
    if (!t || !q.trim()) return;
    $('qaInput').value = '';
    $('askBtn').disabled = true;
    const item = await StudyAI.answer(t, q.trim(), settings);
    t.qa.push(item);
    save();
    if (t === topic) addMessage(item);
    $('askBtn').disabled = false;
  }
  function qa() {
    $('chatLog').replaceChildren();
    $('suggestions').replaceChildren(...(topic?.suggestions || []).slice(0, 4).map(q => btn(q, () => askQuestion(q))));
    topic?.qa.forEach(addMessage);
  }
  $('askBtn').onclick = () => askQuestion($('qaInput').value);
  $('qaInput').onkeydown = e => { if (e.key === 'Enter' && !$('askBtn').disabled) askQuestion(e.target.value); };

  /* ---------- Key points ---------- */
  let filter = 'all';
  const lists = { def: 'kpDefinitions', concept: 'kpConcepts', ex: 'kpExamples', mistake: 'kpMistakes' };
  const shown = () => (topic?.points || []).filter(p => filter === 'all' || (filter === 'bookmarked' ? p.star : !p.got));
  function keypoints() {
    Object.values(lists).forEach(id => $(id).replaceChildren());
    shown().forEach(p => {
      const li = el('li', '', 'point'), box = el('input'), star = btn(p.star ? '★' : '☆', () => { p.star = !p.star; save(); keypoints(); }, 'star');
      li.id = 'kp-' + p.id;
      Object.assign(box, { type: 'checkbox', checked: !!p.got, title: 'Got It', onchange: () => { p.got = box.checked; save(); keypoints(); } });
      box.setAttribute('aria-label', 'Got It');
      star.setAttribute('aria-pressed', !!p.star);
      star.setAttribute('aria-label', 'Bookmark');
      li.append(box, el('span', p.text), star);
      $(lists[p.cat] || 'kpConcepts').append(li);
    });
    Object.values(lists).forEach(id => { if (!$(id).children.length) $(id).append(el('li', 'Nothing here yet.', 'muted')); });
  }
  function setFilter(name) {
    filter = name;
    all('.filter').forEach(b => b.setAttribute('aria-pressed', b.dataset.filter === name));
    keypoints();
  }
  all('.filter').forEach(b => b.onclick = () => setFilter(b.dataset.filter));
  $('printBtn').onclick = () => print();
  $('copyBtn').onclick = async () => {
    const text = shown().map(p => '- ' + p.text).join('\n');
    try { await navigator.clipboard.writeText(text); $('copyBtn').textContent = 'Copied'; }
    catch { prompt('Copy your notes', text); }
    setTimeout(() => $('copyBtn').textContent = 'Copy Notes', 1500);
  };

  /* ---------- Flashcards ---------- */
  let order = null; // shuffled point ids, or null for note order
  function deck() {
    const points = topic?.points || [];
    const list = order ? order.map(id => points.find(p => p.id === id)).filter(Boolean) : points;
    return $('unmasteredOnly').checked ? list.filter(p => !topic.mastered[p.id]) : list;
  }
  function cards() {
    const d = deck(), i = Math.min(topic?.card || 0, Math.max(0, d.length - 1)), p = d[i];
    const done = topic ? topic.points.filter(x => topic.mastered[x.id]).length : 0;
    $('flashcard').classList.remove('flipped');
    $('cardProgress').value = topic?.points.length ? done / topic.points.length * 100 : 0;
    $('cardCount').textContent = `Card ${p ? i + 1 : 0} of ${d.length}. Mastered: ${done}`;
    if (!p) { $('cardFront').textContent = 'No cards left to practise'; $('cardBack').textContent = 'Turn off the filter to see all cards.'; return; }
    topic.card = i;
    const hidden = p.text.replace(new RegExp(p.term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), '_____');
    $('cardFront').textContent = p.cat === 'def' ? 'What is ' + p.term + '?' : hidden !== p.text ? hidden : 'Explain: ' + p.term;
    const hook = topic.points.find(x => x.cat === 'ex' && x.scene === p.scene && x !== p);
    $('cardBack').textContent = p.text + (hook ? ' Hook: ' + hook.text : ' Hook: picture “' + p.term + '” on the board.');
  }
  function move(step) {
    const n = deck().length;
    if (!n) return;
    topic.card = (topic.card + step + n) % n;
    save();
    cards();
  }
  function mark(value) {
    const p = deck()[topic?.card];
    if (!p) return;
    topic.mastered[p.id] = value;
    // A mastered card leaves the filtered deck, so the next one slides into place.
    move(value && $('unmasteredOnly').checked ? 0 : 1);
  }
  const flip = () => $('flashcard').classList.toggle('flipped');
  $('flashcard').onclick = flip;
  $('cardPrevBtn').onclick = () => move(-1);
  $('cardNextBtn').onclick = () => move(1);
  $('masteredBtn').onclick = () => mark(true);
  $('learningBtn').onclick = () => mark(false);
  $('unmasteredOnly').onchange = () => { if (topic) topic.card = 0; cards(); };
  $('shuffleBtn').onclick = () => {
    order = (topic?.points || []).map(p => [Math.random(), p.id]).sort((a, b) => a[0] - b[0]).map(x => x[1]);
    if (topic) topic.card = 0;
    cards();
  };
  const cardKey = e => location.hash === '#flashcards' && !e.target.matches('input, textarea, select') && !document.querySelector('dialog[open]');
  addEventListener('keydown', e => {
    if (!cardKey(e)) return;
    if (e.code === 'Space') { e.preventDefault(); if (!e.repeat) flip(); }
    if (e.key === 'ArrowLeft') move(-1);
    if (e.key === 'ArrowRight') move(1);
  });
  addEventListener('keyup', e => { if (cardKey(e) && e.code === 'Space') e.preventDefault(); });

  /* ---------- Quiz ---------- */
  let quizRun = null, clock = 0;
  function show(part) { ['quizStart', 'quizPlay', 'quizResults'].forEach(id => $(id).hidden = id !== part); }
  function history() {
    $('quizHistory').replaceChildren(...(topic?.attempts || []).slice().reverse().map(a =>
      el('li', `${new Date(a.date).toLocaleString()}: ${a.score}/${a.total}${a.retry ? ' (retry)' : ''}`)));
    if (!topic?.attempts.length) $('quizHistory').append(el('li', 'No attempts yet.', 'muted'));
  }
  function startQuiz(list, retry) {
    if (!list?.length) return;
    quizRun = { list, retry, i: 0, missed: [], start: Date.now() };
    clearInterval(clock);
    const tickClock = () => $('quizTimer').textContent = $('timerToggle').checked && quizRun ? Math.floor((Date.now() - quizRun.start) / 1000) + ' s' : '';
    tickClock();
    clock = setInterval(tickClock, 1000);
    question();
  }
  function question() {
    const q = quizRun.list[quizRun.i];
    show('quizPlay');
    $('quizCount').textContent = `Question ${quizRun.i + 1} of ${quizRun.list.length}`;
    $('quizQuestion').textContent = q.q;
    $('quizFeedback').textContent = '';
    ['jumpPointBtn', 'rewatchBtn', 'quizNextBtn'].forEach(id => $(id).hidden = true);
    $('quizOptions').replaceChildren(...q.options.map((option, n) => btn(option, () => {
      [...$('quizOptions').children].forEach((b, k) => { b.disabled = true; if (k === q.answer) b.classList.add('correct'); });
      if (n !== q.answer) { quizRun.missed.push(q); $('quizOptions').children[n].classList.add('wrong'); }
      $('quizFeedback').textContent = (n === q.answer ? 'Correct. ' : `Not quite. The answer is “${q.options[q.answer]}”. `) + q.why;
      ['jumpPointBtn', 'rewatchBtn', 'quizNextBtn'].forEach(id => $(id).hidden = false);
      $('quizNextBtn').textContent = quizRun.i + 1 < quizRun.list.length ? 'Next question' : 'See results';
    })));
  }
  $('startQuizBtn').onclick = () => startQuiz(topic?.quiz);
  $('quizNextBtn').onclick = () => {
    if (++quizRun.i < quizRun.list.length) return question();
    clearInterval(clock);
    const { list, missed, retry } = quizRun, score = list.length - missed.length;
    topic.attempts.push({ date: Date.now(), score, total: list.length, retry });
    save();
    show('quizResults');
    $('quizScore').textContent = `You scored ${score} of ${list.length}`;
    $('weakTopics').textContent = missed.length ? 'Review these: ' + [...new Set(missed.map(q => q.tag))].join(', ') : 'No weak subtopics this time.';
    $('retryMissedBtn').hidden = !missed.length;
    history();
  };
  $('retryMissedBtn').onclick = () => startQuiz(quizRun.missed, true);
  $('restartQuizBtn').onclick = () => show('quizStart');
  $('jumpPointBtn').onclick = () => {
    const id = 'kp-' + quizRun.list[quizRun.i].pointId;
    setFilter('all');
    go('keypoints');
    setTimeout(() => { $(id)?.scrollIntoView({ block: 'center' }); $(id)?.classList.add('flash'); }, 50);
  };
  $('rewatchBtn').onclick = () => {
    const n = quizRun.list[quizRun.i].scene;
    go('whiteboard');
    setTimeout(() => { player.goTo(n); player.play(); }, 50);
  };

  /* ---------- Settings and backup ---------- */
  $('settingsBtn').addEventListener('click', () => {
    $('provider').value = settings.provider;
    $('apiKey').value = settings.key;
    $('modelId').value = settings.model;
    $('modelId').placeholder = StudyAI.DEFAULTS[settings.provider] || '';
  });
  $('provider').onchange = e => { $('modelId').value = ''; $('modelId').placeholder = StudyAI.DEFAULTS[e.target.value] || ''; };
  $('saveSettingsBtn').onclick = () => {
    settings = { provider: $('provider').value, key: $('apiKey').value.trim(), model: $('modelId').value.trim() };
    // A key with the provider left on "Offline" would be ignored, so pick one.
    if (settings.key && settings.provider === 'offline') settings.provider = settings.key.startsWith('gsk_') ? 'groq' : 'gemini';
    write('sb.settings', settings);
  };
  $('exportBtn').onclick = () => { // the API key is deliberately left out
    const blob = new Blob([JSON.stringify({ app: 'study-buddy', version: 1, active: topic?.id, topics })], { type: 'application/json' });
    const link = Object.assign(el('a'), { href: URL.createObjectURL(blob), download: 'study-buddy-backup.json' });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    $('backupStatus').textContent = 'Backup downloaded.';
  };
  $('importInput').onchange = async e => {
    try {
      const data = JSON.parse(await e.target.files[0].text());
      const valid = t => t && t.id && t.title && Array.isArray(t.lesson?.scenes) && Array.isArray(t.points) && Array.isArray(t.quiz);
      if (data.app !== 'study-buddy' || !data.topics?.every(valid)) throw new Error('not a Study Buddy backup');
      // Topics in the file replace matching ones; other topics stay.
      const incoming = data.topics.map(prep);
      topics = [...incoming, ...topics.filter(t => !incoming.some(n => n.id === t.id))];
      open(topics.find(t => t.id === data.active) || topics[0]);
      $('backupStatus').textContent = 'Backup imported.';
    } catch (err) { $('backupStatus').textContent = 'Import failed: ' + err.message; }
    e.target.value = '';
  };

  /* ---------- Page changes ---------- */
  function renderAll() {
    library(); qa(); keypoints(); cards(); history(); show('quizStart'); progress();
  }
  function route() {
    const page = location.hash.slice(1) || 'library';
    if (!$('page-' + page)) return;
    if (topic && page !== 'library') {
      topic.page = page;
      topic.studied = Date.now();
      if (page === 'whiteboard') topic.seen[topic.scene] = true;
      save();
    }
    if (page === 'library') library();
    if (page === 'flashcards') cards();
    if (page === 'keypoints') keypoints();
  }
  addEventListener('hashchange', route);
  open(topic);
  route();
})();