(function () {
  'use strict';

  const TYPE_ORDER = ['single', 'multi', 'judge', 'fill'];
  const TYPE_LABEL = { single: '单选题', multi: '多选题', judge: '判断题', fill: '填空题' };
  const SUBJECTS = [
    { id: 'ai', name: 'AI 引论', bank: window.QUESTION_BANK || [], store: 'aiQuizState_v1', defaults: { single: 10, multi: 0, judge: 5, fill: 5 } },
    { id: 'marx', name: '马原', bank: window.MARX_QUESTION_BANK || [], store: 'aiQuizState_v1_marx', defaults: { single: 10, multi: 5, judge: 5, fill: 0 } },
    { id: 'marx-ch4', name: '资本主义的本质及规律', bank: window.MARX_CH4_QUESTION_BANK || [], store: 'aiQuizState_v1_marx_ch4', defaults: { single: 10, multi: 5, judge: 5, fill: 0 } },
    { id: 'c', name: 'C 语言', bank: window.C_QUESTION_BANK || [], store: 'aiQuizState_v1_c', defaults: { single: 10, multi: 5, fill: 5 } }
  ];
  let subjectId = localStorage.getItem('quizSubject') || 'ai';
  let SUBJ = SUBJECTS.filter(function (s) { return s.id === subjectId; })[0] || SUBJECTS[0];
  subjectId = SUBJ.id;
  let BANK = SUBJ.bank;
  let BY_ID = new Map(BANK.map(function (q) { return [q.sources[0], q]; }));
  let STORE_KEY = SUBJ.store;

  const main = document.getElementById('main');
  const nav = document.getElementById('nav');
  const toastEl = document.getElementById('toast');

  let state = loadState();
  let currentView = 'home';
  let session = null;
  let timerId = null;

  function defaultSettings() {
    return {
      mode: 'practice',
      counts: Object.assign({}, SUBJ.defaults),
      scope: 'all',
      shuffle: true,
      timeLimitMin: 0
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (raw) {
        const s = JSON.parse(raw);
        if (s && typeof s === 'object') {
          s.records = s.records || {};
          s.sessions = s.sessions || [];
          s.active = s.active || null;
          const d = defaultSettings();
          const st = s.settings || {};
          s.settings = {
            mode: st.mode || d.mode,
            counts: Object.assign({}, d.counts, st.counts || {}),
            scope: st.scope || d.scope,
            shuffle: st.shuffle !== undefined ? !!st.shuffle : d.shuffle,
            timeLimitMin: st.timeLimitMin || 0
          };
          return s;
        }
      }
    } catch (e) { /* ignore */ }
    return { records: {}, sessions: [], active: null, settings: defaultSettings() };
  }

  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { /* ignore */ }
  }

  function setSubject(id) {
    const s = SUBJECTS.filter(function (x) { return x.id === id; })[0];
    if (!s || s.id === subjectId) return;
    save();
    subjectId = s.id;
    SUBJ = s;
    BANK = s.bank;
    BY_ID = new Map(BANK.map(function (q) { return [q.sources[0], q]; }));
    STORE_KEY = s.store;
    try { localStorage.setItem('quizSubject', subjectId); } catch (e) { /* ignore */ }
    state = loadState();
    session = state.active && !state.active.finished ? state.active : null;
    stopTimer();
    currentView = 'home';
    document.title = s.name + '刷题';
    showView('home');
  }

  let toastTimer = null;
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('show'); }, 2000);
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    return arr;
  }

  function recOf(qid) { return state.records[qid] || null; }

  function poolFor(type, scope) {
    return BANK.filter(function (q) {
      if (q.type !== type) return false;
      const r = state.records[q.sources[0]];
      if (scope === 'unseen') return !r || !r.seen;
      if (scope === 'seen') return !!(r && r.seen);
      if (scope === 'wrong') return !!(r && r.inWrong);
      return true;
    });
  }

  function buildSession(opts) {
    const items = [];
    for (const type of TYPE_ORDER) {
      const want = Math.max(0, parseInt(opts.counts[type] || 0, 10));
      if (!want) continue;
      const pool = shuffle(poolFor(type, opts.scope).slice());
      const picked = pool.slice(0, want);
      for (const q of picked) {
        const qid = q.sources[0];
        const keys = q.options ? q.options.map(function (o) { return o.key; }) : [];
        let optOrder = keys;
        if ((q.type === 'single' || q.type === 'multi') && opts.shuffle) {
          const special = keys.filter(function (k) {
            const o = q.options.find(function (x) { return x.key === k; });
            const t = (o.text || '').trim();
            return /以上|上述|都不对|都正确|都对/.test(t);
          });
          const normal = keys.filter(function (k) { return special.indexOf(k) < 0; });
          shuffle(normal);
          optOrder = normal.concat(special);
        }
        items.push({ qid: qid, optOrder: optOrder });
      }
    }
    return {
      id: 's' + Date.now() + Math.random().toString(36).slice(2, 6),
      mode: opts.mode,
      items: items,
      index: 0,
      answers: {},
      marks: {},
      startedAt: Date.now(),
      limitMs: opts.mode === 'exam' && opts.timeLimitMin > 0 ? opts.timeLimitMin * 60000 : 0,
      finished: false,
      scope: opts.scope
    };
  }

  function startSession(s) {
    session = s;
    state.active = s;
    save();
    showView('quiz');
  }

  function showView(v) {
    if (currentView === 'quiz' && v !== 'quiz' && session && !session.finished && !session.pausedAt) {
      session.pausedAt = Date.now();
      save();
    }
    currentView = v;
    document.querySelectorAll('#nav button').forEach(function (b) {
      b.classList.toggle('active', b.dataset.view === v);
    });
    stopTimer();
    if (v === 'home') renderHome();
    else if (v === 'wrong') renderWrong();
    else if (v === 'stats') renderStats();
    else if (v === 'quiz') {
      if (session && session.pausedAt) {
        session.startedAt += Date.now() - session.pausedAt;
        session.pausedAt = null;
        save();
      }
      renderQuiz();
      if (currentView === 'quiz') startTimer();
    }
    else if (v === 'result') renderResult();
    updateQuizBar();
    window.scrollTo(0, 0);
  }

  /* ---------------- timer ---------------- */
  function startTimer() {
    stopTimer();
    timerId = setInterval(function () {
      if (currentView !== 'quiz' || !session) return;
      updateTimer();
    }, 1000);
    updateTimer();
  }
  function stopTimer() { if (timerId) { clearInterval(timerId); timerId = null; } }
  function elapsedMs() { return session ? Date.now() - session.startedAt : 0; }
  function fmtTime(ms) {
    const s = Math.floor(ms / 1000);
    const m = Math.floor(s / 60);
    const h = Math.floor(m / 60);
    return (h ? h + ':' : '') + String(m % 60).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  }
  function updateTimer() {
    const el = document.getElementById('timer');
    if (!el) return;
    const ms = elapsedMs();
    if (session.limitMs) {
      const left = Math.max(0, session.limitMs - ms);
      el.textContent = '剩余 ' + fmtTime(left);
      if (left <= 0 && !session.finished) submitExam(true);
    } else {
      el.textContent = fmtTime(ms);
    }
  }

  /* ---------------- session stats bar ---------------- */
  function quizBarStats() {
    if (!session || !session.items) return null;
    const exam = session.mode === 'exam';
    const submitted = !!session.finished;
    let answered = 0, graded = 0, correct = 0, wrong = 0;
    session.items.forEach(function (it) {
      const a = session.answers[it.qid];
      if (!a) return;
      if (isAnswered(it, a)) answered++;
      if (a.checked && !a.unanswered) {
        graded++;
        if (a.correct) correct++; else wrong++;
      }
    });
    if (exam && !submitted) {
      return { answered: answered, showScore: false, correct: 0, wrong: 0, rate: 0 };
    }
    return {
      answered: answered,
      showScore: true,
      correct: correct,
      wrong: wrong,
      rate: graded ? Math.round(correct / graded * 100) : 0
    };
  }

  function updateQuizBar() {
    const bar = document.getElementById('quizBar');
    if (!bar) return;
    const visible = (currentView === 'quiz' || currentView === 'result') && !!session && session.items && session.items.length > 0;
    bar.hidden = !visible;
    document.body.classList.toggle('has-bar', visible);
    if (!visible) return;
    const s = quizBarStats();
    if (!s) return;
    const done = s.showScore ? (s.correct + s.wrong) : s.answered;
    document.getElementById('qbDone').textContent = done;
    document.getElementById('qbOk').textContent = s.showScore ? s.correct : '—';
    document.getElementById('qbBad').textContent = s.showScore ? s.wrong : '—';
    document.getElementById('qbRate').textContent = s.showScore ? s.rate + '%' : '—';
  }

  /* ---------------- home ---------------- */
  function renderHome() {
    const st = state.settings;
    const active = state.active && !state.active.finished ? state.active : null;
    const avail = {};
    const totalBank = {};
    TYPE_ORDER.forEach(function (t) {
      totalBank[t] = BANK.filter(function (q) { return q.type === t; }).length;
      avail[t] = poolFor(t, st.scope).length;
    });
    const activeHtml = active
      ? '<div class="banner"><span>上次未完成：' + (active.mode === 'exam' ? '模拟考试' : '练习') + ' · 第 ' + (active.index + 1) + '/' + active.items.length + ' 题</span><button class="btn small primary" id="resumeBtn">继续</button></div>'
      : '';
    main.innerHTML =
      activeHtml +
      '<div class="card">' +
      '<h2>开始刷题</h2>' +
      '<div class="muted" style="margin-bottom:10px">题库共 ' + BANK.length + ' 题（单选 ' + totalBank.single + (totalBank.multi ? ' · 多选 ' + totalBank.multi : '') + ' · 判断 ' + totalBank.judge + (totalBank.fill ? ' · 填空 ' + totalBank.fill : '') + '）</div>' +
      '<div class="mode-row">' +
      '<button class="mode-opt ' + (st.mode === 'practice' ? 'active' : '') + '" data-mode="practice">练习模式<small>答完即时显示对错和解析</small></button>' +
      '<button class="mode-opt ' + (st.mode === 'exam' ? 'active' : '') + '" data-mode="exam">模拟考试<small>交卷后统一判分</small></button>' +
      '</div>' +
      '<div class="row"><label>抽题范围</label>' +
      '<select id="scope">' +
      '<option value="all"' + (st.scope === 'all' ? ' selected' : '') + '>全部题目</option>' +
      '<option value="unseen"' + (st.scope === 'unseen' ? ' selected' : '') + '>只做没做过的</option>' +
      '<option value="seen"' + (st.scope === 'seen' ? ' selected' : '') + '>只做做过的</option>' +
      '<option value="wrong"' + (st.scope === 'wrong' ? ' selected' : '') + '>只做错题</option>' +
      '</select></div>' +
      '<div class="row"><label>选项乱序（每次重做重新打乱）</label><input type="checkbox" id="shuffle"' + (st.shuffle ? ' checked' : '') + '></div>' +
      '<div class="row" id="timeRow" style="' + (st.mode === 'exam' ? '' : 'display:none') + '"><label>考试时限（分钟，0 不限）</label><input type="number" id="timeLimit" min="0" value="' + st.timeLimitMin + '"></div>' +
      '<h3 style="margin-top:12px">各题型数量</h3>' +
      TYPE_ORDER.map(function (t) {
        const dis = totalBank[t] === 0 ? ' disabled' : '';
        return '<div class="row"><label>' + TYPE_LABEL[t] + ' <span class="muted">（可用 ' + avail[t] + ' 题）</span></label><input type="number" id="cnt-' + t + '" min="0" value="' + (st.counts[t] || 0) + '"' + dis + '></div>';
      }).join('') +
      '<div class="quiz-actions"><button class="btn primary block" id="startBtn">开始答题</button></div>' +
      '<p class="muted" style="margin-top:8px">抽题顺序固定为单选→多选→判断→填空，每类内部随机抽取；选项每次乱序。</p>' +
      '</div>';

    if (active) {
      document.getElementById('resumeBtn').onclick = function () {
        session = state.active;
        showView('quiz');
      };
    }
    document.querySelectorAll('.mode-opt').forEach(function (b) {
      b.onclick = function () {
        state.settings.mode = b.dataset.mode;
        save();
        renderHome();
      };
    });
    document.getElementById('scope').onchange = function (e) {
      state.settings.scope = e.target.value;
      save();
      renderHome();
    };
    document.getElementById('shuffle').onchange = function (e) {
      state.settings.shuffle = e.target.checked;
      save();
    };
    document.getElementById('timeLimit').onchange = function (e) {
      state.settings.timeLimitMin = Math.max(0, parseInt(e.target.value, 10) || 0);
      save();
    };
    TYPE_ORDER.forEach(function (t) {
      const el = document.getElementById('cnt-' + t);
      if (el) el.oninput = function (e) {
        state.settings.counts[t] = Math.max(0, parseInt(e.target.value, 10) || 0);
        save();
      };
    });
    document.getElementById('startBtn').onclick = startFromHome;
  }

  function startFromHome() {
    const st = state.settings;
    const counts = {};
    let total = 0, clamped = false;
    TYPE_ORDER.forEach(function (t) {
      const el = document.getElementById('cnt-' + t);
      const want = Math.max(0, parseInt(el ? el.value : 0, 10) || 0);
      const av = poolFor(t, st.scope).length;
      if (want > av) clamped = true;
      const n = Math.min(want, av);
      counts[t] = n;
      total += n;
    });
    if (total === 0) { toast('请至少选择 1 道题'); return; }
    if (state.active && !state.active.finished) {
      if (!confirm('有未完成的答题记录，开始新的会覆盖，确定？')) return;
    }
    if (clamped) toast('部分题型可用数量不足，已按可用数量抽取');
    const tl = document.getElementById('timeLimit');
    if (tl) { st.timeLimitMin = Math.max(0, parseInt(tl.value, 10) || 0); save(); }
    const sess = buildSession({
      mode: st.mode, counts: counts, scope: st.scope, shuffle: st.shuffle, timeLimitMin: st.timeLimitMin
    });
    startSession(sess);
  }

  /* ---------------- quiz ---------------- */
  function ensureAns(item, q) {
    let a = session.answers[item.qid];
    if (!a) {
      a = { selected: null, multi: [], fills: [], checked: false, correct: null };
      session.answers[item.qid] = a;
    }
    if (!a.multi) a.multi = [];
    if (!a.fills) a.fills = [];
    if (q && q.type === 'fill') {
      while (a.fills.length < q.answers.length) a.fills.push('');
    }
    return a;
  }

  function correctKeys(q) {
    if (q.type === 'judge') {
      return q.options.filter(function (o) { return q.answers.indexOf(o.text) >= 0; }).map(function (o) { return o.key; });
    }
    return q.answer_keys || [];
  }

  function labelOf(item, key) {
    const i = item.optOrder.indexOf(key);
    return i >= 0 ? String.fromCharCode(65 + i) : key;
  }

  function optText(q, key) {
    const o = q.options.find(function (x) { return x.key === key; });
    if (!o) return key;
    return o.text || '（见图片）';
  }

  function normFill(s) {
    return String(s == null ? '' : s).normalize('NFKC').toLowerCase()
      .replace(/\s+/g, '')
      .replace(/[。，、；：,.;:!?！？"'“”‘’]/g, '')
      .replace(/[（）()]/g, '')
      .replace(/[－—–]/g, '-');
  }
  function fillVariants(ans) {
    const set = new Set();
    const base = normFill(ans);
    if (base) set.add(base);
    const noParen = normFill(String(ans).replace(/[（(][^）)]*[）)]/g, ''));
    if (noParen) set.add(noParen);
    const re = /[（(]([^）)]*)[）)]/g;
    let m;
    while ((m = re.exec(String(ans)))) {
      const v = normFill(m[1]);
      if (v) set.add(v);
    }
    return Array.from(set);
  }
  function gradeFill(q, vals) {
    const results = [];
    for (let i = 0; i < q.answers.length; i++) {
      const user = normFill(vals[i] || '');
      const accepted = q.answers[i] || [];
      let ok = false;
      for (const a of accepted) {
        if (fillVariants(a).indexOf(user) >= 0) { ok = true; break; }
      }
      results.push(ok);
    }
    return { correct: results.every(Boolean), results: results };
  }

  function isAnswered(item, a) {
    if (!a) return false;
    const q = BY_ID.get(item.qid);
    if (q.type === 'fill') return (a.fills || []).some(function (v) { return String(v || '').trim() !== ''; });
    if (q.type === 'multi') return (a.multi || []).length > 0;
    return !!a.selected;
  }

  function applyResult(q, correct) {
    const id = q.sources[0];
    let r = state.records[id];
    if (!r) r = state.records[id] = { seen: 0, correct: 0, wrong: 0, streak: 0, inWrong: false, last: null, lastTime: 0 };
    r.seen++;
    if (correct) {
      r.correct++;
      r.streak++;
      if (r.inWrong && r.streak >= 2) r.inWrong = false;
    } else {
      r.wrong++;
      r.streak = 0;
      r.inWrong = true;
    }
    r.last = correct ? 'correct' : 'wrong';
    r.lastTime = Date.now();
    save();
  }

  function renderStemHTML(q) {
    const parts = (q.stem || '').split('{{img}}');
    let out = '';
    parts.forEach(function (p, i) {
      if (p) out += esc(p);
      if (i < parts.length - 1 && q.stem_img) {
        out += '<img class="stem-img" src="' + esc(q.stem_img) + '" alt="题干图">';
      }
    });
    return out;
  }

  function renderOptions(q, item, ans, checked, isPractice) {
    const ck = correctKeys(q);
    let html = '';
    item.optOrder.forEach(function (k, idx) {
      const o = q.options.find(function (x) { return x.key === k; }) || { key: k, text: '' };
      const label = String.fromCharCode(65 + idx);
      let cls = 'opt';
      const selected = q.type === 'multi' ? (ans.multi || []).indexOf(k) >= 0 : ans.selected === k;
      if (selected) cls += ' selected';
      if (checked) {
        const isCorrect = ck.indexOf(k) >= 0;
        if (isCorrect) cls += ' correct';
        else if (selected) cls += ' wrong';
      }
      const disabled = (checked && isPractice) ? ' disabled' : '';
      html += '<button class="' + cls + '" data-key="' + esc(k) + '"' + disabled + '>' +
        '<span class="key">' + label + '</span>' +
        '<span class="body">' + (o.text ? esc(o.text) : '') +
        (o.img ? '<img src="' + esc(o.img) + '" alt="选项图">' : '') +
        '</span></button>';
    });
    return html;
  }

  function renderFillBody(q, ans, checked) {
    const disabled = checked ? ' disabled' : '';
    const n = q.answers.length;
    const hasImg = (q.stem || '').indexOf('{{img}}') >= 0;
    const markers = ((q.stem || '').match(/（\s*）|_{2,}/g) || []).length;
    let html = '';
    if (!hasImg && markers === n) {
      const parts = (q.stem || '').split(/(（\s*）|_{2,})/);
      let bi = 0;
      parts.forEach(function (p) {
        if (/^（\s*）$|^_{2,}$/.test(p)) {
          html += '<input class="blank-input" data-blank="' + bi + '" value="' + esc(ans.fills[bi] || '') + '"' + disabled + '>';
          bi++;
        } else {
          html += esc(p);
        }
      });
    } else {
      html += renderStemHTML(q);
      html += '<div class="fill-line">';
      for (let i = 0; i < n; i++) {
        html += '<div class="fill-row"><span>第' + (i + 1) + '空</span><input data-blank="' + i + '" value="' + esc(ans.fills[i] || '') + '"' + disabled + '></div>';
      }
      html += '</div>';
    }
    return html;
  }

  function correctAnswerText(q, item) {
    if (q.type === 'fill') {
      return q.answers.map(function (alts, i) { return '第' + (i + 1) + '空：' + alts.join(' / '); }).join('；');
    }
    if (q.type === 'judge') return q.answers.join(' / ');
    const keys = correctKeys(q);
    return keys.map(function (k) {
      const lbl = item ? labelOf(item, k) : k;
      return lbl + '. ' + optText(q, k);
    }).join('；');
  }

  function explainHTML(q, item, open) {
    const ex = q.explain;
    if (!ex) return '';
    let html = '<div class="explain-box"><details' + (open ? ' open' : '') + '><summary>题目解析</summary>';
    if (ex.summary) html += '<div class="explain-item">' + esc(ex.summary) + '</div>';
    if (q.type !== 'fill' && ex.options) {
      q.options.forEach(function (o) {
        const t = ex.options[o.key];
        if (!t) return;
        const isCorrect = correctKeys(q).indexOf(o.key) >= 0;
        const lbl = item ? labelOf(item, o.key) : o.key;
        html += '<div class="explain-opt"><b>' + lbl + '. ' + esc(o.text || '（见图）') + '</b>：<span class="' + (isCorrect ? 'explain-ok' : '') + '">' + esc(t) + '</span></div>';
      });
    }
    if (q.type === 'fill' && ex.blanks) {
      ex.blanks.forEach(function (b, i) {
        html += '<div class="explain-item"><b>第' + (i + 1) + '空：</b>' + esc(b) + '</div>';
      });
    }
    html += '</details></div>';
    return html;
  }

  function renderQuiz() {
    if (!session || session.finished) { showView('home'); return; }
    const total = session.items.length;
    const item = session.items[session.index];
    const q = BY_ID.get(item.qid);
    if (!q) { showView('home'); return; }
    const ans = ensureAns(item, q);
    const isPractice = session.mode === 'practice';
    const checked = !!ans.checked;
    const pct = Math.round(((session.index + 1) / total) * 100);

    let body = '';
    if (q.type === 'fill') {
      body = renderFillBody(q, ans, checked && isPractice);
    } else {
      body = renderOptions(q, item, ans, checked && isPractice, isPractice);
    }

    let fb = '';
    if (isPractice && checked) {
      fb = ans.correct
        ? '<div class="feedback ok">回答正确！</div>'
        : '<div class="feedback bad">回答错误。<div class="ans">正确答案：' + esc(correctAnswerText(q, item)) + '</div></div>';
    }
    if (isPractice && checked) {
      fb += explainHTML(q, item, true);
    }

    const isMarked = !!session.marks[item.qid];
    const last = session.index === total - 1;
    const showSubmit = isPractice && !checked;
    const nextId = (!isPractice && last) ? 'submitExamBtn' : 'nextBtn';
    const nextLabel = isPractice
      ? (last ? '完成练习' : '下一题')
      : (last ? '交卷' : '下一题');

    main.innerHTML =
      '<div class="quiz-top">' +
      '<div class="left"><button class="btn small ghost" id="quitBtn">← 退出</button> <span>第 ' + (session.index + 1) + ' / ' + total + ' 题</span></div>' +
      '<div class="right"><span id="timer"></span><button class="btn small ghost" id="sheetBtn">答题卡</button></div>' +
      '</div>' +
      '<div class="progress"><i style="width:' + pct + '%"></i></div>' +
      '<div class="card">' +
      '<div class="stem"><span class="qbadge">' + TYPE_LABEL[q.type] + '</span>' +
      (q.type === 'fill' ? '' : renderStemHTML(q)) +
      '</div>' +
      (q.type === 'fill' ? '<div class="stem">' + body + '</div>' : body) +
      fb +
      '<div class="quiz-actions">' +
      '<button class="btn" id="prevBtn"' + (session.index === 0 ? ' disabled' : '') + '>上一题</button>' +
      '<button class="mark-btn' + (isMarked ? ' on' : '') + '" id="markBtn">' + (isMarked ? '★ 已标记' : '☆ 标记') + '</button>' +
      '<span class="spacer"></span>' +
      '<div class="next-col">' +
      (showSubmit ? '<button class="btn primary" id="submitBtn">提交答案</button>' : '') +
      '<button class="btn primary" id="' + nextId + '">' + nextLabel + '</button>' +
      '</div>' +
      '</div>' +
      '</div>' +
      (session.mode === 'exam' ? '<div class="muted" style="text-align:center;margin-top:6px">模拟考试：交卷后统一判分与显示解析</div>' : '');

    updateTimer();
    updateQuizBar();

    document.getElementById('quitBtn').onclick = function () {
      if (confirm('退出到首页？当前进度会保留，可在首页继续。')) {
        save();
        showView('home');
      }
    };
    document.getElementById('sheetBtn').onclick = openSheet;
    document.getElementById('prevBtn').onclick = function () {
      if (session.index > 0) { session.index--; save(); renderQuiz(); }
    };
    document.getElementById('markBtn').onclick = function () {
      session.marks[item.qid] = !session.marks[item.qid];
      save();
      renderQuiz();
    };

    main.querySelectorAll('.opt').forEach(function (btn) {
      btn.onclick = function () {
        if (ans.checked && session.mode === 'practice') return;
        const k = btn.dataset.key;
        if (q.type === 'multi') {
          if (!ans.multi) ans.multi = [];
          const i = ans.multi.indexOf(k);
          if (i >= 0) ans.multi.splice(i, 1); else ans.multi.push(k);
        } else {
          ans.selected = k;
        }
        save();
        renderQuiz();
      };
    });

    main.querySelectorAll('.blank-input, .fill-row input').forEach(function (inp) {
      inp.oninput = function () {
        const bi = +inp.dataset.blank;
        ans.fills[bi] = inp.value;
        save();
        updateQuizBar();
      };
      inp.onkeydown = function (e) {
        if (e.key === 'Enter' && isPractice && !checked) {
          e.preventDefault();
          const sb = document.getElementById('submitBtn');
          if (sb) sb.click();
        }
      };
    });

    const sb = document.getElementById('submitBtn');
    if (sb) sb.onclick = function () {
      if (q.type === 'fill') {
        const vals = ans.fills || [];
        for (let i = 0; i < q.answers.length; i++) {
          if (!String(vals[i] || '').trim()) { toast('请填完所有空'); return; }
        }
      }
      if (q.type === 'multi' && !(ans.multi && ans.multi.length)) { toast('请选择答案'); return; }
      if ((q.type === 'single' || q.type === 'judge') && !ans.selected) { toast('请选择答案'); return; }
      gradeCurrent();
    };

    const nextBtn = document.getElementById('nextBtn');
    if (nextBtn) nextBtn.onclick = function () {
      if (session.index < total - 1) { session.index++; save(); renderQuiz(); }
      else if (session.mode === 'exam') submitExam(false);
      else finishPractice();
    };
    const seb = document.getElementById('submitExamBtn');
    if (seb) seb.onclick = function () { submitExam(false); };
  }

  function gradeCurrent() {
    const item = session.items[session.index];
    const q = BY_ID.get(item.qid);
    const ans = ensureAns(item, q);
    if (q.type === 'fill') {
      const res = gradeFill(q, ans.fills || []);
      ans.checked = true;
      ans.correct = res.correct;
      ans.blankResults = res.results;
    } else if (q.type === 'multi') {
      const sel = ans.multi || [];
      const ck = correctKeys(q);
      ans.checked = true;
      ans.correct = sel.length === ck.length && ck.every(function (k) { return sel.indexOf(k) >= 0; });
    } else {
      ans.checked = true;
      ans.correct = correctKeys(q).indexOf(ans.selected) >= 0;
    }
    applyResult(q, ans.correct);
    save();
    renderQuiz();
  }

  function openSheet() {
    const grid = session.items.map(function (it, i) {
      const a = session.answers[it.qid];
      let cls = '';
      if (a && isAnswered(it, a)) cls += ' done';
      if (session.marks[it.qid]) cls += ' marked';
      if (i === session.index) cls += ' cur';
      if (a && a.checked && session.mode === 'practice') cls += a.correct ? ' ok' : ' bad';
      return '<button class="' + cls + '" data-idx="' + i + '">' + (i + 1) + '</button>';
    }).join('');
    const mask = document.createElement('div');
    mask.className = 'modal-mask';
    mask.innerHTML = '<div class="modal"><div class="modal-head"><span>答题卡</span><button class="modal-close">×</button></div><div class="sheet-grid">' + grid + '</div></div>';
    document.body.appendChild(mask);
    mask.addEventListener('click', function (e) {
      if (e.target === mask || (e.target.classList && e.target.classList.contains('modal-close'))) {
        mask.remove();
      } else if (e.target.dataset && e.target.dataset.idx !== undefined) {
        session.index = +e.target.dataset.idx;
        save();
        mask.remove();
        renderQuiz();
      }
    });
  }

  function saveResult(sess) {
    let total = sess.items.length, correct = 0, answered = 0;
    const byType = {};
    sess.items.forEach(function (it) {
      const q = BY_ID.get(it.qid);
      const a = sess.answers[it.qid] || {};
      const t = q.type;
      if (!byType[t]) byType[t] = { total: 0, correct: 0, answered: 0 };
      byType[t].total++;
      const isAns = !!a.checked && !a.unanswered;
      if (isAns) { answered++; byType[t].answered++; }
      if (a.correct) { correct++; byType[t].correct++; }
    });
    const rec = {
      id: sess.id || String(Date.now()),
      mode: sess.mode,
      total: total,
      answered: answered,
      correct: correct,
      byType: byType,
      startedAt: sess.startedAt,
      finishedAt: Date.now(),
      durationMs: Date.now() - sess.startedAt
    };
    state.sessions.unshift(rec);
    state.sessions = state.sessions.slice(0, 50);
    save();
  }

  function submitExam(auto) {
    if (!session || session.finished) return;
    const unanswered = session.items.filter(function (it) {
      const a = session.answers[it.qid];
      return !isAnswered(it, a);
    }).length;
    if (!auto) {
      const msg = unanswered > 0 ? '还有 ' + unanswered + ' 题未作答，确定交卷？' : '确定交卷？';
      if (!confirm(msg)) return;
    }
    session.items.forEach(function (it) {
      const q = BY_ID.get(it.qid);
      const ans = ensureAns(it, q);
      if (isAnswered(it, ans)) {
        if (q.type === 'fill') {
          const res = gradeFill(q, ans.fills || []);
          ans.correct = res.correct;
          ans.blankResults = res.results;
        } else if (q.type === 'multi') {
          const sel = ans.multi || [];
          const ck = correctKeys(q);
          ans.correct = sel.length === ck.length && ck.every(function (k) { return sel.indexOf(k) >= 0; });
        } else {
          ans.correct = correctKeys(q).indexOf(ans.selected) >= 0;
        }
        ans.checked = true;
        applyResult(q, ans.correct);
      } else {
        ans.checked = true;
        ans.correct = false;
        ans.unanswered = true;
      }
    });
    session.finished = true;
    session.finishedAt = Date.now();
    saveResult(session);
    state.active = null;
    save();
    stopTimer();
    showView('result');
  }

  function finishPractice() {
    if (!session || session.finished) return;
    session.finished = true;
    session.finishedAt = Date.now();
    saveResult(session);
    state.active = null;
    save();
    stopTimer();
    showView('result');
  }

  /* ---------------- result ---------------- */
  function renderResult() {
    if (!session) { showView('home'); return; }
    stopTimer();
    const sess = session;
    const total = sess.items.length;
    let correct = 0, answered = 0;
    const byType = {};
    sess.items.forEach(function (it) {
      const q = BY_ID.get(it.qid);
      const a = sess.answers[it.qid] || {};
      const t = q.type;
      if (!byType[t]) byType[t] = { total: 0, correct: 0, answered: 0 };
      byType[t].total++;
      if (a.checked && !a.unanswered) { answered++; byType[t].answered++; }
      if (a.correct) { correct++; byType[t].correct++; }
    });
    const pct = total ? Math.round(correct / total * 100) : 0;
    const dur = (sess.finishedAt || Date.now()) - sess.startedAt;
    let reviewHtml = '';
    let shownWrong = 0;
    sess.items.forEach(function (it, i) {
      const q = BY_ID.get(it.qid);
      const a = sess.answers[it.qid] || {};
      if (a.correct) return;
      shownWrong++;
      let userTxt = '未作答';
      if (a.checked && !a.unanswered) {
        if (q.type === 'fill') {
          userTxt = (a.fills || []).map(function (v, k) { return '第' + (k + 1) + '空：' + (v || '（空）'); }).join('；');
        } else if (q.type === 'multi') {
          userTxt = (a.multi || []).map(function (k) { return labelOf(it, k) + '. ' + optText(q, k); }).join('、') || '未作答';
        } else if (a.selected) {
          userTxt = labelOf(it, a.selected) + '. ' + optText(q, a.selected);
        }
      }
      reviewHtml += '<div class="review-item">' +
        '<div class="rq"><span class="type-chip">' + TYPE_LABEL[q.type] + '</span>' + (i + 1) + '. ' + renderStemHTML(q) + '</div>' +
        '<div class="ra">你的答案：<b>' + esc(userTxt) + '</b><br>正确答案：<b>' + esc(correctAnswerText(q, it)) + '</b></div>' +
        explainHTML(q, it, true) +
        '</div>';
    });

    main.innerHTML =
      '<div class="card">' +
      '<div class="score-ring"><div class="num">' + pct + '%</div>' +
      '<div class="sub">' + (sess.mode === 'exam' ? '模拟考试' : '练习') + ' · 答对 ' + correct + ' / ' + total + ' 题 · 用时 ' + fmtTime(dur) + '</div></div>' +
      '<div class="stat-grid">' +
      TYPE_ORDER.filter(function (t) { return byType[t]; }).map(function (t) {
        const b = byType[t];
        return '<div class="stat-cell"><b>' + b.correct + '/' + b.total + '</b><span>' + TYPE_LABEL[t] + '</span></div>';
      }).join('') +
      '</div>' +
      '<div class="quiz-actions">' +
      '<button class="btn primary" id="backHome">返回首页</button>' +
      '<button class="btn" id="wrongRedo">错题重做</button>' +
      '</div>' +
      '</div>' +
      '<div class="card"><h2>错题回顾（' + shownWrong + '）</h2>' +
      (reviewHtml || '<div class="muted">全部答对，没有错题。</div>') +
      '</div>';

    document.getElementById('backHome').onclick = function () { showView('home'); };
    document.getElementById('wrongRedo').onclick = startWrongRedo;
    updateQuizBar();
  }

  /* ---------------- wrong book ---------------- */
  function renderWrong() {
    const items = BANK.filter(function (q) {
      const r = state.records[q.sources[0]];
      return r && r.inWrong;
    });
    let list = '';
    items.forEach(function (q) {
      const r = state.records[q.sources[0]];
      list += '<div class="wrong-item">' +
        '<div class="ws"><span class="type-chip">' + TYPE_LABEL[q.type] + '</span>' + renderStemHTML(q) + '</div>' +
        '<div class="wm"><span>错 ' + r.wrong + ' 次</span><span>连对 ' + r.streak + ' 次</span></div>' +
        '<div class="quiz-actions">' +
        '<button class="btn small" data-remove="' + esc(q.sources[0]) + '">移出错题本</button>' +
        '</div>' +
        explainHTML(q, null, false) +
        '</div>';
    });
    main.innerHTML =
      '<div class="card">' +
      '<h2>错题本（' + items.length + '）</h2>' +
      '<div class="muted" style="margin-bottom:10px">做错的题会自动进入错题本；在练习/错题重做中连续答对 2 次自动移出。</div>' +
      '<div class="quiz-actions">' +
      '<button class="btn primary" id="wrongStart"' + (items.length ? '' : ' disabled') + '>开始错题重做</button>' +
      '<button class="btn danger" id="wrongClear"' + (items.length ? '' : ' disabled') + '>清空错题本</button>' +
      '</div></div>' +
      (list || '<div class="card"><div class="muted">错题本是空的。</div></div>');

    document.getElementById('wrongStart').onclick = startWrongRedo;
    document.getElementById('wrongClear').onclick = function () {
      if (!confirm('确定清空错题本？')) return;
      Object.keys(state.records).forEach(function (id) {
        if (state.records[id].inWrong) { state.records[id].inWrong = false; state.records[id].streak = 0; }
      });
      save();
      renderWrong();
    };
    main.querySelectorAll('[data-remove]').forEach(function (b) {
      b.onclick = function () {
        const r = state.records[b.dataset.remove];
        if (r) { r.inWrong = false; r.streak = 0; save(); renderWrong(); }
      };
    });
  }

  function startWrongRedo() {
    const items = BANK.filter(function (q) {
      const r = state.records[q.sources[0]];
      return r && r.inWrong;
    });
    if (!items.length) { toast('错题本是空的'); return; }
    const counts = {};
    TYPE_ORDER.forEach(function (t) {
      counts[t] = items.filter(function (q) { return q.type === t; }).length;
    });
    const sess = buildSession({ mode: 'practice', counts: counts, scope: 'wrong', shuffle: true, timeLimitMin: 0 });
    startSession(sess);
  }

  /* ---------------- stats ---------------- */
  function renderStats() {
    const recs = Object.values(state.records);
    const seenCount = recs.filter(function (r) { return r.seen > 0; }).length;
    const attempts = recs.reduce(function (a, r) { return a + r.seen; }, 0);
    const correct = recs.reduce(function (a, r) { return a + r.correct; }, 0);
    const wrong = recs.reduce(function (a, r) { return a + r.wrong; }, 0);
    const wrongBook = BANK.filter(function (q) {
      const r = state.records[q.sources[0]];
      return r && r.inWrong;
    }).length;
    const acc = (correct + wrong) ? Math.round(correct / (correct + wrong) * 100) : 0;

    const rows = TYPE_ORDER.map(function (t) {
      const qs = BANK.filter(function (q) { return q.type === t; });
      let seen = 0, att = 0, cor = 0, wr = 0;
      qs.forEach(function (q) {
        const r = state.records[q.sources[0]];
        if (r && r.seen) { seen++; att += r.seen; cor += r.correct; wr += r.wrong; }
      });
      const a = (cor + wr) ? Math.round(cor / (cor + wr) * 100) : 0;
      return '<div class="row"><label>' + TYPE_LABEL[t] + ' <span class="muted">已做 ' + seen + '/' + qs.length + ' · 作答 ' + att + ' 次</span></label><span>' + a + '%</span></div>';
    }).join('');

    const list = state.sessions.slice(0, 20).map(function (s) {
      const d = new Date(s.finishedAt);
      const pct = s.total ? Math.round(s.correct / s.total * 100) : 0;
      return '<div class="row"><span class="muted">' + (d.getMonth() + 1) + '/' + d.getDate() + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') + ' · ' + (s.mode === 'exam' ? '考试' : '练习') + '</span><span>' + s.correct + '/' + s.total + ' · ' + pct + '%</span></div>';
    }).join('') || '<div class="muted">还没有记录</div>';

    main.innerHTML =
      '<div class="card">' +
      '<h2>统计</h2>' +
      '<div class="stat-grid">' +
      '<div class="stat-cell"><b>' + seenCount + '</b><span>已做题数</span></div>' +
      '<div class="stat-cell"><b>' + attempts + '</b><span>总作答次数</span></div>' +
      '<div class="stat-cell"><b>' + acc + '%</b><span>正确率</span></div>' +
      '</div>' +
      '<div class="stat-grid">' +
      '<div class="stat-cell"><b>' + correct + '</b><span>答对</span></div>' +
      '<div class="stat-cell"><b>' + wrong + '</b><span>答错</span></div>' +
      '<div class="stat-cell"><b>' + wrongBook + '</b><span>错题本</span></div>' +
      '</div>' +
      '<h3 style="margin-top:12px">分题型</h3>' + rows +
      '</div>' +
      '<div class="card"><h2>最近记录</h2>' + list + '</div>' +
      '<div class="card"><h2>数据备份</h2>' +
      '<div class="muted" style="margin-bottom:10px">数据保存在当前浏览器本地（localStorage）。换设备或清缓存会丢失，建议定期导出备份。</div>' +
      '<div class="quiz-actions">' +
      '<button class="btn" id="exportBtn">导出备份</button>' +
      '<button class="btn" id="importBtn">导入备份</button>' +
      '<button class="btn danger" id="resetBtn">清空所有记录</button>' +
      '</div>' +
      '<input type="file" id="importFile" accept="application/json,.json" style="display:none">' +
      '</div>';

    document.getElementById('exportBtn').onclick = exportData;
    document.getElementById('importBtn').onclick = function () { document.getElementById('importFile').click(); };
    document.getElementById('importFile').onchange = function (e) {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      importData(f);
      e.target.value = '';
    };
    document.getElementById('resetBtn').onclick = function () {
      if (!confirm('确定清空所有答题记录？此操作不可恢复。')) return;
      state = { records: {}, sessions: [], active: null, settings: defaultSettings() };
      save();
      showView('stats');
    };
  }

  function exportData() {
    const blob = new Blob([JSON.stringify(state, null, 1)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = subjectId + '-quiz-backup-' + new Date().toISOString().slice(0, 10) + '.json';
    a.click();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function importData(file) {
    const fr = new FileReader();
    fr.onload = function () {
      try {
        const s = JSON.parse(fr.result);
        if (!s || typeof s !== 'object' || !s.records) throw new Error('bad');
        if (!confirm('导入将覆盖当前记录，确定？')) return;
        state = {
          records: s.records || {},
          sessions: s.sessions || [],
          active: s.active || null,
          settings: (function () {
            const d = defaultSettings();
            const st = s.settings || {};
            return {
              mode: st.mode || d.mode,
              counts: Object.assign({}, d.counts, st.counts || {}),
              scope: st.scope || d.scope,
              shuffle: st.shuffle !== undefined ? !!st.shuffle : d.shuffle,
              timeLimitMin: st.timeLimitMin || 0
            };
          })()
        };
        save();
        toast('导入成功');
        showView('stats');
      } catch (e) {
        toast('文件格式不对');
      }
    };
    fr.readAsText(file);
  }

  /* ---------------- boot ---------------- */
  const subjectSel = document.getElementById('subjectSel');
  if (subjectSel) {
    subjectSel.innerHTML = SUBJECTS.map(function (s) {
      return '<option value="' + s.id + '"' + (s.id === subjectId ? ' selected' : '') + '>' + s.name + '</option>';
    }).join('');
    subjectSel.onchange = function () {
      if (currentView === 'quiz' && session && !session.finished) {
        if (!confirm('切换科目会离开当前答题，进度已保留，确定切换？')) {
          subjectSel.value = subjectId;
          return;
        }
      }
      setSubject(subjectSel.value);
    };
  }
  document.title = SUBJ.name + '刷题';

  nav.addEventListener('click', function (e) {
    const b = e.target.closest('button');
    if (!b) return;
    const v = b.dataset.view;
    if (currentView === 'quiz' && session && !session.finished) {
      if (!confirm('离开答题界面？进度会保留，可在首页继续。')) return;
    }
    showView(v);
  });

  if (state.active && !state.active.finished) session = state.active;
  window.addEventListener('beforeunload', function () {
    if (currentView === 'quiz' && session && !session.finished && !session.pausedAt) {
      session.pausedAt = Date.now();
      save();
    }
  });
  showView('home');
})();
