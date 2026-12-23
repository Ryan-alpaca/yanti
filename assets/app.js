/* 研题 · 学习通题库刷题与复习 — 纯本地单页应用（无外部依赖） */
(function () {
  'use strict';

  const APP_VERSION = '0.23.0';
  const LS = {
    banks: 'mtq.banks.v1',
    progress: 'mtq.progress.v1',
    marks: 'mtq.marks.v1',
    notes: 'mtq.notes.v1',
    sessions: 'mtq.sessions.v1',
    settings: 'mtq.settings.v1',
    quiz: 'mtq.quiz.v1',
    undo: 'mtq.undo.v1',
    sync: 'mtq.sync.v1',
    intro: 'mtq.intro.v1'
  };
  const TYPE_LABEL = { single: '单选题', multiple: '多选题', judgment: '判断题', fill: '填空题' };
  const TYPE_ORDER = ['single', 'multiple', 'judgment'];
  const DIFF_ORDER = ['难', '中', '易', '未标注'];
  const DIFF_WORD = { '难': '难题', '中': '中等题', '易': '容易题' };
  const ERROR_TAGS = ['概念不清', '记忆混淆', '审题失误', '漏选/多选', '粗心', '蒙的'];
  // 答题页可自定义快捷键（均为单个字符，保存为小写；判断题复用选项 A / C = 正确、B / D = 错误）
  const DEFAULT_KEYMAP = { optA: 'k', optB: 'l', optC: ';', optD: "'", submit: '5', markDone: 'v', pause: 'p', bgm: 'm' };
  // 100 题模拟考试（模拟模式 + 题量 100）限时 30 分钟，页面计时器显示倒计时
  const MOCK_EXAM_LIMIT_MS = 30 * 60 * 1000;
  const KEYMAP_ITEMS = [
    ['optA', '选项 A', '选择题选择 A；判断题中与选项 C 一起表示「正确」'],
    ['optB', '选项 B', '选择题选择 B；判断题中与选项 D 一起表示「错误」'],
    ['optC', '选项 C', '选择题选择 C；判断题中与选项 A 一起表示「正确」'],
    ['optD', '选项 D', '选择题选择 D；判断题中与选项 B 一起表示「错误」'],
    ['submit', '提交 / 下一题', '提交当前题；已提交后再按进入下一题（Enter / 空格固定可用）'],
    ['markDone', '标记已掌握', '把当前题标记 / 取消「已掌握」（0 固定可用）'],
    ['pause', '暂停 / 继续', '暂停时停表并隐藏题目（Esc 固定可用）'],
    ['bgm', '背景音乐', '开关 BGM']
  ];
  const LETTERS = 'ABCDEFGH';

  const BUILTIN_NOTES = (typeof window !== 'undefined' && window.__BUILTIN_ANNOTATIONS__) || {};
  const BUILTIN_BANKS = (typeof window !== 'undefined' && window.__BANKS__) || [];

  // ---------------------------------------------------------------------------
  // 状态
  // ---------------------------------------------------------------------------
  const S = {
    builtinBanks: [],
    userBanks: [],
    banks: [],
    qmap: new Map(),
    bankId: null,
    progress: {},
    marks: {},
    localNotes: {},
    sessions: [],
    settings: {},
    quiz: null,
    result: null,
    view: 'home',
    params: {},
    freshView: false,
    showSheet: false,
    bankFilter: { q: '', cat: '', type: '', diff: '', mark: '' },
    bankLimit: 60,
    expanded: new Set(),
    wrongExpanded: new Set(),
    bankShowAll: false
  };

  // ---------------------------------------------------------------------------
  // 基础工具
  // ---------------------------------------------------------------------------
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  const SYNC_FILE = 'yanti-sync.json';
  let syncCfg = { enabled: false, token: '', gistId: '', filename: SYNC_FILE, githubLogin: '', lastRemoteUpdatedAt: '', lastSyncHash: '', lastSyncedAt: 0, lastPullAt: 0 };
  let syncBusy = false;
  let syncApplying = false;
  let syncTimer = null;
  let syncTicker = null; // 定时同步的周期计时器
  let syncPendingPush = false;
  let syncConflictPending = false;
  let syncUiMsg = '';
  let syncPendingRemote = null;

  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function renderStem(text) { return esc(text).replace(/\n/g, '<br>'); }
  function truncate(s, n) { s = String(s || ''); return s.length > n ? s.slice(0, n) + '…' : s; }
  function letterOf(i) { return LETTERS[i] || ''; }
  function pct(x) { return Math.round((Number(x) || 0) * 100) + '%'; }
  function fmtScore(x) { const n = Math.round((Number(x) || 0) * 10) / 10; return n % 1 === 0 ? String(n) : n.toFixed(1); }
  function clamp01(x) { return Math.max(0, Math.min(1, Number(x) || 0)); }

  function fnv1a(str) {
    const bytes = new TextEncoder().encode(str);
    let h = 0x811c9dc5;
    for (let i = 0; i < bytes.length; i++) { h ^= bytes[i]; h = Math.imul(h, 0x01000193) >>> 0; }
    return h.toString(16).padStart(8, '0');
  }

  function loadLS(key, fallback) {
    try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : fallback; } catch (e) { return fallback; }
  }
  function saveLS(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); }
    catch (e) { toast('本地存储写入失败（可能空间不足），请及时导出备份'); return false; }
    if (key !== LS.sync && key !== LS.undo) scheduleSyncPush();
    return true;
  }

  let toastTimer = null;
  function toast(msg, kind) {
    const root = $('#toast-root'); if (!root) return;
    const el = document.createElement('div');
    el.className = 'toast' + (kind ? ' ' + kind : ''); el.textContent = msg;
    root.appendChild(el);
    setTimeout(function () { el.classList.add('out'); }, 2100);
    setTimeout(function () { el.remove(); }, 2400);
  }

  // 音效：Web Audio API 现场合成，不依赖任何音频文件；受「音效」开关控制
  let sfxAudio = null;
  function sfx(kind) {
    if (!S.settings || S.settings.sound === false) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!sfxAudio) sfxAudio = new AC();
      if (sfxAudio.state === 'suspended') sfxAudio.resume();
      const seqs = {
        tick: [[760, 0, 0.05]],
        right: [[880, 0, 0.12], [1175, 0.09, 0.2]],
        wrong: [[392, 0, 0.14], [294, 0.11, 0.24]],
        finish: [[523, 0, 0.1], [659, 0.1, 0.1], [784, 0.2, 0.1], [1046, 0.3, 0.28]]
      };
      // 所有音效统一音量：同一波形、同一增益，仅靠音高序列区分（答错=下行两音）
      const seq = seqs[kind] || [];
      const now = sfxAudio.currentTime;
      const master = 0.35 * (S.settings && typeof S.settings.sfxVol === 'number' ? S.settings.sfxVol : 1);
      seq.forEach(function (n) {
        const o = sfxAudio.createOscillator(), g = sfxAudio.createGain();
        o.type = 'sine';
        o.frequency.value = n[0];
        const t0 = now + n[1];
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(master, t0 + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + n[2]);
        o.connect(g); g.connect(sfxAudio.destination);
        o.start(t0); o.stop(t0 + n[2] + 0.03);
      });
    } catch (e) { /* 浏览器不支持/被策略拦截时静默忽略 */ }
  }

  function fmtDuration(ms) {
    const total = Math.max(0, Math.round((Number(ms) || 0) / 1000));
    const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
    const p = function (n) { return String(n).padStart(2, '0'); };
    return h > 0 ? h + ':' + p(m) + ':' + p(s) : p(m) + ':' + p(s);
  }
  function fmtDateTime(ts) {
    const d = new Date(ts); const p = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function dateStamp() {
    const d = new Date(); const p = function (n) { return String(n).padStart(2, '0'); };
    return '' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes());
  }
  function shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    return arr;
  }
  function download(filename, text, mime) {
    const blob = new Blob([text], { type: (mime || 'application/json') + ';charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = filename;
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 800);
  }

  // ---------------------------------------------------------------------------
  // 首次进入页面的操作介绍（默认勾选“不再显示”，保存在本机）
  // ---------------------------------------------------------------------------
  function loadIntroSeen() {
    try { const v = JSON.parse(localStorage.getItem(LS.intro) || '{}'); return v && typeof v === 'object' ? v : {}; } catch (e) { return {}; }
  }
  function introSeen(key) { return !!loadIntroSeen()[key]; }
  function markIntroSeen(key) {
    const o = loadIntroSeen(); o[key] = true;
    try { localStorage.setItem(LS.intro, JSON.stringify(o)); } catch (e) { /* 忽略 */ }
  }
  function quizIntroKey() { return isMobileLayout() ? 'quizMobile' : 'quizDesktop'; }

  // ---------------------------------------------------------------------------
  // 考试题型比例（6 : 2 : 2）与鼓励文案
  // ---------------------------------------------------------------------------
  function examMixCounts(n) {
    n = Math.max(1, parseInt(n, 10) || 20);
    const raw = [n * 0.6, n * 0.2, n * 0.2];
    const base = raw.map(Math.floor);
    let rem = n - (base[0] + base[1] + base[2]);
    const order = [0, 1, 2].sort(function (a, b) {
      const fa = raw[a] - base[a], fb = raw[b] - base[b];
      return fb - fa || a - b;
    });
    for (let i = 0; i < rem; i++) base[order[i % 3]]++;
    return { single: base[0], multiple: base[1], judgment: base[2] };
  }
  function pickText(arr, seed) {
    if (!arr || !arr.length) return '';
    const i = Math.abs(seed | 0) % arr.length;
    return arr[i];
  }
  function resultPraise(r) {
    const acc = clamp01(r && r.accuracy);
    const seed = ((r && r.finishedAt) || 0) / 1000 | 0;
    const tiers = [
      { min: 0.9, tone: 'great', items: [
        ['太稳了，几乎全对！', '这组题掌握得很扎实，继续保持这个手感。'],
        ['状态拉满，真棒！', '正确率这么高，说明你真的把知识点吃透了。']
      ] },
      { min: 0.8, tone: 'good', items: [
        ['表现很棒，继续保持！', '大部分题目都答对了，错题再巩固一下就更好。'],
        ['相当不错，离满分不远了！', '把错题重做一遍，正确率还能再上一个台阶。']
      ] },
      { min: 0.6, tone: 'mid', items: [
        ['不错，已经在稳步提升', '把错题重做一遍，弄懂每个错因，下次会更稳。'],
        ['基础不错，再细致一点更好', '注意审题和易混点，正确率很快就能提上去。']
      ] },
      { min: 0.001, tone: 'low', items: [
        ['别气馁，错题就是提分点', '先看解析弄懂错因，再做一次就会顺手很多。'],
        ['没关系，这组题偏难而已', '把错题加入复习重点，隔天再做一次会好很多。']
      ] },
      { min: 0, tone: 'zero', items: [
        ['别灰心，慢慢来', '先把每道题的解析看一遍，下一次一定会更好。'],
        ['每个人都是从不会开始的', '把错题重做一遍，你会看到进步的。']
      ] }
    ];
    for (let i = 0; i < tiers.length; i++) {
      if (acc >= tiers[i].min) {
        const pair = pickText(tiers[i].items, seed);
        return { tone: tiers[i].tone, title: pair[0], text: pair[1] };
      }
    }
    return { tone: 'mid', title: '', text: '' };
  }
  function analysisPraise(st) {
    if (!st.attempts) {
      return { title: '准备好了就开始吧', text: '还没有做题记录，先去做一组练习，这里会记录你的学习时长、正确率与掌握度。' };
    }
    const mins = Math.max(1, Math.round((st.timeMs || 0) / 60000));
    const acc = st.accuracy === null ? 0 : st.accuracy;
    const mastery = st.totalAll ? st.mastered / st.totalAll : 0;
    const timeLine = mins >= 120 ? ('已经累计学习 ' + Math.floor(mins / 60) + ' 小时 ' + (mins % 60) + ' 分钟，坚持就是实力')
      : (mins >= 30 ? ('已经专注学习 ' + mins + ' 分钟，专注力很不错')
        : (mins >= 5 ? ('已经学习了 ' + mins + ' 分钟，渐入佳境')
          : ('已学习 ' + mins + ' 分钟，积少成多')));
    const accLine = st.accuracy === null ? '' : (acc >= 0.85 ? ('正确率 ' + pct(acc) + '，真棒')
      : (acc >= 0.7 ? ('正确率 ' + pct(acc) + '，基础很稳')
        : (acc >= 0.5 ? ('正确率 ' + pct(acc) + '，继续积累')
          : ('正确率 ' + pct(acc) + '，别气馁，重点看错题解析'))));
    const masterLine = mastery >= 0.6 ? ('已掌握 ' + st.mastered + ' / ' + st.totalAll + ' 题，掌握度很高')
      : (mastery >= 0.3 ? ('已掌握 ' + st.mastered + ' / ' + st.totalAll + ' 题，进度不错')
        : ('已掌握 ' + st.mastered + ' / ' + st.totalAll + ' 题，继续加油'));
    let title;
    if (acc >= 0.85 && mastery >= 0.4) title = '真棒，学得又稳又扎实！';
    else if (acc >= 0.85) title = '正确率很高，真棒！';
    else if (acc >= 0.7 && mins >= 30) title = '又专注又稳，继续保持！';
    else if (acc < 0.5) title = '别灰心，错题正在帮你进步';
    else if (mins >= 120) title = '坚持了这么久，很有毅力！';
    else title = '稳步前进中，加油！';
    return { title: title, text: timeLine + ' · ' + accLine + ' · ' + masterLine + '。' };
  }
  function launchParty(level, opts) {
    opts = opts || {};
    if (!document.body || (S.settings && S.settings.fx === false)) return;
    if (opts.cls) {
      const old = document.querySelector('.' + opts.cls); if (old) old.remove();
    } else {
      document.querySelectorAll('.party-layer').forEach(function (el) { el.remove(); });
    }
    const host = document.createElement('div');
    host.className = 'party-layer' + (opts.cls ? ' ' + opts.cls : ''); host.setAttribute('aria-hidden', 'true');
    const colors = ['var(--ok)', 'var(--accent)', 'var(--amber)', 'var(--info)', 'var(--bad)', '#e8a13a', '#7c5cff'];
    const n = opts.count || (level >= 0.9 ? 54 : 38);
    let pieces = '';
    for (let i = 0; i < n; i++) {
      const x = (i * 37 + 7) % 100;
      const dx = ((i % 2 ? 1 : -1) * (24 + (i * 29) % 140)) + 'px';
      const rot = ((i % 2 ? 1 : -1) * (240 + (i * 53) % 520)) + 'deg';
      const d = (1.5 + (i % 6) * 0.22).toFixed(2) + 's';
      const delay = ((i % 9) * 0.06).toFixed(2) + 's';
      const w = 6 + (i % 3) * 2, h = 10 + (i % 4) * 3;
      const round = i % 4 === 0 ? '50%' : '2px';
      pieces += '<i style="--x:' + x + '%;--dx:' + dx + ';--rot:' + rot + ';--d:' + d + ';--delay:' + delay + ';--c:' + colors[i % colors.length] + ';width:' + w + 'px;height:' + h + 'px;border-radius:' + round + '"></i>';
    }
    host.innerHTML = pieces;
    document.body.appendChild(host);
    setTimeout(function () { if (host.parentNode) host.parentNode.removeChild(host); }, opts.ms || 4200);
  }
  // 切换页面时清掉仍在播放的鼓励 / 全屏彩带，避免带到总览、记录页等其它视图
  function clearPartyLayers() {
    document.querySelectorAll('.party-layer').forEach(function (el) { el.remove(); });
  }
  const GOOD_STREAK_MSGS = ['连续答对 3 题，手感火热！', '又连对 3 题，越做越顺！', '连对 3 题，进入状态了！'];
  const BAD_STREAK_MSGS = ['连续 3 题没答对，别气馁，看看解析再继续', '这组题有点难，别灰心，弄清错因就是进步', '稳住节奏，错题弄懂一道是一道'];
  const GOOD_STREAK_MSGS_6 = ['连对 6 题！状态太稳了，继续保持！', '已经连对 6 题，节奏完全在你手里！'];
  const GOOD_STREAK_MSGS_9 = ['连对 9 题！这手感简直无敌！', '9 连对！知识点已经刻进脑子里了！'];
  function correctStreakPraise(n) {
    const idx = Math.floor(n / 3) - 1;
    if (n >= 12) return { msg: pickText(['连对 ' + n + ' 题！太强了，这组题已经难不倒你了！', '已经连对 ' + n + ' 题，简直是刷题机器！'], idx), kind: 'praise-3', tier: 3 };
    if (n >= 9) return { msg: pickText(GOOD_STREAK_MSGS_9, idx), kind: 'praise-3', tier: 2 };
    if (n >= 6) return { msg: pickText(GOOD_STREAK_MSGS_6, idx), kind: 'praise-2', tier: 1 };
    return { msg: pickText(GOOD_STREAK_MSGS, idx), kind: 'praise-1', tier: 0 };
  }

  // ---------------------------------------------------------------------------
  // 题库导入与标准化
  // ---------------------------------------------------------------------------
  function normalizeLetters(a, options) {
    if (a === null || a === undefined) return '';
    let arr;
    if (Array.isArray(a)) arr = a.slice();
    else if (typeof a === 'number') arr = [a];
    else arr = String(a).toUpperCase().match(/[A-H]/g) || [];
    const letters = [];
    arr.forEach(function (v) {
      if (typeof v === 'number') { if (v >= 0 && v < options.length) letters.push(letterOf(v)); return; }
      const s = String(v).toUpperCase().trim();
      if (/^[A-H]$/.test(s)) { if (s.charCodeAt(0) - 65 < options.length) letters.push(s); }
      else if (/^\d+$/.test(s)) { const n = parseInt(s, 10); if (n >= 0 && n < options.length) letters.push(letterOf(n)); }
    });
    return Array.from(new Set(letters)).sort().join('');
  }

  function normalizeRawQuestion(r) {
    if (!r || typeof r !== 'object') return null;
    let type = String(r.type || '').trim().toLowerCase();
    if (!TYPE_LABEL[type]) type = '';
    const stem = String(r.question !== undefined ? r.question : (r.stem !== undefined ? r.stem : (r.title || ''))).trim();
    if (!stem) return null;

    let options = [];
    const ro = r.options;
    if (Array.isArray(ro)) options = ro.map(function (x) { return String(x === null || x === undefined ? '' : x).trim(); }).filter(Boolean);
    else if (ro && typeof ro === 'object') options = Object.keys(ro).sort().map(function (k) { return String(ro[k] === null || ro[k] === undefined ? '' : ro[k]).trim(); }).filter(Boolean);

    let rawAnsStr = typeof r.answer === 'string' ? r.answer : '';
    if (/正确答案\s*[：:]/.test(rawAnsStr)) {
      rawAnsStr = rawAnsStr.replace(/^[\s\S]*?正确答案\s*[：:]\s*/, '').replace(/我的答案\s*[：:][\s\S]*$/, '').trim();
    }

    if (!type) {
      const L = rawAnsStr.toUpperCase().match(/[A-H]/g) || [];
      if (options.length >= 2) type = L.length >= 2 ? 'multiple' : 'single';
      else if (/^(对|错|正确|错误|√|×|true|false)$/i.test(rawAnsStr.trim())) type = 'judgment';
      else if (/第[一二三四五六七八九十\d]+空\s*[：:]/.test(rawAnsStr) || /(\(\s*\)|（\s*）|_{3,})/.test(stem)) type = 'fill';
      else return null; // 仅保留客观题；无法归入单选/多选/判断的题直接跳过
    }

    const a = r.answer;
    let ans;
    if (type === 'single') {
      if (typeof a === 'number') ans = letterOf(a);
      else if (Array.isArray(a)) ans = normalizeLetters(a, options);
      else ans = normalizeLetters(a !== undefined && a !== null ? a : rawAnsStr, options).slice(0, 1);
      if (!ans) return null;
    } else if (type === 'multiple') {
      ans = normalizeLetters(a !== undefined && a !== null ? a : rawAnsStr, options);
      if (!ans) return null;
    } else if (type === 'judgment') {
      let s;
      if (typeof a === 'boolean') s = a ? '正确' : '错误';
      else if (typeof a === 'number') s = a ? '正确' : '错误';
      else s = String(a !== undefined && a !== null ? a : rawAnsStr).trim();
      if (/^(对|正确|√|true|yes|t|1)$/i.test(s)) ans = true;
      else if (/^(错|错误|×|false|no|f|0)$/i.test(s)) ans = false;
      else return null;
    } else if (type === 'fill') {
      ans = String(rawAnsStr || (a !== undefined && a !== null ? a : '')).trim();
      if (!ans) return null;
    } else {
      return null;
    }

    return {
      type: type,
      stem: stem,
      options: (type === 'single' || type === 'multiple') ? options : [],
      answer: ans,
      category: String(r.category || '').trim(),
      difficulty: ['难', '中', '易'].indexOf(r.difficulty) >= 0 ? r.difficulty : '',
      explanation: String(r.explanation || '').trim(),
      memoryKeywords: Array.isArray(r.memoryKeywords) ? r.memoryKeywords.map(String) : []
    };
  }

  // 多选题少选计分规则按课程区分：马原「少选得一半分（0.5）」，近现代史纲「少选不得分（0）」
  function bankScoringRule(name, source) {
    const text = String(name || '') + ' ' + String(source || '');
    return /马克思|马原/.test(text) ? 'half' : 'strict';
  }
  function bankAllowsPartial(bank) {
    if (!bank) return false;
    const rule = bank.scoring === 'half' || bank.scoring === 'strict' ? bank.scoring : bankScoringRule(bank.name, bank.source);
    return rule === 'half';
  }

  function makeBank(raw) {
    const name = String(raw && raw.name || '未命名题库').trim();
    const id = 'b' + fnv1a(name);
    const scoring = (raw && (raw.scoring === 'half' || raw.scoring === 'strict')) ? raw.scoring : bankScoringRule(name, raw && raw.source);
    const questions = [];
    const seen = new Set();
    let skipped = 0;
    (raw && raw.questions || []).forEach(function (r) {
      const q = normalizeRawQuestion(r);
      if (!q) { skipped++; return; }
      q.qid = 'q' + fnv1a(q.type + '|' + q.stem + '|' + q.options.join('\u0001'));
      if (seen.has(q.qid)) return;
      seen.add(q.qid);
      q.no = questions.length + 1;
      questions.push(q);
    });
    return { id: id, name: name, source: raw.source || '', scoring: scoring, questions: questions, skipped: skipped };
  }

  function rebuildBanks() {
    const all = S.builtinBanks.concat(S.userBanks);
    const built = [];
    const qmap = new Map();
    const usedIds = {};
    all.forEach(function (raw) {
      const b = makeBank(raw);
      if (!b.questions.length) return;
      // 题库 id 冲突时追加序号
      if (usedIds[b.id]) { usedIds[b.id]++; b.id = b.id + '-' + usedIds[b.id]; } else usedIds[b.id] = 1;
      b.questions.forEach(function (q) {
        if (qmap.has(q.qid)) {
          const prev = qmap.get(q.qid);
          if (prev.q.stem !== q.stem) {
            q.qid = q.qid + '-2';
          }
        }
        qmap.set(q.qid, { q: q, bank: b });
      });
      built.push(b);
    });
    S.banks = built;
    S.qmap = qmap;
    if (!S.bankId || !S.banks.some(function (b) { return b.id === S.bankId; })) {
      const pref = S.banks.find(function (b) { return b.id === S.settings.currentBank; });
      S.bankId = (pref && pref.id) || (S.banks[0] && S.banks[0].id) || null;
    }
  }

  function currentBank() {
    for (let i = 0; i < S.banks.length; i++) if (S.banks[i].id === S.bankId) return S.banks[i];
    return null;
  }

  // ---------------------------------------------------------------------------
  // 标注 / 笔记 / 进度
  // ---------------------------------------------------------------------------
  function builtinNote(qid) { return BUILTIN_NOTES[qid] || {}; }

  // 题目标记：已掌握合并为同一个标记 done（v0.2.0 起）
  // 兼容旧数据与内置标注里的 skip / mastered 字段
  function getMark(qid) {
    const b = builtinNote(qid);
    const l = S.marks[qid] || {};
    let done;
    if (typeof l.done === 'boolean') done = l.done;
    else done = !!(l.mastered || l.skip || b.done || b.mastered || b.skip);
    return {
      done: done,
      star: typeof l.star === 'boolean' ? l.star : !!b.star,
      unsure: typeof l.unsure === 'boolean' ? l.unsure : !!b.unsure
    };
  }
  function setMarkRaw(qid, m) {
    S.marks[qid] = { done: !!m.done, star: !!m.star, unsure: !!m.unsure };
    saveLS(LS.marks, S.marks);
  }
  function toggleMark(qid, key) {
    const m = getMark(qid);
    m[key] = !m[key];
    setMarkRaw(qid, m);
    if (S.view === 'bank') { renderBankList(); refreshSidebarBadges(); }
    else { refreshMarkUI(qid); refreshSidebarBadges(); }
  }
  function isDone(qid) { return getMark(qid).done; }
  function isStar(qid) { return getMark(qid).star; }
  function isUnsure(qid) { return getMark(qid).unsure; }

  function getNote(qid) {
    const b = builtinNote(qid);
    const l = S.localNotes[qid] || {};
    const opts = Object.assign({}, b.options || {}, l.options || {});
    return {
      mnemonic: l.mnemonic !== undefined ? l.mnemonic : (b.mnemonic || ''),
      note: l.note !== undefined ? l.note : (b.note || ''),
      options: opts
    };
  }

  function pget(qid) { return S.progress[qid] || null; }
  function isAutoMastered(qid) {
    if (isDone(qid)) return false;
    const p = S.progress[qid];
    return !!(p && p.last === 'correct' && p.streak >= 2);
  }
  function isMastered(qid) { return isDone(qid) || isAutoMastered(qid); }

  function recordAnswer(qid, correct, elapsedMs, score) {
    const sc = (typeof score === 'number' && isFinite(score)) ? clamp01(score) : (correct ? 1 : 0);
    let p = S.progress[qid];
    if (!p) {
      p = { attempts: 0, correct: 0, wrong: 0, streak: 0, last: null, lastAt: 0, firstAt: 0, timeMs: 0, errorTags: {}, history: [], firstScore: sc, lastScore: sc };
      S.progress[qid] = p;
    }
    const now = Date.now();
    p.attempts = (p.attempts || 0) + 1;
    p.timeMs = (p.timeMs || 0) + Math.max(0, Number(elapsedMs) || 0);
    if (correct) { p.correct = (p.correct || 0) + 1; p.streak = (p.streak || 0) + 1; p.last = 'correct'; }
    else { p.wrong = (p.wrong || 0) + 1; p.streak = 0; p.last = 'wrong'; }
    p.lastScore = sc;
    if (typeof p.firstScore !== 'number') {
      // 旧记录首次补充：仅当这次确实是第一次作答时写入
      p.firstScore = (p.attempts === 1 && Array.isArray(p.history)) ? sc : progressFirstScoreFromHistory(p);
      if (typeof p.firstScore !== 'number') delete p.firstScore;
    }
    p.lastAt = now; if (!p.firstAt) p.firstAt = now;
    if (!Array.isArray(p.history)) p.history = [];
    p.history.push({ t: now, r: correct ? 'c' : 'w', s: sc });
    if (p.history.length > 40) p.history.splice(0, p.history.length - 40);
    saveLS(LS.progress, S.progress);
  }
  // 旧数据的首次作答得分：历史记录第 1 条（历史未截断时可信）；旧版半对只记 r='w'，按 0 分
  function progressFirstScoreFromHistory(p) {
    if (!p || typeof p !== 'object') return null;
    if (typeof p.firstScore === 'number' && isFinite(p.firstScore)) return clamp01(p.firstScore);
    if (!Array.isArray(p.history) || !p.history.length) return null;
    const attempts = Number(p.attempts) || 0;
    if (attempts > 40 && p.history.length < attempts) return null;
    return p.history[0] && p.history[0].r === 'c' ? 1 : 0;
  }

  function tagError(item, tag) {
    const q = curQ(); if (!q || !item || item.correct) return;
    const p = S.progress[item.qid]; if (!p) return;
    if (!p.errorTags) p.errorTags = {};
    if (item.errorTag) {
      p.errorTags[item.errorTag] = Math.max(0, (p.errorTags[item.errorTag] || 0) - 1);
      if (p.errorTags[item.errorTag] === 0) delete p.errorTags[item.errorTag];
    }
    if (item.errorTag === tag) { item.errorTag = null; }
    else { item.errorTag = tag; p.errorTags[tag] = (p.errorTags[tag] || 0) + 1; }
    if (p.history && p.history.length) p.history[p.history.length - 1].tag = item.errorTag || undefined;
    saveLS(LS.progress, S.progress);
    saveQuiz();
    document.querySelectorAll('#qcard [data-act="err-tag"]').forEach(function (b) { b.classList.toggle('on', b.dataset.tag === item.errorTag); });
  }

  function aggregateErrorTags(bank) {
    const out = {};
    bank.questions.forEach(function (q) {
      const p = S.progress[q.qid]; if (!p || !p.errorTags) return;
      Object.keys(p.errorTags).forEach(function (k) { if (p.errorTags[k] > 0) out[k] = (out[k] || 0) + p.errorTags[k]; });
    });
    return out;
  }

  // ---------------------------------------------------------------------------
  // 判分
  // ---------------------------------------------------------------------------
  function letterIndex(L) { return LETTERS.indexOf(String(L).toUpperCase()); }

  function isCorrect(q, chosen) {
    if (chosen === null || chosen === undefined) return false;
    if (q.type === 'single') return String(chosen).toUpperCase() === q.answer;
    if (q.type === 'multiple') {
      const arr = Array.isArray(chosen) ? chosen.slice() : String(chosen).toUpperCase().match(/[A-H]/g) || [];
      return arr.map(function (x) { return String(x).toUpperCase(); }).sort().join('') === q.answer;
    }
    if (q.type === 'judgment') return !!chosen === !!q.answer;
    if (q.type === 'fill') return fillMatches(q.answer, String(chosen));
    return false;
  }

  // 计分：单选/判断 对 1 错 0；多选按题库课程区分：
  //   马原：全对 1 分，少选（无错选且少选）0.5 分（partial），错选 / 未选 0 分
  //   近现代史纲：全对 1 分，少选、错选、未选一律 0 分
  function gradeAnswer(q, chosen) {
    if (chosen === null || chosen === undefined) return { score: 0, correct: false, partial: false };
    if (q.type === 'multiple') {
      const ans = String(q.answer || '').toUpperCase().split('').sort().join('');
      let arr = Array.isArray(chosen) ? chosen.slice() : (String(chosen).toUpperCase().match(/[A-H]/g) || []);
      arr = Array.from(new Set(arr.map(function (x) { return String(x).toUpperCase(); }))).sort();
      const picked = arr.join('');
      if (!picked) return { score: 0, correct: false, partial: false };
      if (picked === ans) return { score: 1, correct: true, partial: false };
      const ent = S.qmap.get(q.qid);
      const bank = ent && ent.bank ? ent.bank : currentBank();
      if (bankAllowsPartial(bank)) {
        const noWrong = arr.every(function (l) { return ans.indexOf(l) >= 0; });
        if (noWrong && picked.length < ans.length) return { score: 0.5, correct: false, partial: true };
      }
      return { score: 0, correct: false, partial: false };
    }
    const ok = isCorrect(q, chosen);
    return { score: ok ? 1 : 0, correct: ok, partial: false };
  }

  function normText(s) {
    return String(s === null || s === undefined ? '' : s).normalize('NFKC').toLowerCase()
      .replace(/[\s，。、；;,.!！?？:："'“”‘’（）()【】\[\]《》<>—\-_/\\]/g, '');
  }
  function extractBlanks(expected) {
    const re = /第[一二三四五六七八九十\d]+空\s*[：:]\s*([\s\S]*?)(?=第[一二三四五六七八九十\d]+空\s*[：:]|$)/g;
    const out = []; let m;
    while ((m = re.exec(expected)) !== null) { if (m[1].trim()) out.push(m[1].trim()); }
    return out;
  }
  function fillMatches(expected, input) {
    const ins = normText(input); if (!ins) return false;
    const blanks = extractBlanks(String(expected));
    if (blanks.length >= 1) {
      const parts = String(input).split(/[；;，,、\n\r]+/).map(normText).filter(Boolean);
      if (parts.length === blanks.length) return blanks.every(function (b, i) { return normText(b) === parts[i]; });
      return normText(blanks.join('')) === ins;
    }
    return normText(expected) === ins;
  }

  function formatAnswerText(q, ans) {
    if (q.type === 'single') {
      const i = letterIndex(ans);
      return String(ans) + (i >= 0 && q.options[i] ? '. ' + q.options[i] : '');
    }
    if (q.type === 'multiple') {
      const s = String(ans || '');
      return s.split('').map(function (l) { const i = letterIndex(l); return l + (i >= 0 && q.options[i] ? '. ' + q.options[i] : ''); }).join('；');
    }
    if (q.type === 'judgment') return ans ? '正确' : '错误';
    return String(ans === null || ans === undefined ? '' : ans);
  }
  function chosenText(q, chosen) {
    if (!isAnswered({ chosen: chosen })) return '（未作答）';
    if (q.type === 'single') {
      const s = String(chosen).toUpperCase(); const i = letterIndex(s);
      return s + (i >= 0 && q.options[i] ? '. ' + q.options[i] : '');
    }
    if (q.type === 'multiple') {
      const arr = Array.isArray(chosen) ? chosen.slice() : (String(chosen).toUpperCase().match(/[A-H]/g) || []);
      arr.sort();
      return arr.join('') + '. ' + arr.map(function (l) { const i = letterIndex(l); return q.options[i] || ''; }).join(' / ');
    }
    if (q.type === 'judgment') return chosen ? '正确' : '错误';
    return String(chosen);
  }
  function chosenTextDisplay(q, chosen, it) {
    if (!isAnswered({ chosen: chosen })) return '（未作答）';
    if (q.type === 'single') {
      const s = String(chosen).toUpperCase(), i = letterIndex(s);
      return displayLetterFromOrig(it, q, s) + (i >= 0 && q.options[i] ? '. ' + q.options[i] : '');
    }
    if (q.type === 'multiple') {
      const arr = Array.isArray(chosen) ? chosen.slice() : (String(chosen).toUpperCase().match(/[A-H]/g) || []);
      const pairs = arr.map(function (l) { return letterIndex(l); }).filter(function (i) { return i >= 0; }).map(function (i) {
        return { d: displayLetterFromOrig(it, q, letterOf(i)), text: q.options[i] || '' };
      }).sort(function (a, b) { return LETTERS.indexOf(a.d) - LETTERS.indexOf(b.d); });
      if (!pairs.length) return chosenText(q, chosen);
      return pairs.map(function (x) { return x.d; }).join('') + '. ' + pairs.map(function (x) { return x.text; }).join(' / ');
    }
    return chosenText(q, chosen);
  }
  function formatAnswerTextDisplay(q, ans, it) {
    if (q.type === 'single' || q.type === 'multiple') {
      const letters = q.type === 'single' ? [String(ans || '').toUpperCase()] : String(ans || '').toUpperCase().split('');
      const pairs = letters.map(function (l) { return letterIndex(l); }).filter(function (i) { return i >= 0; }).map(function (i) {
        return { d: displayLetterFromOrig(it, q, letterOf(i)), text: q.options[i] || '' };
      }).sort(function (a, b) { return LETTERS.indexOf(a.d) - LETTERS.indexOf(b.d); });
      return pairs.map(function (x) { return x.d + (x.text ? '. ' + x.text : ''); }).join('；');
    }
    return formatAnswerText(q, ans);
  }
  function isAnswered(item) {
    if (!item) return false;
    const c = item.chosen;
    if (c === null || c === undefined) return false;
    if (Array.isArray(c)) return c.length > 0;
    if (typeof c === 'string') return c.trim() !== '';
    return true; // number / boolean
  }

  // ---------------------------------------------------------------------------
  // 统计
  // ---------------------------------------------------------------------------
  // 练习候选：排除手动标记“已掌握”的题
  function eligibleQuestions(bank) {
    return bank.questions.filter(function (q) { return !isDone(q.qid); });
  }

  function bankStats(bank) {
    const all = bank.questions;
    const byCat = new Map(), byType = new Map(), byDiff = new Map();
    let doneCount = 0, autoMastered = 0, attempted = 0, pendingWrong = 0, consolidate = 0, unseen = 0, attempts = 0, correct = 0, timeMs = 0;

    all.forEach(function (q) {
      const p = pget(q.qid);
      const cat = q.category || '未分类';
      const diff = (q.difficulty === '难' || q.difficulty === '中' || q.difficulty === '易') ? q.difficulty : '未标注';
      if (!byCat.has(cat)) byCat.set(cat, { name: cat, total: 0, attempted: 0, attempts: 0, correct: 0, wrongCount: 0, mastered: 0, unseen: 0 });
      if (!byType.has(q.type)) byType.set(q.type, { type: q.type, total: 0, attempted: 0, attempts: 0, correct: 0, wrongCount: 0, mastered: 0, unseen: 0 });
      if (!byDiff.has(diff)) byDiff.set(diff, { diff: diff, total: 0, attempted: 0, attempts: 0, correct: 0, wrongCount: 0, mastered: 0, unseen: 0 });
      const c = byCat.get(cat), t = byType.get(q.type), d = byDiff.get(diff);
      c.total++; t.total++; d.total++;

      const hadAttempts = !!(p && p.attempts);
      if (p && typeof p.timeMs === 'number') timeMs += p.timeMs;
      if (hadAttempts) {
        attempted++;
        attempts += p.attempts; correct += p.correct;
        c.attempted++; t.attempted++; d.attempted++;
        c.attempts += p.attempts; t.attempts += p.attempts; d.attempts += p.attempts;
        c.correct += p.correct; t.correct += p.correct; d.correct += p.correct;
      }
      if (isDone(q.qid)) { doneCount++; c.mastered++; t.mastered++; d.mastered++; return; }
      if (hadAttempts && p.last === 'correct' && p.streak >= 2) { autoMastered++; c.mastered++; t.mastered++; d.mastered++; return; }
      if (!hadAttempts) { unseen++; c.unseen++; t.unseen++; d.unseen++; return; }
      if (p.last === 'wrong') { pendingWrong++; c.wrongCount++; t.wrongCount++; d.wrongCount++; }
      else consolidate++;
    });

    return {
      totalAll: all.length, eligible: all.length - doneCount, doneCount: doneCount,
      attempted: attempted, mastered: doneCount + autoMastered, autoMastered: autoMastered,
      pendingWrong: pendingWrong, consolidate: consolidate, unseen: unseen,
      attempts: attempts, correct: correct, timeMs: timeMs,
      accuracy: attempts ? correct / attempts : null,
      byCat: Array.from(byCat.values()),
      byType: Array.from(byType.values()),
      byDiff: Array.from(byDiff.values())
    };
  }

  function wrongList(bank, includeFixed) {
    const list = [];
    bank.questions.forEach(function (q) {
      if (isDone(q.qid)) return;
      const p = S.progress[q.qid];
      if (!p || !p.wrong) return;
      if (isMastered(q.qid)) return;
      if (!includeFixed && p.last !== 'wrong') return;
      list.push(q);
    });
    return list.sort(function (a, b) {
      const pa = S.progress[a.qid], pb = S.progress[b.qid];
      return (pb.wrong - pa.wrong) || (pb.lastAt - pa.lastAt);
    });
  }
  // 题目设置的筛选条件统一存为数组，支持多选；空数组表示「全部」
  // 同时兼容旧版单值字符串（如 'single' / '难'）与损坏数据，返回按固定顺序排好的合法数组
  function normTypeList(v) {
    const arr = Array.isArray(v) ? v : (typeof v === 'string' && v ? [v] : []);
    return TYPE_ORDER.filter(function (tp) { return arr.indexOf(tp) >= 0; });
  }
  function normDiffList(v) {
    const arr = Array.isArray(v) ? v : (typeof v === 'string' && v ? [v] : []);
    return ['难', '中', '易'].filter(function (d) { return arr.indexOf(d) >= 0; });
  }
  function toggleInList(list, val) {
    const out = (list || []).slice();
    const i = out.indexOf(val);
    if (i >= 0) out.splice(i, 1); else out.push(val);
    return out;
  }
  function matchTypeFilter(q, list) { return !list.length || list.indexOf(q.type) >= 0; }
  function matchDiffFilter(q, list) { return !list.length || list.indexOf(q.difficulty) >= 0; }
  function filterText(typeList, diffList) {
    const parts = [];
    if (typeList && typeList.length) parts.push('题型「' + typeList.map(function (t) { return TYPE_LABEL[t] || t; }).join('、') + '」');
    if (diffList && diffList.length) parts.push('难度「' + diffList.join('、') + '」');
    return parts.join('、');
  }
  // 错题重做的候选题：在 wrongList 基础上应用「只刷题型」「只刷难度」筛选
  function wrongRedoList(bank, scopeAll) {
    const tf = normTypeList(S.settings.wrongTypeFilter);
    const df = normDiffList(S.settings.wrongDiffFilter);
    return wrongList(bank, !!scopeAll).filter(function (q) { return matchTypeFilter(q, tf) && matchDiffFilter(q, df); });
  }

  function accOf(x) { return x.attempts ? x.correct / x.attempts : 0; }
  function gradeCls(a) { return a >= 0.8 ? 'ok' : (a >= 0.6 ? 'mid' : 'bad'); }
  function accCls(a) { return a >= 0.8 ? 'acc-good' : (a >= 0.6 ? 'acc-mid' : 'acc-bad'); }
  function typeCountsOf(questions) {
    const out = { single: 0, multiple: 0, judgment: 0, fill: 0 };
    (questions || []).forEach(function (q) { if (out[q.type] !== undefined) out[q.type]++; });
    return out;
  }
  function bankHasDiff(bank) { return !!(bank && bank.questions.some(function (q) { return q.difficulty === '难' || q.difficulty === '中' || q.difficulty === '易'; })); }
  function diffRowList(st) {
    return st.byDiff.slice().sort(function (a, b) { return DIFF_ORDER.indexOf(a.diff) - DIFF_ORDER.indexOf(b.diff); });
  }
  // 难度短板：只看有难度标签、已作答 >= 3 次且正确率 < 70% 的档位，取正确率最低的一档
  function weakDiffOf(st) {
    return st.byDiff.filter(function (d) { return d.diff !== '未标注' && d.attempts >= 3 && accOf(d) < 0.7; })
      .sort(function (a, b) { return accOf(a) - accOf(b) || a.attempts - b.attempts; })[0] || null;
  }

  // ---------------------------------------------------------------------------
  // 考试成绩预测
  //   已做部分：按每题当前状态计（已掌握 = 满分，否则按最新一次作答得分）
  //   未做部分：用「第一次作答」的正确率推算（不含错题重做与复习后的再次作答），
  //            默认按未做题的难度 / 题型分布做平滑加权，避免只做过易题导致高估
  //   预测得分（百分制）= (已做部分得分 + 未做部分推算得分) / 题库总题数 × 100
  // ---------------------------------------------------------------------------
  const FORECAST_SHRINK = 6; // 难度 / 题型分组的平滑伪计数：样本越少，越向总体首次正确率回退
  function pct1(x) { return Math.round((Number(x) || 0) * 1000) / 10 + '%'; }
  function progressLastScore(p) {
    if (!p) return 0;
    if (typeof p.lastScore === 'number' && isFinite(p.lastScore)) return clamp01(p.lastScore);
    return p.last === 'correct' ? 1 : 0;
  }
  function forecastDiffKey(q) {
    return (q && (q.difficulty === '难' || q.difficulty === '中' || q.difficulty === '易')) ? q.difficulty : '未标注';
  }
  function examForecast(bank) {
    const qs = bank && Array.isArray(bank.questions) ? bank.questions : [];
    const total = qs.length;
    if (!total) {
      return { total: 0, covered: 0, attempted: 0, masteredOnly: 0, unseen: 0, coverage: 0, doneAcc: null, donePoints: 0, firstAcc: null, firstN: 0, adjustedAcc: null, unseenPoints: 0, predAcc: null, score: null };
    }
    let attempted = 0, masteredOnly = 0, covered = 0, doneEarned = 0;
    let firstSum = 0, firstN = 0, attemptCorrect = 0, attemptN = 0;
    const samples = [];
    const unseenQs = [];
    qs.forEach(function (q) {
      const p = pget(q.qid);
      const mastered = isMastered(q.qid);
      const hasAtt = !!(p && p.attempts > 0);
      if (hasAtt) {
        attempted++;
        covered++;
        doneEarned += mastered ? 1 : progressLastScore(p);
        const fs = progressFirstScoreFromHistory(p);
        if (fs !== null) { firstSum += fs; firstN++; samples.push({ q: q, s: fs }); }
        attemptCorrect += Number(p.correct) || 0;
        attemptN += Number(p.attempts) || 0;
      } else if (mastered) {
        masteredOnly++;
        covered++;
        doneEarned += 1;
      } else {
        unseenQs.push(q);
      }
    });
    const unseenN = unseenQs.length;
    const doneAcc = covered ? doneEarned / covered : null;
    // 首次作答正确率：取每题 history 的第一次作答；旧记录没有首次字段时由历史推导，缺失时退回累计正确率
    const firstAcc = firstN ? firstSum / firstN : (attemptN ? attemptCorrect / attemptN : null);
    let adjustedAcc = null;
    if (unseenN && firstAcc !== null) {
      const base = firstAcc;
      const groupEffect = function (keyFn) {
        const map = {};
        samples.forEach(function (sm) {
          const k = keyFn(sm.q);
          if (!map[k]) map[k] = { n: 0, sum: 0 };
          map[k].n++;
          map[k].sum += sm.s - base;
        });
        const out = {};
        Object.keys(map).forEach(function (k) { out[k] = map[k].sum / (map[k].n + FORECAST_SHRINK); });
        return out;
      };
      const diffEff = groupEffect(forecastDiffKey);
      const typeEff = groupEffect(function (q) { return q.type; });
      let estSum = 0;
      unseenQs.forEach(function (q) {
        estSum += clamp01(base + (diffEff[forecastDiffKey(q)] || 0) + (typeEff[q.type] || 0));
      });
      adjustedAcc = estSum / unseenN;
    }
    let predAcc = null;
    if (unseenN) {
      const pUnseen = adjustedAcc === null ? firstAcc : adjustedAcc;
      if (pUnseen !== null) predAcc = (doneEarned + pUnseen * unseenN) / total;
    } else if (covered) {
      predAcc = doneEarned / total;
    }
    const donePoints = covered ? doneEarned / total * 100 : 0;
    const unseenP = (adjustedAcc !== null) ? adjustedAcc : firstAcc;
    const unseenPoints = (predAcc !== null && unseenN && unseenP !== null) ? unseenP * unseenN / total * 100 : 0;
    return {
      total: total, covered: covered, attempted: attempted, masteredOnly: masteredOnly, unseen: unseenN,
      coverage: covered / total, doneAcc: doneAcc, donePoints: donePoints,
      firstAcc: firstAcc, firstN: firstN, adjustedAcc: adjustedAcc, unseenPoints: unseenPoints,
      predAcc: predAcc, score: predAcc === null ? null : Math.round(predAcc * 1000) / 10
    };
  }

  function forecastCardHTML(bank, opts) {
    opts = opts || {};
    const f = examForecast(bank);
    const full = !opts.compact;
    const id = opts.id || 'exam-forecast';
    let html = '<div class="section card forecast-card" id="' + id + '">'
      + '<h3 class="card-title">' + (full ? '考试成绩预测' : '成绩预测')
      + ' <span class="hint">' + (full ? '满分 100 · 按当前做题记录估算' : '满分 100 · 粗略估算') + '</span>'
      + (full ? '' : '<button class="btn sm ct-action" data-act="nav" data-view="analysis">查看分析</button>')
      + '</h3>';
    if (f.score === null) {
      html += '<p class="hint-text" style="margin:0">'
        + (f.covered ? '先做几道题，才能按第一次作答的正确率推算未做部分。'
          : '还没有做题记录。先做几道题，这里会按「已做部分当前正确率 + 未做部分推算正确率」预测百分制成绩。')
        + '</p></div>';
      return html;
    }
    const grade = f.score >= 80 ? 'ok' : (f.score >= 60 ? 'mid' : 'bad');
    const lost = Math.max(0, 100 - f.score);
    let items = '';
    items += '<div class="fc-item"><span class="fc-tag">已做</span>'
      + '<span class="fc-main">' + f.covered + ' 题 · 占 ' + pct1(f.coverage) + '</span>'
      + '<span class="fc-subline">当前正确率 <b>' + pct1(f.doneAcc) + '</b>（已掌握按对计，其余按最新作答得分）'
      + ' → 贡献 <b>' + fmtScore(f.donePoints) + ' 分</b>'
      + (f.masteredOnly ? ' · 含手动标记已掌握 ' + f.masteredOnly + ' 题' : '') + '</span></div>';
    if (f.unseen > 0) {
      const weighted = f.adjustedAcc !== null && Math.abs(f.adjustedAcc - f.firstAcc) >= 0.0005;
      items += '<div class="fc-item unseen"><span class="fc-tag">未做</span>'
        + '<span class="fc-main">' + f.unseen + ' 题 · 占 ' + pct1(f.unseen / f.total) + '</span>'
        + '<span class="fc-subline">首次作答正确率 <b>' + pct1(f.firstAcc) + '</b>'
        + (weighted ? '，按难度 / 题型加权后 <b>' + pct1(f.adjustedAcc) + '</b>' : '')
        + ' → 贡献 <b>' + fmtScore(f.unseenPoints) + ' 分</b></span></div>';
    } else {
      items += '<div class="fc-item unseen"><span class="fc-tag">未做</span>'
        + '<span class="fc-main">0 题 · 已覆盖全部题库</span>'
        + '<span class="fc-subline">预测全部按已做部分的当前掌握情况计</span></div>';
    }
    html += '<div class="forecast-hero">'
      + '<div class="forecast-score ' + grade + '"><div class="fc-num">' + fmtScore(f.score) + '<small>分</small></div><div class="fc-sub">预测得分 / 100</div></div>'
      + '<div class="forecast-items">' + items + '</div>'
      + '</div>';
    html += '<div class="forecast-bar" aria-hidden="true">'
      + '<span class="fb-done" style="width:' + f.donePoints.toFixed(1) + '%"></span>'
      + '<span class="fb-unseen" style="width:' + f.unseenPoints.toFixed(1) + '%"></span>'
      + '<span class="fb-lost" style="width:' + lost.toFixed(1) + '%"></span>'
      + '</div>'
      + '<div class="forecast-legend">'
      + '<span><i style="background:var(--ok)"></i>已做贡献 <b>' + fmtScore(f.donePoints) + ' 分</b></span>'
      + '<span><i style="background:var(--accent)"></i>未做贡献 <b>' + fmtScore(f.unseenPoints) + ' 分</b></span>'
      + '<span><i style="background:var(--line)"></i>预计失分 <b>' + fmtScore(lost) + ' 分</b></span>'
      + '</div>';
    if (full) {
      html += '<p class="hint-text forecast-note">已做部分按每题当前掌握计（已掌握按对，其余按最新一次作答得分）。未做部分用「第一次作答」的正确率推算，'
        + '不含错题重做和复习后再次作答带来的提升，并按未做题的难度 / 题型分布做平滑加权（样本较少的组会向总体首次正确率回退）。'
        + '假设考试从本题库等概率抽题、每题等权；做题越多预测越准。</p>';
    }
    html += '</div>';
    return html;
  }

  function recommendations(bank, st) {
    const recs = [];
    if (st.attempted === 0) {
      recs.push({
        level: 'info', title: '还没有开始做题',
        text: '当前题库可用 ' + st.eligible + ' 题。先做一轮顺序练习摸底。',
        btn: { label: '开始顺序练习', act: 'act', action: 'seq' }
      });
      return recs;
    }
    if (st.pendingWrong > 0) {
      recs.push({
        level: 'high', title: st.pendingWrong + ' 道错题等待订正',
        text: '重做并答对即初步订正；连对 2 次自动记为已掌握。',
        btn: { label: '重做错题', act: 'act', action: 'wrong' }
      });
    }
    const weakCats = st.byCat.filter(function (c) { return c.name !== '未分类' && c.attempts >= 3 && accOf(c) < 0.7; })
      .sort(function (a, b) { return accOf(a) - accOf(b); }).slice(0, 2);
    weakCats.forEach(function (c) {
      recs.push({
        level: 'high', title: '薄弱章节：' + c.name,
        text: '正确率 ' + pct(accOf(c)) + '（' + c.correct + '/' + c.attempts + '），共 ' + c.total + ' 题' + (c.unseen > 0 ? '，' + c.unseen + ' 题没做过' : '') + '。',
        btn: { label: '练习本章', act: 'act', action: 'cat', arg: c.name }
      });
    });
    const weakDiff = weakDiffOf(st);
    if (weakDiff) {
      const word = DIFF_WORD[weakDiff.diff] || weakDiff.diff;
      recs.push({
        level: accOf(weakDiff) < 0.6 ? 'high' : 'mid',
        title: '难度短板：' + word,
        text: '正确率 ' + pct(accOf(weakDiff)) + '（' + weakDiff.correct + '/' + weakDiff.attempts + '），共 ' + weakDiff.total + ' 题' + (weakDiff.unseen > 0 ? '，' + weakDiff.unseen + ' 题没做过' : '') + '。',
        btn: { label: '只练' + word, act: 'act', action: 'diff', arg: weakDiff.diff }
      });
    }
    if (st.unseen > 0) {
      recs.push({
        level: 'mid', title: '还有 ' + st.unseen + ' 题没做过',
        text: '先把没见过的题过一遍。',
        btn: { label: '练习未做题', act: 'act', action: 'unseen' }
      });
    }
    const weakType = st.byType.filter(function (t) { return t.attempts >= 4 && accOf(t) < 0.75; })
      .sort(function (a, b) { return accOf(a) - accOf(b); })[0];
    if (weakType) {
      const tip = weakType.type === 'multiple'
        ? (bankAllowsPartial(bank) ? '全对得满分，少选得 0.5 分，错选不得分；逐项判断、拿不准的宁可不选。' : '全对才得分，逐项判断、宁缺毋滥。')
        : (weakType.type === 'judgment' ? '注意“一定”“全部”“唯一”等绝对化措辞。'
          : '回看错题解析，对齐概念和关键词。');
      recs.push({
        level: 'mid', title: '题型短板：' + TYPE_LABEL[weakType.type],
        text: '正确率 ' + pct(accOf(weakType)) + '（' + weakType.correct + '/' + weakType.attempts + '）。' + tip,
        btn: { label: '只练这种题型', act: 'act', action: 'type', arg: weakType.type }
      });
    }
    const tagEntries = Object.entries(aggregateErrorTags(bank)).sort(function (a, b) { return b[1] - a[1]; });
    if (tagEntries.length && tagEntries[0][1] >= 2) {
      const tag = tagEntries[0][0], n = tagEntries[0][1];
      const advice = {
        '概念不清': '回看教材 / 课件，把概念关键词过一遍。',
        '记忆混淆': '把易混概念列成对照表，隔天再自测。',
        '审题失误': '圈出“正确 / 错误”“不属于”等限定词再作答。',
        '漏选/多选': '逐项判断，每项问自己“这句话对吗”。',
        '粗心': '选完先扫一眼再提交。',
        '蒙的': '蒙对不算会，标记重点隔天再做。'
      }[tag] || '';
      recs.push({ level: 'info', title: '主要错因：' + tag + '（' + n + ' 次）', text: advice });
    }
    if (st.attempted >= 10 && st.eligible > 0 && (st.mastered / st.eligible) < 0.3) {
      recs.push({ level: 'info', title: '已掌握比例偏低', text: '同一题隔段时间再练；确定不考的题可标记“已掌握”。' });
    }
    if (!recs.length) {
      recs.push({
        level: 'info', title: '状态不错',
        text: '已掌握 ' + st.mastered + ' / ' + st.totalAll + ' 题。',
        btn: { label: '开始一组练习', act: 'start-quick' }
      });
    }
    return recs.slice(0, 5);
  }

  // ---------------------------------------------------------------------------
  // 答题引擎
  // ---------------------------------------------------------------------------
  // 未作答：模拟模式为 correct=false + answered=false；旧数据也可能是 correct=null
  function isBlankDetail(d) {
    return !d || d.answered === false || d.correct === null || d.correct === undefined;
  }

  let quizNavDir = null; // 题目切换方向：'next' | 'prev' | 'jump'，用于切换动效
  function curItem() { return S.quiz ? S.quiz.items[S.quiz.index] : null; }
  function curQ() { const it = curItem(); if (!it) return null; const e = S.qmap.get(it.qid); return e ? e.q : null; }
  // 选项乱序：每个答题项保存 perm（显示位置 -> 原始选项下标），选中/答案仍用原始字母保存
  function permOf(it, q) {
    const n = q && Array.isArray(q.options) ? q.options.length : 0;
    const p = it && Array.isArray(it.perm) ? it.perm : null;
    if (p && p.length === n) return p;
    const id = []; for (let i = 0; i < n; i++) id.push(i);
    return id;
  }
  function origLetterFromDisplay(it, q, dL) {
    const di = LETTERS.indexOf(String(dL || '').toUpperCase());
    const perm = permOf(it, q);
    if (di < 0 || di >= perm.length) return null;
    return letterOf(perm[di]);
  }
  function displayLetterFromOrig(it, q, oL) {
    const oi = LETTERS.indexOf(String(oL || '').toUpperCase());
    const perm = permOf(it, q);
    const di = perm.indexOf(oi);
    return di >= 0 ? letterOf(di) : String(oL || '').toUpperCase();
  }
  function saveQuiz() {
    if (S.quiz) saveLS(LS.quiz, S.quiz); else { try { localStorage.removeItem(LS.quiz); } catch (e) { /* ignore */ } }
  }
  function touchElapsed() {
    const quiz = S.quiz; if (!quiz || !quiz.activeSince) return;
    if (typeof quiz.activeMs !== 'number') quiz.activeMs = 0;
    const it = curItem();
    const now = Date.now();
    const delta = Math.max(0, now - quiz.activeSince);
    if (it) it.elapsedMs = (it.elapsedMs || 0) + delta;
    quiz.activeMs += delta;
    quiz.activeSince = now;
  }
  // 累计有效答题时长：activeMs 为已结算的段，activeSince 为当前生效段的起点（失焦暂停时为 null）
  function quizElapsedMs(quiz, now) {
    if (!quiz) return 0;
    const base = typeof quiz.activeMs === 'number' ? quiz.activeMs : 0;
    return base + (quiz.activeSince ? Math.max(0, (now === undefined ? Date.now() : now) - quiz.activeSince) : 0);
  }
  // 限时考试的时限（毫秒）：0 表示不限时（普通练习 / 非 100 题模拟）
  function quizTimeLimitMs(quiz) {
    if (!quiz) return 0;
    if (typeof quiz.timeLimitMs === 'number' && quiz.timeLimitMs > 0) return quiz.timeLimitMs;
    // 兼容旧数据：模拟模式 + 百题卷（isMock 且题量 ≥ 100）
    return (quiz.exam && quiz.isMock && quiz.items && quiz.items.length >= 100) ? MOCK_EXAM_LIMIT_MS : 0;
  }
  function quizRemainingMs(quiz, now) {
    const limit = quizTimeLimitMs(quiz);
    if (!limit) return 0;
    return Math.max(0, limit - quizElapsedMs(quiz, now));
  }
  // 答题页计时器文字：限时考试显示剩余倒计时，其它显示已用时长
  function quizClockText(quiz, now) {
    return quizTimeLimitMs(quiz) ? fmtDuration(quizRemainingMs(quiz, now)) : fmtDuration(quizElapsedMs(quiz, now));
  }
  function quizClockLow(quiz, now) {
    const limit = quizTimeLimitMs(quiz);
    return !!limit && quizRemainingMs(quiz, now) <= 5 * 60 * 1000;
  }
  let autoSubmittingExam = false;
  function checkMockExamTimeout() {
    const quiz = S.quiz;
    if (!quiz || !quiz.exam || quiz.manualPaused || autoSubmittingExam) return;
    if (!quizTimeLimitMs(quiz) || quizRemainingMs(quiz) > 0) return;
    autoSubmittingExam = true;
    try {
      finishQuiz();
      toast('考试时间到，已自动交卷');
    } finally { autoSubmittingExam = false; }
  }
  function pauseQuizTimer() {
    const quiz = S.quiz; if (!quiz || !quiz.activeSince) return;
    touchElapsed();
    quiz.activeSince = null;
    saveQuiz();
    const el = document.getElementById('quiz-clock');
    if (el) { el.textContent = quizClockText(quiz); el.classList.toggle('is-low', quizClockLow(quiz)); }
  }
  // 只有“在答题页、未手动暂停、页面可见、且没有弹窗挡住”时才累计计时
  function quizTimerAllowed() {
    return !!(S.quiz && S.view === 'quiz' && !S.quiz.manualPaused && !document.hidden && !modalOpen());
  }
  function resumeQuizTimer() {
    if (!quizTimerAllowed()) return;
    const quiz = S.quiz; if (!quiz || quiz.activeSince) return;
    quiz.activeSince = Date.now();
    saveQuiz();
    const el = document.getElementById('quiz-clock');
    if (el) { el.textContent = quizClockText(quiz); el.classList.toggle('is-low', quizClockLow(quiz)); }
  }
  // 在每次 render / 弹窗开关 / 焦点与可见性变化时对齐计时器状态：
  // 离开答题页（切到总览、错题本、结果页等）即使网页仍有焦点也自动暂停，回到答题页再自动继续。
  function syncQuizTimer() {
    if (quizTimerAllowed()) resumeQuizTimer();
    else pauseQuizTimer();
  }
  function syncInputs() {
    const it = curItem(); if (!it) return;
    const fi = document.getElementById('fill-input');
    if (fi) it.chosen = fi.value;
  }

  // 题目统一按 单选 → 多选 → 判断 的题型顺序排列；乱序只在同一题型内部生效
  // （传入顺序视为同题型内的顺序，稳定排序保留它）
  function orderQidsByType(qids) {
    return qids.map(function (qid, i) { return { qid: qid, i: i }; }).sort(function (a, b) {
      const ea = S.qmap.get(a.qid), eb = S.qmap.get(b.qid);
      const ta = TYPE_ORDER.indexOf(ea ? ea.q.type : ''), tb = TYPE_ORDER.indexOf(eb ? eb.q.type : '');
      return (ta < 0 ? 99 : ta) - (tb < 0 ? 99 : tb) || a.i - b.i;
    }).map(function (o) { return o.qid; });
  }

  function startQuiz(opts) {
    const bank = currentBank(); if (!bank) { toast('请先选择题库'); return; }
    const qids = orderQidsByType((opts.qids || []).filter(function (qid) { return S.qmap.has(qid); }));
    if (!qids.length) { toast('没有符合条件的题目'); return; }
    S.quiz = {
      id: 's' + Date.now().toString(36),
      bankId: bank.id, mode: opts.mode || 'practice', title: opts.title || '练习', exam: !!opts.exam,
      createdAt: Date.now(), activeSince: Date.now(), activeMs: 0, index: 0, isMock: !!opts.isMock, sequential: !!opts.sequential, manualPaused: false,
      timeLimitMs: (typeof opts.timeLimitMs === 'number' && opts.timeLimitMs > 0) ? opts.timeLimitMs : 0,
      streak: { good: 0, bad: 0 },
      items: qids.map(function (qid) {
        const ent = S.qmap.get(qid), qq = ent ? ent.q : null;
        let perm = null;
        if (S.settings.shuffleOptions && qq && (qq.type === 'single' || qq.type === 'multiple') && Array.isArray(qq.options) && qq.options.length > 1) {
          perm = shuffle(qq.options.map(function (_, i) { return i; }));
          let same = true;
          for (let i = 0; i < perm.length; i++) { if (perm[i] !== i) { same = false; break; } }
          if (same) perm = perm.slice(1).concat(perm.slice(0, 1)); // 随机结果恰为原顺序时强制错开一位
        }
        return { qid: qid, perm: perm, chosen: null, submitted: false, correct: null, partial: false, score: null, recorded: false, errorTag: null, elapsedMs: 0 };
      })
    };
    S.showSheet = false;
    quizNavDir = null;
    saveQuiz();
    // 开始练习自动收起侧边栏：手机端收起抽屉，桌面端折叠侧边栏（可用左侧按钮或 Alt+S 重新展开）
    let autoCollapsed = false;
    if (isMobileLayout()) setMobileSidebar(false);
    else if (!S.settings.sidebarHidden) {
      S.settings.sidebarHidden = true;
      saveLS(LS.settings, S.settings);
      applySidebar();
      autoCollapsedSidebar = true;
      autoCollapsed = true;
    } else {
      autoCollapsedSidebar = false;
    }
    S.view = 'quiz'; S.freshView = true;
    render();
    if (autoCollapsed) toast('已收起侧边栏，按 Alt+S 可展开');
  }

  function startSequential(category, opts) {
    opts = opts || {};
    const bank = currentBank(); if (!bank) return;
    const exam = !!opts.exam;
    let list = eligibleQuestions(bank);
    if (category) list = list.filter(function (q) { return q.category === category; });
    const diffF = normDiffList(S.settings.diffFilter);
    const typeF = normTypeList(S.settings.typeFilter);
    if (diffF.length) list = list.filter(function (q) { return matchDiffFilter(q, diffF); });
    if (typeF.length) list = list.filter(function (q) { return matchTypeFilter(q, typeF); });
    const skip = !!S.settings.skipDone;
    let skipped = 0;
    if (skip) {
      const before = list.length;
      list = list.filter(function (q) { const p = pget(q.qid); return !(p && p.attempts); });
      skipped = before - list.length;
    }
    if (!list.length) {
      const ft = filterText(typeF, diffF);
      toast(ft ? ('没有符合' + ft + '的可练习题目') : (skip ? '没有未做过的题了，可关闭「只做未做题」' : '没有可练习的题目'));
      return;
    }
    startQuiz({
      mode: exam ? 'exam' : 'practice',
      title: category ? ('章节练习 · ' + category) : (exam ? '顺序模拟' : '顺序练习'),
      qids: list.map(function (q) { return q.qid; }),
      sequential: true, exam: exam
    });
    if (skip && skipped) toast('已跳过 ' + skipped + ' 道做过的题');
  }

  // 按「题目设置」直接开始：mode = 'practice' | 'exam'
  function startFromSettings(mode) {
    const bank = currentBank(); if (!bank) return;
    const exam = mode === 'exam';
    if (S.settings.randomKind === 'seq') { startSequential(null, { exam: exam }); return; }
    const skip = !!S.settings.skipDone;
    let pool = eligibleQuestions(bank);
    const diffF = normDiffList(S.settings.diffFilter);
    const typeF = normTypeList(S.settings.typeFilter);
    // 考试题型按 6 : 2 : 2 固定比例抽三种题型，与「只刷题型」互斥：选了具体题型时不再按考试比例抽
    const examMix = !!S.settings.examMix && !typeF.length;
    // 只有考试题型模式不允许「全部」（固定比例抽题，需要目标题量）：异常组合（如旧备份里 examMix + all）回退为 100 题
    // 其它模式「全部」= 当前筛选下所有可用题
    const rawCount = S.settings.randomCount || '20';
    const count = (examMix && rawCount === 'all') ? '100' : rawCount;
    if (diffF.length) pool = pool.filter(function (q) { return matchDiffFilter(q, diffF); });
    if (typeF.length) pool = pool.filter(function (q) { return matchTypeFilter(q, typeF); });
    if (!pool.length && (diffF.length || typeF.length)) {
      toast('没有符合' + filterText(typeF, diffF) + '的可练习题目，可换个筛选或选「全部」');
      return;
    }
    if (skip) pool = pool.filter(function (q) { const p = pget(q.qid); return !p || !p.attempts; });
    let picked = [];
    if (examMix) {
      const n = Math.max(1, parseInt(count, 10) || 20);
      const needs = examMixCounts(n);
      const got = { single: [], multiple: [], judgment: [] };
      Object.keys(needs).forEach(function (tp) {
        got[tp] = shuffle(pool.filter(function (q) { return q.type === tp; })).slice(0, needs[tp]);
      });
      const lack = [];
      Object.keys(needs).forEach(function (tp) { if (got[tp].length < needs[tp]) lack.push((TYPE_LABEL[tp] || tp) + ' ' + got[tp].length + '/' + needs[tp]); });
      if (lack.length) { toast('题量不足，无法按 ' + needs.single + ':' + needs.multiple + ':' + needs.judgment + ' 抽取：' + lack.join('、')); return; }
      picked = got.single.concat(got.multiple, got.judgment);
    } else {
      if (!pool.length) { toast(skip ? '没有未做过的题了，可关闭「只做未做题」' : '没有可练习的题目'); return; }
      pool = shuffle(pool.slice());
      const n = count === 'all' ? pool.length : Math.min(parseInt(count, 10) || 20, pool.length);
      picked = pool.slice(0, n).map(function (q, i) { return { q: q, i: i }; }).sort(function (a, b) {
        const ta = TYPE_ORDER.indexOf(a.q.type), tb = TYPE_ORDER.indexOf(b.q.type);
        return (ta < 0 ? 99 : ta) - (tb < 0 ? 99 : tb) || a.i - b.i;
      }).map(function (o) { return o.q; });
    }
    if (!picked.length) { toast(skip ? '没有未做过的题了，可关闭「只做未做题」' : '没有符合条件的题目'); return; }
    const isMock = count === '100' || examMix;
    // 100 题模拟考试限时 30 分钟（练习模式的百题测验不限时）
    const timeLimitMs = (exam && count === '100') ? MOCK_EXAM_LIMIT_MS : 0;
    const base = examMix ? (exam ? '模拟考试' : '考试题型练习')
      : (exam ? '模拟考试' : (isMock ? '百题测验' : '随机练习'));
    startQuiz({
      mode: exam ? 'exam' : 'practice',
      title: base + (typeF.length ? ' · ' + typeF.map(function (t) { return TYPE_LABEL[t]; }).join('、') : '') + '（' + picked.length + ' 题）',
      qids: picked.map(function (q) { return q.qid; }),
      exam: exam,
      isMock: isMock,
      timeLimitMs: timeLimitMs
    });
  }
  // 错题重做：未显式传 qids 时按「错题本题目设置」取题（范围 + 题型筛选 + 题目乱序）
  function startWrongQuiz(qids, opts) {
    opts = opts || {};
    const bank = currentBank(); if (!bank) return;
    const explicit = !!(qids && qids.length);
    let list;
    let ft = '';
    if (explicit) {
      list = qids.slice();
    } else {
      const tf = normTypeList(S.settings.wrongTypeFilter);
      const df = normDiffList(S.settings.wrongDiffFilter);
      ft = filterText(tf, df);
      list = wrongRedoList(bank, opts.scope === 'all').map(function (q) { return q.qid; });
      if (!list.length) {
        toast(ft ? ('没有符合' + ft + '的错题') : (opts.scope === 'all' ? '错题本为空' : '没有待订正的错题'));
        return;
      }
    }
    if (S.settings.wrongShuffleQuestions) list = shuffle(list.slice());
    const base = opts.scope === 'all' ? '重做全部错题' : '错题重做';
    startQuiz({ mode: 'practice', title: base + (ft ? ' · ' + ft : '') + '（' + list.length + ' 题）', qids: list });
  }
  function startUnseenQuiz() {
    const bank = currentBank(); if (!bank) return;
    const list = eligibleQuestions(bank).filter(function (q) { const p = pget(q.qid); return !p || !p.attempts; });
    if (!list.length) { toast('没有未做过的题了'); return; }
    startQuiz({ mode: 'practice', title: '未做题练习（' + list.length + ' 题）', qids: list.map(function (q) { return q.qid; }) });
  }
  function startMarkedQuiz(key) {
    const bank = currentBank(); if (!bank) return;
    const list = eligibleQuestions(bank).filter(function (q) { return getMark(q.qid)[key]; });
    if (!list.length) { toast(key === 'star' ? '还没有标记“重点”的题' : '还没有标记“存疑”的题'); return; }
    startQuiz({ mode: 'practice', title: (key === 'star' ? '重点题练习' : '存疑题练习') + '（' + list.length + ' 题）', qids: list.map(function (q) { return q.qid; }) });
  }
  function startTypeQuiz(type) {
    const bank = currentBank(); if (!bank) return;
    const list = eligibleQuestions(bank).filter(function (q) { return q.type === type; });
    if (!list.length) { toast('没有这种题型的题'); return; }
    startQuiz({ mode: 'practice', title: TYPE_LABEL[type] + '专项练习（' + list.length + ' 题）', qids: list.map(function (q) { return q.qid; }) });
  }
  function startDiffQuiz(diff) {
    const bank = currentBank(); if (!bank) return;
    if (['难', '中', '易'].indexOf(diff) < 0) return;
    const list = eligibleQuestions(bank).filter(function (q) { return q.difficulty === diff; });
    if (!list.length) { toast('没有难度「' + diff + '」的可练习题目'); return; }
    startQuiz({ mode: 'practice', title: (DIFF_WORD[diff] || diff) + '专项练习（' + list.length + ' 题）', qids: list.map(function (q) { return q.qid; }) });
  }
  function runAction(action, arg) {
    if (action === 'seq') startSequential();
    else if (action === 'wrong') startWrongQuiz();
    else if (action === 'unseen') startUnseenQuiz();
    else if (action === 'star') startMarkedQuiz('star');
    else if (action === 'unsure') startMarkedQuiz('unsure');
    else if (action === 'cat') startSequential(arg);
    else if (action === 'type') startTypeQuiz(arg);
    else if (action === 'diff') startDiffQuiz(arg);
    else if (action === 'start-quick') startFromSettings('practice');
  }

  function pickOption(L) {
    const quiz = S.quiz, it = curItem(), q = curQ(); if (!quiz || !it || !q) return;
    if (it.submitted) return;
    const origL = origLetterFromDisplay(it, q, L);
    if (!origL) return;
    L = origL; // 选项乱序后：界面字母 -> 原始字母，保存与判分始终用原始字母
    if (q.type === 'single') {
      it.chosen = L;
      // 单选题：点选即提交判分（考试模式仍只记录答案，交卷统一判分）
      if (!quiz.exam) { finishItem(it, gradeAnswer(q, L)); return; }
    } else if (q.type === 'multiple') {
      const arr = Array.isArray(it.chosen) ? it.chosen.slice() : [];
      const idx = arr.indexOf(L);
      if (idx >= 0) arr.splice(idx, 1); else arr.push(L);
      arr.sort();
      it.chosen = arr.length ? arr : null;
    }
    sfx('tick');
    saveQuiz();
    refreshQuizCard();
  }
  function pickJudgment(val) {
    const quiz = S.quiz, it = curItem(), q = curQ(); if (!quiz || !it || !q) return;
    if (it.submitted) return;
    it.chosen = !!val;
    // 判断题：与单选一致，练习模式点选即提交判分；考试模式仅记录，交卷统一判分
    if (!quiz.exam) { finishItem(it, gradeAnswer(q, it.chosen)); return; }
    sfx('tick');
    saveQuiz();
    refreshQuizCard();
  }
  function submitCurrent() {
    const it = curItem(), q = curQ(); if (!it || !q) return;
    if (it.submitted) return;
    if (q.type === 'fill') syncInputs();
    if (!isAnswered(it)) { toast('请先作答'); return; }
    if (q.type === 'fill') {
      // 无选项题型按答案自动判分；不一致直接记为答错
      finishItem(it, fillMatches(q.answer, String(it.chosen || '')));
    } else {
      finishItem(it, gradeAnswer(q, it.chosen));
    }
  }
  function finishItem(it, result) {
    touchElapsed();
    let g;
    if (result && typeof result === 'object') g = result;
    else { const ok = !!result; g = { score: ok ? 1 : 0, correct: ok, partial: false }; }
    it.submitted = true; it.correct = !!g.correct; it.partial = !!g.partial; it.score = g.score;
    it.recorded = true;
    recordAnswer(it.qid, it.correct, it.elapsedMs || 0, g.score);
    const quiz = S.quiz;
    if (quiz) {
      const st = quiz.streak || (quiz.streak = { good: 0, bad: 0 });
      if (it.correct) {
        st.good = (st.good || 0) + 1; st.bad = 0;
        if (st.good >= 3 && st.good % 3 === 0) {
          const sp = correctStreakPraise(st.good);
          toast(sp.msg, sp.kind);
          if (sp.tier >= 1) {
            sfx('finish');
            launchParty(sp.tier === 3 ? 0.9 : 0.8, { cls: 'streak-party', count: sp.tier === 1 ? 12 : (sp.tier === 2 ? 22 : 34), ms: 2800 });
          }
        }
      } else {
        st.bad = (st.bad || 0) + 1; st.good = 0;
        if (st.bad % 3 === 0) toast(pickText(BAD_STREAK_MSGS, (st.bad / 3 | 0) - 1));
      }
    }
    sfx(it.correct ? 'right' : 'wrong');
    saveQuiz();
    refreshQuizCard();
  }
  function nextQuestion() {
    const quiz = S.quiz; if (!quiz) return false;
    syncInputs(); touchElapsed();
    if (quiz.index >= quiz.items.length - 1) {
      // 最后一题：只有已提交才进入结果；「下一题 / →」不会替未提交的题提交
      const it = curItem();
      if (it && it.submitted) { finishQuiz(); return true; }
      return false;
    }
    quiz.index++;
    quizNavDir = 'next';
    quiz.activeSince = quiz.activeSince === null ? null : Date.now();
    saveQuiz();
    S.freshView = true;
    render();
    return true;
  }
  function prevQuestion() {
    const quiz = S.quiz; if (!quiz) return;
    syncInputs(); touchElapsed();
    if (quiz.index <= 0) return;
    quiz.index--;
    quizNavDir = 'prev';
    quiz.activeSince = quiz.activeSince === null ? null : Date.now();
    saveQuiz();
    S.freshView = true;
    render();
  }
  function nextQuestionExam() {
    const quiz = S.quiz; if (!quiz) return;
    syncInputs(); touchElapsed();
    if (quiz.index >= quiz.items.length - 1) { toast('已是最后一题'); return; }
    quiz.index++;
    quizNavDir = 'next';
    quiz.activeSince = quiz.activeSince === null ? null : Date.now();
    saveQuiz();
    S.freshView = true;
    render();
  }
  function jumpTo(i) {
    const quiz = S.quiz; if (!quiz) return;
    if (i < 0 || i >= quiz.items.length) return;
    syncInputs(); touchElapsed();
    if (i !== quiz.index) quizNavDir = 'jump';
    quiz.index = i;
    quiz.activeSince = quiz.activeSince === null ? null : Date.now();
    S.showSheet = false;
    saveQuiz();
    S.freshView = true;
    render();
  }
  async function endPractice() {
    const quiz = S.quiz; if (!quiz || quiz.exam) return;
    let un = 0, done = 0;
    quiz.items.forEach(function (it) { if (isAnswered(it) || it.submitted) done++; else un++; });
    if (!done) { toast('还没有作答任何题目'); return; }
    const ok = await uiConfirm({
      title: '确定结束本次练习？',
      subtitle: quiz.title,
      message: un > 0
        ? '还有 ' + un + ' 题未作答。结束后只按已作答的 ' + done + ' 题生成结果，未作答的题目不计入、不保存。'
        : '所有 ' + done + ' 题都已作答，结束后会立即生成本次结果。',
      facts: [
        { k: '已作答', v: done + ' 题', tone: 'ok' },
        { k: '未作答', v: un + ' 题', tone: un > 0 ? 'warn' : '' }
      ],
      confirmLabel: '结束并查看结果',
      cancelLabel: '继续答题',
      tone: 'warn'
    });
    if (!ok) return;
    finishQuiz();
  }
  function togglePause() {
    const quiz = S.quiz; if (!quiz) return;
    if (quiz.manualPaused) {
      quiz.manualPaused = false;
      saveQuiz();
      if (!document.hidden) resumeQuizTimer();
      render();
      toast('已继续，计时恢复');
    } else {
      pauseQuizTimer();
      quiz.manualPaused = true;
      saveQuiz();
      render();
      toast('已暂停，好好休息一下');
    }
  }
  async function finishExam() {
    const quiz = S.quiz; if (!quiz || !quiz.exam) return;
    syncInputs();
    let un = 0, done = 0;
    quiz.items.forEach(function (it) { if (!isAnswered(it)) un++; else done++; });
    const ok = await uiConfirm({
      title: '确定交卷吗？',
      subtitle: quiz.title,
      message: un > 0
        ? '还有 ' + un + ' 题未作答，交卷后未作答的题目将按错误计入本次成绩。'
        : '所有 ' + done + ' 题都已作答，交卷后会统一判分并生成本次成绩。',
      facts: [
        { k: '已作答', v: done + ' 题', tone: 'ok' },
        { k: '未作答', v: un + ' 题', tone: un > 0 ? 'warn' : '' }
      ],
      confirmLabel: '交卷',
      cancelLabel: '继续答题',
      tone: 'warn'
    });
    if (!ok) return;
    finishQuiz();
  }

  function finishQuiz() {
    const quiz = S.quiz; if (!quiz) return;
    syncInputs(); touchElapsed();
    const now = Date.now();
    const detail = [];
    const keepUnanswered = !!quiz.exam;
    quiz.items.forEach(function (it) {
      const entry = S.qmap.get(it.qid);
      const q = entry ? entry.q : null;
      if (!q) return;
      const answered = isAnswered(it);
      if (!keepUnanswered && !answered && !it.submitted) return;
      if (!it.recorded) {
        if (answered || keepUnanswered) {
          let g;
          if (it.submitted && typeof it.score === 'number') g = { score: it.score, correct: !!it.correct, partial: !!it.partial };
          else if (it.submitted && it.correct !== null) g = { score: it.correct ? 1 : 0, correct: !!it.correct, partial: false };
          else if (answered) g = gradeAnswer(q, it.chosen);
          else g = { score: 0, correct: false, partial: false };
          recordAnswer(it.qid, g.correct, it.elapsedMs || 0, g.score);
          it.correct = g.correct; it.partial = !!g.partial; it.score = g.score;
          it.submitted = true; it.recorded = true;
        } else {
          it.correct = null; it.partial = false; it.score = null; // 练习模式下未作答：不计入对错
        }
      }
      detail.push({
        qid: it.qid, chosen: it.chosen === undefined ? null : it.chosen,
        correct: it.correct === null || it.correct === undefined ? null : !!it.correct,
        partial: !!(it.correct === false && it.partial),
        score: typeof it.score === 'number' ? it.score : (it.correct === true ? 1 : 0),
        answered: answered, errorTag: it.errorTag || null, elapsedMs: it.elapsedMs || 0
      });
    });
    if (!detail.length) { toast('还没有作答任何题目'); return; }
    const total = detail.length;
    // 模拟模式未作答按错误计分，仍进入正确率分母；练习模式里只有已作答题进入 detail
    const graded = detail.filter(function (d) { return d.correct !== null; });
    const correct = detail.filter(function (d) { return d.correct === true; }).length;
    // 半对（仅马原多选少选）：得 0.5 分，单列统计，不计入答对也不混进答错
    const partial = detail.filter(function (d) { return d.correct === false && d.partial; }).length;
    // 未作答单独统计（模拟模式仍按 0 分计错并进入错题本，但不再混进“答错”）
    const wrong = detail.filter(function (d) { return !isBlankDetail(d) && d.correct === false && !d.partial; }).length;
    const blank = detail.filter(isBlankDetail).length;
    const unanswered = blank;
    const earned = correct + partial * 0.5;
    const bank = S.banks.find(function (b) { return b.id === quiz.bankId; });
    const session = {
      id: quiz.id, bankId: quiz.bankId, bankName: bank ? bank.name : '',
      title: quiz.title, mode: quiz.mode, exam: !!quiz.exam,
      startedAt: quiz.createdAt, finishedAt: now, durationMs: Math.max(0, quizElapsedMs(quiz, now)),
      total: total, answered: total - unanswered, graded: graded.length,
      correct: correct, partial: partial, wrong: wrong, blank: blank, unanswered: unanswered,
      earned: earned, isMock: !!quiz.isMock,
      accuracy: graded.length ? earned / graded.length : 0,
      detail: detail
    };
    S.sessions.unshift(session);
    if (S.sessions.length > 60) S.sessions.length = 60;
    saveLS(LS.sessions, S.sessions);
    S.result = session;
    S.resultFilter = (session.wrong + session.partial) > 0 ? 'wrong' : 'all';
    S.resultShown = 12;
    S.quiz = null; S.showSheet = false;
    saveQuiz();
    sfx('finish');
    S.view = 'result'; S.freshView = true;
    render();
    const pr = resultPraise(session);
    document.querySelectorAll('.party-layer').forEach(function (el) { el.remove(); });
    if (session.accuracy >= 0.8) launchParty(session.accuracy);
    toast(session.isMock
      ? ('得分 ' + fmtScore(session.earned) + ' / ' + session.total + ' · ' + pr.title)
      : (pr.title + ' 正确率 ' + pct(session.accuracy)));
  }

  // ---------------------------------------------------------------------------
  // 组件 HTML
  // ---------------------------------------------------------------------------
  function typePill(type) { return '<span class="pill type-' + type + '">' + (TYPE_LABEL[type] || type) + '</span>'; }
  function catPill(cat) { return cat && cat !== '未分类' ? '<span class="pill cat">' + esc(cat) + '</span>' : ''; }
  // 难易度三档标签（难=红 / 中=黄 / 易=绿），没有数据的题不显示
  function diffPill(q) {
    const d = q && q.difficulty;
    if (d !== '难' && d !== '中' && d !== '易') return '';
    return '<span class="pill ' + (d === '难' ? 'bad' : (d === '中' ? 'amber' : 'ok')) + '" title="难易度">' + d + '</span>';
  }
  function bankHasCats(bank) { return !!(bank && bank.questions.some(function (q) { return q.category && q.category !== '未分类'; })); }
  function chapterNo(name) {
    const m = String(name || '').match(/^第([一二三四五六七八九十]+)章/);
    if (!m) return 999;
    const D = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9, '十': 10 };
    const t = m[1];
    if (t in D) return D[t];
    if (t[0] === '十') return 10 + (D[t[1]] || 0);
    if (t[1] === '十') return (D[t[0]] || 0) * 10 + (D[t[2]] || 0);
    return 999;
  }

  function knowledgeHTML(q, item) {
    const n = getNote(q.qid);
    const optKeys = Object.keys(n.options).filter(function (k) { return n.options[k]; });
    const kws = q.memoryKeywords && q.memoryKeywords.length;
    if (!n.mnemonic && !n.note && !optKeys.length && !kws) return '';
    let html = '<div class="fb-block knowledge"><div class="fb-label">补充知识</div>';
    if (kws) html += '<div class="row" style="gap:6px;margin-bottom:6px">' + q.memoryKeywords.map(function (k) { return '<span class="pill amber">' + esc(k) + '</span>'; }).join('') + '</div>';
    if (n.mnemonic) html += '<div class="ans-text"><b>速记：</b>' + esc(n.mnemonic) + '</div>';
    if (n.note) html += '<div class="ans-text" style="margin-top:4px"><b>说明：</b>' + esc(n.note) + '</div>';
    if (optKeys.length) {
      // 开启选项乱序后，逐选项备注按「当前界面看到的顺序与字母」显示，保证与所见一致
      const perm = item ? permOf(item, q) : null;
      let rows = '';
      if (perm && perm.length === q.options.length) {
        perm.forEach(function (origIdx, dispIdx) {
          const t = n.options[letterOf(origIdx)];
          if (!t) return;
          rows += '<div class="opt-note-item"><span class="k">' + letterOf(dispIdx) + ' 项</span><span class="v">' + esc(t) + '</span></div>';
        });
      } else {
        rows = q.options.map(function (opt, i) {
          const L = letterOf(i), t = n.options[L];
          if (!t) return '';
          return '<div class="opt-note-item"><span class="k">' + L + ' 项</span><span class="v">' + esc(t) + '</span></div>';
        }).join('');
      }
      html += '<div class="opt-note-list">' + rows + '</div>';
    }
    return html + '</div>';
  }

  function markLabel(key, on, short) {
    if (key === 'done') return (on ? '✓ ' : '') + '已掌握';
    if (key === 'star') return (on ? '★ ' : '☆ ') + '重点';
    if (key === 'unsure') return (on ? '● ' : '○ ') + '存疑';
    return '';
  }
  function markPillsHTML(qid) {
    const m = getMark(qid);
    return (m.done ? '<span class="pill ok">已掌握</span>' : (isAutoMastered(qid) ? '<span class="pill ok">已掌握</span>' : ''))
      + (m.star ? '<span class="pill amber">重点</span>' : '')
      + (m.unsure ? '<span class="pill amber">存疑</span>' : '');
  }
  function refreshMarkUI(qid) {
    const m = getMark(qid);
    document.querySelectorAll('[data-act="mark"][data-id="' + qid + '"]').forEach(function (b) {
      const k = b.dataset.key, on = !!m[k];
      b.classList.toggle('active-chip', on);
      if (b.classList.contains('mark-chip')) b.classList.toggle('on', on);
      b.innerHTML = markLabel(k, on);
    });
    document.querySelectorAll('[data-mark-pills="' + qid + '"]').forEach(function (el) { el.innerHTML = markPillsHTML(qid); });
  }

  function markRowHTML(qid) {
    const m = getMark(qid);
    const b = function (key, on) {
      return '<button class="tag-chip mark-chip ' + (on ? 'on' : '') + ' ' + key + '" data-act="mark" data-key="' + key + '" data-id="' + qid + '">' + markLabel(key, on) + '</button>';
    };
    return '<div class="tag-row"><span class="tag-label">题目标记：</span>'
      + b('done', m.done) + b('star', m.star) + b('unsure', m.unsure)
      + '</div>';
  }

  function markButtonsHTML(qid, short) {
    const m = getMark(qid);
    const b = function (key, on) {
      return '<button class="btn sm ' + (on ? 'active-chip' : '') + '" data-act="mark" data-key="' + key + '" data-id="' + qid + '">' + markLabel(key, on, short) + '</button>';
    };
    return b('done', m.done) + b('star', m.star) + b('unsure', m.unsure);
  }

  function feedbackHTML(q, item) {
    const ok = !!item.correct;
    const partial = !ok && !!item.partial;
    let html = '<div class="feedback fb-in">';
    html += '<div class="fb-banner fb-in ' + (ok ? 'ok' : (partial ? 'warn' : 'bad')) + '">' + (ok ? '回答正确' : (partial ? '部分正确（多选少选，得 0.5 分）' : '回答错误')) + '</div>';
    // 答对时选项已标绿（或无选项题型答案唯一），不再重复列“你的答案 / 正确答案”
    if (!ok) {
      html += '<div class="fb-answers"><span>你的答案：<span class="ans-bad">' + esc(chosenTextDisplay(q, item.chosen, item)) + '</span></span>'
        + '<span>正确答案：<span class="ans-ok">' + esc(formatAnswerTextDisplay(q, q.answer, item)) + '</span></span></div>';
    } else if (q.type === 'fill') {
      html += '<div class="fb-answers"><span>答案：<span class="ans-ok">' + esc(formatAnswerText(q, q.answer)) + '</span></span></div>';
    }
    if (q.explanation) html += '<div class="fb-block"><div class="fb-label">题库解析</div><div class="ans-text">' + esc(q.explanation) + '</div></div>';
    html += knowledgeHTML(q, item);
    if (!ok) {
      html += '<div class="tag-row"><span class="tag-label">错因标注（可选）：</span>'
        + ERROR_TAGS.map(function (t) { return '<button class="tag-chip ' + (item.errorTag === t ? 'on' : '') + '" data-act="err-tag" data-tag="' + esc(t) + '">' + esc(t) + '</button>'; }).join('')
        + '</div>';
    }
    html += markRowHTML(q.qid);
    html += '</div>';
    return html;
  }

  function pausedCardHTML() {
    return '<div class="paused-box">'
      + '<div class="pause-art" aria-hidden="true"><svg viewBox="0 0 180 110">'
      + '<g class="pa-steam"><path d="M62 40c-6-8 4-12-2-20"/><path d="M78 40c-5-7 4-11-2-18"/></g>'
      + '<g class="pa-cup">'
      + '<path d="M44 48h50v28a18 18 0 0 1-18 18H62a18 18 0 0 1-18-18z" fill="var(--accent-soft)" stroke="var(--accent)" stroke-width="3" stroke-linejoin="round"/>'
      + '<path d="M94 56h8a9 9 0 0 1 0 18h-8" fill="none" stroke="var(--accent)" stroke-width="3" stroke-linecap="round"/>'
      + '<path d="M54 56h30" stroke="var(--accent)" stroke-width="2.5" stroke-linecap="round" opacity=".45"/>'
      + '</g>'
      + '<g class="pa-cat">'
      + '<path d="M110 88c0-14 9-24 22-24s22 10 22 24z" fill="var(--surface-2)" stroke="var(--ink-2)" stroke-width="3" stroke-linejoin="round"/>'
      + '<path d="M117 67l-4-12 12 6M149 67l4-12-12 6" fill="var(--surface-2)" stroke="var(--ink-2)" stroke-width="3" stroke-linejoin="round"/>'
      + '<path d="M123 77c2 2 4 2 6 0M137 77c2 2 4 2 6 0" fill="none" stroke="var(--ink-2)" stroke-width="2.5" stroke-linecap="round"/>'
      + '<path d="M133 81v2M129 84c3 2 5 2 8 0" fill="none" stroke="var(--ink-2)" stroke-width="2" stroke-linecap="round"/>'
      + '<path class="pa-tail" d="M154 86c12 2 14 10 5 13" fill="none" stroke="var(--ink-2)" stroke-width="3" stroke-linecap="round"/>'
      + '</g></svg></div>'
      + '<h3>好好休息一下</h3>'
      + '<p>计时已暂停 · 喝口水，伸个懒腰</p>'
      + '<button class="btn primary" data-act="toggle-pause">继续答题</button></div>';
  }

  function quizCardHTML() {
    const quiz = S.quiz; if (!quiz) return '';
    const item = curItem(), q = curQ();
    if (!item || !q) return '<div class="empty"><p>题目数据缺失</p></div>';
    const locked = item.submitted;
    const m = getMark(q.qid);
    let html = '<div class="q-meta">'
      + typePill(q.type) + catPill(q.category) + diffPill(q)
      + '<span class="q-no">第 ' + q.no + ' 题 · 本组 ' + (quiz.index + 1) + '/' + quiz.items.length + '</span>'
      + '<span class="q-mark-pills" data-mark-pills="' + q.qid + '">' + markPillsHTML(q.qid) + '</span>'
      + '</div>';
    html += '<div class="stem">' + renderStem(q.stem) + '</div>';

    if (q.type === 'single' || q.type === 'multiple') {
      const chosenArr = Array.isArray(item.chosen) ? item.chosen : (item.chosen ? [item.chosen] : []);
      const perm = permOf(item, q);
      html += '<div class="options">' + perm.map(function (origIdx, di) {
        const L = letterOf(di), OL = letterOf(origIdx), opt = q.options[origIdx];
        const isAns = q.type === 'single' ? q.answer === OL : String(q.answer).indexOf(OL) >= 0;
        const picked = chosenArr.indexOf(OL) >= 0;
        const cls = ['opt'];
        let flag = '';
        if (picked && !item.submitted) cls.push('selected');
        if (item.submitted) {
          if (isAns) cls.push('is-answer');
          if (picked && !isAns) { cls.push('is-wrong'); flag = '你的选择'; }
          else if (picked && isAns && q.type === 'multiple') { flag = '你选了 ✓'; }
        }
        return '<button class="' + cls.join(' ') + '" data-act="pick" data-letter="' + L + '" ' + (locked ? 'disabled' : '') + '>'
          + '<span class="opt-key">' + L + '</span><span class="opt-text">' + esc(opt) + (flag ? '<span class="opt-flag">' + flag + '</span>' : '') + '</span></button>';
      }).join('') + '</div>';
    } else if (q.type === 'judgment') {
      const jb = function (val, label) {
        const cls = ['judge-btn', val ? 'j-true' : 'j-false'];
        if (!item.submitted && item.chosen === val) cls.push('selected');
        if (item.submitted) {
          if (!!q.answer === val) cls.push('is-answer');
          else if (item.chosen === val) cls.push('is-wrong');
        }
        return '<button class="' + cls.join(' ') + '" data-act="pick-judge" data-val="' + (val ? 1 : 0) + '" ' + (locked ? 'disabled' : '') + '>' + label + '</button>';
      };
      html += '<div class="judge-row">' + jb(true, '正确') + jb(false, '错误') + '</div>';
    } else if (q.type === 'fill') {
      html += '<div class="fill-area"><input class="input" id="fill-input" type="text" placeholder="输入答案（多个空可用；或，分隔）" aria-label="填写答案" value="' + esc(item.chosen === null || item.chosen === undefined ? '' : item.chosen) + '" ' + (locked ? 'disabled' : '') + ' autocomplete="off"></div>';
    }

    // 反馈区
    if (item.submitted) html += feedbackHTML(q, item);

    // 操作区
    let actions = '';
    if (item.submitted && !quiz.exam) {
      const last = quiz.index === quiz.items.length - 1;
      actions = '<div class="quiz-actions">'
        + '<button class="btn" data-act="note-edit" data-id="' + q.qid + '">编辑补充知识</button>'
        + '<button class="btn" data-act="ai-one" data-id="' + q.qid + '">AI 解析</button>'
        + (last ? '<button class="btn primary" data-act="finish-quiz">完成并查看结果</button>'
          : '<button class="btn primary" data-act="next-q">下一题</button>')
        + '</div>';
    } else if (!item.submitted && !quiz.exam) {
      if (q.type === 'multiple' || q.type === 'fill') {
        actions = '<div class="quiz-actions"><button class="btn primary" data-act="submit">提交答案</button></div>';
      }
    } else if (quiz.exam) {
      if (quiz.index === quiz.items.length - 1) {
        actions = '<div class="quiz-actions"><button class="btn primary" data-act="finish-exam">交卷</button></div>';
      }
    }
    html += actions;
    return html;
  }

  function sheetHTML() {
    const quiz = S.quiz; if (!quiz) return '';
    const cellHTML = function (it, i) {
      const cls = ['sheet-cell'];
      if (i === quiz.index) cls.push('cur');
      if (quiz.exam) { if (isAnswered(it)) cls.push('filled'); }
      else {
        if (it.submitted) cls.push(it.correct ? 'ok' : (it.partial ? 'warn' : 'bad'));
        else if (quiz.sequential) {
          const p = pget(it.qid);
          if (p && p.attempts) cls.push(p.last === 'wrong' ? 'hist-bad' : 'hist-ok');
        }
      }
      return '<button class="' + cls.join(' ') + '" data-act="jump" data-i="' + i + '">' + (i + 1) + '</button>';
    };
    // 答题卡按题型分段：单选 / 多选 / 判断 各一段，段标题标注题号范围与题数
    const groups = [];
    quiz.items.forEach(function (it, i) {
      const ent = S.qmap.get(it.qid);
      const tp = ent ? ent.q.type : '';
      let g = groups[groups.length - 1];
      if (!g || g.type !== tp) { g = { type: tp, list: [] }; groups.push(g); }
      g.list.push({ it: it, i: i });
    });
    const sections = groups.map(function (g) {
      const label = TYPE_LABEL[g.type] || '其他题型';
      const from = g.list[0].i + 1, to = g.list[g.list.length - 1].i + 1;
      const range = from === to ? ('第 ' + from + ' 题') : ('第 ' + from + '–' + to + ' 题 · 共 ' + g.list.length + ' 题');
      return '<div class="sheet-section" data-type="' + esc(g.type) + '">'
        + '<div class="sheet-sec-title"><b>' + esc(label) + '</b><span>' + range + '</span></div>'
        + '<div class="sheet-grid">' + g.list.map(function (x) { return cellHTML(x.it, x.i); }).join('') + '</div></div>';
    }).join('');
    const qbank = S.banks.find(function (b) { return b.id === quiz.bankId; }) || currentBank();
    const legend = quiz.exam
      ? '<span><i style="background:var(--accent-soft);border:1px solid var(--accent)"></i>已作答</span><span>交卷后统一判分</span>'
      : '<span><i style="background:var(--ok-soft);border:1px solid var(--ok)"></i>答对</span>'
        + (bankAllowsPartial(qbank) ? '<span><i style="background:var(--amber-soft);border:1px solid var(--amber)"></i>半对（少选）</span>' : '')
        + '<span><i style="background:var(--bad-soft);border:1px solid var(--bad)"></i>答错</span>'
        + (quiz.sequential ? '<span><i style="background:var(--ok-soft);border:1px dashed var(--ok)"></i>之前答对</span><span><i style="background:var(--bad-soft);border:1px dashed var(--bad)"></i>之前答错</span>' : '')
        + '<span><i style="box-shadow:0 0 0 2px var(--accent) inset;background:var(--surface-2)"></i>当前</span>';
    return sections + '<div class="sheet-legend">' + legend + '</div>';
  }

  // 提交后：若“下一题”按钮低于屏幕底部，就滚动到屏幕底部；已在屏幕内则不滚动
  function ensureNextBtnVisible() {
    const btn = document.querySelector('#qcard .quiz-actions [data-act="next-q"], #qcard .quiz-actions [data-act="finish-quiz"]');
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const vh = window.innerHeight || document.documentElement.clientHeight || 0;
    const margin = 16;
    if (rect.bottom > vh - margin) {
      const reduce = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      const behavior = (S.settings.fx === false || reduce) ? 'auto' : 'smooth';
      const delta = rect.bottom - vh + margin;
      try { window.scrollBy({ top: delta, behavior: behavior }); } catch (e) { window.scrollBy(0, delta); }
    }
  }

  function refreshQuizCard() {
    const card = document.getElementById('qcard');
    if (card) card.innerHTML = S.quiz && S.quiz.manualPaused ? pausedCardHTML() : quizCardHTML();
    const sheet = document.getElementById('answer-sheet');
    if (sheet) sheet.innerHTML = sheetHTML();
    const stBtn = document.getElementById('sheet-toggle');
    if (stBtn && S.quiz) stBtn.textContent = '答题卡 · ' + answeredCount() + ' / ' + S.quiz.items.length;
    refreshSidebarBadges();
    if (S.quiz && !S.quiz.exam && !S.quiz.manualPaused) {
      const it = curItem();
      if (it && it.submitted) {
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(ensureNextBtnVisible);
        else ensureNextBtnVisible();
      }
    }
  }
  function answeredCount() {
    if (!S.quiz) return 0;
    let n = 0;
    S.quiz.items.forEach(function (it) { if (it.submitted || (S.quiz.exam && isAnswered(it))) n++; });
    return n;
  }

  function reviewCardHTML(q, d, idx) {
    if (!q) return '<div class="review-card"><span class="muted">题目已不在当前题库中（可能题库被替换）</span></div>';
    const blank = isBlankDetail(d);
    const partial = !blank && d.correct === false && !!d.partial;
    const status = d.correct === true ? 'right' : (blank ? 'blank' : (partial ? 'warn' : 'wrong'));
    let html = '<div class="review-card ' + status + '">';
    const badge = d.correct === true
      ? '<span class="pill ok">答对</span>'
      : (blank ? '<span class="pill">未作答</span>' : (partial ? '<span class="pill amber">半对（少选）</span>' : '<span class="pill bad">答错</span>'));
    html += '<div class="q-meta"><span class="q-no">#' + (idx + 1) + '</span>' + typePill(q.type) + catPill(q.category) + diffPill(q)
      + badge
      + (d.errorTag ? '<span class="pill amber">错因：' + esc(d.errorTag) + '</span>' : '')
      + '</div>';
    html += '<div class="stem">' + renderStem(q.stem) + '</div>';
    if (q.type === 'single' || q.type === 'multiple') {
      const chosenArr = Array.isArray(d.chosen) ? d.chosen : (d.chosen ? [d.chosen] : []);
      html += '<div class="review-opts">' + q.options.map(function (opt, i) {
        const L = letterOf(i);
        const isAns = q.type === 'single' ? q.answer === L : String(q.answer).indexOf(L) >= 0;
        const picked = chosenArr.indexOf(L) >= 0;
        const cls = ['review-opt'];
        let mark = '';
        if (isAns) { cls.push('right'); mark = ' ✓'; }
        if (picked && !isAns) { cls.push('wrong'); mark = ' ✗ 你的选择'; }
        else if (picked && isAns && q.type === 'multiple') { mark = ' ✓（已选）'; }
        return '<div class="' + cls.join(' ') + '"><span class="k">' + L + '</span><span>' + esc(opt) + mark + '</span></div>';
      }).join('') + '</div>';
    }
    // 答对时选项已标绿（或无选项题型答案唯一），不再重复列“你的答案 / 正确答案”
    let line = '';
    if (d.correct === true) {
      if (q.type === 'fill') line += '<span>答案：<b class="ok">' + esc(formatAnswerText(q, q.answer)) + '</b></span>';
    } else {
      const yourCls = blank ? 'muted' : (d.correct === false ? 'bad' : '');
      const yourTxt = blank ? '未作答' : chosenText(q, d.chosen);
      line += '<span>你的答案：<b class="' + yourCls + '">' + esc(yourTxt) + '</b></span>'
        + '<span>正确答案：<b class="ok">' + esc(formatAnswerText(q, q.answer)) + '</b></span>'
        + (partial ? '<span>得分：<b style="color:var(--amber)">0.5 / 1</b></span>' : '');
    }
    if (d.elapsedMs) line += '<span class="muted">用时 ' + fmtDuration(d.elapsedMs) + '</span>';
    if (line) html += '<div class="review-line">' + line + '</div>';
    if (q.explanation) html += '<div class="fb-block"><div class="fb-label">题库解析</div><div class="ans-text">' + esc(q.explanation) + '</div></div>';
    html += knowledgeHTML(q);
    html += '<div class="row" style="margin-top:10px">' + markButtonsHTML(q.qid) + '<button class="btn sm" data-act="ai-one" data-id="' + q.qid + '">AI 解析</button></div>';
    html += '</div>';
    return html;
  }

  // ---------------------------------------------------------------------------
  // 视图：侧边栏
  // ---------------------------------------------------------------------------
  const ICONS = {
    home: '<path d="M3 10.5 12 3l9 7.5V21h-6v-6H9v6H3z"/>',
    quiz: '<path d="M6 4l13 8-13 8z"/>',
    wrongbook: '<path d="M6 3h12v18l-6-4-6 4z"/>',
    bank: '<path d="M12 3 3 8l9 5 9-5-9-5zM3 13l9 5 9-5M3 17l9 5 9-5"/>',
    analysis: '<path d="M4 20v-7M10 20V6M16 20v-10M2 20h20"/>',
    data: '<path d="M3 4h18v4H3zM5 8v12h14V8M10 12h4"/>',
    start: '<circle cx="12" cy="12" r="9"/><path d="M10 8.5l6 3.5-6 3.5z"/>',
    about: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.6"/>'
  };

  const SETTING_ICONS = {
    fx: '<path d="M12 3l1.6 4.4L18 9l-4.4 1.6L12 15l-1.6-4.4L6 9l4.4-1.6z"/><path d="M18.5 15l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z"/>',
    sound: '<path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7"/>',
    bgm: '<path d="M9 18V5l10-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="16" cy="16" r="3"/>',
    dark: '<path d="M20 15.5A8.5 8.5 0 0 1 8.5 4 8.5 8.5 0 1 0 20 15.5z"/>',
    shuffle: '<path d="M16 3h5v5"/><path d="M4 20 21 3"/><path d="M21 16v5h-5"/><path d="M15 15l6 6"/><path d="M4 4l5 5"/>',
    shuffleQ: '<path d="M4 7h7M4 12h7M4 17h7"/><path d="M15 6h5M17.5 3.5L20 6l-2.5 2.5"/><path d="M20 18h-5M17.5 15.5L15 18l2.5 2.5"/>',
    skip: '<path d="M5 4l10 8-10 8z"/><path d="M19 5v14"/>',
    exam: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V2.8h6V4M9 10h6M9 14h6M9 18h4"/>'
  };

  function setRow(key, label, on, act) {
    return '<div class="set-row"><svg class="set-ico" viewBox="0 0 24 24">' + SETTING_ICONS[key] + '</svg>'
      + '<span class="set-label">' + label + '</span>'
      + '<button class="switch' + (on ? ' on' : '') + '" data-act="' + act + '" role="switch" aria-checked="' + (on ? 'true' : 'false') + '" aria-label="' + label + '"></button></div>';
  }
  function volRow(key, label, val) {
    return '<div class="set-row vol-row"><svg class="set-ico" viewBox="0 0 24 24">' + (key === 'bgm' ? SETTING_ICONS.bgm : SETTING_ICONS.sound) + '</svg>'
      + '<span class="set-label">' + label + '</span>'
      + '<span class="vol-wrap" style="--pct:' + val + '%"><span class="vol-track" aria-hidden="true"></span>'
      + '<input type="range" class="vol-slider" id="vol-' + key + '" min="0" max="100" value="' + val + '" aria-label="' + label + '"></span></div>';
  }

  function updateSwitchDom(act, on) {
    document.querySelectorAll('[data-act="' + act + '"]').forEach(function (b) {
      if (!b.classList.contains('switch')) return;
      b.classList.toggle('on', !!on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
  }

  function isMobileLayout() { return !!(window.matchMedia && window.matchMedia('(max-width: 860px)').matches); }
  function mobileSidebarOpen() { return document.documentElement.getAttribute('data-mobile-sidebar') === 'open'; }
  function setMobileSidebar(open) {
    if (!open) setBankMenuOpen(false);
    document.documentElement.setAttribute('data-mobile-sidebar', open ? 'open' : 'closed');
    const btn = document.querySelector('#mobile-bar [data-act="toggle-mobile-sidebar"]');
    if (btn) btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  function bankMenuOpen() { const m = $('#bank-menu'); return !!(m && m.classList.contains('open')); }
  function setBankMenuOpen(open) {
    const m = $('#bank-menu'); if (!m) return;
    m.classList.toggle('open', open);
    const btn = m.querySelector('.bank-menu-btn');
    if (btn) btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  function bankMenuHTML(bank) {
    let html = '<div class="bank-menu" id="bank-menu">'
      + '<button class="bank-menu-btn" data-act="toggle-bank-menu" aria-haspopup="listbox" aria-expanded="false">'
      + '<span class="bm-name">' + esc(bank ? bank.name : '暂无题库') + '</span>'
      + '<svg class="bm-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>'
      + '</button><div class="bank-menu-list" role="listbox" aria-label="当前课程">';
    if (!S.banks.length) html += '<div class="bank-menu-empty">暂无题库</div>';
    S.banks.forEach(function (b, i) {
      const active = b.id === S.bankId;
      html += '<button class="bank-menu-item' + (active ? ' active' : '') + '" role="option" aria-selected="' + (active ? 'true' : 'false') + '" style="--i:' + i + '" data-act="pick-bank" data-id="' + esc(b.id) + '">'
        + '<span class="bmi-main"><b class="bmi-name">' + esc(b.name) + '</b><span class="bmi-meta">' + b.questions.length + ' 题</span></span>'
        + (active ? '<svg class="bmi-check" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7"/></svg>' : '')
        + '</button>';
    });
    return html + '</div></div>';
  }

  function themeRow() {
    const cur = S.settings.theme === 'system' ? 'system' : (S.settings.theme === 'dark' ? 'dark' : 'light');
    const btn = function (v, label) {
      const on = cur === v;
      return '<button class="theme-opt' + (on ? ' on' : '') + '" data-act="set-theme" data-theme="' + v + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + label + '</button>';
    };
    return '<div class="set-row theme-row"><svg class="set-ico" viewBox="0 0 24 24">' + SETTING_ICONS.dark + '</svg>'
      + '<span class="set-label">深色模式</span>'
      + '<div class="theme-slider" role="group" aria-label="深色模式" data-active="' + cur + '">'
      + '<span class="theme-thumb" aria-hidden="true"></span>'
      + btn('light', '关闭') + btn('dark', '开启') + btn('system', '跟随系统')
      + '</div></div>';
  }

  let sidebarSig = null;
  function sidebarSignature() {
    const st = S.settings;
    return JSON.stringify([S.view, S.bankId, S.quiz ? S.quiz.id : '', S.banks.map(function (b) { return b.id + '~' + b.name + '~' + b.questions.length; }),
      st.theme, st.fx, st.sound, st.bgm, st.sfxVol, st.bgmVol, st.sidebarHidden, isMobileLayout()]);
  }
  function refreshSidebarBadges() {
    const bank = currentBank();
    const pending = bank ? wrongList(bank, false).length : 0;
    const qn = document.getElementById('nav-quiz-count');
    if (qn && S.quiz) qn.textContent = answeredCount() + '/' + S.quiz.items.length;
    const wn = document.getElementById('nav-wrong-count');
    if (wn) { wn.textContent = pending; wn.hidden = !pending; }
  }

  function renderSidebar(force) {
    const sb = $('#sidebar'); if (!sb) return;
    const sig = sidebarSignature();
    if (!force && sig === sidebarSig) { refreshSidebarBadges(); return; }
    sidebarSig = sig;
    const prevScroll = sb.scrollTop;
    const bank = currentBank();
    const pending = bank ? wrongList(bank, false).length : 0;
    const navDefs = [
      ['home', '总览'],
      S.quiz
        ? ['quiz', '开始练习', '<span class="nav-count nav-progress" id="nav-quiz-count">' + answeredCount() + '/' + S.quiz.items.length + '</span>']
        : ['start', '开始练习', ''],
      ['wrongbook', '错题本', '<span class="nav-count" id="nav-wrong-count"' + (pending ? '' : ' hidden') + '>' + pending + '</span>'],
      ['bank', '题库与标注', ''],
      ['analysis', '学习分析', ''],
      ['data', '记录与导出', ''],
      ['about', '关于', '']
    ];
    let html = '<div class="brand"><div class="brand-mark">研</div><div class="brand-info"><div class="brand-name">研题</div><div class="brand-sub">学习通题库 · 刷题与复习</div></div>'
      + '<button class="side-hide-btn" data-act="toggle-sidebar" title="' + (isMobileLayout() ? '收起侧边栏' : '隐藏侧边栏') + '" aria-label="' + (isMobileLayout() ? '收起侧边栏' : '隐藏侧边栏') + '"><svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg></button></div>';
    html += '<div class="bank-pick"><label>当前课程</label>' + bankMenuHTML(bank) + '</div>';
    html += '<nav class="nav" aria-label="主导航">';
    navDefs.forEach(function (d) {
      const active = S.view === d[0] || (S.view === 'result' && d[0] === 'home');
      html += '<button class="nav-item ' + (active ? 'active' : '') + '" data-act="nav" data-view="' + d[0] + '"' + (active ? ' aria-current="page"' : '') + '>'
        + '<svg viewBox="0 0 24 24" aria-hidden="true">' + ICONS[d[0]] + '</svg><span>' + d[1] + '</span>' + (d[2] || '') + '</button>';
    });
    html += '</nav>';
    html += '<div class="side-foot settings">'
      + setRow('fx', '动效', S.settings.fx !== false, 'toggle-fx')
      + setRow('sound', '音效', S.settings.sound !== false, 'toggle-sound')
      + setRow('bgm', 'BGM', !!S.settings.bgm, 'toggle-bgm')
      + volRow('sfx', '音效音量', Math.round((S.settings.sfxVol === undefined ? 1 : S.settings.sfxVol) * 100))
      + volRow('bgm', 'BGM 音量', Math.round((S.settings.bgmVol === undefined ? 0.6 : S.settings.bgmVol) * 100))
      + themeRow()
      + '<div class="ver">v' + APP_VERSION + ' · 离线可用</div>'
      + '</div>';
    sb.innerHTML = html;
    sb.scrollTop = prevScroll;
  }

  // ---------------------------------------------------------------------------
  // 视图：空状态
  // ---------------------------------------------------------------------------
  function viewEmpty() {
    return '<div class="main-inner"><div class="empty">'
      + '<h2>还没有题库</h2>'
      + '<p>导入学习通导出的 <code>.qbank.json</code> 文件即可开始刷题。</p>'
      + '<p class="hint-text">数据只保存在本机浏览器。</p>'
      + '<div class="row" style="justify-content:center;margin-top:16px">'
      + '<button class="btn primary" data-act="trigger-import">导入题库文件</button>'
      + '<button class="btn" data-act="nav" data-view="data">查看导入说明</button>'
      + '</div></div></div>';
  }

  // ---------------------------------------------------------------------------
  // 视图：开始练习（选择模式直接开始，下方为通用题目设置）
  // ---------------------------------------------------------------------------
  function viewStart() {
    const bank = currentBank();
    if (!bank) return viewEmpty();
    const st = bankStats(bank);
    const kind = S.settings.randomKind === 'seq' ? 'seq' : 'random';
    const count = ['10', '20', '30', '50', '100', 'all'].indexOf(S.settings.randomCount) >= 0 ? S.settings.randomCount : '20';
    const diffF = normDiffList(S.settings.diffFilter);
    const typeF = normTypeList(S.settings.typeFilter);
    const examMix = !!S.settings.examMix && !typeF.length;
    const diffCounts = { '难': 0, '中': 0, '易': 0 };
    bank.questions.forEach(function (q) { if (diffCounts[q.difficulty] !== undefined) diffCounts[q.difficulty]++; });
    const typeCounts = typeCountsOf(bank.questions);
    const availN = bank.questions.filter(function (q) {
      return !isDone(q.qid) && matchDiffFilter(q, diffF) && matchTypeFilter(q, typeF);
    }).length;
    const mixDisabled = kind === 'seq' || !!typeF.length;
    const pill = function (key, val, label, on, disabled) {
      return '<button class="seg-pill' + (on ? ' on' : '') + '" data-act="set-opt" data-key="' + key + '" data-val="' + val + '" aria-pressed="' + (on ? 'true' : 'false') + '" ' + (disabled ? 'disabled' : '') + '>' + label + '</button>';
    };
    let html = '<div class="main-inner">';
    html += '<div class="page-head"><div><h1>开始练习</h1><p class="sub">' + esc(bank.name) + ' · 可用 ' + availN + ' 题' + (typeF.length ? '（题型「' + typeF.map(function (t) { return TYPE_LABEL[t]; }).join('、') + '」）' : '') + (diffF.length ? '（难度「' + diffF.join('、') + '」）' : '') + (st.attempted ? ' · 已做 ' + st.attempted + ' 题' : '') + '</p></div></div>';
    html += '<div class="start-modes">'
      + '<button class="mode-tile practice" data-act="start-mode" data-mode="practice">'
      + '<span class="mode-ico"><svg viewBox="0 0 24 24"><path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z"/><path d="M5 17a3 3 0 0 1 3-3h11"/><path d="M9.5 8.5l4.5 2.5-4.5 2.5z"/></svg></span>'
      + '<h2>练习模式</h2>'
      + '<p>每题提交后立即判分并显示解析</p>'
      + '<span class="mode-cta">开始练习 <svg viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></svg></span>'
      + '</button>'
      + '<button class="mode-tile exam" data-act="start-mode" data-mode="exam">'
      + '<span class="mode-ico"><svg viewBox="0 0 24 24"><rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V2.8h6V4M9 10h6M9 14h6M9 18h4"/></svg></span>'
      + '<h2>模拟模式</h2>'
      + '<p>交卷后统一判分，未作答按错误计入</p>'
      + '<span class="mode-cta">开始模拟 <svg viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></svg></span>'
      + '</button>'
      + '</div>';
    html += '<div class="card start-settings" id="start-settings"><h3 class="card-title">题目设置</h3>'
      + '<div class="qs-row"><span class="qs-label">抽题方式</span><div class="seg-pills" role="group" aria-label="抽题方式">'
      + pill('randomKind', 'random', '随机抽题', kind !== 'seq', false)
      + pill('randomKind', 'seq', '顺序练习', kind === 'seq', false)
      + '</div></div>'
      + '<div class="qs-row' + (kind === 'seq' ? ' is-disabled' : '') + '" id="qs-count-row"><span class="qs-label">题量</span><div class="seg-pills" id="qs-count" role="group" aria-label="题量">'
      + [['10', '10 题'], ['20', '20 题'], ['30', '30 题'], ['50', '50 题'], ['100', '100 题'], ['all', '全部']].map(function (v) {
        return pill('randomCount', v[0], v[1], v[0] === count, kind === 'seq' || (examMix && v[0] === 'all'));
      }).join('')
      + '</div></div>'
      + '<div class="qs-row" id="qs-diff-row"><span class="qs-label">只刷难度</span><div class="seg-pills" id="qs-diff" role="group" aria-label="只刷难度（可多选）" title="可多选">'
      + pill('diffFilter', '', '全部难度', !diffF.length, false)
      + ['难', '中', '易'].map(function (d) {
        return pill('diffFilter', d, d + '（' + diffCounts[d] + '）', diffF.indexOf(d) >= 0, !diffCounts[d]);
      }).join('')
      + '</div></div>'
      + '<div class="qs-row" id="qs-type-row"><span class="qs-label">只刷题型</span><div class="seg-pills" id="qs-type" role="group" aria-label="只刷题型（可多选）" title="可多选">'
      + pill('typeFilter', '', '全部题型', !typeF.length, false)
      + TYPE_ORDER.map(function (tp) {
        return pill('typeFilter', tp, TYPE_LABEL[tp] + '（' + typeCounts[tp] + '）', typeF.indexOf(tp) >= 0, !typeCounts[tp]);
      }).join('')
      + '</div></div>'
      + '<div class="qs-toggles">'
      + '<div class="set-row qs-toggle' + (mixDisabled ? ' is-disabled' : '') + '"><svg class="set-ico" viewBox="0 0 24 24">' + SETTING_ICONS.exam + '</svg>'
      + '<span class="set-label">考试题型 <span class="set-sub">' + (typeF.length ? '已选具体题型时不可用' : '按 6 : 2 : 2 比例') + '</span></span>'
      + '<button class="switch' + (examMix && !mixDisabled ? ' on' : '') + '" data-act="toggle-exam-mix" role="switch" aria-checked="' + (examMix && !mixDisabled ? 'true' : 'false') + '" aria-label="考试题型" ' + (mixDisabled ? 'disabled' : '') + '></button></div>'
      + setRow('skip', '只做未做题', !!S.settings.skipDone, 'toggle-skipdone')
      + setRow('shuffle', '选项乱序', !!S.settings.shuffleOptions, 'toggle-shuffle')
      + '</div>'
      + '</div>';
    html += '</div>';
    return html;
  }

  function syncStartSettingsDom() {
    const box = document.getElementById('start-settings'); if (!box) return;
    const kind = S.settings.randomKind === 'seq' ? 'seq' : 'random';
    const typeF = normTypeList(S.settings.typeFilter);
    const diffF = normDiffList(S.settings.diffFilter);
    const examMix = !!S.settings.examMix && !typeF.length;
    const count = ['10', '20', '30', '50', '100', 'all'].indexOf(S.settings.randomCount) >= 0 ? S.settings.randomCount : '20';
    box.querySelectorAll('[data-act="set-opt"][data-key="randomKind"]').forEach(function (b) {
      const on = b.dataset.val === kind;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    box.querySelectorAll('[data-act="set-opt"][data-key="randomCount"]').forEach(function (b) {
      const on = b.dataset.val === count;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.disabled = kind === 'seq' || (examMix && b.dataset.val === 'all');
      if (b.disabled) b.classList.remove('on');
    });
    box.querySelectorAll('[data-act="set-opt"][data-key="diffFilter"]').forEach(function (b) {
      const v = b.dataset.val;
      const on = v === '' ? !diffF.length : diffF.indexOf(v) >= 0;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    box.querySelectorAll('[data-act="set-opt"][data-key="typeFilter"]').forEach(function (b) {
      const v = b.dataset.val;
      const on = v === '' ? !typeF.length : typeF.indexOf(v) >= 0;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    const countRow = document.getElementById('qs-count-row');
    if (countRow) countRow.classList.toggle('is-disabled', kind === 'seq');
    const exBtn = box.querySelector('[data-act="toggle-exam-mix"]');
    if (exBtn) {
      const mixOff = kind === 'seq' || !!typeF.length;
      exBtn.classList.toggle('on', examMix);
      exBtn.setAttribute('aria-checked', examMix ? 'true' : 'false');
      exBtn.disabled = mixOff;
      const row = exBtn.closest('.qs-toggle');
      if (row) row.classList.toggle('is-disabled', mixOff);
    }
  }

  // ---------------------------------------------------------------------------
  // 视图：总览
  // ---------------------------------------------------------------------------
  function viewHome() {
    const bank = currentBank();
    if (!bank) return viewEmpty();
    const st = bankStats(bank);
    const recs = recommendations(bank, st);
    const recent = S.sessions.filter(function (s) { return s.bankId === bank.id; }).slice(0, 4);
    const resume = S.quiz ? '<div class="card" style="margin-bottom:16px;border-color:var(--accent)"><div class="row between">'
      + '<div><b>有未完成的练习：' + esc(S.quiz.title) + '</b><div class="hint-text">已完成 ' + answeredCount() + ' / ' + S.quiz.items.length + ' 题</div></div>'
      + '<button class="btn primary" data-act="nav" data-view="quiz">继续答题</button></div></div>' : '';

    const pctOf = function (n) { return st.totalAll ? Math.round(n / st.totalAll * 1000) / 10 : 0; };
    let html = '<div class="main-inner home-inner">' + resume;
    html += '<div class="page-head"><div><h1>' + esc(bank.name) + '</h1>'
      + '<p class="sub">共 ' + st.totalAll + ' 题' + (st.doneCount ? ' · 已掌握 ' + st.doneCount + ' 题' : '') + (bank.source ? ' · ' + esc(bank.source) : '') + '</p></div>'
      + '<div class="head-actions"><button class="btn primary" data-act="nav" data-view="start">开始学习</button></div></div>';

    html += '<div class="stat-row">'
      + '<div class="stat"><div class="k">已做 / 可用</div><div class="v">' + st.attempted + '<small>/ ' + st.eligible + '</small></div><div class="d">覆盖 ' + pct(st.eligible ? Math.min(1, st.attempted / st.eligible) : 0) + '</div></div>'
      + '<div class="stat accent"><div class="k">正确率</div><div class="v">' + (st.accuracy === null ? '—' : pct(st.accuracy)) + '</div><div class="d">作答 ' + st.attempts + ' 次 · 对 ' + st.correct + ' 次</div></div>'
      + '<div class="stat bad"><div class="k">待订正</div><div class="v">' + st.pendingWrong + '</div><div class="d">最近一次答错</div></div>'
      + '<div class="stat ok"><div class="k">已掌握</div><div class="v">' + st.mastered + '</div><div class="d">手动标记或连对 2 次</div></div>'
      + '<div class="stat"><div class="k">未做</div><div class="v">' + st.unseen + '</div><div class="d">尚未作答</div></div>'
      + '</div>';

    html += forecastCardHTML(bank, { id: 'home-forecast', compact: true });

    html += '<div class="section grid-2">';
    // 掌握进度
    html += '<div class="card"><h3 class="card-title">掌握进度</h3><div class="seg-bar">';
    if (st.totalAll > 0) {
      const segs = [['seg-mastered', st.mastered], ['seg-consolidate', st.consolidate], ['seg-wrong', st.pendingWrong], ['seg-unseen', st.unseen]];
      segs.forEach(function (sg) { if (sg[1] > 0) html += '<span class="' + sg[0] + '" style="width:' + pctOf(sg[1]) + '%"></span>'; });
    }
    html += '</div><div class="legend">'
      + '<span><i style="background:var(--ok)"></i>已掌握 ' + st.mastered + '</span>'
      + '<span><i style="background:var(--accent)"></i>待巩固 ' + st.consolidate + '</span>'
      + '<span><i style="background:var(--bad)"></i>待订正 ' + st.pendingWrong + '</span>'
      + '<span><i style="background:var(--line)"></i>未做 ' + st.unseen + '</span>'
      + '</div>'
      + '<p class="hint-text" style="margin:12px 0 0">连对 2 次自动记为已掌握；也可手动标记。</p></div>';
    // 快速开始
    const unseenCount = st.unseen;
    const wrongRedoN = wrongRedoList(bank, false).length;
    html += '<div class="card quick-card"><h3 class="card-title">快速开始</h3><div class="quick-grid">'
      + '<button class="quick-btn" data-act="act" data-action="wrong"><b>错题重做 <span class="n">' + wrongRedoN + '</span></b><span>最近答错的题</span></button>'
      + '<button class="quick-btn" data-act="act" data-action="unseen"><b>未做题 <span class="n">' + unseenCount + '</span></b><span>从未做过</span></button>'
      + '<button class="quick-btn" data-act="act" data-action="star"><b>重点题</b><span>已标记重点</span></button>'
      + '<button class="quick-btn" data-act="nav" data-view="bank"><b>题库 · 背题模式</b><span>看题、标记、写笔记</span></button>'
      + '</div></div>';
    html += '</div>';

    // 复习建议
    html += '<div class="section card"><h3 class="card-title">复习建议 <span class="hint">根据你的做题记录自动生成</span></h3><div class="rec-list">';
    recs.forEach(function (r) {
      let btn = '';
      if (r.btn) {
        if (r.btn.act === 'act') btn = '<button class="btn sm" data-act="act" data-action="' + esc(r.btn.action) + '" data-arg="' + esc(r.btn.arg || '') + '">' + esc(r.btn.label) + '</button>';
        else btn = '<button class="btn sm" data-act="' + esc(r.btn.act) + '">' + esc(r.btn.label) + '</button>';
      }
      html += '<div class="rec ' + r.level + '"><div class="rec-body"><div class="rec-title">' + esc(r.title) + '</div><div class="rec-text">' + esc(r.text) + '</div></div>' + btn + '</div>';
    });
    html += '</div></div>';

    // 最近成绩
    html += '<div class="section card"><h3 class="card-title">最近成绩</h3>';
    if (!recent.length) html += '<p class="hint-text" style="margin:0">还没有完成过练习。</p>';
    else {
      recent.forEach(function (s) {
        html += '<div class="session-row"><div style="flex:1;min-width:0"><div class="s-title">' + esc(s.title) + '</div><div class="s-meta">' + fmtDateTime(s.finishedAt) + ' · 用时 ' + fmtDuration(s.durationMs) + ' · ' + (s.isMock ? '得分 ' + fmtScore(s.earned) + '/' + s.total : '正确率 ' + pct(s.accuracy)) + ((s.partial || 0) ? ' · 半对 ' + s.partial : '') + ' · 共 ' + s.total + ' 题</div></div>'
          + '<span class="score-chip ' + (s.accuracy >= 0.8 ? 'good' : (s.accuracy >= 0.6 ? 'mid' : 'poor')) + '">' + (s.isMock ? fmtScore(s.earned) + '分' : pct(s.accuracy)) + '</span>'
          + '<button class="btn sm" data-act="view-session" data-id="' + esc(s.id) + '">查看解析</button>'
          + '<button class="btn sm ghost-btn session-del" data-act="del-session" data-id="' + esc(s.id) + '" title="删除这条记录" aria-label="删除这条记录">删除</button></div>';
      });
    }
    html += '</div></div>';
    return html;
  }

  // ---------------------------------------------------------------------------
  // 视图：答题
  // ---------------------------------------------------------------------------
  function viewQuiz() {
    const quiz = S.quiz;
    if (!quiz) {
      return '<div class="main-inner"><div class="empty"><h2>没有进行中的练习</h2><p>到总览页开始练习吧。</p><div class="row" style="justify-content:center;margin-top:12px"><button class="btn primary" data-act="nav" data-view="home">返回总览</button></div></div></div>';
    }
    const n = quiz.items.length;
    const paused = !!quiz.manualPaused;
    const examNav = quiz.exam
      ? '<button class="btn sm" data-act="prev-q" ' + (quiz.index === 0 ? 'disabled' : '') + '>上一题</button>'
        + '<button class="btn sm" data-act="next-q-exam" ' + (quiz.index === n - 1 ? 'disabled' : '') + '>下一题</button>'
      : '';
    // 悬浮按钮（仅做题页显示；手机端隐藏）：右上角全屏、右下角快捷键设置
    const floatBtns = '<button class="float-icon-btn float-fs" id="fs-btn" data-act="toggle-fullscreen" title="全屏" aria-label="全屏">'
      + '<svg class="ico-expand" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>'
      + '<svg class="ico-compress" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/></svg></button>'
      + '<button class="float-icon-btn float-shortcuts" data-act="open-shortcuts" title="快捷键设置（?）" aria-label="快捷键设置">'
      + '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="6" width="19" height="12" rx="2.6"/><path d="M6 10h.01M9.3 10h.01M12.6 10h.01M15.9 10h.01M19 10h-.01M8 14h8"/></svg></button>';
    const pauseBtn = '<button class="btn quiz-util" data-act="toggle-pause">'
      + '<svg viewBox="0 0 24 24" aria-hidden="true">' + (paused ? '<path d="M8 5l11 7-11 7z"/>' : '<path d="M8 5v14M16 5v14"/>') + '</svg><span>' + (paused ? '继续' : '暂停') + '</span></button>';
    const finishBtn = quiz.exam
      ? '<button class="btn quiz-util" data-act="finish-exam"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z"/><path d="M9 9h6M9 13h6"/></svg><span>交卷</span></button>'
      : '<button class="btn quiz-util" data-act="finish-practice"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7"/></svg><span>结束</span></button>';
    const sheetPanel = (S.showSheet && !paused) ? '<div class="sheet-panel" id="answer-sheet">' + sheetHTML() + '</div>' : '';
    return '<div class="main-inner"><div class="quiz-wrap">'
      + '<div class="quiz-top"><span class="q-title">' + esc(quiz.title) + '</span>'
      + '<span class="q-pos" id="quiz-pos">' + (quiz.index + 1) + ' / ' + n + '</span>'
      + '<span class="quiz-clock' + (quizClockLow(quiz) ? ' is-low' : '') + '" id="quiz-clock" title="' + (quizTimeLimitMs(quiz) ? '剩余时间（限时 30 分钟）' : '已用时间') + '">' + quizClockText(quiz) + '</span>'
      + '<span class="spacer"></span>'
      + '<div class="quiz-ctrls">' + examNav + pauseBtn + finishBtn + '</div></div>'
      + '<div class="qcard' + (paused ? ' is-paused' : '') + '" id="qcard">' + (paused ? pausedCardHTML() : quizCardHTML()) + '</div>'
      + (paused ? '' : '<div class="row" style="margin-top:14px">'
        + '<button class="btn sheet-btn" id="sheet-toggle" data-act="toggle-sheet">答题卡 · ' + answeredCount() + ' / ' + n + '</button>'
        + '</div>' + sheetPanel)
      + '</div></div>' + floatBtns;
  }

  // ---------------------------------------------------------------------------
  // 视图：结果
  // ---------------------------------------------------------------------------
  function viewResult() {
    const r = S.result;
    if (!r) {
      return '<div class="main-inner"><div class="empty"><h2>还没有可查看的成绩</h2><div class="row" style="justify-content:center;margin-top:12px"><button class="btn primary" data-act="nav" data-view="home">返回总览</button></div></div></div>';
    }
    const detail = Array.isArray(r.detail) ? r.detail : [];
    const acc = clamp01(r.accuracy);
    const partialN = r.partial || 0;
    const rightN = detail.filter(function (d) { return d.correct === true; }).length;
    const wrongN = detail.filter(function (d) { return !isBlankDetail(d) && d.correct === false && !d.partial; }).length;
    const blankN = detail.filter(isBlankDetail).length;
    const wrongOnly = detail.length ? wrongN : (r.wrong || 0);
    const redoN = wrongOnly + partialN + blankN;
    const isMock = !!r.isMock;
    const earned = typeof r.earned === 'number' ? r.earned : r.correct;
    const rBank = S.banks.find(function (b) { return b.id === r.bankId; }) || currentBank();
    const allowPartial = bankAllowsPartial(rBank);
    const praise = resultPraise(r);
    const parts = [{ label: '答对', value: r.correct, color: 'var(--ok)' }];
    if (partialN) parts.push({ label: '半对', value: partialN, color: 'var(--amber)' });
    parts.push({ label: '答错', value: wrongOnly, color: 'var(--bad)' }, { label: '未作答', value: blankN, color: 'var(--line)' });
    let html = '<div class="main-inner">';
    html += '<div class="page-head"><div><h1>' + esc(r.title) + ' · 结果</h1><p class="sub">' + fmtDateTime(r.finishedAt) + ' · 用时 ' + fmtDuration(r.durationMs) + ' · 共 ' + r.total + ' 题 · 已作答 ' + r.answered + ' 题</p></div>'
      + '<div class="head-actions">'
      + (redoN > 0 ? '<button class="btn primary" data-act="result-redo-wrong">重做错题（' + redoN + '）</button>' : '')
      + '<button class="btn" data-act="restart-quiz">再来一组</button>'
      + '<button class="btn" data-act="export-session-json">导出记录 JSON</button>'
      + '<button class="btn" data-act="export-session-csv">导出记录 CSV</button>'
      + '<button class="btn ghost-btn" data-act="nav" data-view="home">返回总览</button>'
      + '</div></div>';
    html += '<div class="praise-banner ' + praise.tone + '"><div class="praise-ico" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 3l1.7 4.6 4.6 1.7-4.6 1.7L12 15.6l-1.7-4.6L5.7 9.3l4.6-1.7z"/><path d="M18.5 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"/></svg></div><div class="praise-body"><b>' + esc(praise.title) + '</b><span>' + esc(praise.text) + '</span></div></div>';
    html += '<div class="card result-hero">' + confettiHTML(acc) + '<div>' + donutSVG(parts, 132, 16) + '</div>'
      + '<div class="result-nums">'
      + (isMock
        ? '<div class="rn"><div class="k">得分</div><div class="v">' + fmtScore(earned) + '<small style="font-size:12px;color:var(--muted);font-weight:500"> / ' + r.total + ' 分</small></div></div>'
        : '<div class="rn"><div class="k">正确率</div><div class="v">' + pct(acc) + '</div></div>')
      + '<div class="rn ok"><div class="k">答对</div><div class="v">' + r.correct + '</div></div>'
      + (partialN ? '<div class="rn"><div class="k">半对（少选）</div><div class="v" style="color:var(--amber)">' + partialN + '</div></div>' : '')
      + '<div class="rn bad"><div class="k">答错</div><div class="v">' + wrongOnly + '</div></div>'
      + (blankN ? '<div class="rn"><div class="k">未作答</div><div class="v">' + blankN + '</div></div>' : '')
      + '<div class="rn"><div class="k">用时</div><div class="v">' + fmtDuration(r.durationMs) + '</div></div>'
      + '</div>'
      + '<div class="hint-text" style="width:100%">' + (isMock ? '每题 1 分，' : '') + (allowPartial ? '多选少选得 0.5 分，错选不得分。' : (isMock ? '多选只有全对得分，错选、漏选均为 0 分。' : '')) + (allowPartial ? '答错 / 半对的题已进入错题本。' : '答错的题已进入错题本。') + (blankN > 0 ? (r.exam ? '未作答 ' + blankN + ' 题，按错误计入，也进入错题本。' : '未作答 ' + blankN + ' 题，不计入对错。') : '') + '</div>'
      + '</div>';
    // 逐题回顾：按结果筛选 + 分批展示，避免几百题一次塞进页面
    const filter = S.resultFilter || 'wrong';
    const tabs = [
      ['wrong', '错题', wrongOnly + partialN],
      ['all', '全部', detail.length],
      ['right', '答对', rightN],
      ['blank', '未作答', blankN]
    ];
    const idxMap = [];
    detail.forEach(function (d, i) {
      if (filter === 'all') idxMap.push(i);
      else if (filter === 'wrong' && d.correct === false && !isBlankDetail(d)) idxMap.push(i);
      else if (filter === 'right' && d.correct === true) idxMap.push(i);
      else if (filter === 'blank' && isBlankDetail(d)) idxMap.push(i);
    });
    const shown = Math.min(idxMap.length, S.resultShown || 12);
    html += '<div class="section"><div class="row between" style="margin-bottom:10px;align-items:center">'
      + '<h3 class="card-title" style="margin:0">逐题回顾</h3>'
      + '<div class="row" style="gap:6px">' + tabs.map(function (t) {
        return '<button class="btn sm ' + (filter === t[0] ? 'active-chip' : '') + '" data-act="result-filter" data-filter="' + t[0] + '">' + t[1] + ' ' + t[2] + '</button>';
      }).join('') + '</div></div>';
    if (!idxMap.length) {
      html += '<div class="empty" style="padding:30px 16px"><p>' + (filter === 'wrong' ? '这一组没有错题，很棒。' : (filter === 'right' ? '这一组没有答对的题。' : (filter === 'blank' ? '没有未作答的题。' : '没有可回顾的题目。'))) + '</p></div>';
    } else {
      idxMap.slice(0, shown).forEach(function (i) {
        const d = detail[i];
        const entry = S.qmap.get(d.qid);
        html += reviewCardHTML(entry ? entry.q : null, d, i);
      });
      if (idxMap.length > shown) {
        html += '<div class="load-more"><button class="btn" data-act="result-more">再显示 ' + Math.min(12, idxMap.length - shown) + ' 题（已显示 ' + shown + ' / ' + idxMap.length + '）</button></div>';
      }
    }
    html += '</div></div>';
    return html;
  }

  function confettiHTML(acc) {
    if (acc < 0.8) return '';
    const colors = ['var(--ok)', 'var(--accent)', 'var(--amber)', 'var(--info)', 'var(--bad)'];
    let pieces = '';
    for (let i = 0; i < 22; i++) {
      const x = (i * 37 + 11) % 100;
      const dx = ((i % 2 ? 1 : -1) * (10 + (i * 13) % 34)) + 'px';
      const rot = ((i % 2 ? 1 : -1) * (160 + (i * 47) % 260)) + 'deg';
      const d = (0.9 + (i % 5) * 0.14).toFixed(2) + 's';
      const delay = ((i % 7) * 0.045).toFixed(2) + 's';
      pieces += '<i style="--x:' + x + '%;--dx:' + dx + ';--rot:' + rot + ';--d:' + d + ';--delay:' + delay + ';--c:' + colors[i % colors.length] + '"></i>';
    }
    return '<div class="confetti" aria-hidden="true">' + pieces + '</div>';
  }

  function donutSVG(parts, size, stroke) {
    size = size || 140; stroke = stroke || 18;
    const total = parts.reduce(function (a, b) { return a + b.value; }, 0) || 1;
    const r = (size - stroke) / 2;
    const c = 2 * Math.PI * r;
    let off = 0, segs = '';
    const cx = size / 2;
    if (parts.every(function (p) { return p.value === 0; })) {
      segs += '<circle cx="' + cx + '" cy="' + cx + '" r="' + r + '" style="stroke:var(--line-2)" fill="none" stroke-width="' + stroke + '"/>';
    } else {
      parts.forEach(function (p) {
        if (p.value <= 0) return;
        const len = p.value / total * c;
        segs += '<circle cx="' + cx + '" cy="' + cx + '" r="' + r + '" style="stroke:' + p.color + '" fill="none" stroke-width="' + stroke + '" stroke-dasharray="' + len + ' ' + (c - len) + '" stroke-dashoffset="' + (-off) + '" transform="rotate(-90 ' + cx + ' ' + cx + ')"/>';
        off += len;
      });
    }
    return '<svg viewBox="0 0 ' + size + ' ' + size + '" width="' + size + '" height="' + size + '" style="flex:none">' + segs + '</svg>';
  }

  // ---------------------------------------------------------------------------
  // 视图：错题本
  // ---------------------------------------------------------------------------
  // 错题本里的选项展示：默认只列选项、不标答案；展开「看答案」后才高亮正确项
  function wrongOptionsHTML(q, reveal) {
    if ((q.type !== 'single' && q.type !== 'multiple') || !Array.isArray(q.options) || !q.options.length) return '';
    return '<div class="review-opts wrong-opts">' + q.options.map(function (opt, i) {
      const L = letterOf(i);
      const isAns = q.type === 'single' ? q.answer === L : String(q.answer).indexOf(L) >= 0;
      const cls = 'review-opt' + (reveal && isAns ? ' right' : '');
      return '<div class="' + cls + '"><span class="k">' + L + '</span><span>' + esc(opt) + (reveal && isAns ? ' ✓' : '') + '</span></div>';
    }).join('') + '</div>';
  }

  function viewWrongBook() {
    const bank = currentBank();
    if (!bank) return viewEmpty();
    const pending = wrongList(bank, false);
    const fixed = wrongList(bank, true).filter(function (q) { return pending.indexOf(q) < 0; });
    const totalWrong = pending.length + fixed.length;
    const allWrong = pending.concat(fixed);
    const tf = normTypeList(S.settings.wrongTypeFilter);
    const df = normDiffList(S.settings.wrongDiffFilter);
    const matchFilter = function (q) { return matchTypeFilter(q, tf) && matchDiffFilter(q, df); };
    const pendingF = pending.filter(matchFilter);
    const allF = allWrong.filter(matchFilter);
    const typeCounts = typeCountsOf(allWrong);
    const diffCounts = { '难': 0, '中': 0, '易': 0 };
    allWrong.forEach(function (q) { if (diffCounts[q.difficulty] !== undefined) diffCounts[q.difficulty]++; });
    const hasDiff = diffCounts['难'] + diffCounts['中'] + diffCounts['易'] > 0;
    const row = function (q, fixedFlag) {
      const p = S.progress[q.qid];
      const tags = p.errorTags ? Object.keys(p.errorTags).filter(function (k) { return p.errorTags[k] > 0; }) : [];
      const open = S.wrongExpanded.has(q.qid);
      let detail = '';
      if (open) {
        detail = '<div class="bi-detail"><div class="review-line">'
          + '<span>正确答案：<b class="ok">' + esc(formatAnswerText(q, q.answer)) + '</b></span></div>'
          + (q.explanation ? '<div class="fb-block"><div class="fb-label">题库解析</div><div class="ans-text">' + esc(q.explanation) + '</div></div>' : '')
          + knowledgeHTML(q)
          + '</div>';
      }
      return '<div class="bank-item"><div class="bi-head">' + typePill(q.type) + catPill(q.category) + diffPill(q)
        + '<span class="q-no">#' + q.no + '</span>'
        + '<span class="pill bad">错 ' + p.wrong + ' 次</span>'
        + (fixedFlag ? '<span class="pill ok">已订正 · 待巩固</span>' : '')
        + (p.streak >= 1 ? '<span class="pill">连对 ' + p.streak + '</span>' : '')
        + (tags.map(function (t) { return '<span class="pill amber">' + esc(t) + '</span>'; }).join(''))
        + '</div>'
        + '<div class="stem">' + renderStem(q.stem) + '</div>'
        + wrongOptionsHTML(q, open)
        + (open ? '' : '<div class="hint-text">上次作答：' + fmtDateTime(p.lastAt) + '</div>')
        + detail
        + '<div class="bi-foot">'
        + '<button class="btn sm primary" data-act="redo-one" data-id="' + q.qid + '">重做此题</button>'
        + '<button class="btn sm" data-act="toggle-wrong-answer" data-id="' + q.qid + '">' + (open ? '收起答案' : '看答案') + '</button>'
        + '<button class="btn sm" data-act="note-edit" data-id="' + q.qid + '">补充</button>'
        + markButtonsHTML(q.qid, true)
        + '</div></div>';
    };
    const wPill = function (key, val, label, on, disabled) {
      return '<button class="seg-pill' + (on ? ' on' : '') + '" data-act="set-wrong-opt" data-key="' + key + '" data-val="' + val + '" aria-pressed="' + (on ? 'true' : 'false') + '" ' + (disabled ? 'disabled' : '') + '>' + label + '</button>';
    };
    let html = '<div class="main-inner">';
    html += '<div class="page-head"><div><h1>错题本</h1><p class="sub">' + esc(bank.name) + ' · 待订正 ' + pending.length + ' · 待巩固 ' + fixed.length + '</p></div>'
      + '<div class="head-actions"><button class="btn primary" data-act="act" data-action="wrong" ' + (pendingF.length ? '' : 'disabled') + '>重做待订正（' + pendingF.length + '）</button>'
      + '<button class="btn" data-act="redo-all-wrong" ' + (allF.length ? '' : 'disabled') + '>重做全部错题（' + allF.length + '）</button>'
      + '<button class="btn" data-act="ai-wrong" ' + (totalWrong ? '' : 'disabled') + '>AI 生成解析（' + totalWrong + '）</button></div></div>';
    if (!totalWrong) {
      html += '<div class="empty"><h2>错题本是空的</h2><p>做错的题会自动收集到这里。</p></div>';
    } else {
      html += '<div class="card start-settings wrong-settings" id="wrong-settings"><h3 class="card-title">题目设置 <span class="hint">用于错题重做 · 筛选可多选 · 选项默认显示但不标答案</span></h3>'
        + '<div class="qs-row" id="wrong-qs-type-row"><span class="qs-label">只刷题型</span><div class="seg-pills" id="wrong-qs-type" role="group" aria-label="只刷题型（可多选）" title="可多选">'
        + wPill('wrongTypeFilter', '', '全部题型', !tf.length, false)
        + TYPE_ORDER.map(function (tp) {
          return wPill('wrongTypeFilter', tp, TYPE_LABEL[tp] + '（' + typeCounts[tp] + '）', tf.indexOf(tp) >= 0, !typeCounts[tp]);
        }).join('')
        + '</div></div>'
        + (hasDiff ? '<div class="qs-row" id="wrong-qs-diff-row"><span class="qs-label">只刷难度</span><div class="seg-pills" id="wrong-qs-diff" role="group" aria-label="只刷难度（可多选）" title="可多选">'
          + wPill('wrongDiffFilter', '', '全部难度', !df.length, false)
          + ['难', '中', '易'].map(function (d) {
            return wPill('wrongDiffFilter', d, d + '（' + diffCounts[d] + '）', df.indexOf(d) >= 0, !diffCounts[d]);
          }).join('')
          + '</div></div>' : '')
        + '<div class="qs-toggles qs-toggles-2">'
        + setRow('shuffleQ', '题目乱序', !!S.settings.wrongShuffleQuestions, 'toggle-wrong-shuffle-q')
        + setRow('shuffle', '选项乱序', !!S.settings.shuffleOptions, 'toggle-shuffle')
        + '</div>'
        + ((tf.length || df.length) && !allF.length ? '<p class="hint-text" style="margin:10px 0 0">当前筛选条件下没有错题，重做按钮已禁用。</p>' : '')
        + '</div>';
      if (pending.length) {
        html += '<div class="section"><h3 class="card-title">待订正 <span class="hint">最近一次答错</span></h3>';
        pending.forEach(function (q) { html += row(q, false); });
        html += '</div>';
      }
      if (fixed.length) {
        html += '<div class="section"><h3 class="card-title">已订正 · 待巩固 <span class="hint">重做答对过一次</span></h3>';
        fixed.forEach(function (q) { html += row(q, true); });
        html += '</div>';
      }
    }
    html += '</div>';
    return html;
  }

  // ---------------------------------------------------------------------------
  // 视图：学习分析
  // ---------------------------------------------------------------------------
  function viewAnalysis() {
    const bank = currentBank();
    if (!bank) return viewEmpty();
    const st = bankStats(bank);
    const hasDiff = bankHasDiff(bank);
    const diffRows = hasDiff ? diffRowList(st) : [];
    const hardRow = st.byDiff.find(function (d) { return d.diff === '难'; });
    const maxTag = (function () { const t = Object.values(aggregateErrorTags(bank)); return t.length ? Math.max.apply(null, t) : 1; })();
    const parts = [
      { label: '已掌握', value: st.mastered, color: 'var(--ok)' },
      { label: '待巩固', value: st.consolidate, color: 'var(--accent)' },
      { label: '待订正', value: st.pendingWrong, color: 'var(--bad)' },
      { label: '未做', value: st.unseen, color: 'var(--line)' }
    ];

    let html = '<div class="main-inner">';
    html += '<div class="page-head"><div><h1>学习分析</h1><p class="sub">' + esc(bank.name) + ' · 本机做题记录</p></div>'
      + '<div class="head-actions"><button class="btn primary" data-act="act" data-action="wrong" ' + (st.pendingWrong ? '' : 'disabled') + '>重做错题</button><button class="btn" data-act="nav" data-view="start">开始练习</button></div></div>';

    const praise = analysisPraise(st);
    html += '<div class="praise-card"><div class="praise-ico" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 3l1.7 4.6 4.6 1.7-4.6 1.7L12 15.6l-1.7-4.6L5.7 9.3l4.6-1.7z"/><path d="M18.5 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"/></svg></div>'
      + '<div class="praise-body"><div class="praise-title">' + esc(praise.title) + '</div><div class="praise-text">' + esc(praise.text) + '</div></div></div>';

    html += forecastCardHTML(bank, { id: 'exam-forecast' });

    // 总览 + 掌握分布
    html += '<div class="analysis-grid">';
    html += '<div class="card"><h3 class="card-title">掌握分布</h3><div class="donut-wrap">' + donutSVG(parts, 132, 16)
      + '<div class="donut-legend">' + parts.map(function (p) { return '<div class="dl"><i style="background:' + p.color + '"></i>' + p.label + '<span class="n">' + p.value + ' 题</span></div>'; }).join('')
      + '<div class="dl-note">已练 ' + st.attempted + ' 题 · 累计作答 ' + st.attempts + ' 次</div>'
      + '</div></div></div>';

    html += '<div class="card"><h3 class="card-title">整体指标</h3><div class="stat-row analysis-stats' + (hasDiff ? '' : ' cols-3') + '">'
      + '<div class="stat"><div class="k">作答正确率</div><div class="v">' + (st.accuracy === null ? '—' : pct(st.accuracy)) + '</div><div class="d">按作答次数 · ' + st.correct + ' / ' + st.attempts + '</div></div>'
      + '<div class="stat"><div class="k">题目掌握率</div><div class="v">' + pct(st.totalAll ? st.mastered / st.totalAll : 0) + '</div><div class="d">已掌握 ' + st.mastered + ' / ' + st.totalAll + '</div></div>'
      + '<div class="stat"><div class="k">累计用时</div><div class="v" style="font-size:22px">' + fmtDuration(st.timeMs) + '</div><div class="d">平均每题 ' + (st.attempts ? fmtDuration(st.timeMs / st.attempts) : '—') + '</div></div>'
      + (hasDiff ? '<div class="stat' + (hardRow && hardRow.attempts && accOf(hardRow) < 0.6 ? ' bad' : '') + '"><div class="k">难题正确率</div><div class="v">' + (hardRow && hardRow.attempts ? pct(accOf(hardRow)) : '—') + '</div><div class="d">' + (hardRow && hardRow.attempts ? ('对 ' + hardRow.correct + ' / 作答 ' + hardRow.attempts) : ('还没做过 · 共 ' + (hardRow ? hardRow.total : 0) + ' 题')) + '</div></div>' : '')
      + '</div></div></div>';

    // 题型正确率（表格，每行可只练该题型；短板口径与复习建议一致：作答 ≥4 次且正确率 <75%）
    const typeRows = TYPE_ORDER.map(function (tp) { return st.byType.find(function (x) { return x.type === tp; }); }).filter(Boolean);
    const weakType = st.byType.filter(function (t) { return t.attempts >= 4 && accOf(t) < 0.75; })
      .sort(function (a, b) { return accOf(a) - accOf(b) || a.attempts - b.attempts; })[0] || null;
    const typeTried = typeRows.filter(function (t) { return t.attempts > 0; });
    const typeQualified = typeRows.filter(function (t) { return t.attempts >= 4; });
    let typeDiag, typeDiagCls = '', typeDiagBtn = '';
    if (!typeTried.length) {
      typeDiag = '还没有做过题。先做几组练习，这里会指出你的题型短板。';
    } else if (weakType) {
      typeDiagCls = ' is-weak';
      typeDiag = '题型短板：' + TYPE_LABEL[weakType.type] + '，正确率 ' + pct(accOf(weakType)) + '（' + weakType.correct + '/' + weakType.attempts + '），建议优先练' + TYPE_LABEL[weakType.type] + '。';
      typeDiagBtn = '<button class="btn sm" data-act="act" data-action="type" data-arg="' + weakType.type + '">只练' + TYPE_LABEL[weakType.type] + '</button>';
    } else if (!typeQualified.length) {
      typeDiag = '样本还少：每种题型至少做 4 题后，这里会指出你的题型短板。';
    } else {
      const lowestType = typeQualified.slice().sort(function (a, b) { return accOf(a) - accOf(b); })[0];
      typeDiag = '作答满 4 次的题型正确率都在 75% 以上，目前最低的是' + TYPE_LABEL[lowestType.type] + '（' + pct(accOf(lowestType)) + '）。';
    }
    html += '<div class="section card" id="analysis-type"><h3 class="card-title">题型正确率 <span class="hint">点「练习」只做该题型</span></h3>';
    if (!typeRows.length) html += '<p class="hint-text">暂无数据</p>';
    else {
      html += '<div style="overflow-x:auto"><table class="tbl"><thead><tr><th>题型</th><th class="num">题数</th><th class="num">已做</th><th class="num">正确率</th><th class="num">待订正</th><th class="num">已掌握</th><th class="bar-col">正确率</th><th></th></tr></thead><tbody>';
      typeRows.forEach(function (t) {
        const a = accOf(t);
        html += '<tr data-type="' + t.type + '"><td><b>' + TYPE_LABEL[t.type] + '</b></td>'
          + '<td class="num">' + t.total + '</td><td class="num">' + t.attempted + '</td>'
          + '<td class="num">' + (t.attempts ? '<span class="' + accCls(a) + '">' + pct(a) + '</span><br><span class="muted" style="font-size:11.5px">' + t.correct + '/' + t.attempts + '</span>' : '—') + '</td>'
          + '<td class="num">' + (t.wrongCount || '—') + '</td><td class="num">' + t.mastered + '</td>'
          + '<td class="bar-col" style="width:110px"><div class="mini-bar ' + (t.attempts ? gradeCls(a) : '') + '"><span style="width:' + (t.attempts ? Math.round(a * 100) : 0) + '%"></span></div></td>'
          + '<td><button class="btn sm" data-act="act" data-action="type" data-arg="' + t.type + '">练习</button></td></tr>';
      });
      html += '</tbody></table></div>';
      html += '<div class="diff-diag' + typeDiagCls + '"><span>' + esc(typeDiag) + '</span>' + typeDiagBtn + '</div>';
    }
    html += '</div>';

    // 错因分布
    html += '<div class="section card"><h3 class="card-title">错因分布</h3>';
    const tagEntries = Object.entries(aggregateErrorTags(bank)).sort(function (a, b) { return b[1] - a[1]; });
    if (!tagEntries.length) html += '<p class="hint-text" style="margin:0">还没有错因标注，答错时可选一个错因。</p>';
    else tagEntries.forEach(function (e) {
      html += '<div class="hbar-row"><span>' + esc(e[0]) + '</span><div class="hbar-track"><div class="hbar-fill bad" style="width:' + Math.round(e[1] / maxTag * 100) + '%"></div></div><span class="hv">' + e[1] + ' 次</span></div>';
    });
    html += '</div>';

    // 难度掌握（题库没有难度标签时整块不显示）
    if (hasDiff) {
      const weak = weakDiffOf(st);
      const qualified = diffRows.filter(function (d) { return d.diff !== '未标注' && d.attempts >= 3; });
      const tried = diffRows.filter(function (d) { return d.diff !== '未标注' && d.attempts > 0; });
      let diag, diagCls = '', diagBtn = '';
      if (!tried.length) {
        diag = '还没有做过带难度标签的题。先做几题，这里会指出你的难度短板。';
      } else if (weak) {
        const word = DIFF_WORD[weak.diff] || weak.diff;
        diagCls = ' is-weak';
        diag = '难度短板：' + word + '，正确率 ' + pct(accOf(weak)) + '（' + weak.correct + '/' + weak.attempts + '），建议优先练' + word + '。';
        diagBtn = '<button class="btn sm" data-act="act" data-action="diff" data-arg="' + weak.diff + '">只练' + word + '</button>';
      } else if (!qualified.length) {
        diag = '样本还少：每个难度至少做 3 题后，这里会指出你的难度短板。';
      } else {
        const lowest = qualified.slice().sort(function (a, b) { return accOf(a) - accOf(b); })[0];
        diag = '作答满 3 次的难度正确率都在 70% 以上，目前最低的是' + (DIFF_WORD[lowest.diff] || lowest.diff) + '（' + pct(accOf(lowest)) + '）。';
      }
      html += '<div class="section card" id="analysis-diff"><h3 class="card-title">难度掌握 <span class="hint">难 → 中 → 易 · 点「练习」只做该难度</span></h3>';
      html += '<div style="overflow-x:auto"><table class="tbl"><thead><tr><th>难度</th><th class="num">题数</th><th class="num">已做</th><th class="num">正确率</th><th class="num">待订正</th><th class="num">已掌握</th><th class="bar-col">正确率</th><th></th></tr></thead><tbody>';
      diffRows.forEach(function (d) {
        const a = accOf(d);
        const unlabeled = d.diff === '未标注';
        html += '<tr data-diff="' + esc(d.diff) + '"><td>' + (unlabeled ? '<span class="muted">未标注</span>' : diffPill({ difficulty: d.diff })) + '</td>'
          + '<td class="num">' + d.total + '</td><td class="num">' + d.attempted + '</td>'
          + '<td class="num">' + (d.attempts ? '<span class="' + accCls(a) + '">' + pct(a) + '</span><br><span class="muted" style="font-size:11.5px">' + d.correct + '/' + d.attempts + '</span>' : '—') + '</td>'
          + '<td class="num">' + (d.wrongCount || '—') + '</td><td class="num">' + d.mastered + '</td>'
          + '<td class="bar-col" style="width:110px"><div class="mini-bar ' + (d.attempts ? gradeCls(a) : '') + '"><span style="width:' + (d.attempts ? Math.round(a * 100) : 0) + '%"></span></div></td>'
          + '<td>' + (unlabeled ? '' : '<button class="btn sm" data-act="act" data-action="diff" data-arg="' + d.diff + '">练习</button>') + '</td></tr>';
      });
      html += '</tbody></table></div>';
      html += '<div class="diff-diag' + diagCls + '"><span>' + esc(diag) + '</span>' + diagBtn + '</div>';
      html += '</div>';
    }

    // 章节掌握（题库本身没有章节信息时整块不显示）
    if (bankHasCats(bank)) {
      html += '<div class="section card"><h3 class="card-title">章节掌握 <span class="hint">按正确率从低到高</span></h3>';
      const cats = st.byCat.filter(function (c) { return c.name !== '未分类'; }).sort(function (a, b) {
        const aa = a.attempts ? accOf(a) : 2, bb = b.attempts ? accOf(b) : 2;
        return aa - bb || a.name.localeCompare(b.name, 'zh');
      });
      html += '<div style="overflow-x:auto"><table class="tbl"><thead><tr><th>章节</th><th class="num">题数</th><th class="num">已做</th><th class="num">正确率</th><th class="num">待订正</th><th class="num">已掌握</th><th class="bar-col">正确率</th><th></th></tr></thead><tbody>';
      cats.forEach(function (c) {
        const a = accOf(c);
        html += '<tr><td><b>' + esc(c.name) + '</b></td><td class="num">' + c.total + '</td><td class="num">' + c.attempted + '</td>'
          + '<td class="num">' + (c.attempts ? '<span class="' + accCls(a) + '">' + pct(a) + '</span><br><span class="muted" style="font-size:11.5px">' + c.correct + '/' + c.attempts + '</span>' : '—') + '</td>'
          + '<td class="num">' + (c.wrongCount || '—') + '</td><td class="num">' + c.mastered + '</td>'
          + '<td class="bar-col" style="width:110px"><div class="mini-bar ' + (c.attempts ? gradeCls(a) : '') + '"><span style="width:' + (c.attempts ? Math.round(a * 100) : 0) + '%"></span></div></td>'
          + '<td><button class="btn sm" data-act="act" data-action="cat" data-arg="' + esc(c.name) + '">练习</button></td></tr>';
      });
      html += '</tbody></table></div></div>';
    }

    // 高频错题
    const topWrong = eligibleQuestions(bank).map(function (q) { return { q: q, p: S.progress[q.qid] }; })
      .filter(function (x) { return x.p && x.p.wrong > 0 && !isMastered(x.q.qid); })
      .sort(function (a, b) { return b.p.wrong - a.p.wrong || b.p.lastAt - a.p.lastAt; }).slice(0, 8);
    html += '<div class="section card"><h3 class="card-title">高频错题 Top ' + topWrong.length + '</h3>';
    if (!topWrong.length) html += '<p class="hint-text" style="margin:0">暂无错题。</p>';
    topWrong.forEach(function (x) {
      html += '<div class="top-wrong-item"><span class="wrong-count">错 ' + x.p.wrong + ' 次</span>' + diffPill(x.q) + '<div class="tw-stem">' + renderStem(x.q.stem) + '</div>'
        + '<button class="btn sm" data-act="redo-one" data-id="' + x.q.qid + '">重做</button></div>';
    });
    html += '</div>';

    // 成绩走势
    const recent = S.sessions.filter(function (s) { return s.bankId === bank.id; }).slice(0, 12).reverse();
    if (recent.length) {
      html += '<div class="section card"><h3 class="card-title">最近成绩走势 <span class="hint">最近 ' + recent.length + ' 次</span></h3><div style="display:flex;align-items:flex-end;gap:8px;height:96px;padding-top:6px">';
      recent.forEach(function (s) {
        const h = Math.max(6, Math.round(clamp01(s.accuracy) * 78));
        const col = s.accuracy >= 0.8 ? 'var(--ok)' : (s.accuracy >= 0.6 ? 'var(--amber)' : 'var(--bad)');
        html += '<div title="' + esc(s.title + ' ' + pct(s.accuracy) + ' ' + fmtDateTime(s.finishedAt)) + '" style="flex:1;max-width:54px;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;gap:4px;height:100%">'
          + '<span style="font-size:11px;color:var(--muted)">' + pct(s.accuracy) + '</span>'
          + '<div style="width:100%;height:' + h + 'px;background:' + col + ';border-radius:6px 6px 2px 2px;opacity:.85"></div></div>';
      });
      html += '</div></div>';
    }
    html += '</div>';
    return html;
  }

  // ---------------------------------------------------------------------------
  // 视图：题库与标注
  // ---------------------------------------------------------------------------
  function filteredBankQuestions(bank) {
    const f = S.bankFilter;
    const ql = (f.q || '').trim().toLowerCase();
    return bank.questions.filter(function (q) {
      if (f.cat && q.category !== f.cat) return false;
      if (f.type && q.type !== f.type) return false;
      if (f.diff && q.difficulty !== f.diff) return false;
      if (f.mark) {
        const p = pget(q.qid);
        if (f.mark === 'star' && !isStar(q.qid)) return false;
        else if (f.mark === 'unsure' && !isUnsure(q.qid)) return false;
        else if (f.mark === 'wrong' && !(p && p.wrong > 0 && !isMastered(q.qid))) return false;
        else if (f.mark === 'unseen' && ((p && p.attempts) || isDone(q.qid))) return false;
        else if (f.mark === 'mastered' && !isMastered(q.qid)) return false;
      }
      if (ql) {
        const hay = (q.stem + ' ' + q.options.join(' ')).toLowerCase();
        if (hay.indexOf(ql) < 0) return false;
      }
      return true;
    });
  }

  // 题库页筛选下拉（自定义样式，与侧边栏题库菜单一致）
  function bankFilterOptions(bank) {
    const cats = Array.from(new Set(bank.questions.map(function (q) { return q.category; }).filter(function (c) { return c && c !== '未分类'; }))).sort(function (a, b) { return chapterNo(a) - chapterNo(b); });
    const types = TYPE_ORDER.filter(function (t) { return bank.questions.some(function (q) { return q.type === t; }); });
    const diffs = ['难', '中', '易'].filter(function (d) { return bank.questions.some(function (q) { return q.difficulty === d; }); });
    return {
      cat: cats.length ? [{ v: '', l: '全部章节' }].concat(cats.map(function (c) { return { v: c, l: c }; })) : null,
      type: [{ v: '', l: '全部题型' }].concat(types.map(function (t) { return { v: t, l: TYPE_LABEL[t] }; })),
      diff: diffs.length ? [{ v: '', l: '全部难度' }].concat(diffs.map(function (d) { return { v: d, l: d + '度' }; })) : null,
      mark: [
        { v: '', l: '全部状态' }, { v: 'wrong', l: '错题（未掌握）' }, { v: 'unseen', l: '未做' },
        { v: 'mastered', l: '已掌握' }, { v: 'star', l: '重点' }, { v: 'unsure', l: '存疑' }
      ]
    };
  }
  function bankDropHTML(key, label, value, options) {
    const cur = options.find(function (o) { return o.v === value; }) || options[0];
    return '<div class="fdrop fdrop-' + key + '" data-drop="' + key + '">'
      + '<button class="fdrop-btn" data-act="toggle-bank-filter" data-key="' + key + '" aria-haspopup="listbox" aria-expanded="false" aria-label="' + esc(label) + '">'
      + '<span class="fdrop-name">' + esc(cur.l) + '</span>'
      + '<svg class="bm-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></button>'
      + '<div class="fdrop-list" role="listbox" aria-label="' + esc(label) + '">'
      + options.map(function (o, i) {
        const active = o.v === value;
        return '<button class="fdrop-item' + (active ? ' active' : '') + '" role="option" aria-selected="' + (active ? 'true' : 'false') + '" style="--i:' + i + '" data-act="pick-bank-filter" data-key="' + key + '" data-val="' + esc(o.v) + '">'
          + '<span class="fdrop-item-label">' + esc(o.l) + '</span>'
          + (active ? '<svg class="bmi-check" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7"/></svg>' : '')
          + '</button>';
      }).join('')
      + '</div></div>';
  }
  function closeBankDrops() {
    let closed = false;
    document.querySelectorAll('.fdrop.open').forEach(function (el) {
      el.classList.remove('open');
      const btn = el.querySelector('.fdrop-btn');
      if (btn) btn.setAttribute('aria-expanded', 'false');
      closed = true;
    });
    return closed;
  }

  // 「做当前筛选范围的题目」：按题目设置从当前筛选结果里取题
  function bankPracticePool(bank) {
    let list = filteredBankQuestions(bank);
    if (S.settings.skipDone) list = list.filter(function (q) { const p = pget(q.qid); return !p || !p.attempts; });
    return list;
  }
  function bankPracticeState(bank) {
    const kind = S.settings.bankPracticeKind === 'seq' ? 'seq' : 'random';
    const count = ['10', '20', '30', '50', '100', 'all'].indexOf(S.settings.bankPracticeCount) >= 0 ? S.settings.bankPracticeCount : '20';
    const pool = bankPracticePool(bank);
    const total = filteredBankQuestions(bank).length;
    return { kind: kind, count: count, pool: pool, total: total };
  }
  function syncBankPracticeDom() {
    const box = document.getElementById('bank-practice-settings'); if (!box) return;
    const bank = currentBank(); if (!bank) return;
    const st = bankPracticeState(bank);
    box.querySelectorAll('[data-act="set-opt"][data-key="bankPracticeKind"]').forEach(function (b) {
      const on = b.dataset.val === st.kind;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    box.querySelectorAll('[data-act="set-opt"][data-key="bankPracticeCount"]').forEach(function (b) {
      const on = b.dataset.val === st.count;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.disabled = st.kind === 'seq';
      if (b.disabled) b.classList.remove('on');
    });
    const cRow = document.getElementById('bank-qs-count-row');
    if (cRow) cRow.classList.toggle('is-disabled', st.kind === 'seq');
    const btn = document.getElementById('bank-practice-start');
    if (btn) {
      btn.disabled = !st.pool.length;
      btn.textContent = '开始练习（' + st.pool.length + ' 题）';
    }
    const hint = document.getElementById('bank-practice-hint');
    if (hint) hint.textContent = '当前筛选 ' + st.total + ' 题' + (S.settings.skipDone ? ' · 去掉做过的后 ' + st.pool.length + ' 题' : '');
  }
  function startBankFilteredQuiz() {
    const bank = currentBank(); if (!bank) return;
    const st = bankPracticeState(bank);
    let pool = st.pool;
    if (!pool.length) { toast(S.settings.skipDone ? '当前筛选范围内没有未做过的题了，可关闭「只做未做题」' : '当前筛选范围内没有可练习的题目'); return; }
    let picked;
    if (st.kind === 'seq') {
      picked = pool.slice();
    } else {
      const sh = shuffle(pool.slice());
      const n = st.count === 'all' ? sh.length : Math.min(parseInt(st.count, 10) || 20, sh.length);
      picked = sh.slice(0, n).map(function (q, i) { return { q: q, i: i }; }).sort(function (a, b) {
        const ta = TYPE_ORDER.indexOf(a.q.type), tb = TYPE_ORDER.indexOf(b.q.type);
        return (ta < 0 ? 99 : ta) - (tb < 0 ? 99 : tb) || a.i - b.i;
      }).map(function (o) { return o.q; });
    }
    if (!picked.length) { toast('当前筛选范围内没有可练习的题目'); return; }
    startQuiz({
      mode: 'practice',
      title: '筛选结果练习（' + picked.length + ' 题）',
      qids: picked.map(function (q) { return q.qid; }),
      sequential: st.kind === 'seq'
    });
  }

  function bankItemHTML(q) {
    const note = getNote(q.qid);
    const usedNote = !!(note.mnemonic || note.note || Object.keys(note.options).some(function (k) { return note.options[k]; }));
    const p = pget(q.qid);
    const expanded = S.expanded.has(q.qid);
    const showAns = expanded || S.bankShowAll;
    let opts = '';
    if (q.options.length) {
      opts = '<div class="review-opts">' + q.options.map(function (opt, i) {
        const L = letterOf(i);
        const isAns = q.type === 'single' ? q.answer === L : (q.type === 'multiple' && String(q.answer).indexOf(L) >= 0);
        const cls = showAns && isAns ? 'review-opt right' : 'review-opt';
        return '<div class="' + cls + '"><span class="k">' + L + '</span><span>' + esc(opt) + (showAns && isAns ? ' ✓' : '') + '</span></div>';
      }).join('') + '</div>';
    }
    let detail = '';
    if (showAns) {
      detail = '<div class="bi-detail"><div class="review-line">'
        + '<span>正确答案：<b class="ok">' + esc(formatAnswerText(q, q.answer)) + '</b></span>'
        + (p && p.attempts ? '<span>作答 ' + p.attempts + ' 次 · 对 ' + p.correct + ' · 错 ' + p.wrong + (p.last === 'wrong' ? ' · <b class="bad">待订正</b>' : '') + '</span>' : '<span class="muted">尚未做过</span>')
        + '</div>'
        + (q.explanation ? '<div class="fb-block"><div class="fb-label">题库解析</div><div class="ans-text">' + esc(q.explanation) + '</div></div>' : '')
        + knowledgeHTML(q)
        + '<div class="row" style="margin-top:10px">'
        + '<button class="btn sm" data-act="note-edit" data-id="' + q.qid + '">编辑标注</button>'
        + '<button class="btn sm" data-act="ai-one" data-id="' + q.qid + '">AI 解析</button>'
        + (p && p.attempts ? '<button class="btn sm" data-act="redo-one" data-id="' + q.qid + '">重做此题</button>' : '')
        + '</div></div>';
    }
    let html = '<div class="bank-item"><div class="bi-head">'
      + typePill(q.type) + catPill(q.category) + diffPill(q) + '<span class="q-no">#' + q.no + '</span>'
      + (isDone(q.qid) ? '<span class="pill ok">已掌握</span>' : (isAutoMastered(q.qid) ? '<span class="pill ok">已掌握</span>' : ''))
      + (isStar(q.qid) ? '<span class="pill amber">重点</span>' : '')
      + (isUnsure(q.qid) ? '<span class="pill amber">存疑</span>' : '')
      + (p && p.wrong > 0 && !isMastered(q.qid) ? '<span class="pill bad">错 ' + p.wrong + ' 次</span>' : '')
      + (usedNote ? '<span class="pill ok">有补充</span>' : '')
      + '</div>'
      + '<div class="stem">' + renderStem(q.stem) + '</div>'
      + opts
      + detail
      + '<div class="bi-foot">'
      + (S.bankShowAll ? '' : '<button class="btn sm" data-act="toggle-expand" data-id="' + q.qid + '">' + (expanded ? '收起' : '看答案') + '</button>')
      + markButtonsHTML(q.qid, true)
      + '</div></div>';
    return html;
  }

  function bankListHTML() {
    const bank = currentBank(); if (!bank) return '';
    const list = filteredBankQuestions(bank);
    const shown = list.slice(0, S.bankLimit);
    let html = '';
    shown.forEach(function (q) { html += bankItemHTML(q); });
    if (!list.length) html += '<div class="empty"><p>没有符合条件的题目。</p></div>';
    else if (list.length > shown.length) html += '<div class="load-more"><button class="btn" data-act="bank-more">再加载 60 题（已显示 ' + shown.length + ' / ' + list.length + '）</button></div>';
    return html;
  }

  function renderBankList() {
    const bank = currentBank(); if (!bank) return;
    const box = document.getElementById('bank-list'); if (!box) return;
    box.innerHTML = bankListHTML();
    const list = filteredBankQuestions(bank);
    const cnt = document.getElementById('bank-count');
    if (cnt) cnt.textContent = '筛选结果 ' + list.length + ' / ' + bank.questions.length + ' 题';
    syncBankPracticeDom();
  }

  function viewBank() {
    const bank = currentBank();
    if (!bank) return viewEmpty();
    const f = S.bankFilter;
    const opts = bankFilterOptions(bank);
    const bp = bankPracticeState(bank);
    const pill = function (key, val, label, on, disabled) {
      return '<button class="seg-pill' + (on ? ' on' : '') + '" data-act="set-opt" data-key="' + key + '" data-val="' + val + '" aria-pressed="' + (on ? 'true' : 'false') + '" ' + (disabled ? 'disabled' : '') + '>' + label + '</button>';
    };
    let html = '<div class="main-inner"><div class="page-head"><div><h1>题库与标注</h1>'
      + '<p class="sub">' + esc(bank.name) + ' · 共 ' + bank.questions.length + ' 题' + (bank.skipped ? '（跳过 ' + bank.skipped + ' 道无法解析的题）' : '') + '</p></div></div>';
    html += '<div class="filter-bar">'
      + '<input class="input" id="bank-search" type="search" placeholder="搜索题干或选项…" aria-label="搜索题干或选项" value="' + esc(f.q) + '">'
      + (opts.cat ? bankDropHTML('cat', '按章节筛选', f.cat, opts.cat) : '')
      + bankDropHTML('type', '按题型筛选', f.type, opts.type)
      + (opts.diff ? bankDropHTML('diff', '按难易度筛选', f.diff, opts.diff) : '')
      + bankDropHTML('mark', '按状态筛选', f.mark, opts.mark)
      + '<button class="btn sm ' + (S.bankShowAll ? 'active-chip' : '') + '" data-act="bank-showall">背题模式：' + (S.bankShowAll ? '开' : '关') + '</button>'
      + '<button class="btn sm" data-act="ai-batch">AI 批量解析</button>'
      + '<span class="muted" id="bank-count" style="font-size:12.5px"></span>'
      + '</div>';
    html += '<div class="card start-settings bank-practice-card" id="bank-practice-settings">'
      + '<div class="bank-practice-head"><div><h3 class="card-title">题目设置 <span class="hint" id="bank-practice-hint">当前筛选 ' + bp.total + ' 题' + (S.settings.skipDone ? ' · 去掉做过的后 ' + bp.pool.length + ' 题' : '') + '</span></h3>'
      + '<p class="hint-text" style="margin:-6px 0 0">用于「做当前筛选范围的题目」，只影响下方筛选结果，不改变列表展示。</p></div>'
      + '<button class="btn primary" id="bank-practice-start" data-act="start-bank-filtered" ' + (bp.pool.length ? '' : 'disabled') + '>开始练习（' + bp.pool.length + ' 题）</button></div>'
      + '<div class="qs-row"><span class="qs-label">抽题方式</span><div class="seg-pills" role="group" aria-label="抽题方式">'
      + pill('bankPracticeKind', 'random', '随机抽题', bp.kind !== 'seq', false)
      + pill('bankPracticeKind', 'seq', '顺序练习', bp.kind === 'seq', false)
      + '</div></div>'
      + '<div class="qs-row' + (bp.kind === 'seq' ? ' is-disabled' : '') + '" id="bank-qs-count-row"><span class="qs-label">题量</span><div class="seg-pills" role="group" aria-label="题量">'
      + [['10', '10 题'], ['20', '20 题'], ['30', '30 题'], ['50', '50 题'], ['100', '100 题'], ['all', '全部']].map(function (v) {
        return pill('bankPracticeCount', v[0], v[1], v[0] === bp.count, bp.kind === 'seq');
      }).join('')
      + '</div></div>'
      + '<div class="qs-toggles qs-toggles-2">'
      + setRow('skip', '只做未做题', !!S.settings.skipDone, 'toggle-skipdone')
      + setRow('shuffle', '选项乱序', !!S.settings.shuffleOptions, 'toggle-shuffle')
      + '</div></div>';
    html += '<div id="bank-list"></div></div>';
    // 首次渲染后填充列表
    setTimeout(renderBankList, 0);
    return html;
  }

  // ---------------------------------------------------------------------------
  // 视图：记录与导出
  // ---------------------------------------------------------------------------
  function viewData() {
    const bank = currentBank();
    const hasUndo = (function () { try { return !!localStorage.getItem(LS.undo); } catch (e) { return false; } })();
    let html = '<div class="main-inner"><div class="page-head"><div><h1>记录与导出</h1><p class="sub">数据保存在本机浏览器；换设备或清缓存前请先导出备份</p></div></div>';
    html += '<div class="card"><div class="data-block"><h4>题库导入</h4>'
      + '<p>支持 xxt 导出的 <code>.qbank.json</code> 文件，可多选导入；重复导入同一题库不会丢失做题记录。</p>'
      + '<div class="row"><button class="btn primary" data-act="trigger-import">导入题库文件</button><span class="muted" style="font-size:12.5px">已加载：内置 ' + S.builtinBanks.length + ' 个题库，手动导入 ' + S.userBanks.length + ' 个</span></div>';
    if (S.userBanks.length) {
      html += '<div style="margin-top:10px">';
      S.userBanks.forEach(function (b, i) {
        html += '<div class="session-row"><div style="flex:1;min-width:0"><div class="s-title">' + esc(b.name) + '</div><div class="s-meta">' + (b.questions ? b.questions.length : 0) + ' 题 · ' + esc(b.source || '') + '</div></div><button class="btn sm danger" data-act="del-user-bank" data-idx="' + i + '">移除</button></div>';
      });
      html += '</div>';
    }
    html += '</div>';

    html += '<div class="data-block"><h4>备份与导出</h4><p>包含做题记录、标注、成绩、设置、手动导入的题库和进行中的练习（位置、作答、暂停与计时）。导入前会自动保存快照。</p>'
      + '<div class="row"><button class="btn" data-act="export-backup">导出全部备份 JSON</button><button class="btn" data-act="export-csv-all">导出做题记录 CSV</button><button class="btn" data-act="export-notes">导出标注与补充 JSON</button><button class="btn primary" data-act="trigger-import">导入备份 / 标注 / 题库</button>'
      + '<button class="btn" data-act="undo-import" ' + (hasUndo ? '' : 'disabled') + ' title="恢复到上一次备份导入前的本机数据">撤销上次导入</button></div>'
      + '<p class="hint-text" style="margin:8px 0 0">成绩记录 JSON / CSV 仅供查看，不能导回。</p></div>';

    html += '<div class="data-block"><h4>重置</h4><p>清空做题记录不删除标注和题库，操作不可撤销。</p>'
      + '<div class="row"><button class="btn danger" data-act="clear-progress">清空做题记录</button><button class="btn danger" data-act="clear-notes">清空我的标注与补充</button></div></div></div>';

    html += syncCardHTML();

    // 历史成绩
    html += '<div class="section card"><h3 class="card-title">历史成绩 <span class="hint">最近 60 次</span></h3>';
    if (!S.sessions.length) html += '<p class="hint-text" style="margin:0">还没有完成过练习。</p>';
    else {
      const cur = S.sessions.filter(function (s) { return bank && s.bankId === bank.id; });
      const others = S.sessions.filter(function (s) { return !bank || s.bankId !== bank.id; });
      const draw = function (title, list) {
        if (!list.length) return '';
        let out = '<div class="hint-text" style="margin:6px 0 2px;font-weight:600">' + esc(title) + '</div>';
        list.slice(0, 20).forEach(function (s) {
          out += '<div class="session-row"><div style="flex:1;min-width:0"><div class="s-title">' + esc(s.title) + '</div><div class="s-meta">' + fmtDateTime(s.finishedAt) + ' · ' + (s.isMock ? '得分 ' + fmtScore(s.earned) + '/' + s.total : '正确率 ' + pct(s.accuracy) + ' · ' + s.correct + '/' + s.total) + ((s.partial || 0) ? ' · 半对 ' + s.partial : '') + ' · 用时 ' + fmtDuration(s.durationMs) + '</div></div>'
            + '<span class="score-chip ' + (s.accuracy >= 0.8 ? 'good' : (s.accuracy >= 0.6 ? 'mid' : 'poor')) + '">' + (s.isMock ? fmtScore(s.earned) + '分' : pct(s.accuracy)) + '</span>'
            + '<button class="btn sm" data-act="view-session" data-id="' + esc(s.id) + '">查看解析</button>'
            + '<button class="btn sm ghost-btn session-del" data-act="del-session" data-id="' + esc(s.id) + '" title="删除这条记录" aria-label="删除这条记录">删除</button></div>';
        });
        return out;
      };
      html += draw(bank ? '当前课程：' + bank.name : '', cur) + draw('其他课程', others);
    }
    html += '</div>';

    html += '<div class="section card"><h3 class="card-title">关于</h3><p style="margin:0 0 6px;font-size:14px">题目来自于湖北工业大学马克思主义学院 2026 年秋季学生自测题库。</p>'
      + '<p class="hint-text" style="margin:0">研题 v' + APP_VERSION + ' · 纯前端本地运行；开启云同步后才会访问 GitHub API。</p></div>';
    html += '</div>';
    return html;
  }

  // ---------------------------------------------------------------------------
  // 视图：关于
  // ---------------------------------------------------------------------------
  function viewAbout() {
    const feats = [
      ['练习与模拟', '练习模式每题即时判分并显示解析；模拟模式交卷后统一判分。两种模式共用题目设置：抽题方式、题量、只刷题型、只刷难度、考试题型（按 6 : 2 : 2 比例）、只做未做题与选项乱序。开始练习时自动收起侧边栏，结束练习或交卷使用站内确认弹窗。'],
      ['题库与背题', '内置 ' + S.builtinBanks.length + ' 个题库共 ' + S.builtinBanks.reduce(function (a, b) { return a + b.questions.length; }, 0) + ' 题，可按章节、题型、难度、状态筛选；题目默认展示选项但不标答案，点「看答案」或开启「背题模式」才高亮答案与解析；还能用「题目设置」面板直接做当前筛选范围内的题目，也可导入自己的 .qbank.json 题库。'],
      ['错题与标注', '做错的题自动进入错题本，列表默认展示选项但不标答案，点「看答案」才显示答案与解析；支持单题重做与整组重做，重做前可设置只刷题型、题目乱序与选项乱序；每题可标记已掌握 / 重点 / 存疑，记录速记口诀、补充说明与逐选项辨析。'],
      ['AI 解析', '一键复制题目与提示词，发给任意 AI 后粘贴回复自动识别保存（可点「识别并保存」，或直接点重点按钮「粘贴并保存」读取剪贴板）；支持批量为每题生成简明解析、口诀和每个选项的单独辨析。'],
      ['学习分析', '掌握分布、正确率、错因分布、题型正确率表（含题型短板诊断与「只练某题型」）、难度掌握表（难/中/易正确率、短板诊断，可只练某一难度）、章节掌握表、高频错题、成绩走势与考试成绩预测（已做按当前掌握、未做按首次作答正确率并按难度 / 题型加权推算）；并按学习时长、正确率与掌握度给出对应的鼓励。'],
      ['多端体验', '桌面端支持键盘快捷键与全屏答题，手机端支持左右滑动切题；深色模式默认跟随系统；暂停、连续答对与小测验结束都有对应的动画与鼓励。'],
      ['备份与云同步', '可导出 / 导入完整备份并支持撤销导入；连接 GitHub 私密 Gist 后可在电脑和手机之间同步进度（token 只保存在本机）。'],
      ['本地优先', '纯静态、无第三方依赖，默认不联网，双击 index.html 即可离线使用；做题记录、标注与设置默认只保存在本机浏览器。']
    ];
    let html = '<div class="main-inner">';
    html += '<div class="page-head"><div><h1>关于</h1><p class="sub">研题 v' + APP_VERSION + ' · 学习通题库刷题与复习</p></div></div>';
    html += '<div class="card about-hero"><div><h3 class="card-title">这个网站是什么</h3>'
      + '<p>研题是一个为期末复习准备的纯前端刷题工具：把题库导入浏览器，就可以做题、整理错题、分析薄弱章节与难度短板，还能用 AI 生成解析与速记。所有学习数据默认只保存在你的浏览器里，不上传服务器。</p></div></div>';
    html += '<div class="section card"><h3 class="card-title">功能介绍</h3><div class="about-features">';
    feats.forEach(function (f, i) {
      html += '<div class="about-feature"><div class="af-num">' + (i + 1) + '</div><div><b>' + esc(f[0]) + '</b><span>' + esc(f[1]) + '</span></div></div>';
    });
    html += '</div></div>';
    html += '<div class="section card about-author"><h3 class="card-title">作者</h3>'
      + '<div class="github-card">'
      + '<div class="gh-avatar" aria-hidden="true"><svg viewBox="0 0 16 16"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0 0 16 8c0-4.42-3.58-8-8-8z"/></svg></div>'
      + '<div class="gh-info">'
      + '<div class="gh-name">iryan <span class="gh-handle">@Ryan-alpaca</span></div>'
      + '<p class="gh-bio">“An ordinary man with sadness and a little hope.”</p>'
      + '<div class="gh-meta">湖北工业大学 · 智能科学与技术专业 · 武汉</div>'
      + '<div class="gh-links">'
      + '<a class="btn sm" href="https://github.com/Ryan-alpaca" target="_blank" rel="noopener noreferrer">GitHub 主页</a>'
      + '<a class="btn sm" href="https://iryan.icu" target="_blank" rel="noopener noreferrer">个人博客 iryan.icu</a>'
      + '</div></div></div>'
      + '<p class="hint-text" style="margin:12px 0 0">研题仅用于个人期末复习，题目与解析仅供学习交流；如果对工具有建议或发现了问题，欢迎在 GitHub 提 issue。</p></div>';
    html += '<div class="section card"><h3 class="card-title">题目来源</h3>'
      + '<p style="margin:0;font-size:14.5px;line-height:1.85">题目来自于湖北工业大学马克思主义学院 2026 年秋季学生自测题库。</p></div>';
    html += '<div class="section card"><h3 class="card-title">说明</h3>'
      + '<p class="hint-text" style="margin:0 0 6px">研题 v' + APP_VERSION + ' · 纯前端本地运行，无第三方依赖，双击 index.html 即可使用。</p>'
      + '<p class="hint-text" style="margin:0">数据只保存在本机浏览器，不会上传；换设备前请先到「记录与导出」导出备份。</p></div>';
    html += '</div>';
    return html;
  }

  // ---------------------------------------------------------------------------
  // 模态框
  // ---------------------------------------------------------------------------
  function modalOpen() { const r = $('#modal-root'); return !!(r && r.innerHTML.trim()); }
  // 弹窗无障碍：打开时记录原焦点并移入弹窗；Tab 在弹窗内循环；关闭后还原焦点
  let modalA11yTracked = false;
  let modalLastFocus = null;
  let modalTabHandler = null;
  const MODAL_FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
  function modalFocusables(root) {
    const modal = root.querySelector('.modal'); if (!modal) return [];
    return Array.from(modal.querySelectorAll(MODAL_FOCUSABLE)).filter(function (el) { return !el.hidden && el.getClientRects().length > 0; });
  }
  function syncModalA11y() {
    const root = $('#modal-root'); if (!root) return;
    const modal = root.querySelector('.modal');
    if (modal) {
      if (!modal.hasAttribute('role')) modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      if (!modal.hasAttribute('tabindex')) modal.setAttribute('tabindex', '-1');
      if (!modal.hasAttribute('aria-label') && !modal.hasAttribute('aria-labelledby')) {
        const h3 = modal.querySelector('h3');
        if (h3) { if (!h3.id) h3.id = 'modal-title'; modal.setAttribute('aria-labelledby', h3.id); }
        else modal.setAttribute('aria-label', '对话框');
      }
      if (!modal.contains(document.activeElement)) {
        const f = modalFocusables(root);
        (f[0] || modal).focus({ preventScroll: true });
      }
      if (!modalTabHandler) {
        modalTabHandler = function (e) {
          if (e.key !== 'Tab') return;
          const r = $('#modal-root'); if (!r || !r.querySelector('.modal')) return;
          const f = modalFocusables(r); if (!f.length) { e.preventDefault(); return; }
          const first = f[0], last = f[f.length - 1], cur = document.activeElement;
          if (e.shiftKey) { if (cur === first || !r.contains(cur)) { e.preventDefault(); last.focus(); } }
          else if (cur === last || !r.contains(cur)) { e.preventDefault(); first.focus(); }
        };
        document.addEventListener('keydown', modalTabHandler, true);
      }
    } else {
      if (modalTabHandler) { document.removeEventListener('keydown', modalTabHandler, true); modalTabHandler = null; }
      const prev = modalLastFocus; modalLastFocus = null;
      if (prev && prev.isConnected && typeof prev.focus === 'function') prev.focus({ preventScroll: true });
    }
  }
  function initModalA11y() {
    const root = $('#modal-root'); if (!root || typeof MutationObserver === 'undefined') return;
    new MutationObserver(function () {
      const hasModal = !!root.querySelector('.modal');
      if (hasModal && !modalA11yTracked) {
        modalA11yTracked = true;
        const a = document.activeElement;
        modalLastFocus = a && a !== document.body ? a : null;
      } else if (!hasModal) {
        modalA11yTracked = false;
      }
      syncModalA11y();
      syncQuizTimer();
    }).observe(root, { childList: true });
  }
  let confirmResolve = null; // 站内确认弹窗的 Promise resolve；关闭弹窗时统一结算
  function closeModal(result) {
    keyCapture = null;
    const r = $('#modal-root'); if (!r) return;
    r.innerHTML = '';
    const res = confirmResolve;
    confirmResolve = null;
    if (res) res(result === true);
    syncQuizTimer();
  }

  // 站内确认弹窗（替代原生 confirm）：返回 Promise<boolean>；Esc / 点遮罩 / 取消都算 false
  // opts: { title, subtitle, message, facts:[{k,v,tone}], confirmLabel, cancelLabel, tone: 'warn'|'danger'|'info' }
  function uiConfirm(opts) {
    opts = opts || {};
    return new Promise(function (resolve) {
      if (confirmResolve) { const prev = confirmResolve; confirmResolve = null; prev(false); }
      confirmResolve = resolve;
      const tone = opts.tone === 'danger' ? 'danger' : (opts.tone === 'info' ? 'info' : 'warn');
      const icons = {
        warn: '<path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9L2.4 17.4A2 2 0 0 0 4.1 20.4h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/>',
        danger: '<path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13M10 11v6M14 11v6"/>',
        info: '<circle cx="12" cy="12" r="9"/><path d="M9.6 9.2a2.5 2.5 0 1 1 3.7 2.2c-.8.5-1.3 1-1.3 1.9M12 17h.01"/>'
      };
      const facts = Array.isArray(opts.facts) ? opts.facts : [];
      const title = opts.title || '请确认';
      const confirmLabel = opts.confirmLabel || '确定';
      const cancelLabel = opts.cancelLabel || '取消';
      let html = '<div class="modal-mask" data-act="modal-mask"><div class="modal confirm-modal tone-' + tone + '" role="dialog" aria-modal="true" aria-labelledby="confirm-title">'
        + '<div class="confirm-head"><div class="confirm-ico" aria-hidden="true"><svg viewBox="0 0 24 24">' + icons[tone] + '</svg></div>'
        + '<div class="confirm-headtext"><h3 id="confirm-title">' + esc(title) + '</h3>'
        + (opts.subtitle ? '<div class="modal-sub">' + esc(opts.subtitle) + '</div>' : '') + '</div></div>';
      if (opts.message) html += '<div class="confirm-msg">' + esc(opts.message).replace(/\n/g, '<br>') + '</div>';
      if (facts.length) {
        html += '<div class="confirm-facts">' + facts.map(function (f) {
          return '<div class="cf-item' + (f.tone === 'warn' || f.tone === 'ok' ? ' ' + f.tone : '') + '">'
            + '<span class="cf-k">' + esc(f.k || '') + '</span><b class="cf-v">' + esc(f.v === undefined ? '' : String(f.v)) + '</b></div>';
        }).join('') + '</div>';
      }
      html += '<div class="m-actions confirm-actions"><button class="btn" data-act="confirm-cancel">' + esc(cancelLabel) + '</button>'
        + '<button class="btn ' + (tone === 'danger' ? 'danger-solid' : 'primary') + '" data-act="confirm-ok">' + esc(confirmLabel) + '</button></div>'
        + '</div></div>';
      $('#modal-root').innerHTML = html;
    });
  }

  // 快捷键设置面板：按 ? 或点击侧边栏键盘图标打开；只管理答题页快捷键，可点击按键自定义
  let keyCapture = null; // 正在等待用户按下新按键的动作名
  function renderShortcutsModal() {
    // 已在面板内（录入 / 改键 / 恢复默认）时原地重绘，不再重播弹窗入场动画
    const reopening = !!document.querySelector('#modal-root .shortcuts-modal');
    const km = keyBindings();
    const rows = KEYMAP_ITEMS.map(function (it) {
      const act = it[0], label = it[1], desc = it[2];
      const capturing = keyCapture === act;
      return '<div class="keymap-row' + (capturing ? ' capturing' : '') + '" data-action="' + act + '">'
        + '<div class="keymap-info"><b>' + esc(label) + '</b><span>' + esc(desc) + '</span></div>'
        + '<button class="keycap-btn' + (capturing ? ' capturing' : '') + '" data-act="bind-key" data-action="' + act + '" aria-label="设置「' + esc(label) + '」快捷键">'
        + (capturing ? '按下按键…' : esc(keyLabel(km[act]))) + '</button></div>';
    }).join('');
    $('#modal-root').innerHTML = '<div class="modal-mask' + (reopening ? ' no-anim' : '') + '" data-act="modal-mask"><div class="modal shortcuts-modal" role="dialog" aria-modal="true" aria-label="快捷键设置">'
      + '<h3>快捷键设置</h3>'
      + '<div class="modal-sub">点击右侧按键后按下新键即可自定义（Esc 取消，冲突时自动互换）；只作用于答题页。</div>'
      + '<div class="keymap-list">' + rows + '</div>'
      + '<div class="keymap-fixed"><b>固定按键</b><span>Enter / 5 / 空格 提交 / 下一题；0 标记已掌握；← → 切题；A–D、1–4 选择选项；Esc 暂停 / 关闭弹窗；? 打开本面板；Alt+Enter 全屏；Alt+S 折叠 / 展开侧边栏</span></div>'
      + '<div class="m-actions"><button class="btn" data-act="reset-keymap">恢复默认</button><span class="spacer"></span><button class="btn primary" data-act="modal-close">关闭</button></div>'
      + '</div></div>';
  }
  function openShortcutsModal() {
    if (modalOpen()) return;
    keyCapture = null;
    renderShortcutsModal();
  }

  // 首次进入答题页时的操作介绍：简洁、区分桌面 / 手机，默认勾选“不再显示”
  function maybeShowQuizIntro() {
    if (S.view !== 'quiz' || !S.quiz || modalOpen()) return;
    const key = quizIntroKey();
    if (introSeen(key)) return;
    const mobile = isMobileLayout();
    const items = mobile ? [
      ['选择答案', '单选 / 判断点选即判分；多选点「提交答案」。'],
      ['左右滑动', '在屏幕上左右滑动，切换上一题 / 下一题。'],
      ['暂停与结束', '顶部可暂停（停表并隐藏题目）或结束练习；切到后台自动暂停计时。']
    ] : [
      ['选择答案', '单选 / 判断点选即判分；多选点「提交答案」或按 Enter。'],
      ['键盘操作', 'A–D / 1–4 或 K L ; \' 选择 A–D（判断：K、; 选正确，L、\' 选错误）；Enter、5 或 空格 提交 / 下一题；V 或 0 标记已掌握；← → 切题。'],
      ['暂停与音乐', '按 Esc 或 P 暂停 / 继续；按 M 开关背景音乐；按 ? 打开快捷键设置（可自定义按键）。'],
      ['其他', '答题卡可跳题；顶部可全屏、暂停（停表）或结束练习。']
    ];
    pauseQuizTimer();
    $('#modal-root').innerHTML = '<div class="modal-mask" data-act="modal-mask"><div class="modal intro-modal" role="dialog" aria-modal="true" aria-label="答题操作">'
      + '<h3>答题操作</h3>'
      + '<div class="intro-list">' + items.map(function (it) {
        return '<div class="intro-item"><b>' + esc(it[0]) + '</b><span>' + esc(it[1]) + '</span></div>';
      }).join('') + '</div>'
      + '<div class="m-actions intro-actions"><label class="intro-noshow"><input type="checkbox" id="intro-noshow" checked> 不再显示</label><span class="spacer"></span>'
      + '<button class="btn primary" data-act="intro-ok">知道了</button></div>'
      + '</div></div>';
  }

  // 删除单条学习记录：可选同时清理这些题的题目记录 / 正确率记录 / 计时记录
  let deleteSessionId = null;
  function openDeleteSessionModal(id) {
    const s = S.sessions.find(function (x) { return x.id === id; });
    if (!s) { toast('记录不存在'); return; }
    deleteSessionId = id;
    const accTxt = s.isMock ? ('得分 ' + fmtScore(s.earned) + ' / ' + s.total) : ('正确率 ' + pct(s.accuracy));
    $('#modal-root').innerHTML = '<div class="modal-mask" data-act="modal-mask"><div class="modal del-session-modal" role="dialog" aria-modal="true">'
      + '<h3>删除学习记录</h3>'
      + '<div class="modal-sub">' + esc(s.title) + ' · ' + fmtDateTime(s.finishedAt) + ' · 共 ' + s.total + ' 题 · ' + accTxt + ' · 用时 ' + fmtDuration(s.durationMs) + '</div>'
      + '<p class="hint-text" style="margin:0 0 10px">只删除这条历史成绩。下面的关联数据默认保留，可按需勾选一并清除（不可恢复）：</p>'
      + '<div class="del-options">'
      + '<label class="del-opt"><input type="checkbox" id="del-progress"><span><b>已做过的题目记录</b><small>这些题恢复为未做，并从错题本与连对记录中移除（会同时清除正确率与计时）</small></span></label>'
      + '<label class="del-opt"><input type="checkbox" id="del-accuracy"><span><b>正确率记录</b><small>从这些题的累计作答中扣除本次的对错统计</small></span></label>'
      + '<label class="del-opt"><input type="checkbox" id="del-time"><span><b>计时记录</b><small>从这些题的累计用时中扣除本次用时</small></span></label>'
      + '</div>'
      + '<div class="m-actions"><button class="btn" data-act="modal-close">取消</button><button class="btn danger" data-act="confirm-del-session">删除</button></div>'
      + '</div></div>';
  }
  function confirmDeleteSession() {
    const id = deleteSessionId; deleteSessionId = null;
    const idx = S.sessions.findIndex(function (x) { return x.id === id; });
    if (idx < 0) { closeModal(); toast('记录不存在'); return; }
    const s = S.sessions[idx];
    const qEl = $('#del-progress'), aEl = $('#del-accuracy'), tEl = $('#del-time');
    const delQ = !!(qEl && qEl.checked);
    const delA = delQ || !!(aEl && aEl.checked);
    const delT = delQ || !!(tEl && tEl.checked);
    let changed = false;
    (s.detail || []).forEach(function (d) {
      const p = S.progress[d.qid]; if (!p) return;
      if (delQ) { delete S.progress[d.qid]; changed = true; return; }
      if (delA) {
        const wasRight = d.correct === true;
        p.attempts = Math.max(0, (p.attempts || 0) - 1);
        if (wasRight) p.correct = Math.max(0, (p.correct || 0) - 1);
        else p.wrong = Math.max(0, (p.wrong || 0) - 1);
        if (Array.isArray(p.history)) {
          const want = wasRight ? 'c' : 'w';
          let removedFirst = false;
          for (let i = p.history.length - 1; i >= 0; i--) {
            if (p.history[i] && p.history[i].r === want) {
              const h = p.history.splice(i, 1)[0];
              if (i === 0) removedFirst = true;
              if (h && h.tag && p.errorTags && p.errorTags[h.tag]) {
                p.errorTags[h.tag] = Math.max(0, p.errorTags[h.tag] - 1);
                if (!p.errorTags[h.tag]) delete p.errorTags[h.tag];
              }
              break;
            }
          }
          if (removedFirst) {
            const nh = p.history[0];
            if (nh) p.firstScore = (typeof nh.s === 'number') ? nh.s : (nh.r === 'c' ? 1 : 0);
            else delete p.firstScore;
          }
        }
        if (p.attempts <= 0) {
          p.attempts = 0; p.correct = 0; p.wrong = 0; p.streak = 0; p.last = null; p.lastAt = 0; p.firstAt = 0; p.errorTags = {};
          if (Array.isArray(p.history)) p.history = [];
          delete p.firstScore; delete p.lastScore;
        } else if (Array.isArray(p.history) && p.history.length) {
          const last = p.history[p.history.length - 1];
          p.last = last.r === 'c' ? 'correct' : 'wrong';
          p.lastAt = last.t || p.lastAt;
          if (typeof last.s === 'number') p.lastScore = last.s;
          else if (last.r === 'c') p.lastScore = 1;
          else delete p.lastScore;
          const want = last.r === 'c' ? 'c' : 'w';
          let streak = 0;
          for (let i = p.history.length - 1; i >= 0; i--) { if (p.history[i] && p.history[i].r === want) streak++; else break; }
          p.streak = streak;
        }
        changed = true;
      }
      if (delT) {
        p.timeMs = Math.max(0, (p.timeMs || 0) - (Number(d.elapsedMs) || 0));
        changed = true;
      }
      if ((delA || delT) && !p.attempts && !p.timeMs) delete S.progress[d.qid];
    });
    if (changed) saveLS(LS.progress, S.progress);
    S.sessions.splice(idx, 1);
    saveLS(LS.sessions, S.sessions);
    if (S.result && S.result.id === id) S.result = null;
    closeModal();
    const notes = [];
    if (delQ) notes.push('题目记录已清除');
    else { if (delA) notes.push('正确率已扣除'); if (delT) notes.push('计时已扣除'); }
    toast('已删除学习记录' + (notes.length ? '（' + notes.join('、') + '）' : ''));
    if (S.view === 'result') S.view = 'home';
    render();
  }

  // ---------------------------------------------------------------------------
  // AI 解析：复制题目 + 预设提示词；粘贴 AI 返回结果后自动识别分割并保存
  // ---------------------------------------------------------------------------
  let aiModalMode = 'filtered';
  let aiModalQid = null;

  function copyText(text) {
    function fallback() {
      const ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      ta.style.left = '-9999px'; ta.setAttribute('readonly', '');
      document.body.appendChild(ta); ta.focus(); ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      ta.remove();
      return ok;
    }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText && window.isSecureContext) {
        return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return fallback(); });
      }
    } catch (e) { /* 走降级 */ }
    return Promise.resolve(fallback());
  }

  function aiQuestionLines(q, bank) {
    const opts = (q.options || []).map(function (o, i) { return '  ' + letterOf(i) + '. ' + o; }).join('\n');
    let s = '题目ID：' + q.qid + ' ｜ 题型：' + (TYPE_LABEL[q.type] || q.type) + (q.category ? ' ｜ 章节：' + q.category : '') + (bank ? ' ｜ 题库：' + bank.name : '');
    s += '\n题干：' + q.stem;
    if (opts) s += '\n选项：\n' + opts;
    s += '\n正确答案：' + formatAnswerText(q, q.answer);
    return s;
  }

  function buildAiPrompt(questions, bank) {
    const lines = [
      '请为下面每道题写复习用的解析（用于期末复习）。按每道题的特点选择最简洁明了的方式，不必每题都写全：',
      '要求：',
      '1. 按题目需要选择形式：',
      '   - 需要讲计算方法 / 推导 / 背景的题：在 note 里写清步骤或关键结论；',
      '   - 选项容易混淆或需要逐项辨析的题：在 options 里逐个写明为什么对 / 为什么错 / 正确表述是什么；',
      '   - 有合适记忆点时可在 mnemonic 写一句 15 字以内的口诀；没有就不写。',
      '2. 不需要的字段可以留空或直接省略（note / mnemonic 填字符串，options 填对象或省略），只写最有帮助的部分，不要为了凑格式写废话。',
      '3. 只依据题目和给出的答案，不要编造；判断题通常只需要 note，options 可省略或 {}。',
      '4. 每道题开头都有“题目ID：q…………”，返回的 qid 字段必须与它逐字一致，不能遗漏、不能改号，也不要照抄示例里的占位 qid。',
      '',
      '只输出一个 JSON 数组，不要用 markdown 代码块，不要任何额外解释。格式示例（q00000000 仅为占位，字段按需取舍）：',
      '[{"qid":"q00000000","note":"……","options":{"A":"……","B":"……"}}]',
      '（需要口诀时再加 "mnemonic":"……"；不需要选项辨析时 options 可省略）',
      '',
      '题目列表（共 ' + questions.length + ' 题）：',
      ''
    ];
    questions.forEach(function (q) { lines.push(aiQuestionLines(q, bank)); lines.push(''); });
    return lines.join('\n');
  }

  // 题目是否已经有过解析 / 补充知识（题库自带解析，或本地 / 内置标注里填过速记、说明、选项辨析）
  function hasExplanation(q) {
    if (!q) return false;
    if (q.explanation && String(q.explanation).trim()) return true;
    const n = getNote(q.qid);
    if (n.mnemonic || n.note) return true;
    return Object.keys(n.options).some(function (k) { return n.options[k]; });
  }

  function aiQuestionsByMode(mode, qid) {
    const bank = currentBank(); if (!bank) return [];
    if (mode === 'single') { const e = S.qmap.get(qid); return e ? [e.q] : []; }
    if (mode === 'all') return eligibleQuestions(bank);
    if (mode === 'noNote') return eligibleQuestions(bank).filter(function (q) { return !hasExplanation(q); });
    if (mode === 'wrong') return wrongList(bank, true);
    if (mode === 'wrongPending') return wrongList(bank, false);
    if (mode === 'wrongNoNote') return wrongList(bank, true).filter(function (q) { return !hasExplanation(q); });
    return filteredBankQuestions(bank);
  }

  function openAiModal(mode, qid) {
    aiModalMode = mode || 'filtered'; aiModalQid = qid || null;
    renderAiModal();
  }

  function renderAiModal() {
    const bank = currentBank();
    const single = aiModalMode === 'single' && aiModalQid ? S.qmap.get(aiModalQid) : null;
    const list = aiQuestionsByMode(aiModalMode, aiModalQid);
    const filtered = bank ? filteredBankQuestions(bank) : [];
    const all = bank ? eligibleQuestions(bank) : [];
    const wrongAll = bank ? wrongList(bank, true) : [];
    const wrongPending = bank ? wrongList(bank, false) : [];
    const noNote = bank ? eligibleQuestions(bank).filter(function (q) { return !hasExplanation(q); }) : [];
    const wrongNoNote = bank ? wrongList(bank, true).filter(function (q) { return !hasExplanation(q); }) : [];
    const promptPreview = list.length && list.length <= 30 ? buildAiPrompt(list, bank) : '';
    // 切换题目范围时原地重绘，不重播弹窗入场动画
    const reopening = !!document.querySelector('#modal-root .ai-modal');
    let html = '<div class="modal-mask' + (reopening ? ' no-anim' : '') + '" data-act="modal-mask"><div class="modal ai-modal" role="dialog" aria-modal="true">'
      + '<h3>AI 生成解析与口诀</h3>'
      + '<div class="modal-sub">复制提示词发给 AI，再把回复粘贴到这里保存。</div>';
    if (single) {
      html += '<div class="ai-target">当前题目：<b>' + esc(single.q.qid) + '</b> · ' + esc(TYPE_LABEL[single.q.type] || single.q.type) + ' · ' + esc(truncate(single.q.stem, 44)) + '</div>';
    } else {
      const wrongScope = aiModalMode === 'wrong' || aiModalMode === 'wrongPending' || aiModalMode === 'wrongNoNote';
      const scopeHtml = wrongScope
        ? '<label><input type="radio" name="ai-scope" value="wrongNoNote" ' + (aiModalMode === 'wrongNoNote' ? 'checked' : '') + '>未填写解析（' + wrongNoNote.length + ' 题）</label>'
          + '<label><input type="radio" name="ai-scope" value="wrongPending" ' + (aiModalMode === 'wrongPending' ? 'checked' : '') + '>仅待订正（' + wrongPending.length + ' 题）</label>'
          + '<label><input type="radio" name="ai-scope" value="wrong" ' + (aiModalMode === 'wrong' ? 'checked' : '') + '>错题本全部（' + wrongAll.length + ' 题）</label>'
        : '<label><input type="radio" name="ai-scope" value="filtered" ' + (aiModalMode === 'filtered' ? 'checked' : '') + '>当前筛选结果（' + filtered.length + ' 题）</label>'
          + '<label><input type="radio" name="ai-scope" value="noNote" ' + (aiModalMode === 'noNote' ? 'checked' : '') + '>未填写解析（' + noNote.length + ' 题）</label>'
          + '<label><input type="radio" name="ai-scope" value="all" ' + (aiModalMode === 'all' ? 'checked' : '') + '>整个题库（' + all.length + ' 题）</label>';
      html += '<div class="form-row"><label class="field-label">题目范围</label><div class="radio-pills">' + scopeHtml + '</div></div>';
    }
    html += '<div class="row" style="margin:2px 0 12px;align-items:center"><button class="btn primary" data-act="ai-copy">复制题目 + 提示词（' + list.length + ' 题）</button>'
      + '<span class="hint-text">题目较多时可分批生成。</span></div>'
      + (promptPreview
        ? '<details class="ai-prompt-box"><summary>查看本次提示词（' + promptPreview.length + ' 字，可手动全选复制）</summary><textarea class="input ai-result" id="ai-prompt-text" rows="7" readonly>' + esc(promptPreview) + '</textarea></details>'
        : '')
      + '<div class="form-row"><label class="field-label" for="ai-result-input">粘贴 AI 返回结果（批量需保留题目ID）</label>'
      + '<textarea class="input ai-result" id="ai-result-input" rows="9" placeholder="例：JSON 数组，qid 必填，note / mnemonic / options 按需填写"></textarea></div>'
      + '<div class="m-actions"><span class="muted" id="ai-modal-count" style="font-size:12px;margin-right:auto">' + (list.length ? '共 ' + list.length + ' 题' : '没有可用的题目') + '</span>'
      + '<button class="btn" data-act="modal-close">关闭</button>'
      + '<button class="btn" data-act="ai-save">识别并保存</button>'
      + '<button class="btn primary ai-paste-save" data-act="ai-paste-save" title="读取剪贴板中的 AI 回复并直接识别保存">粘贴并保存</button></div>'
      + '</div></div>';
    $('#modal-root').innerHTML = html;
  }

  function tryParseAiJson(raw) {
    let t = String(raw || '').trim();
    if (!t) return null;
    const attempts = [
      t,
      t.replace(/,\s*([}\]])/g, '$1')
    ];
    for (let i = 0; i < attempts.length; i++) {
      try { return JSON.parse(attempts[i]); } catch (e) { /* 尝试下一种 */ }
    }
    return null;
  }

  function scanJsonObjects(text) {
    const out = [];
    for (let i = 0; i < text.length; i++) {
      if (text[i] !== '{') continue;
      let depth = 0, inStr = false, esc = false, end = -1;
      for (let j = i; j < text.length; j++) {
        const c = text[j];
        if (inStr) {
          if (esc) esc = false;
          else if (c === '\\') esc = true;
          else if (c === '"') inStr = false;
          continue;
        }
        if (c === '"') inStr = true;
        else if (c === '{') depth++;
        else if (c === '}') { depth--; if (depth === 0) { end = j; break; } }
      }
      if (end < 0) break;
      const obj = tryParseAiJson(text.slice(i, end + 1));
      if (obj !== null) { out.push(obj); i = end; }
    }
    return out;
  }

  function normalizeAiOptions(v) {
    const out = {};
    const add = function (k, val) {
      let key = String(k === null || k === undefined ? '' : k).trim().toUpperCase();
      key = key.replace(/选项|OPTION/g, '').replace(/[^A-H]/g, '').slice(0, 1);
      if (!/^[A-H]$/.test(key)) return;
      let s = val;
      if (s && typeof s === 'object' && !Array.isArray(s)) s = s.note || s.explanation || s.analysis || s.text || s['解析'] || s['说明'] || '';
      if (Array.isArray(s)) s = s.join(' ');
      s = String(s === null || s === undefined ? '' : s).trim();
      if (s) out[key] = s;
    };
    if (Array.isArray(v)) {
      v.forEach(function (item, idx) {
        if (typeof item === 'string') add(letterOf(idx), item);
        else if (item && typeof item === 'object') {
          const k = item.option || item.letter || item.key || item['选项'] || item['字母'] || letterOf(idx);
          const val = item.note || item.explanation || item.analysis || item.text || item['解析'] || item['说明'] || '';
          add(k, val);
        }
      });
    } else if (v && typeof v === 'object') {
      Object.keys(v).forEach(function (k) { add(k, v[k]); });
    }
    return out;
  }

  function collectAiItem(o, out) {
    if (!o || typeof o !== 'object' || Array.isArray(o)) return;
    const qid = String(o.qid || o.QID || o.id || o.ID || o.questionId || o['题目ID'] || '').trim().toLowerCase();
    if (!/^q[0-9a-f]{8}$/.test(qid)) return;
    const pick = function (keys) {
      for (let i = 0; i < keys.length; i++) { if (o[keys[i]] !== undefined && o[keys[i]] !== null) return o[keys[i]]; }
      return '';
    };
    let note = pick(['note', 'explanation', 'analysis', '解析', '简明解析', '补充说明', '说明']);
    let mnemonic = pick(['mnemonic', '口诀', '速记', '速记口诀']);
    const options = normalizeAiOptions(pick(['options', 'optionNotes', 'optionAnalysis', 'choices', '选项', '选项辨析', '逐项解析']));
    if (Array.isArray(note)) note = note.join(' ');
    note = String(note === null || note === undefined ? '' : note).trim();
    mnemonic = String(mnemonic === null || mnemonic === undefined ? '' : mnemonic).trim();
    if (!note && !mnemonic && !Object.keys(options).length) return;
    out.push({ qid: qid, note: note, mnemonic: mnemonic, options: options });
  }

  function extractNoteMnemonic(raw) {
    let t = String(raw || '').trim().replace(/^```[a-zA-Z]*\s*/g, '').replace(/```\s*$/g, '').trim();
    if (!t) return { note: '', mnemonic: '', options: {} };
    const obj = tryParseAiJson(t);
    if (obj && typeof obj === 'object' && !Array.isArray(obj) && !obj.qid && !obj.id) {
      const pick = function (keys) { for (let i = 0; i < keys.length; i++) { if (obj[keys[i]] !== undefined && obj[keys[i]] !== null) return obj[keys[i]]; } return ''; };
      return {
        note: String(pick(['note', 'explanation', 'analysis', '解析', '简明解析', '补充说明', '说明']) || '').trim(),
        mnemonic: String(pick(['mnemonic', '口诀', '速记', '速记口诀']) || '').trim(),
        options: normalizeAiOptions(pick(['options', 'optionNotes', 'optionAnalysis', 'choices', '选项', '选项辨析', '逐项解析']))
      };
    }
    let mn = '';
    const mm = t.match(/(?:口诀|速记口诀|速记|mnemonic)\s*[:：]\s*([^\n]+)/i);
    if (mm) { mn = mm[1].trim(); t = t.replace(mm[0], ''); }
    let note = t;
    const nm = t.match(/(?:简明解析|解析|补充说明|说明|note)\s*[:：]\s*([\s\S]+)/i);
    if (nm) note = nm[1].trim();
    note = note.replace(/^[\s:：\-—"“]+|["”]+$/g, '').trim();
    mn = mn.replace(/^["“]+|["”]+$/g, '').trim();
    return { note: note, mnemonic: mn, options: {} };
  }

  function parseAiAnnotations(text) {
    let t = String(text || '').trim();
    if (!t) return [];
    t = t.replace(/^```[a-zA-Z]*\s*/g, '').replace(/```\s*$/g, '').trim();
    const map = new Map();
    const add = function (it) {
      if (!it || !it.qid) return;
      const prev = map.get(it.qid) || {};
      const opts = Object.assign({}, prev.options || {}, it.options || {});
      map.set(it.qid, { qid: it.qid, note: it.note || prev.note || '', mnemonic: it.mnemonic || prev.mnemonic || '', options: opts });
    };
    const whole = tryParseAiJson(t);
    if (whole !== null) {
      const arr = [];
      const walk = function (o) {
        if (Array.isArray(o)) { o.forEach(walk); return; }
        if (!o || typeof o !== 'object') return;
        if (o.qid || o.QID || o.id || o.ID || o.questionId || o['题目ID']) { collectAiItem(o, arr); return; }
        Object.keys(o).forEach(function (k) {
          const v = o[k];
          if (v && typeof v === 'object') {
            if (/^q[0-9a-f]{8}$/i.test(k)) collectAiItem(Object.assign({ qid: k }, v), arr);
            else walk(v);
          }
        });
      };
      walk(whole);
      arr.forEach(add);
    } else {
      const arr = [];
      scanJsonObjects(t).forEach(function (o) { collectAiItem(o, arr); });
      arr.forEach(add);
    }
    if (!map.size) {
      const re = /(q[0-9a-f]{8})/ig;
      const marks = []; let m;
      while ((m = re.exec(t)) !== null) marks.push({ qid: m[1].toLowerCase(), start: m.index, end: m.index + m[0].length });
      marks.forEach(function (mk, idx) {
        const seg = t.slice(mk.end, idx + 1 < marks.length ? marks[idx + 1].start : t.length);
        const nm = seg.match(/(?:简明解析|解析|note|explanation|analysis|说明)\s*[:：]\s*([\s\S]*?)(?=(?:口诀|速记|mnemonic)\s*[:：]|$)/i);
        const mm = seg.match(/(?:口诀|速记|mnemonic)\s*[:：]\s*([^\n]*)/i);
        let note = nm ? nm[1].trim().replace(/^["“]|["”]$/g, '') : '';
        let mn = mm ? mm[1].trim().replace(/^["“]|["”]$/g, '') : '';
        if (!note && !mn) note = seg.replace(/^[\s:：\-—]+/, '').trim();
        if (note || mn) add({ qid: mk.qid, note: note, mnemonic: mn });
      });
    }
    return Array.from(map.values());
  }

  function saveAiResultFromModal() {
    const box = $('#ai-result-input'); if (!box) return;
    const rawText = box.value;
    let items = parseAiAnnotations(rawText);
    let usedFallback = false;
    if (!items.length && aiModalMode === 'single' && aiModalQid && String(rawText || '').trim()) {
      const ex = extractNoteMnemonic(rawText);
      if (ex.note || ex.mnemonic || Object.keys(ex.options || {}).length) { items = [{ qid: aiModalQid, note: ex.note, mnemonic: ex.mnemonic, options: ex.options || {} }]; usedFallback = true; }
    }
    if (!items.length) { toast('没识别到有效结果：请粘贴 AI 的回复（含解析内容；单题模式可省略 qid，批量模式每题需保留题目ID）'); return; }
    let saved = 0; const missed = []; const savedQids = [];
    items.forEach(function (it) {
      if (!S.qmap.has(it.qid)) { missed.push(it.qid); return; }
      const entry = S.qmap.get(it.qid);
      const cur = S.localNotes[it.qid] || {};
      const next = Object.assign({}, cur);
      if (it.note) next.note = it.note;
      if (it.mnemonic) next.mnemonic = it.mnemonic;
      const itOpts = it.options || {};
      const validOpts = {};
      const optCount = (entry && entry.q && Array.isArray(entry.q.options)) ? entry.q.options.length : 0;
      Object.keys(itOpts).forEach(function (k) {
        const idx = LETTERS.indexOf(k);
        if (idx >= 0 && idx < optCount && itOpts[k]) validOpts[k] = itOpts[k];
      });
      if (Object.keys(validOpts).length) next.options = Object.assign({}, cur.options || {}, validOpts);
      S.localNotes[it.qid] = next; saved++; savedQids.push(it.qid);
    });
    if (saved) saveLS(LS.notes, S.localNotes);
    if (S.view === 'bank' && savedQids.length === 1) S.expanded.add(savedQids[0]);
    closeModal();
    toast(saved
      ? ('已保存 ' + saved + ' 条解析' + (usedFallback ? '（单题模式已按当前题目保存）' : '') + (missed.length ? '；' + missed.length + ' 条未匹配到题目' : '') + '，页面已显示在「补充知识」')
      : ('未保存：' + missed.length + ' 条题目ID 不在当前题库中（' + missed.slice(0, 2).join('、') + '）'));
    render();
  }

  let aiPasteBusy = false;
  // 粘贴并保存：直接读取系统剪贴板中的 AI 回复，填进输入框后复用识别保存逻辑
  async function pasteAndSaveAiResult() {
    const box = $('#ai-result-input'); if (!box || aiPasteBusy) return;
    aiPasteBusy = true;
    const btn = document.querySelector('.ai-paste-save');
    if (btn) btn.disabled = true;
    try {
      let text = '';
      let readOk = false;
      if (navigator.clipboard && typeof navigator.clipboard.readText === 'function') {
        try {
          const v = await navigator.clipboard.readText();
          text = v === null || v === undefined ? '' : String(v);
          readOk = true;
        } catch (e) { readOk = false; }
      }
      if (!readOk) {
        // 部分本地文件环境不支持 Clipboard API，退回 execCommand('paste')
        box.focus();
        let ok = false;
        try { ok = document.execCommand('paste'); } catch (e) { ok = false; }
        if (ok) { text = box.value; readOk = true; }
      }
      if (!readOk) {
        toast('无法读取剪贴板：请点上方输入框按 Ctrl+V 粘贴，或允许浏览器剪贴板权限');
        return;
      }
      if (!text || !text.trim()) {
        toast('剪贴板里没有文字，请先复制 AI 的回复');
        return;
      }
      box.value = text;
      saveAiResultFromModal();
    } finally {
      aiPasteBusy = false;
      const b = document.querySelector('.ai-paste-save');
      if (b) b.disabled = false;
    }
  }

  async function switchBank(val) {
    setBankMenuOpen(false);
    if (!S.banks.some(function (b) { return b.id === val; })) return false;
    if (val === S.bankId) { closeModal(); setMobileSidebar(false); return true; }
    if (S.quiz) {
      const ok = await uiConfirm({
        title: '切换课程？',
        subtitle: S.quiz.title,
        message: '当前还有未完成的练习，切换课程会放弃这次练习的进度。',
        confirmLabel: '切换并放弃练习',
        cancelLabel: '继续答题',
        tone: 'warn'
      });
      if (!ok) return false;
    }
    S.quiz = null; saveQuiz();
    S.bankId = val; S.settings.currentBank = val; saveLS(LS.settings, S.settings);
    S.bankFilter = { q: '', cat: '', type: '', diff: '', mark: '' }; S.bankLimit = 60; S.expanded = new Set(); S.wrongExpanded = new Set(); S.showSheet = false;
    if (S.view === 'quiz' || S.view === 'result') S.view = 'home';
    closeModal(); setMobileSidebar(false);
    render();
    return true;
  }

  function openBankPickerModal() {
    const cur = currentBank();
    let html = '<div class="modal-mask" data-act="modal-mask"><div class="modal bank-modal" role="dialog" aria-modal="true">'
      + '<h3>题库切换</h3><div class="modal-sub">当前：' + esc(cur ? cur.name : '无') + ' · 共 ' + S.banks.length + ' 个题库</div><div class="bank-pick-list">';
    S.banks.forEach(function (b, i) {
      const active = b.id === S.bankId;
      html += '<button class="bank-pick-item' + (active ? ' active' : '') + '" style="--i:' + i + '" data-act="pick-bank" data-id="' + esc(b.id) + '">'
        + '<span class="bp-main"><b>' + esc(b.name) + '</b><span class="bp-sub">' + b.questions.length + ' 题' + (b.source ? ' · ' + esc(b.source) : '') + '</span></span>'
        + (active ? '<span class="pill ok">当前</span>' : '') + '</button>';
    });
    html += '</div><div class="m-actions"><button class="btn" data-act="modal-close">关闭</button></div></div></div>';
    $('#modal-root').innerHTML = html;
  }

  function openNoteEditor(qid) {
    const entry = S.qmap.get(qid); if (!entry) return;
    const q = entry.q;
    const note = getNote(qid);
    const m = getMark(qid);
    // 若当前正在答题且开启了选项乱序，按界面上的显示顺序与字母列出选项，
    // 但仍按原始选项字母保存，保证不同次练习之间备注与选项的对应关系不变
    const cur = curItem();
    const perm = (cur && cur.qid === qid) ? permOf(cur, q) : null;
    const optRows = q.options.length ? '<div class="form-row"><label class="field-label">选项辨析（为什么对 / 为什么错 / 易混点）</label>'
      + (perm && perm.length === q.options.length
        ? perm.map(function (origIdx, dispIdx) {
          const L = letterOf(origIdx);
          return '<div class="opt-note-row"><span class="opt-key">' + letterOf(dispIdx) + '</span><span class="opt-text">' + esc(q.options[origIdx]) + '</span>'
            + '<textarea class="input" data-opt-note="' + L + '" rows="1" placeholder="写一句：为什么对/错…">' + esc(note.options[L] || '') + '</textarea></div>';
        }).join('')
        : q.options.map(function (o, i) {
          const L = letterOf(i);
          return '<div class="opt-note-row"><span class="opt-key">' + L + '</span><span class="opt-text">' + esc(o) + '</span>'
            + '<textarea class="input" data-opt-note="' + L + '" rows="1" placeholder="写一句：为什么对/错…">' + esc(note.options[L] || '') + '</textarea></div>';
        }).join('')) + '</div>' : '';
    $('#modal-root').innerHTML = '<div class="modal-mask" data-act="modal-mask"><div class="modal" role="dialog" aria-modal="true">'
      + '<h3>补充知识与标注</h3>'
      + '<div class="modal-sub">' + TYPE_LABEL[q.type] + (q.category ? ' · ' + esc(q.category) : '') + ' — ' + esc(truncate(q.stem, 70)) + '</div>'
      + '<div class="form-row"><label class="field-label" for="note-mnemonic">速记技巧 / 口诀</label><textarea class="input" id="note-mnemonic" rows="2" placeholder="关键词串联、对比记忆、一句话口诀…">' + esc(note.mnemonic) + '</textarea></div>'
      + '<div class="form-row"><label class="field-label" for="note-text">补充说明</label><textarea class="input" id="note-text" rows="2" placeholder="知识点补充、易错提醒…">' + esc(note.note) + '</textarea></div>'
      + optRows
      + '<div class="form-row"><label class="field-label">题目标记</label><div class="check-row">'
      + '<label><input type="checkbox" id="mark-done" ' + (m.done ? 'checked' : '') + '> 已掌握</label>'
      + '<label><input type="checkbox" id="mark-star" ' + (m.star ? 'checked' : '') + '> 重点</label>'
      + '<label><input type="checkbox" id="mark-unsure" ' + (m.unsure ? 'checked' : '') + '> 存疑</label>'
      + '</div></div>'
      + '<div class="m-actions"><button class="btn ghost-btn" data-act="note-clear" data-id="' + qid + '">清空标注</button><span class="spacer"></span>'
      + '<button class="btn" data-act="modal-close">取消</button><button class="btn primary" data-act="note-save" data-id="' + qid + '">保存</button></div>'
      + '</div></div>';
    const first = $('#note-mnemonic'); if (first) first.focus();
  }

  function saveNoteEditor(qid) {
    const mn = ($('#note-mnemonic') || {}).value || '';
    const tx = ($('#note-text') || {}).value || '';
    const data = { mnemonic: mn.trim(), note: tx.trim(), options: {} };
    $$('#modal-root [data-opt-note]').forEach(function (t) {
      const v = t.value.trim(); if (v) data.options[t.dataset.optNote] = v;
    });
    if (!data.mnemonic && !data.note && !Object.keys(data.options).length) delete S.localNotes[qid];
    else S.localNotes[qid] = data;
    saveLS(LS.notes, S.localNotes);
    setMarkRaw(qid, {
      done: !!($('#mark-done') || {}).checked, star: !!($('#mark-star') || {}).checked,
      unsure: !!($('#mark-unsure') || {}).checked
    });
    closeModal();
    toast('已保存');
    if (S.view === 'bank') { renderBankList(); renderSidebar(); }
    else render();
  }

  async function clearNoteEditor(qid) {
    const ok = await uiConfirm({
      title: '清空这道题的标注？',
      message: '会清空你为这道题写的速记和补充说明；题库自带解析不受影响，内置补充会恢复显示。',
      confirmLabel: '清空标注',
      cancelLabel: '保留',
      tone: 'danger'
    });
    if (!ok) return;
    delete S.localNotes[qid];
    saveLS(LS.notes, S.localNotes);
    closeModal();
    toast('已清空该题的我的标注');
    if (S.view === 'bank') { renderBankList(); renderSidebar(); }
    else render();
  }

  // ---------------------------------------------------------------------------
  // 导入 / 导出
  // ---------------------------------------------------------------------------
  function prettyBankName(filename) {
    let s = String(filename || '').replace(/\.qbank\.json$/i, '').replace(/\.json$/i, '');
    s = s.replace(/-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}$/, '').replace(/-latest$/i, '');
    s = s.replace(/\(\d+\)$/, '');
    return s.trim() || '导入题库';
  }

  function isQuestionLike(x) { return x && typeof x === 'object' && typeof (x.question !== undefined ? x.question : x.stem) === 'string'; }

  function extractBanksFromJson(data, filename) {
    const baseName = prettyBankName(filename);
    const out = [];
    if (Array.isArray(data) && data.length && data.every(isQuestionLike)) {
      out.push({ name: baseName, questions: data });
    } else if (data && typeof data === 'object' && Array.isArray(data.questions) && data.questions.length && data.questions.every(isQuestionLike)) {
      out.push({ name: (data.name && String(data.name).trim()) || baseName, questions: data.questions });
    } else if (data && typeof data === 'object' && !Array.isArray(data)) {
      Object.keys(data).forEach(function (k) {
        if (k === '$schema') return;
        const v = data[k];
        if (Array.isArray(v) && v.length && v.every(isQuestionLike)) out.push({ name: k, questions: v });
      });
    }
    return out;
  }

  function addUserBank(name, questions, source) {
    const idx = S.userBanks.findIndex(function (b) { return b.name === name; });
    const rec = { name: name, source: source || '', questions: questions, addedAt: Date.now() };
    if (idx >= 0) S.userBanks[idx] = rec; else S.userBanks.push(rec);
    saveLS(LS.banks, S.userBanks);
  }

  function handleImportFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    let chain = Promise.resolve();
    let summary = { banks: 0, restored: false, restoredQuiz: false, quizDropped: false, undoFailed: false, notes: 0, failed: 0 };
    files.forEach(function (file) {
      chain = chain.then(function () {
        return file.text().then(function (text) {
          let data;
          try { data = JSON.parse(text); } catch (e) { toast(file.name + ' 不是有效的 JSON 文件'); summary.failed++; return; }
          if (data && data.app === 'mtq-backup') {
            if (!data.data || typeof data.data !== 'object' || Array.isArray(data.data)) {
              toast(file.name + ' 备份文件格式不完整（缺少 data 数据）'); summary.failed++; return;
            }
            const when = data.exportedAt && !isNaN(new Date(data.exportedAt).getTime()) ? fmtDateTime(new Date(data.exportedAt).getTime()) : '未知时间';
            return uiConfirm({
              title: '导入并覆盖当前数据？',
              subtitle: '备份导出于 ' + when + ' · 版本 ' + (data.version || '未知'),
              message: '导入后会覆盖当前的做题记录、标注、设置、正在进行的练习和手动导入的题库。\n导入前会自动保存一份本机快照，可在「记录与导出」点「撤销上次导入」恢复。',
              confirmLabel: '导入并覆盖',
              cancelLabel: '取消',
              tone: 'warn'
            }).then(function (ok) {
              if (!ok) return;
              const info = restoreBackup(data);
              summary.restored = true;
              summary.restoredQuiz = info.quiz === 'restored';
              summary.quizDropped = info.quiz === 'invalid';
              summary.undoFailed = !info.undoOk;
            });
          }
          if (data && (data.app === 'mtq-session' || (typeof data === 'object' && !Array.isArray(data) && Array.isArray(data.items) && ('total' in data) && ('correct' in data) && ('finishedAt' in data)))) {
            toast(file.name + ' 是成绩记录文件，不能导回恢复；请选择「导出全部备份 JSON」生成的文件'); summary.failed++; return;
          }
          if (data && data.app === 'mtq-annotations') {
            const cleanNotes = sanitizeNotesMap(data.notes || {}) || {};
            const cleanMarks = sanitizeMarksMap(data.marks || {}) || {};
            let n = 0;
            Object.keys(cleanNotes).forEach(function (k) { S.localNotes[k] = cleanNotes[k]; n++; });
            Object.keys(cleanMarks).forEach(function (k) { S.marks[k] = cleanMarks[k]; });
            migrateMarks();
            saveLS(LS.notes, S.localNotes); saveLS(LS.marks, S.marks);
            summary.notes += n; return;
          }
          const banks = extractBanksFromJson(data, file.name);
          if (banks.length) {
            banks.forEach(function (b) { addUserBank(b.name, b.questions, '导入：' + file.name); summary.banks++; });
          } else {
            toast(file.name + ' 无法识别为题库 / 备份 / 标注文件'); summary.failed++;
          }
        }).catch(function (err) {
          toast(file.name + ' 读取失败：' + (err && err.message ? err.message : err)); summary.failed++;
        });
      });
    });
    chain.then(function () {
      if (summary.banks) rebuildBanks();
      const bank = currentBank();
      if (bank && S.banks.some(function (b) { return b.id === S.bankId; })) { S.settings.currentBank = S.bankId; saveLS(LS.settings, S.settings); }
      const parts = [];
      if (summary.banks) parts.push('导入 ' + summary.banks + ' 个题库');
      if (summary.restored) parts.push('已从备份恢复' + (summary.restoredQuiz ? '（含进行中的练习）' : ''));
      if (summary.quizDropped) parts.push('进行中的练习引用了当前题库不存在的题目，已跳过');
      if (summary.undoFailed) parts.push('撤销快照保存失败（存储空间不足）');
      if (summary.notes) parts.push('合并 ' + summary.notes + ' 条标注');
      if (summary.failed) parts.push(summary.failed + ' 个文件未识别');
      if (parts.length) toast(parts.join('，'));
      S.bankLimit = 60;
      render();
    }).catch(function (err) { toast('导入出错：' + (err && err.message ? err.message : err)); });
  }

  // ---------------------------------------------------------------------------
  // 导入数据校验：只接受结构正确的题库 / 进度 / 标注 / 成绩，防止损坏或恶意备份写坏页面
  // ---------------------------------------------------------------------------
  const UNSAFE_KEYS = { '__proto__': 1, 'constructor': 1, 'prototype': 1 };
  const QID_RE = /^q[0-9a-f]{8}(?:-\d+)?$/;
  function isPlainObject(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
  function toNum(v) { const n = Number(v); return isFinite(n) && n > 0 ? n : 0; }
  function toCount(v) { return Math.floor(toNum(v)); }
  function sanitizeNoteValue(v) {
    if (!isPlainObject(v)) return null;
    const out = {};
    if (typeof v.mnemonic === 'string') out.mnemonic = v.mnemonic.slice(0, 8000);
    if (typeof v.note === 'string') out.note = v.note.slice(0, 8000);
    if (isPlainObject(v.options)) {
      const opts = {};
      Object.keys(v.options).forEach(function (k) {
        if (/^[A-H]$/.test(k) && typeof v.options[k] === 'string' && v.options[k].trim()) opts[k] = v.options[k].slice(0, 4000);
      });
      if (Object.keys(opts).length) out.options = opts;
    }
    return out;
  }
  function sanitizeNotesMap(raw) {
    if (!isPlainObject(raw)) return null;
    const out = {};
    Object.keys(raw).forEach(function (qid) {
      if (!QID_RE.test(qid)) return;
      const v = sanitizeNoteValue(raw[qid]);
      if (v && (v.mnemonic || v.note || v.options)) out[qid] = v;
    });
    return out;
  }
  function sanitizeMarksMap(raw) {
    if (!isPlainObject(raw)) return null;
    const out = {};
    Object.keys(raw).forEach(function (qid) {
      if (!QID_RE.test(qid)) return;
      const v = raw[qid]; if (!isPlainObject(v)) return;
      const m = {};
      ['done', 'star', 'unsure', 'skip', 'mastered'].forEach(function (k) { if (typeof v[k] === 'boolean') m[k] = v[k]; });
      out[qid] = m;
    });
    return out;
  }
  function sanitizeProgressMap(raw) {
    if (!isPlainObject(raw)) return null;
    const out = {};
    Object.keys(raw).forEach(function (qid) {
      if (!QID_RE.test(qid)) return;
      const p = raw[qid]; if (!isPlainObject(p)) return;
      const rec = {
        attempts: toCount(p.attempts), correct: toCount(p.correct), wrong: toCount(p.wrong), streak: toCount(p.streak),
        last: p.last === 'correct' || p.last === 'wrong' ? p.last : null,
        lastAt: toNum(p.lastAt), firstAt: toNum(p.firstAt), timeMs: toNum(p.timeMs), errorTags: {}, history: []
      };
      // 首次 / 最新一次作答得分（0–1，含马原多选半对 0.5），供成绩预测使用；旧备份没有该字段时按历史推导
      if (typeof p.firstScore === 'number' && isFinite(p.firstScore)) rec.firstScore = Math.max(0, Math.min(1, p.firstScore));
      if (typeof p.lastScore === 'number' && isFinite(p.lastScore)) rec.lastScore = Math.max(0, Math.min(1, p.lastScore));
      if (typeof rec.lastScore !== 'number' && rec.last === 'correct') rec.lastScore = 1;
      if (isPlainObject(p.errorTags)) {
        Object.keys(p.errorTags).forEach(function (k) {
          if (!UNSAFE_KEYS[k] && k.length <= 40) { const n = toCount(p.errorTags[k]); if (n) rec.errorTags[k] = n; }
        });
      }
      if (Array.isArray(p.history)) {
        p.history.slice(-40).forEach(function (h) {
          if (!isPlainObject(h) || (h.r !== 'c' && h.r !== 'w')) return;
          const item = { t: toNum(h.t), r: h.r };
          if (typeof h.s === 'number' && isFinite(h.s)) item.s = Math.max(0, Math.min(1, h.s));
          if (typeof h.tag === 'string' && h.tag.length <= 40) item.tag = h.tag;
          rec.history.push(item);
        });
      }
      out[qid] = rec;
    });
    return out;
  }
  function sanitizeUserBanks(raw) {
    if (!Array.isArray(raw)) return null;
    const out = [];
    raw.slice(0, 200).forEach(function (b) {
      if (!isPlainObject(b) || typeof b.name !== 'string' || !b.name.trim() || !Array.isArray(b.questions)) return;
      const questions = b.questions.slice(0, 50000).filter(isPlainObject);
      if (!questions.length) return;
      out.push({
        name: b.name.trim().slice(0, 200), source: typeof b.source === 'string' ? b.source.slice(0, 300) : '',
        questions: questions, addedAt: toNum(b.addedAt)
      });
    });
    return out;
  }
  function sanitizeSessions(raw) {
    if (!Array.isArray(raw)) return null;
    const out = [];
    raw.slice(0, 100).forEach(function (s) {
      if (!isPlainObject(s) || !Array.isArray(s.detail)) return;
      const detail = [];
      s.detail.slice(0, 5000).forEach(function (d) {
        if (!isPlainObject(d) || typeof d.qid !== 'string' || !QID_RE.test(d.qid)) return;
        const chosen = (typeof d.chosen === 'string' || typeof d.chosen === 'number' || typeof d.chosen === 'boolean' || Array.isArray(d.chosen)) ? d.chosen : null;
        detail.push({
          qid: d.qid, chosen: chosen, correct: d.correct === true ? true : (d.correct === false ? false : null),
          // 半对（马原多选少选）保留 0.5 分；其余按 1 / 0 分
          partial: !!(d.correct === false && d.partial === true), score: d.correct === true ? 1 : (d.correct === false && d.partial === true ? 0.5 : 0),
          answered: d.answered !== false, errorTag: typeof d.errorTag === 'string' ? d.errorTag.slice(0, 60) : null,
          elapsedMs: toNum(d.elapsedMs)
        });
      });
      if (!detail.length) return;
      const total = detail.length;
      const blank = detail.filter(isBlankDetail).length;
      const correct = detail.filter(function (d) { return d.correct === true; }).length;
      const partial = detail.filter(function (d) { return d.correct === false && d.partial; }).length;
      const wrong = detail.filter(function (d) { return !isBlankDetail(d) && d.correct === false && !d.partial; }).length;
      const graded = detail.filter(function (d) { return d.correct !== null; }).length;
      const earned = correct + partial * 0.5;
      out.push({
        id: typeof s.id === 'string' && s.id ? s.id.slice(0, 80) : ('s' + out.length + '_' + out.length),
        bankId: typeof s.bankId === 'string' ? s.bankId.slice(0, 80) : '',
        bankName: typeof s.bankName === 'string' ? s.bankName.slice(0, 200) : '',
        title: typeof s.title === 'string' && s.title ? s.title.slice(0, 200) : '历史记录',
        mode: s.mode === 'exam' ? 'exam' : 'practice', exam: !!s.exam,
        startedAt: toNum(s.startedAt), finishedAt: toNum(s.finishedAt) || Date.now(), durationMs: toNum(s.durationMs),
        total: total, answered: total - blank, graded: graded, correct: correct, partial: partial,
        wrong: wrong, blank: blank, unanswered: blank,
        earned: earned, isMock: !!s.isMock,
        accuracy: graded ? earned / graded : 0, detail: detail
      });
    });
    return out;
  }

  // 进行中的练习：校验并清洗（本地缓存与备份导入共用），结构不合法返回 null
  function sanitizeQuizState(raw) {
    if (!isPlainObject(raw) || !Array.isArray(raw.items) || !raw.items.length || raw.items.length > 5000) return null;
    const items = [];
    for (let i = 0; i < raw.items.length; i++) {
      const it = raw.items[i];
      if (!isPlainObject(it) || typeof it.qid !== 'string' || !S.qmap.has(it.qid)) return null;
      const q = S.qmap.get(it.qid).q;
      const nOpt = q && Array.isArray(q.options) ? q.options.length : 0;
      let chosen = null;
      if (Array.isArray(it.chosen)) chosen = it.chosen.filter(function (x) { return typeof x === 'string'; }).slice(0, 8);
      else if (typeof it.chosen === 'string' || typeof it.chosen === 'number' || typeof it.chosen === 'boolean') chosen = it.chosen;
      let perm = null;
      if (Array.isArray(it.perm) && nOpt > 1 && it.perm.length === nOpt && it.perm.every(function (x) {
        return typeof x === 'number' && Math.floor(x) === x && x >= 0 && x < nOpt;
      }) && new Set(it.perm).size === nOpt) perm = it.perm.slice();
      const submitted = !!it.submitted;
      const correct = it.correct === true ? true : (it.correct === false ? false : null);
      const partial = !!(submitted && correct === false && it.partial === true);
      items.push({
        qid: it.qid, perm: perm, chosen: chosen, submitted: submitted, correct: correct,
        partial: partial, score: submitted ? (correct === true ? 1 : (partial ? 0.5 : 0)) : null,
        recorded: !!it.recorded, errorTag: typeof it.errorTag === 'string' ? it.errorTag.slice(0, 60) : null,
        elapsedMs: toNum(it.elapsedMs)
      });
    }
    const index = typeof raw.index === 'number' && isFinite(raw.index) ? Math.max(0, Math.min(items.length - 1, Math.floor(raw.index))) : 0;
    const activeMs = typeof raw.activeMs === 'number' && isFinite(raw.activeMs) && raw.activeMs >= 0
      ? raw.activeMs : items.reduce(function (sum, it) { return sum + it.elapsedMs; }, 0);
    return {
      id: typeof raw.id === 'string' && raw.id ? raw.id.slice(0, 80) : ('s' + Date.now().toString(36)),
      bankId: typeof raw.bankId === 'string' ? raw.bankId.slice(0, 80) : '',
      mode: raw.mode === 'exam' ? 'exam' : 'practice',
      title: typeof raw.title === 'string' && raw.title ? raw.title.slice(0, 200) : '练习',
      exam: !!raw.exam, createdAt: toNum(raw.createdAt) || Date.now(),
      activeSince: null, activeMs: activeMs, index: index,
      isMock: !!raw.isMock, sequential: !!raw.sequential, manualPaused: !!raw.manualPaused,
      timeLimitMs: (typeof raw.timeLimitMs === 'number' && isFinite(raw.timeLimitMs) && raw.timeLimitMs > 0) ? Math.min(raw.timeLimitMs, 6 * 3600 * 1000) : 0,
      streak: { good: toCount(raw.streak && raw.streak.good), bad: toCount(raw.streak && raw.streak.bad) },
      items: items
    };
  }

  // 设置还原：只接受已知字段并做范围校验，避免损坏备份把状态写坏
  function applyImportedSettings(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
    const next = Object.assign({}, S.settings);
    if (['light', 'dark', 'system'].indexOf(raw.theme) >= 0) {
      next.theme = raw.theme;
      next.themeExplicit = raw.theme !== 'system';
    }
    ['fx', 'sound', 'bgm', 'shuffleOptions', 'skipDone', 'examMix', 'sidebarHidden', 'wrongShuffleQuestions'].forEach(function (k) {
      if (typeof raw[k] === 'boolean') next[k] = raw[k];
    });
    if (raw.randomKind === 'random' || raw.randomKind === 'seq') next.randomKind = raw.randomKind;
    if (typeof raw.syncIntervalMin === 'number' && SYNC_INTERVALS.indexOf(raw.syncIntervalMin) >= 0) next.syncIntervalMin = raw.syncIntervalMin;
    if (['10', '20', '30', '50', '100', 'all'].indexOf(raw.randomCount) >= 0) next.randomCount = raw.randomCount;
    // 筛选条件：新版为数组（多选），兼容旧版单值字符串与 ''；非法项自动丢弃
    if (Array.isArray(raw.diffFilter) || typeof raw.diffFilter === 'string') next.diffFilter = normDiffList(raw.diffFilter);
    if (Array.isArray(raw.typeFilter) || typeof raw.typeFilter === 'string') next.typeFilter = normTypeList(raw.typeFilter);
    if (Array.isArray(raw.wrongTypeFilter) || typeof raw.wrongTypeFilter === 'string') next.wrongTypeFilter = normTypeList(raw.wrongTypeFilter);
    if (Array.isArray(raw.wrongDiffFilter) || typeof raw.wrongDiffFilter === 'string') next.wrongDiffFilter = normDiffList(raw.wrongDiffFilter);
    if (typeof raw.sfxVol === 'number' && isFinite(raw.sfxVol)) next.sfxVol = Math.max(0, Math.min(1, raw.sfxVol));
    if (typeof raw.bgmVol === 'number' && isFinite(raw.bgmVol)) next.bgmVol = Math.max(0, Math.min(1, raw.bgmVol));
    if (typeof raw.sidebarW === 'number' && isFinite(raw.sidebarW)) next.sidebarW = Math.max(180, Math.min(460, Math.round(raw.sidebarW)));
    if (typeof raw.currentBank === 'string' && raw.currentBank) next.currentBank = raw.currentBank;
    if (raw.keyBindings && typeof raw.keyBindings === 'object' && !Array.isArray(raw.keyBindings)) next.keyBindings = normKeyBindings(raw.keyBindings);
    if (raw.bankPracticeKind === 'random' || raw.bankPracticeKind === 'seq') next.bankPracticeKind = raw.bankPracticeKind;
    if (['10', '20', '30', '50', '100', 'all'].indexOf(raw.bankPracticeCount) >= 0) next.bankPracticeCount = raw.bankPracticeCount;
    S.settings = next;
  }

  function restoreBackup(data, opts) {
    opts = opts || {};
    const d = data && data.data;
    if (!d || typeof d !== 'object' || Array.isArray(d)) throw new Error('备份文件缺少 data 字段');
    let undoOk = true;
    if (!opts.skipUndo) {
      try { localStorage.removeItem(LS.undo); } catch (e) { /* 忽略 */ }
      undoOk = saveLS(LS.undo, buildBackupPayload());
    }
    if (Array.isArray(d.userBanks)) {
      const cleanBanks = sanitizeUserBanks(d.userBanks);
      if (cleanBanks) { S.userBanks = cleanBanks; saveLS(LS.banks, S.userBanks); }
    }
    if (d.progress && typeof d.progress === 'object') {
      const cleanProgress = sanitizeProgressMap(d.progress);
      if (cleanProgress) { S.progress = cleanProgress; saveLS(LS.progress, S.progress); }
    }
    if (d.marks && typeof d.marks === 'object') {
      const cleanMarks = sanitizeMarksMap(d.marks);
      if (cleanMarks) { S.marks = cleanMarks; migrateMarks(); saveLS(LS.marks, S.marks); }
    }
    if (d.localNotes && typeof d.localNotes === 'object') {
      const cleanNotes = sanitizeNotesMap(d.localNotes);
      if (cleanNotes) { S.localNotes = cleanNotes; saveLS(LS.notes, S.localNotes); }
    }
    if (Array.isArray(d.sessions)) {
      const cleanSessions = sanitizeSessions(d.sessions);
      if (cleanSessions) { S.sessions = cleanSessions; saveLS(LS.sessions, S.sessions); }
    }
    if (d.settings && typeof d.settings === 'object') {
      applyImportedSettings(d.settings);
      saveLS(LS.settings, S.settings);
    }
    if (S.settings.currentBank) S.bankId = S.settings.currentBank;
    rebuildBanks();
    if (S.bankId) { S.settings.currentBank = S.bankId; saveLS(LS.settings, S.settings); }
    // 进行中的练习：新备份包含 quiz（null 或对象）；旧备份没有该字段时保留当前练习
    let quizState = 'none';
    if (Object.prototype.hasOwnProperty.call(d, 'quiz')) {
      const srcQuiz = d.quiz;
      if (srcQuiz && typeof srcQuiz === 'object' && Array.isArray(srcQuiz.items) && srcQuiz.items.length) {
        const cleanQuiz = sanitizeQuizState(srcQuiz);
        if (cleanQuiz) {
          S.quiz = cleanQuiz;
          quizState = 'restored';
        } else {
          S.quiz = null;
          quizState = 'invalid';
        }
      } else {
        S.quiz = null;
        quizState = 'none';
      }
      saveQuiz();
    }
    S.result = null;
    if (S.view === 'result' || (S.view === 'quiz' && !S.quiz)) S.view = 'home';
    applyTheme(); applyFx(); applySidebar(); applyBgm();
    return { undoOk: undoOk, quiz: quizState };
  }

  function buildBackupPayload() {
    return {
      app: 'mtq-backup', version: APP_VERSION, exportedAt: new Date().toISOString(),
      data: {
        userBanks: S.userBanks, progress: S.progress, marks: S.marks, localNotes: S.localNotes,
        sessions: S.sessions,
        // 明确写入当前题库，避免恢复后 currentBank 为空导致数据指纹漂移
        settings: Object.assign({}, S.settings, { currentBank: S.bankId || S.settings.currentBank || null }),
        quiz: S.quiz
      }
    };
  }

  function exportBackup() {
    download('研题备份-' + dateStamp() + '.json', JSON.stringify(buildBackupPayload(), null, 2));
  }

  // ---------------------------------------------------------------------------
  // 云同步：GitHub Gist（单文件 yanti-sync.json；token 单独保存在 LS.sync，不写入备份）
  // ---------------------------------------------------------------------------
  function stableStringify(v) {
    if (v === undefined) return 'null';
    if (v === null || typeof v !== 'object') return JSON.stringify(v);
    if (Array.isArray(v)) return '[' + v.map(function (x) { return x === undefined ? 'null' : stableStringify(x); }).join(',') + ']';
    return '{' + Object.keys(v).sort().filter(function (k) { return v[k] !== undefined; }).map(function (k) {
      return JSON.stringify(k) + ':' + stableStringify(v[k]);
    }).join(',') + '}';
  }
  // 计算数据指纹时不把“当前活动段时间戳”算进去（不同设备恢复后必然不同）
  function syncComparableData(payload) {
    const d = Object.assign({}, payload.data);
    if (d.quiz && typeof d.quiz === 'object') {
      const q = Object.assign({}, d.quiz);
      delete q.activeSince;
      d.quiz = q;
    }
    return d;
  }
  function backupHash(payload) {
    const str = stableStringify(syncComparableData(payload));
    return fnv1a(str) + ':' + str.length;
  }
  function syncIsEnabled() { return !!(syncCfg && syncCfg.enabled && syncCfg.token && syncCfg.gistId); }
  function loadSyncCfg() {
    const raw = loadLS(LS.sync, {});
    const d = isPlainObject(raw) ? raw : {};
    const cfg = {
      enabled: d.enabled === true,
      token: typeof d.token === 'string' ? d.token : '',
      gistId: typeof d.gistId === 'string' ? d.gistId : '',
      filename: SYNC_FILE,
      githubLogin: typeof d.githubLogin === 'string' ? d.githubLogin.slice(0, 100) : '',
      lastRemoteUpdatedAt: typeof d.lastRemoteUpdatedAt === 'string' ? d.lastRemoteUpdatedAt : '',
      lastSyncHash: typeof d.lastSyncHash === 'string' ? d.lastSyncHash : '',
      lastSyncedAt: toNum(d.lastSyncedAt), lastPullAt: toNum(d.lastPullAt)
    };
    if (!cfg.token || !cfg.gistId) cfg.enabled = false;
    return cfg;
  }
  function saveSyncCfg() {
    try { localStorage.setItem(LS.sync, JSON.stringify(syncCfg)); }
    catch (e) { toast('保存云同步配置失败（本地存储空间不足）'); }
  }
  const SYNC_INTERVALS = [0, 1, 3, 5, 10, 30]; // 0 = 关闭定时同步，其余为分钟
  function syncIntervalMin() {
    const v = parseInt(S.settings.syncIntervalMin, 10);
    return (isFinite(v) && v >= 0 && SYNC_INTERVALS.indexOf(v) >= 0) ? v : 10;
  }
  function syncAutoEnabled() { return syncIntervalMin() > 0; }
  // 定时同步：每到一个间隔就同步一次（拉取云端更新 + 上传本机待同步改动）；
  // 改设置 / 连接 / 断开时都会重新调度，保证设置即时生效。
  function startSyncTicker() {
    if (syncTicker) { clearTimeout(syncTicker); syncTicker = null; }
    if (!syncIsEnabled() || !syncAutoEnabled()) return;
    syncTicker = setTimeout(function () {
      syncTicker = null;
      syncSmart(false);
      startSyncTicker();
    }, syncIntervalMin() * 60000);
  }
  function scheduleSyncPush() {
    if (!syncIsEnabled() || syncApplying || syncConflictPending) return;
    syncPendingPush = true;
    if (!syncAutoEnabled()) { updateSyncStatusDom(); return; }
    if (syncTimer) clearTimeout(syncTimer);
    const interval = syncIntervalMin() * 60000;
    const elapsed = Date.now() - (syncCfg.lastSyncedAt || 0);
    // 已到间隔：稍作防抖立即同步；未到间隔：等周期计时器到点再一起同步
    const delay = elapsed >= interval ? 1500 : -1;
    if (delay < 0) { updateSyncStatusDom(); return; }
    syncTimer = setTimeout(function () { syncTimer = null; syncPendingPush = false; syncSmart(false); }, delay);
  }
  function syncStatusText() {
    let base = syncUiMsg || (syncCfg.lastSyncedAt ? '上次同步：' + fmtDateTime(syncCfg.lastSyncedAt) : '已连接，等待首次同步');
    if (!syncUiMsg) {
      if (!syncAutoEnabled()) base += ' · 定时同步已关闭（打开应用时仍会自动同步一次，可手动同步）';
      else if (!syncCfg.lastSyncedAt) base += ' · 定时同步：每 ' + syncIntervalMin() + ' 分钟（即将同步）';
      else if (syncPendingPush) {
        const next = new Date((syncCfg.lastSyncedAt || 0) + syncIntervalMin() * 60000);
        base += ' · 有待同步改动，下次定时同步：' + fmtDateTime(next.getTime());
      } else base += ' · 定时同步：每 ' + syncIntervalMin() + ' 分钟';
    }
    return base;
  }
  function updateSyncStatusDom() {
    const el = document.getElementById('sync-status'); if (!el) return;
    el.textContent = syncStatusText();
  }
  function syncErrorText(err) { return err && err.message ? err.message : '未知错误'; }

  async function ghRequest(token, path, opts) {
    opts = opts || {};
    const headers = Object.assign({ 'Accept': 'application/vnd.github+json', 'Authorization': 'Bearer ' + token }, opts.body ? { 'Content-Type': 'application/json' } : {}, opts.headers || {});
    let res;
    try {
      res = await fetch('https://api.github.com' + path, { method: opts.method || 'GET', headers: headers, body: opts.body ? JSON.stringify(opts.body) : undefined });
    } catch (e) {
      throw new Error('网络错误，无法连接 GitHub API（可能当前网络无法访问）');
    }
    let data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    if (!res.ok) {
      const msg = data && data.message ? data.message : ('HTTP ' + res.status);
      if (res.status === 403 && /rate limit/i.test(msg)) throw new Error('GitHub API 请求过于频繁被限流，请稍后再试（' + msg + '）');
      if (res.status === 401 || res.status === 403) throw new Error('token 无效或权限不足（' + msg + '）');
      if (res.status === 404) throw new Error('云端 Gist 不存在或无权访问（' + msg + '）');
      throw new Error(msg);
    }
    return data;
  }

  async function readGistBackup(gist) {
    const file = gist && gist.files && gist.files[SYNC_FILE];
    if (!file) throw new Error('云端 Gist 中没有 ' + SYNC_FILE);
    let text = file.content;
    if (file.truncated && file.raw_url) {
      // 只允许从 GitHub 的 Gist 内容域下载，避免 API 返回的 raw_url 指向其它站点
      let rawUrl;
      try { rawUrl = new URL(String(file.raw_url)); } catch (e) { throw new Error('云端同步文件地址无效'); }
      if (rawUrl.protocol !== 'https:' || !/(^|\.)githubusercontent\.com$/i.test(rawUrl.hostname)) {
        throw new Error('云端同步文件地址不受信任');
      }
      try { const r = await fetch(rawUrl.href); if (!r.ok) throw new Error('http'); text = await r.text(); }
      catch (e) { throw new Error('云端同步文件过大且下载失败'); }
    }
    let parsed;
    try { parsed = JSON.parse(text); } catch (e) { throw new Error('云端同步文件不是有效 JSON'); }
    if (!parsed || parsed.app !== 'mtq-backup' || !parsed.data || typeof parsed.data !== 'object') throw new Error('云端同步文件格式无法识别');
    return { payload: parsed, updatedAt: gist.updated_at || '', hash: backupHash(parsed) };
  }

  async function fetchRemoteGist() {
    const gist = await ghRequest(syncCfg.token, '/gists/' + encodeURIComponent(syncCfg.gistId));
    const parsed = await readGistBackup(gist);
    return { gist: gist, payload: parsed.payload, updatedAt: parsed.updatedAt, hash: parsed.hash };
  }

  async function pushLocal(payload, hash, opts) {
    opts = opts || {};
    const content = JSON.stringify(payload);
    const res = await ghRequest(syncCfg.token, '/gists/' + encodeURIComponent(syncCfg.gistId), {
      method: 'PATCH', body: { files: { [SYNC_FILE]: { content: content } } }
    });
    syncCfg.lastRemoteUpdatedAt = (res && res.updated_at) || new Date().toISOString();
    syncCfg.lastSyncHash = hash;
    syncCfg.lastSyncedAt = Date.now();
    syncConflictPending = false;
    syncPendingPush = false;
    syncUiMsg = '已上传到云端（' + fmtDateTime(syncCfg.lastSyncedAt) + '）';
    saveSyncCfg();
    updateSyncStatusDom();
    if (opts.manual) toast('已上传本机数据到云端');
  }

  function applyRemoteBackup(remote, opts) {
    opts = opts || {};
    syncApplying = true;
    let info;
    try { info = restoreBackup(remote.payload); }
    finally { syncApplying = false; }
    syncCfg.lastRemoteUpdatedAt = remote.updatedAt || syncCfg.lastRemoteUpdatedAt;
    syncCfg.lastSyncHash = remote.hash;
    syncCfg.lastSyncedAt = Date.now();
    syncConflictPending = false;
    syncPendingPush = false;
    syncPendingRemote = null;
    syncUiMsg = '已从云端拉取（' + fmtDateTime(syncCfg.lastSyncedAt) + '）';
    saveSyncCfg();
    render();
    syncUiMsg = '已从云端拉取（' + fmtDateTime(syncCfg.lastSyncedAt) + '）';
    updateSyncStatusDom();
    if (opts.toast !== false) toast('已从云端同步最新记录');
    return info;
  }

  async function syncSmart(manual) {
    if (!syncIsEnabled() || syncBusy) return;
    syncBusy = true;
    if (manual) { syncUiMsg = '正在同步…'; updateSyncStatusDom(); }
    try {
      const remote = await fetchRemoteGist();
      syncCfg.lastPullAt = Date.now();
      const localPayload = buildBackupPayload();
      const localHash = backupHash(localPayload);
      if (remote.hash === localHash) {
        syncCfg.lastRemoteUpdatedAt = remote.updatedAt || syncCfg.lastRemoteUpdatedAt;
        syncCfg.lastSyncHash = localHash;
        syncCfg.lastSyncedAt = Date.now();
        syncConflictPending = false;
        syncPendingPush = false;
        syncUiMsg = '已是最新（' + fmtDateTime(syncCfg.lastSyncedAt) + '）';
        saveSyncCfg(); updateSyncStatusDom();
        if (manual) toast('云端与本机一致，已是最新');
        return;
      }
      const base = syncCfg.lastSyncHash || '';
      const localDirty = localHash !== base;
      const remoteDirty = remote.hash !== base;
      if (localDirty && remoteDirty) {
        syncPendingRemote = remote;
        openSyncConflictModal(remote);
        return;
      }
      if (remoteDirty && !localDirty) {
        applyRemoteBackup(remote, { toast: true });
        return;
      }
      await pushLocal(localPayload, localHash, { manual: !!manual });
    } catch (err) {
      syncUiMsg = '同步失败：' + syncErrorText(err);
      updateSyncStatusDom();
      if (manual) toast(syncUiMsg);
    } finally {
      syncBusy = false;
    }
  }

  function openSyncConflictModal(remote) {
    syncConflictPending = true;
    let when = '未知';
    if (remote && remote.updatedAt) {
      const t = new Date(remote.updatedAt).getTime();
      if (!isNaN(t)) when = fmtDateTime(t);
    }
    const html = '<div class="modal-mask" data-act="modal-mask"><div class="modal" role="dialog" aria-modal="true">'
      + '<h3>云同步冲突</h3>'
      + '<div class="modal-sub">云端与本地都有新改动。选择保留哪一边（会覆盖另一边；拉取云端前会自动保存本地快照）。</div>'
      + '<div class="ai-target">云端更新：' + esc(when) + ' · 本机上次同步：' + (syncCfg.lastSyncedAt ? esc(fmtDateTime(syncCfg.lastSyncedAt)) : '尚未同步') + '</div>'
      + '<div class="m-actions"><button class="btn" data-act="modal-close">稍后处理</button>'
      + '<button class="btn" data-act="sync-take-remote">以云端为准（覆盖本机）</button>'
      + '<button class="btn primary" data-act="sync-take-local">以本机为准（覆盖云端）</button></div>'
      + '</div></div>';
    $('#modal-root').innerHTML = html;
    syncUiMsg = '检测到云端冲突，等待选择';
    updateSyncStatusDom();
  }

  async function connectSync() {
    const input = document.getElementById('sync-token');
    const token = input ? input.value.trim() : '';
    if (!token) { toast('请先粘贴 GitHub token'); return; }
    syncUiMsg = '正在验证 token…'; updateSyncStatusDom();
    try {
      const user = await ghRequest(token, '/user');
      const gists = await ghRequest(token, '/gists?per_page=100');
      const found = Array.isArray(gists) ? gists.filter(function (g) { return g && g.files && g.files[SYNC_FILE]; })[0] : null;
      if (found) {
        syncCfg = { enabled: true, token: token, gistId: found.id, filename: SYNC_FILE, githubLogin: (user && user.login) || '', lastRemoteUpdatedAt: found.updated_at || '', lastSyncHash: '', lastSyncedAt: 0, lastPullAt: 0 };
        saveSyncCfg(); syncUiMsg = '已找到云端同步，正在比较…';
        render(); updateSyncStatusDom();
        await syncSmart(true);
      } else {
        const payload = buildBackupPayload();
        const created = await ghRequest(token, '/gists', {
          method: 'POST',
          body: { description: '研题同步数据（yanti-sync）', public: false, files: { [SYNC_FILE]: { content: JSON.stringify(payload) } } }
        });
        syncCfg = { enabled: true, token: token, gistId: created.id, filename: SYNC_FILE, githubLogin: (user && user.login) || '', lastRemoteUpdatedAt: created.updated_at || '', lastSyncHash: backupHash(payload), lastSyncedAt: Date.now() };
        saveSyncCfg(); syncUiMsg = '已创建私密 Gist 并上传本机数据（' + fmtDateTime(syncCfg.lastSyncedAt) + '）';
        render(); updateSyncStatusDom();
        toast('已创建同步 Gist（私密），之后会自动同步');
      }
      startSyncTicker();
    } catch (err) {
      syncUiMsg = '连接失败：' + syncErrorText(err);
      updateSyncStatusDom();
      toast(syncUiMsg);
    }
  }

  async function pullSyncForce() {
    if (!syncIsEnabled()) return;
    const ok = await uiConfirm({
      title: '从云端拉取？',
      message: '会用云端记录覆盖本机的做题记录、设置和进行中的练习。拉取前会自动保存一份本机快照。',
      confirmLabel: '拉取云端',
      cancelLabel: '取消',
      tone: 'warn'
    });
    if (!ok) return;
    if (syncBusy) return;
    syncBusy = true; syncUiMsg = '正在拉取云端数据…'; updateSyncStatusDom();
    try {
      const remote = await fetchRemoteGist();
      applyRemoteBackup(remote, { toast: true });
    } catch (err) {
      syncUiMsg = '拉取失败：' + syncErrorText(err); updateSyncStatusDom(); toast(syncUiMsg);
    } finally { syncBusy = false; }
  }

  async function pushSyncForce() {
    if (!syncIsEnabled()) return;
    const ok = await uiConfirm({
      title: '用本机覆盖云端？',
      message: '本机当前的做题记录与设置会覆盖云端同步记录，其他设备若还没同步将受影响。',
      confirmLabel: '覆盖云端',
      cancelLabel: '取消',
      tone: 'warn'
    });
    if (!ok) return;
    if (syncBusy) return;
    syncBusy = true; syncUiMsg = '正在上传本机数据…'; updateSyncStatusDom();
    try {
      const payload = buildBackupPayload();
      await pushLocal(payload, backupHash(payload), { manual: true });
      syncUiMsg = '已上传到云端（' + fmtDateTime(syncCfg.lastSyncedAt) + '）'; updateSyncStatusDom();
      if (S.view === 'data') render();
    } catch (err) {
      syncUiMsg = '上传失败：' + syncErrorText(err); updateSyncStatusDom(); toast(syncUiMsg);
    } finally { syncBusy = false; }
  }

  function syncCardHTML() {
    if (!syncIsEnabled()) {
      return '<div class="card sync-card"><h3 class="card-title">云同步（GitHub Gist）</h3>'
        + '<p class="hint-text" style="margin:0 0 10px">把备份同步到你的私密 Gist，电脑和手机填同一个 token 即可接着做。token 只保存在本机、不写入备份；Gist 不公开列出，但拿到链接的人可见。</p>'
        + '<div class="row sync-connect-row"><input type="password" class="input" id="sync-token" placeholder="粘贴 GitHub token（ghp_...，只需 gist 权限）" autocomplete="off" spellcheck="false" aria-label="GitHub token">'
        + '<button class="btn primary" data-act="sync-connect">连接 / 创建 Gist</button></div>'
        + '<p class="hint-text" style="margin:8px 0 0"><a href="https://github.com/settings/tokens/new?scopes=gist&description=yanti-sync" target="_blank" rel="noopener noreferrer">去 GitHub 创建 token（只勾 gist）</a> · '
        + '<span id="sync-status">' + esc(syncUiMsg || '还没有连接云同步') + '</span></p></div>';
    }
    const intv = syncIntervalMin();
    const intvPills = SYNC_INTERVALS.map(function (m) {
      const on = m === intv;
      const label = m === 0 ? '关闭' : (m + ' 分钟');
      return '<button class="seg-pill' + (on ? ' on' : '') + '" data-act="set-sync-interval" data-val="' + m + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + label + '</button>';
    }).join('');
    return '<div class="card sync-card"><h3 class="card-title">云同步（GitHub Gist）</h3>'
      + '<p class="hint-text" style="margin:0 0 10px">已连接 <b>' + esc(syncCfg.githubLogin ? '@' + syncCfg.githubLogin : 'GitHub') + '</b> 的 Gist：<code>' + esc(syncCfg.gistId) + '</code>。每次打开应用会自动同步一次，之后按下方间隔定时同步；也可以随时手动同步。</p>'
      + '<div class="qs-row sync-interval-row" style="margin-bottom:10px"><span class="qs-label" style="width:auto;white-space:nowrap">定时同步间隔</span><div class="seg-pills" role="group" aria-label="定时同步间隔">' + intvPills + '</div></div>'
      + '<div class="row"><button class="btn primary" data-act="sync-now">立即同步</button><button class="btn" data-act="sync-push">上传本机</button><button class="btn" data-act="sync-pull">拉取云端</button><button class="btn danger" data-act="sync-disconnect">断开云同步</button></div>'
      + '<p class="hint-text" style="margin:8px 0 0">每个间隔到点会自动同步一次（拉取云端更新并上传本机改动），改动设置后立即生效；间隔越短越容易触发 GitHub 限流，建议 5～10 分钟以上。</p>'
      + '<p class="hint-text" style="margin:8px 0 0" id="sync-status">' + esc(syncStatusText()) + '</p></div>';
  }

  function exportNotes() {
    const payload = { app: 'mtq-annotations', version: APP_VERSION, exportedAt: new Date().toISOString(), notes: S.localNotes, marks: S.marks };
    download('研题标注-' + dateStamp() + '.json', JSON.stringify(payload, null, 2));
  }

  function csvCell(v) {
    let s = String(v === null || v === undefined ? '' : v);
    // 防 CSV 公式注入：Excel / WPS 会把以 = + - @ 开头的单元格当公式执行
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function toCSV(rows) { return '\uFEFF' + rows.map(function (r) { return r.map(csvCell).join(','); }).join('\r\n'); }

  function exportSessionJSON() {
    const r = S.result; if (!r) return;
    const out = {
      app: 'mtq-session', version: APP_VERSION,
      title: r.title, bankName: r.bankName, mode: r.mode, finishedAt: new Date(r.finishedAt).toISOString(),
      durationMs: r.durationMs, total: r.total, answered: r.answered, correct: r.correct, partial: r.partial || 0, wrong: r.wrong, blank: r.blank || 0, unanswered: r.unanswered || 0, accuracy: r.accuracy, score: r.isMock ? r.earned : undefined,
      items: (r.detail || []).map(function (d, i) {
        const q = (S.qmap.get(d.qid) || {}).q;
        return {
          no: i + 1, qid: d.qid, type: q ? q.type : '', category: q ? q.category : '',
          question: q ? q.stem : '', options: q ? q.options : [],
          yourAnswer: q ? chosenText(q, d.chosen) : String(d.chosen), correctAnswer: q ? formatAnswerText(q, q.answer) : '',
          result: d.correct === true ? 'correct' : (d.correct === false ? (d.answered ? 'wrong' : 'blank_wrong') : 'blank'),
          score: d.score,
          errorTag: d.errorTag || '', elapsedMs: d.elapsedMs || 0
        };
      })
    };
    download('成绩记录-' + dateStamp() + '.json', JSON.stringify(out, null, 2));
  }

  function exportSessionCSV() {
    const r = S.result; if (!r) return;
    const rows = [['序号', '题型', '章节', '题干', '你的答案', '正确答案', '结果', '用时(秒)', '错因']];
    r.detail.forEach(function (d, i) {
      const q = (S.qmap.get(d.qid) || {}).q;
      const result = d.correct === true ? '正确' : (d.correct === false ? (d.partial ? '半对(0.5分)' : (d.answered ? '错误' : '未作答(计错)')) : '未作答');
      rows.push([i + 1, q ? TYPE_LABEL[q.type] : '', q ? q.category : '', q ? q.stem : '', q ? chosenText(q, d.chosen) : '', q ? formatAnswerText(q, q.answer) : '', result, Math.round((d.elapsedMs || 0) / 1000), d.errorTag || '']);
    });
    download('成绩记录-' + dateStamp() + '.csv', toCSV(rows), 'text/csv');
  }

  function exportAllCSV() {
    const bank = currentBank(); if (!bank) return;
    const rows = [['课程', '题号', '题型', '章节', '题干', '正确答案', '作答次数', '答对', '答错', '状态', '连对', '错因', '速记技巧', '补充说明', '标记']];
    bank.questions.forEach(function (q) {
      const p = S.progress[q.qid] || {};
      const m = getMark(q.qid), n = getNote(q.qid);
      let status = '未做';
      if (m.done) status = '已掌握';
      else if (!p.attempts) status = '未做';
      else if (isMastered(q.qid)) status = '已掌握';
      else if (p.last === 'wrong') status = '待订正';
      else status = '待巩固';
      const tags = p.errorTags ? Object.keys(p.errorTags).filter(function (k) { return p.errorTags[k] > 0; }).map(function (k) { return k + '×' + p.errorTags[k]; }).join('；') : '';
      const marks = [m.done ? '已掌握' : '', m.star ? '重点' : '', m.unsure ? '存疑' : ''].filter(Boolean).join('；');
      rows.push([bank.name, q.no, TYPE_LABEL[q.type], q.category, q.stem, formatAnswerText(q, q.answer), p.attempts || 0, p.correct || 0, p.wrong || 0, status, p.streak || 0, tags, n.mnemonic || '', n.note || '', marks]);
    });
    download('做题记录-' + dateStamp() + '.csv', toCSV(rows), 'text/csv');
  }

  // ---------------------------------------------------------------------------
  // 渲染入口
  // ---------------------------------------------------------------------------
  const VIEWS = {
    home: viewHome, start: viewStart, quiz: viewQuiz, result: viewResult, analysis: viewAnalysis,
    wrongbook: viewWrongBook, bank: viewBank, data: viewData, about: viewAbout
  };

  function render() {
    // 离开答题页后恢复「开始练习时自动收起」的侧边栏；用户手动切换过的不会被动改回
    if (autoCollapsedSidebar && S.view !== 'quiz') {
      autoCollapsedSidebar = false;
      if (S.settings.sidebarHidden) {
        S.settings.sidebarHidden = false;
        saveLS(LS.settings, S.settings);
        applySidebar();
      }
    }
    syncQuizTimer();
    const viewChanged = S.view !== S.lastView;
    const enteredQuiz = viewChanged && S.view === 'quiz';
    if (viewChanged) clearPartyLayers();
    renderSidebar();
    const main = $('#main');
    if (!main) return;
    const fn = VIEWS[S.view] || viewHome;
    main.innerHTML = fn();
    // 题目切换动效：根据切换方向给题卡加滑入 / 淡入类（进入页面时的首次渲染仍用 view-in / card-in）
    if (S.view === 'quiz' && S.quiz && quizNavDir && !S.quiz.manualPaused) {
      const qcardEl = main.querySelector('#qcard');
      if (qcardEl) qcardEl.classList.add(quizNavDir === 'jump' ? 'q-jump-in' : ('q-slide-' + quizNavDir));
    }
    quizNavDir = null;
    refreshSidebarBadges();
    updateFullscreenBtn();
    if (S.freshView) { window.scrollTo(0, 0); S.freshView = false; }
    if (viewChanged) {
      S.lastView = S.view;
      const wrap = main.querySelector('.main-inner'); if (wrap) wrap.classList.add('view-in');
      const card = main.querySelector('#qcard'); if (card) card.classList.add('card-in');
    }
    if (enteredQuiz && S.quiz) setTimeout(maybeShowQuizIntro, 60);
  }

  function navigate(view) {
    S.view = view; S.freshView = true;
    render();
  }

  // ---------------------------------------------------------------------------
  // 事件
  // ---------------------------------------------------------------------------
  function toggleFullscreen() {
    try {
      if (document.fullscreenElement) {
        if (document.exitFullscreen) { const p = document.exitFullscreen(); if (p && p.catch) p.catch(function () {}); }
      } else if (document.documentElement.requestFullscreen) {
        const p = document.documentElement.requestFullscreen();
        if (p && p.catch) p.catch(function () { toast('当前环境无法进入全屏'); });
      } else { toast('当前浏览器不支持全屏'); }
    } catch (e) { toast('当前环境无法进入全屏'); }
  }
  let autoCollapsedSidebar = false; // 开始练习时自动收起侧边栏；离开答题页后恢复（用户手动操作的以用户为准）
  function toggleSidebar() {
    if (isMobileLayout()) { setMobileSidebar(!mobileSidebarOpen()); return; }
    autoCollapsedSidebar = false;
    S.settings.sidebarHidden = !S.settings.sidebarHidden;
    saveLS(LS.settings, S.settings); applySidebar();
    const focused = document.activeElement;
    if (S.settings.sidebarHidden) {
      const fab = document.getElementById('sidebar-fab');
      if (fab && focused && focused.closest && focused.closest('#sidebar')) fab.focus({ preventScroll: true });
    } else {
      const btn = document.querySelector('#sidebar .side-hide-btn');
      if (btn && focused && focused.id === 'sidebar-fab') btn.focus({ preventScroll: true });
    }
  }

  const ACTIONS = {
    'nav': function (el) {
      if (isMobileLayout()) setMobileSidebar(false);
      const v = el.dataset.view;
      if (v === 'quiz' && !S.quiz) { navigate('start'); return; }
      navigate(v);
    },
    'set-theme': function (el) {
      const v = el.dataset.theme;
      if (['light', 'dark', 'system'].indexOf(v) < 0) return;
      S.settings.theme = v;
      S.settings.themeExplicit = v !== 'system';
      saveLS(LS.settings, S.settings); applyTheme(); sidebarSig = sidebarSignature();
      const slider = document.querySelector('.theme-slider');
      if (slider) {
        slider.setAttribute('data-active', v);
        Array.prototype.forEach.call(slider.querySelectorAll('.theme-opt'), function (b) {
          const on = b.dataset.theme === v;
          b.classList.toggle('on', on);
          b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
      }
    },
    'toggle-fx': function () {
      S.settings.fx = S.settings.fx === false;
      saveLS(LS.settings, S.settings); applyFx(); updateSwitchDom('toggle-fx', S.settings.fx !== false); sidebarSig = sidebarSignature(); sfx('tick');
    },
    'toggle-sound': function () {
      S.settings.sound = S.settings.sound === false;
      saveLS(LS.settings, S.settings); updateSwitchDom('toggle-sound', S.settings.sound !== false); sidebarSig = sidebarSignature(); sfx('right');
    },
    'toggle-bgm': function () { toggleBgmSetting(); },
    'toggle-shuffle': function () {
      S.settings.shuffleOptions = !S.settings.shuffleOptions;
      saveLS(LS.settings, S.settings); updateSwitchDom('toggle-shuffle', !!S.settings.shuffleOptions); syncStartSettingsDom(); sfx('tick');
    },
    'toggle-skipdone': function () {
      S.settings.skipDone = !S.settings.skipDone;
      saveLS(LS.settings, S.settings); updateSwitchDom('toggle-skipdone', !!S.settings.skipDone); syncStartSettingsDom(); syncBankPracticeDom(); sfx('tick');
    },
    'toggle-exam-mix': function (el) {
      if (el.disabled || S.settings.randomKind === 'seq' || normTypeList(S.settings.typeFilter).length) return;
      S.settings.examMix = !S.settings.examMix;
      if (S.settings.examMix && S.settings.randomCount === 'all') S.settings.randomCount = '100';
      saveLS(LS.settings, S.settings); syncStartSettingsDom(); sfx('tick');
    },
    'toggle-wrong-shuffle-q': function () {
      S.settings.wrongShuffleQuestions = !S.settings.wrongShuffleQuestions;
      saveLS(LS.settings, S.settings); updateSwitchDom('toggle-wrong-shuffle-q', !!S.settings.wrongShuffleQuestions); sfx('tick');
    },
    'set-wrong-opt': function (el) {
      if (el.disabled) return;
      const key = el.dataset.key, val = el.dataset.val;
      if (key === 'wrongTypeFilter') {
        if (val !== '' && TYPE_ORDER.indexOf(val) < 0) return;
        S.settings.wrongTypeFilter = val === '' ? [] : toggleInList(normTypeList(S.settings.wrongTypeFilter), val);
      } else if (key === 'wrongDiffFilter') {
        if (val !== '' && ['难', '中', '易'].indexOf(val) < 0) return;
        S.settings.wrongDiffFilter = val === '' ? [] : toggleInList(normDiffList(S.settings.wrongDiffFilter), val);
      } else return;
      saveLS(LS.settings, S.settings); sfx('tick');
      // 筛选条件会影响重做按钮的题数，整页重渲染
      render();
    },
    'set-opt': function (el) {
      if (el.disabled) return;
      const key = el.dataset.key, val = el.dataset.val;
      if (key === 'bankPracticeKind' && (val === 'random' || val === 'seq')) {
        S.settings.bankPracticeKind = val;
        saveLS(LS.settings, S.settings); syncBankPracticeDom(); sfx('tick'); return;
      }
      if (key === 'bankPracticeCount' && ['10', '20', '30', '50', '100', 'all'].indexOf(val) >= 0) {
        if (S.settings.bankPracticeKind === 'seq') return;
        S.settings.bankPracticeCount = val;
        saveLS(LS.settings, S.settings); syncBankPracticeDom(); sfx('tick'); return;
      }
      if (key === 'randomKind' && (val === 'random' || val === 'seq')) S.settings.randomKind = val;
      else if (key === 'randomCount' && ['10', '20', '30', '50', '100', 'all'].indexOf(val) >= 0) {
        if (S.settings.randomKind === 'seq' || (S.settings.examMix && !normTypeList(S.settings.typeFilter).length && val === 'all')) return;
        S.settings.randomCount = val;
      } else if (key === 'diffFilter' && (val === '' || ['难', '中', '易'].indexOf(val) >= 0)) {
        S.settings.diffFilter = val === '' ? [] : toggleInList(normDiffList(S.settings.diffFilter), val);
      } else if (key === 'typeFilter' && (val === '' || TYPE_ORDER.indexOf(val) >= 0)) {
        S.settings.typeFilter = val === '' ? [] : toggleInList(normTypeList(S.settings.typeFilter), val);
        // 考试题型固定按 6 : 2 : 2 抽三种题型，与「只刷题型」互斥：选了具体题型就自动关掉考试题型
        if (S.settings.typeFilter.length && S.settings.examMix) S.settings.examMix = false;
      } else return;
      saveLS(LS.settings, S.settings); syncStartSettingsDom(); sfx('tick');
      // 难度 / 题型筛选影响副标题的可用题数与考试题型开关状态，需要整页重渲染
      if (key === 'diffFilter' || key === 'typeFilter') render();
    },
    'intro-ok': function () {
      const cb = $('#intro-noshow');
      if (cb && cb.checked) markIntroSeen(quizIntroKey());
      closeModal();
      sfx('tick');
    },
    'del-session': function (el) { openDeleteSessionModal(el.dataset.id); },
    'confirm-del-session': function () { confirmDeleteSession(); },
    'toggle-fullscreen': function () { toggleFullscreen(); },
    'toggle-sidebar': function () { toggleSidebar(); },
    'toggle-mobile-sidebar': function () { setMobileSidebar(!mobileSidebarOpen()); },
    'close-mobile-sidebar': function () { setMobileSidebar(false); },
    'open-bank-picker': function () { openBankPickerModal(); },
    'toggle-bank-menu': function () { setBankMenuOpen(!bankMenuOpen()); },
    'pick-bank': function (el) { switchBank(el.dataset.id); },
    'act': function (el) { runAction(el.dataset.action, el.dataset.arg || ''); },
    'start-mode': function (el) { startFromSettings(el.dataset.mode === 'exam' ? 'exam' : 'practice'); },
    'quick-start': function (el) {
      S.settings.randomKind = el.dataset.kind === 'seq' ? 'seq' : 'random';
      saveLS(LS.settings, S.settings);
      startFromSettings('practice');
    },
    'start-quick': function () { startFromSettings('practice'); },
    'restart-quiz': function () {
      const r = S.result;
      startFromSettings(r && r.exam ? 'exam' : 'practice');
    },
    'ai-batch': function () { openAiModal('filtered', null); },
    'ai-wrong': function () { openAiModal('wrong', null); },
    'ai-one': function (el) {
      const qid = el.dataset.id, e = S.qmap.get(qid); if (!e) return;
      const prompt = buildAiPrompt([e.q], currentBank());
      copyText(prompt).then(function (ok) {
        openAiModal('single', qid);
        const box = $('#ai-result-input'); if (box) box.focus();
        toast(ok ? '已复制题目与提示词，发给 AI 后把回复粘贴到这里' : '复制失败，请手动复制');
      });
    },
    'ai-copy': function () {
      const list = aiQuestionsByMode(aiModalMode, aiModalQid);
      if (!list.length) { toast('没有可复制的题目'); return; }
      const prompt = buildAiPrompt(list, currentBank());
      copyText(prompt).then(function (ok) {
        toast(ok ? '已复制 ' + list.length + ' 题（约 ' + prompt.length + ' 字），发给 AI 后把回复粘贴到下方' : '复制失败，请检查浏览器剪贴板权限');
      });
    },
    'ai-save': function () { saveAiResultFromModal(); },
    'ai-paste-save': function () { pasteAndSaveAiResult(); },
    'modal-close': function () { keyCapture = null; closeModal(); },
    'confirm-ok': function () { closeModal(true); },
    'confirm-cancel': function () { closeModal(false); },
    'open-shortcuts': function () { openShortcutsModal(); },
    'bind-key': function (el) {
      const act = el.dataset.action;
      if (!DEFAULT_KEYMAP[act]) return;
      keyCapture = act;
      renderShortcutsModal();
    },
    'reset-keymap': function () {
      keyCapture = null;
      S.settings.keyBindings = Object.assign({}, DEFAULT_KEYMAP);
      saveLS(LS.settings, S.settings);
      renderShortcutsModal();
      toast('已恢复默认快捷键');
    },
    'pick': function (el) { pickOption(el.dataset.letter); },
    'pick-judge': function (el) { pickJudgment(el.dataset.val === '1'); },
    'submit': function () { submitCurrent(); },
    'next-q': function () { nextQuestion(); },
    'prev-q': function () { prevQuestion(); },
    'next-q-exam': function () { nextQuestionExam(); },
    'jump': function (el) { jumpTo(parseInt(el.dataset.i, 10)); },
    'toggle-sheet': function () {
      S.showSheet = !S.showSheet;
      const wrap = document.querySelector('.quiz-wrap'); if (!wrap) return;
      let panel = document.getElementById('answer-sheet');
      if (S.showSheet) {
        if (!panel) {
          panel = document.createElement('div');
          panel.className = 'sheet-panel'; panel.id = 'answer-sheet';
          panel.innerHTML = sheetHTML();
          wrap.appendChild(panel);
        }
      } else if (panel) panel.remove();
    },
    'toggle-pause': function () { togglePause(); },
    'finish-practice': function () { endPractice(); },
    'finish-quiz': function () { finishQuiz(); },
    'finish-exam': function () { finishExam(); },
    'err-tag': function (el) { const it = curItem(); if (it) tagError(it, el.dataset.tag); },
    'mark': function (el) { toggleMark(el.dataset.id, el.dataset.key); },
    'note-edit': function (el) { openNoteEditor(el.dataset.id); },
    'note-save': function (el) { saveNoteEditor(el.dataset.id); },
    'note-clear': function (el) { clearNoteEditor(el.dataset.id); },
    'toggle-expand': function (el) {
      const qid = el.dataset.id;
      if (S.expanded.has(qid)) S.expanded.delete(qid); else S.expanded.add(qid);
      renderBankList();
    },
    'toggle-wrong-answer': function (el) {
      const qid = el.dataset.id;
      if (S.wrongExpanded.has(qid)) S.wrongExpanded.delete(qid); else S.wrongExpanded.add(qid);
      render();
    },
    'bank-more': function () { S.bankLimit += 60; renderBankList(); },
    'bank-showall': function () { S.bankShowAll = !S.bankShowAll; render(); },
    'toggle-bank-filter': function (el) {
      const box = el.closest('.fdrop'); if (!box) return;
      const willOpen = !box.classList.contains('open');
      closeBankDrops();
      if (willOpen) { box.classList.add('open'); el.setAttribute('aria-expanded', 'true'); }
      sfx('tick');
    },
    'pick-bank-filter': function (el) {
      const key = el.dataset.key, val = el.dataset.val || '';
      if (['cat', 'type', 'diff', 'mark'].indexOf(key) < 0) return;
      S.bankFilter[key] = val;
      S.bankLimit = 60;
      closeBankDrops();
      render();
    },
    'start-bank-filtered': function () { startBankFilteredQuiz(); },
    'result-redo-wrong': function () {
      const r = S.result; if (!r) return;
      const qids = (r.detail || []).filter(function (d) { return d.correct !== true; }).map(function (d) { return d.qid; });
      if (!qids.length) { toast('本次没有错题'); return; }
      startWrongQuiz(qids);
    },
    'result-redo-one': function () { /* reserved */ },
    'view-session': function (el) {
      const s = S.sessions.find(function (x) { return x.id === el.dataset.id; });
      if (!s) { toast('记录不存在'); return; }
      S.result = s;
      S.resultFilter = s.wrong > 0 ? 'wrong' : 'all';
      S.resultShown = 12;
      S.view = 'result'; S.freshView = true; render();
    },
    'result-filter': function (el) {
      S.resultFilter = el.dataset.filter; S.resultShown = 12;
      render();
    },
    'result-more': function () { S.resultShown = (S.resultShown || 12) + 12; render(); },
    'redo-one': function (el) {
      const qid = el.dataset.id;
      if (!S.qmap.has(qid)) { toast('题目不存在'); return; }
      startQuiz({ mode: 'practice', title: '单题重做', qids: [qid] });
    },
    'redo-all-wrong': function () { startWrongQuiz(null, { scope: 'all' }); },
    'trigger-import': function () { const fi = $('#file-import'); if (fi) { fi.value = ''; fi.click(); } },
    'export-backup': function () { exportBackup(); },
    'export-notes': function () { exportNotes(); },
    'undo-import': async function () {
      const ok = await uiConfirm({
        title: '撤销上次导入？',
        message: '本机数据会恢复到上一次备份导入前的状态，当前状态将被替换。',
        confirmLabel: '恢复到导入前',
        cancelLabel: '取消',
        tone: 'warn'
      });
      if (!ok) return;
      let snap;
      try { snap = JSON.parse(localStorage.getItem(LS.undo) || 'null'); } catch (e) { snap = null; }
      if (!snap || snap.app !== 'mtq-backup') { toast('没有可撤销的导入快照'); return; }
      try {
        restoreBackup(snap, { skipUndo: true });
        try { localStorage.removeItem(LS.undo); } catch (e) { /* 忽略 */ }
        toast('已恢复到上次导入前的数据');
        render();
      } catch (err) { toast('撤销失败：' + syncErrorText(err)); }
    },
    'sync-connect': function () { connectSync(); },
    'set-sync-interval': function (el) {
      const v = parseInt(el.dataset.val, 10);
      if (SYNC_INTERVALS.indexOf(v) < 0) return;
      S.settings.syncIntervalMin = v;
      saveLS(LS.settings, S.settings);
      if (syncTimer) { clearTimeout(syncTimer); syncTimer = null; }
      syncPendingPush = false;
      syncUiMsg = ''; // 清掉临时状态消息，让状态栏立即反映新间隔
      if (v > 0) scheduleSyncPush();
      startSyncTicker();
      render();
      updateSyncStatusDom();
      toast(v === 0 ? '已关闭自动同步，可用「立即同步」手动上传' : ('自动同步间隔已设为 ' + v + ' 分钟'));
    },
    'sync-now': function () { syncSmart(true); },
    'sync-push': function () { pushSyncForce(); },
    'sync-pull': function () { pullSyncForce(); },
    'sync-disconnect': async function () {
      const ok = await uiConfirm({
        title: '断开云同步？',
        message: '只清除本机保存的 token 和 Gist 连接，不会删除云端 Gist，也不影响本机做题数据。',
        confirmLabel: '断开云同步',
        cancelLabel: '取消',
        tone: 'warn'
      });
      if (!ok) return;
      if (syncTimer) { clearTimeout(syncTimer); syncTimer = null; }
      syncCfg = { enabled: false, token: '', gistId: '', filename: SYNC_FILE, githubLogin: '', lastRemoteUpdatedAt: '', lastSyncHash: '', lastSyncedAt: 0, lastPullAt: 0 };
      syncConflictPending = false; syncUiMsg = ''; syncPendingRemote = null; syncPendingPush = false;
      startSyncTicker();
      saveSyncCfg(); render(); toast('已断开云同步');
    },
    'sync-take-local': function () {
      closeModal();
      const payload = buildBackupPayload();
      const hash = backupHash(payload);
      syncBusy = true; syncUiMsg = '正在用本机数据覆盖云端…'; updateSyncStatusDom();
      pushLocal(payload, hash, { manual: true }).then(function () {
        syncConflictPending = false;
        render();
      }).catch(function (err) {
        syncUiMsg = '上传失败：' + syncErrorText(err); updateSyncStatusDom(); toast(syncUiMsg);
      }).finally(function () { syncBusy = false; });
    },
    'sync-take-remote': function () {
      const remote = syncPendingRemote;
      closeModal();
      if (!remote) { toast('请点击「立即同步」重新检查云端'); return; }
      syncBusy = true; syncUiMsg = '正在拉取云端数据…'; updateSyncStatusDom();
      try {
        applyRemoteBackup(remote, { toast: true });
      } catch (err) {
        syncUiMsg = '拉取失败：' + syncErrorText(err); updateSyncStatusDom(); toast(syncUiMsg);
      } finally { syncBusy = false; }
    },
    'export-session-json': function () { exportSessionJSON(); },
    'export-session-csv': function () { exportSessionCSV(); },
    'export-csv-all': function () { exportAllCSV(); },
    'clear-progress': async function () {
      const ok = await uiConfirm({
        title: '清空全部做题记录？',
        message: '错题本、正确率、难度 / 题型统计与全部成绩历史都会被清空；题目标注与笔记保留。此操作不可撤销。',
        confirmLabel: '清空做题记录',
        cancelLabel: '取消',
        tone: 'danger'
      });
      if (!ok) return;
      S.progress = {}; S.sessions = []; S.result = null;
      saveLS(LS.progress, S.progress); saveLS(LS.sessions, S.sessions);
      toast('做题记录已清空'); render();
    },
    'clear-notes': async function () {
      const ok = await uiConfirm({
        title: '清空我的标注与补充？',
        message: '所有速记、补充说明和题目标记都会被清空；做题记录保留，内置补充会恢复显示。此操作不可撤销。',
        confirmLabel: '清空标注与补充',
        cancelLabel: '取消',
        tone: 'danger'
      });
      if (!ok) return;
      S.localNotes = {}; S.marks = {};
      saveLS(LS.notes, S.localNotes); saveLS(LS.marks, S.marks);
      toast('标注与补充已清空'); render();
    },
    'del-user-bank': async function (el) {
      const idx = parseInt(el.dataset.idx, 10);
      const b = S.userBanks[idx]; if (!b) return;
      const ok = await uiConfirm({
        title: '移除导入的题库？',
        subtitle: b.name,
        message: '做题记录和标注会保留在本地，重新导入同名题库可以恢复关联。',
        confirmLabel: '移除题库',
        cancelLabel: '取消',
        tone: 'danger'
      });
      if (!ok) return;
      const cur = S.userBanks.find(function (x) { return x.name === b.name; });
      if (!cur) return;
      S.userBanks.splice(S.userBanks.indexOf(cur), 1);
      saveLS(LS.banks, S.userBanks);
      rebuildBanks();
      render();
    }
  };

  document.addEventListener('click', function (e) {
    // 只有直接点中遮罩本身才关闭弹窗；点弹窗内部（含 input / label）不触发
    if (e.target && e.target.classList && e.target.classList.contains('modal-mask')) { closeModal(); return; }
    if (bankMenuOpen() && !(e.target && e.target.closest && e.target.closest('.bank-menu'))) setBankMenuOpen(false);
    if (!(e.target && e.target.closest && e.target.closest('.fdrop'))) closeBankDrops();
    const el = e.target.closest ? e.target.closest('[data-act]') : null;
    if (!el) return;
    const act = el.dataset.act;
    if (act === 'modal-mask') return;
    if (el.classList) {
      el.classList.remove('tap');
      void el.offsetWidth;
      el.classList.add('tap');
      clearTimeout(el._tapTimer);
      el._tapTimer = setTimeout(function () { el.classList.remove('tap'); }, 240);
    }
    const fn = ACTIONS[act];
    if (fn) { fn(el, e); }
  });

  document.addEventListener('pointerdown', function (e) {
    const rz = e.target && e.target.closest ? e.target.closest('#side-resizer') : null;
    if (!rz) return;
    e.preventDefault();
    rz.classList.add('dragging');
    document.documentElement.classList.add('sidebar-resizing');
    const startX = e.clientX;
    const startW = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--sidebar-w'), 10) || 230;
    const move = function (ev) {
      const w = Math.max(180, Math.min(460, Math.round(startW + ev.clientX - startX)));
      S.settings.sidebarW = w;
      document.documentElement.style.setProperty('--sidebar-w', w + 'px');
    };
    const up = function () {
      rz.classList.remove('dragging');
      document.documentElement.classList.remove('sidebar-resizing');
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', up);
      saveLS(LS.settings, S.settings);
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', up);
  });

  document.addEventListener('input', function (e) {
    const t = e.target;
    if (!t) return;
    if (t.id === 'bank-search') {
      S.bankFilter.q = t.value; S.bankLimit = 60; renderBankList();
    }
    if (t.id === 'vol-sfx' || t.id === 'vol-bgm') {
      const v = Math.max(0, Math.min(100, parseInt(t.value, 10) || 0));
      const wrap = t.closest && t.closest('.vol-wrap');
      if (wrap) wrap.style.setProperty('--pct', v + '%');
      if (t.id === 'vol-sfx') S.settings.sfxVol = v / 100;
      else { S.settings.bgmVol = v / 100; applyBgm(); }
      saveLS(LS.settings, S.settings); sidebarSig = sidebarSignature();
      return;
    }
    if (t.id === 'fill-input') {
      const it = curItem(); if (it && !it.submitted) it.chosen = t.value;
    }
  });

  document.addEventListener('change', function (e) {
    const t = e.target; if (!t) return;
    if (t.id === 'del-progress') {
      const aEl = document.getElementById('del-accuracy'), tEl = document.getElementById('del-time');
      if (t.checked) {
        if (aEl) { aEl.checked = true; aEl.disabled = true; }
        if (tEl) { tEl.checked = true; tEl.disabled = true; }
      } else {
        if (aEl) aEl.disabled = false;
        if (tEl) tEl.disabled = false;
      }
      return;
    }
    if (t.name === 'ai-scope') { aiModalMode = t.value; aiModalQid = null; renderAiModal(); return; }
    if (t.id === 'file-import') { handleImportFiles(t.files); t.value = ''; return; }
  });

  document.addEventListener('keydown', function (e) {
    // 快捷键设置面板正在等待录入新按键：拦截所有按键
    if (keyCapture) {
      const act = keyCapture;
      if (e.key === 'Escape') { e.preventDefault(); keyCapture = null; renderShortcutsModal(); return; }
      if (e.altKey || e.ctrlKey || e.metaKey) { e.preventDefault(); return; }
      if (['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'Tab', 'Enter', 'Dead'].indexOf(e.key) >= 0) { e.preventDefault(); return; }
      const ch = normKeyChar(e.key);
      if (!ch) { e.preventDefault(); return; }
      e.preventDefault();
      setKeyBinding(act, ch);
      keyCapture = null;
      renderShortcutsModal();
      return;
    }
    // 全局快捷键：Alt+Enter 切换全屏；Alt+S 折叠 / 展开侧边栏
    if (e.altKey && !e.ctrlKey && !e.metaKey) {
      if (e.key === 'Enter') { e.preventDefault(); toggleFullscreen(); return; }
      if (e.code === 'KeyS' || String(e.key || '').toLowerCase() === 's') { e.preventDefault(); toggleSidebar(); return; }
    }
    if (e.key === 'Escape') {
      if (bankMenuOpen()) { setBankMenuOpen(false); return; }
      if (closeBankDrops()) return;
      if (modalOpen()) { closeModal(); return; }
      // 答题页：Esc 暂停 / 继续（先让弹窗与题库菜单优先消费 Esc）
      if (S.view === 'quiz' && S.quiz) { e.preventDefault(); togglePause(); }
      return;
    }
    // ? 打开 / 关闭「快捷键与快捷设置」面板（输入框内不拦截）
    const ktag = (e.target && e.target.tagName || '').toLowerCase();
    if (ktag !== 'input' && ktag !== 'textarea' && ktag !== 'select' && (e.key === '?' || e.key === '？')) {
      if (bankMenuOpen()) return;
      if (modalOpen()) {
        if (document.querySelector('.shortcuts-modal')) { e.preventDefault(); closeModal(); }
        return;
      }
      e.preventDefault();
      openShortcutsModal();
      return;
    }
    if (modalOpen()) return;
    if (bankMenuOpen()) return;
    if (S.view !== 'quiz') return;
    handleQuizKey(e);
  });

  let touchSwipe = null;
  const EDGE_WIDTH = 24;   // 抽屉手势触发区宽度（像素）
  const EDGE_TRIGGER = 48; // 判定为右滑的位移（像素）
  function quizSwipeAllowed(e) {
    if (S.view !== 'quiz' || !S.quiz || S.quiz.manualPaused || modalOpen() || bankMenuOpen()) return false;
    const t = e.target && e.target.closest ? e.target : null;
    if (t && t.closest('input, textarea, select, #answer-sheet')) return false;
    return true;
  }
  document.addEventListener('touchstart', function (e) {
    if (!quizSwipeAllowed(e) || !e.touches || e.touches.length !== 1) { touchSwipe = null; return; }
    const t = e.touches[0];
    // 手机端最左侧 24px 留给「右滑拉出侧边栏」，避免与切题手势冲突
    if (isMobileLayout() && t.clientX <= EDGE_WIDTH) { touchSwipe = null; return; }
    touchSwipe = { x: t.clientX, y: t.clientY, axis: null };
  }, { passive: true });
  document.addEventListener('touchmove', function (e) {
    if (!touchSwipe || !e.touches || !e.touches.length) return;
    const t = e.touches[0], dx = t.clientX - touchSwipe.x, dy = t.clientY - touchSwipe.y;
    if (!touchSwipe.axis && (Math.abs(dx) > 10 || Math.abs(dy) > 10)) touchSwipe.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
    if (touchSwipe.axis === 'x' && e.cancelable) e.preventDefault();
  }, { passive: false });
  document.addEventListener('touchend', function (e) {
    if (!touchSwipe) return;
    const st = touchSwipe; touchSwipe = null;
    if (st.axis !== 'x' || !e.changedTouches || !e.changedTouches.length) return;
    const t = e.changedTouches[0], dx = t.clientX - st.x, dy = t.clientY - st.y;
    if (Math.abs(dx) < 56 || Math.abs(dx) < Math.abs(dy) * 1.2) return;
    if (S.view !== 'quiz' || !S.quiz || S.quiz.manualPaused || modalOpen()) return;
    if (dx < 0) {
      if (S.quiz.exam) { if (S.quiz.index < S.quiz.items.length - 1) nextQuestionExam(); else toast('已是最后一题'); }
      else if (!nextQuestion()) toast('已是最后一题，按 Enter 提交后再完成');
    } else { prevQuestion(); }
  }, { passive: true });
  document.addEventListener('touchcancel', function () { touchSwipe = null; edgeSwipe = null; });

  // 移动端：从屏幕左边缘向右滑出侧边栏（抽屉）
  let edgeSwipe = null;
  document.addEventListener('touchstart', function (e) {
    if (!isMobileLayout() || mobileSidebarOpen() || modalOpen()) { edgeSwipe = null; return; }
    if (!e.touches || e.touches.length !== 1) { edgeSwipe = null; return; }
    const t = e.touches[0];
    edgeSwipe = (t.clientX <= EDGE_WIDTH) ? { x: t.clientX, y: t.clientY, active: true } : null;
  }, { passive: true });
  document.addEventListener('touchmove', function (e) {
    if (!edgeSwipe || !edgeSwipe.active || !e.touches || !e.touches.length) return;
    const t = e.touches[0], dx = t.clientX - edgeSwipe.x, dy = t.clientY - edgeSwipe.y;
    if (Math.abs(dy) > Math.abs(dx)) { edgeSwipe = null; return; }
    if (dx > 8 && e.cancelable) e.preventDefault();
  }, { passive: false });
  document.addEventListener('touchend', function (e) {
    if (!edgeSwipe) return;
    const st = edgeSwipe; edgeSwipe = null;
    if (!st.active || !e.changedTouches || !e.changedTouches.length) return;
    const t = e.changedTouches[0], dx = t.clientX - st.x, dy = t.clientY - st.y;
    if (dx < EDGE_TRIGGER || Math.abs(dx) < Math.abs(dy) * 1.2) return;
    setMobileSidebar(true);
  }, { passive: true });

  function toggleBgmSetting() {
    S.settings.bgm = !S.settings.bgm;
    saveLS(LS.settings, S.settings); applyBgm(); updateSwitchDom('toggle-bgm', !!S.settings.bgm); sidebarSig = sidebarSignature();
  }

  // 自定义快捷键归一：只接受单个字符（字母转小写），其它返回 ''
  function normKeyChar(v) {
    if (typeof v !== 'string') return '';
    const k = v === ' ' ? ' ' : v.trim();
    return k.length === 1 ? k.toLowerCase() : '';
  }
  function normKeyBindings(raw) {
    const out = Object.assign({}, DEFAULT_KEYMAP);
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      Object.keys(DEFAULT_KEYMAP).forEach(function (k) {
        const c = normKeyChar(raw[k]);
        if (c) out[k] = c;
      });
    }
    return out;
  }
  function keyBindings() { return normKeyBindings(S.settings && S.settings.keyBindings); }
  function keyLabel(k) {
    if (k === ' ') return '空格';
    return k.length === 1 ? k.toUpperCase() : k;
  }
  function setKeyBinding(action, ch) {
    if (!DEFAULT_KEYMAP[action]) return;
    const km = keyBindings();
    const prev = km[action];
    if (prev === ch) return;
    // 与其它动作冲突时互换按键，避免两个动作共用一个键
    Object.keys(km).forEach(function (k) { if (k !== action && km[k] === ch) km[k] = prev; });
    km[action] = ch;
    S.settings.keyBindings = km;
    saveLS(LS.settings, S.settings);
    sfx('tick');
  }

  function handleQuizKey(e) {
    const quiz = S.quiz; if (!quiz) return;
    const key = String(e.key || '');
    const lower = key.toLowerCase();
    const tag = (e.target && e.target.tagName || '').toLowerCase();
    const typing = tag === 'textarea' || tag === 'input' || tag === 'select';
    const km = keyBindings();
    const pressed = key.length === 1 ? lower : key;
    // 暂停 / 继续（默认 P，可在快捷键设置中自定义；暂停状态下也能恢复）
    if (!typing && pressed === km.pause) { e.preventDefault(); togglePause(); return; }
    // 开关 BGM（默认 M，可自定义）
    if (!typing && pressed === km.bgm) { e.preventDefault(); toggleBgmSetting(); return; }
    if (quiz.manualPaused) return;
    const it = curItem(), q = curQ(); if (!it || !q) return;
    if (tag === 'textarea') return;
    if (tag === 'input') {
      if (key === 'Enter' && !quiz.exam && e.target.id === 'fill-input') { e.preventDefault(); if (!it.submitted) submitCurrent(); }
      return;
    }
    // V 或 0：标记 / 取消「已掌握」
    if (pressed === km.markDone || pressed === '0') {
      e.preventDefault();
      const m = getMark(q.qid);
      const nextDone = !m.done;
      m.done = nextDone;
      setMarkRaw(q.qid, m);
      refreshMarkUI(q.qid);
      refreshSidebarBadges();
      toast(nextDone ? '已标记为「已掌握」' : '已取消「已掌握」标记');
      sfx('tick');
      return;
    }
    // Enter / 空格 / 自定义提交键（默认 5）：提交当前题；已提交则进入下一题
    if (key === 'Enter' || key === ' ' || pressed === km.submit) {
      if (key === 'Enter' && (tag === 'button' || tag === 'select')) return; // 让按钮自身响应
      e.preventDefault();
      if (quiz.exam) return;
      if (!it.submitted) submitCurrent(); else nextQuestion();
      return;
    }
    if (key === 'ArrowLeft') { e.preventDefault(); prevQuestion(); return; }
    if (key === 'ArrowRight') {
      e.preventDefault();
      if (quiz.exam) { if (quiz.index < quiz.items.length - 1) nextQuestionExam(); else toast('已是最后一题'); }
      else if (quiz.index >= quiz.items.length - 1) toast(it.submitted ? '已是最后一题，按空格或 Enter 完成并查看结果' : '已是最后一题，按空格或 Enter 提交');
      else nextQuestion();
      return;
    }
    let hk = -1;
    if (pressed === km.optA) hk = 0;
    else if (pressed === km.optB) hk = 1;
    else if (pressed === km.optC) hk = 2;
    else if (pressed === km.optD) hk = 3;
    if (q.type === 'single' || q.type === 'multiple') {
      let idx = -1;
      if (hk >= 0) idx = hk; // 自定义选项键（默认 K / L / ; / ' → A / B / C / D）
      else {
        const k = key.toUpperCase();
        if (k.length === 1 && k >= 'A' && k <= 'H') idx = LETTERS.indexOf(k);        // 字母键 A–H
        else if (k.length === 1 && k >= '1' && k <= '8') idx = k.charCodeAt(0) - 49; // 数字键 1–8 → A–H（5 已保留给提交）
      }
      if (idx >= 0 && idx < q.options.length) { e.preventDefault(); pickOption(letterOf(idx)); }
    } else if (q.type === 'judgment') {
      if (hk === 0 || hk === 2) { e.preventDefault(); pickJudgment(true); }        // 选项 A / C 键 → 正确
      else if (hk === 1 || hk === 3) { e.preventDefault(); pickJudgment(false); }  // 选项 B / D 键 → 错误
      else {
        const k = lower;
        if (k === '1' || k === 't') { e.preventDefault(); pickJudgment(true); }
        else if (k === '2' || k === 'f') { e.preventDefault(); pickJudgment(false); }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 主题与启动
  // ---------------------------------------------------------------------------
  function resolveDark() {
    if (S.settings.theme === 'system') return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    return S.settings.theme === 'dark';
  }
  function applyTheme() {
    document.documentElement.setAttribute('data-theme', resolveDark() ? 'dark' : 'light');
  }
  function applySidebar() {
    const raw = parseInt(S.settings.sidebarW, 10);
    const w = Math.max(180, Math.min(460, isNaN(raw) ? 230 : raw));
    S.settings.sidebarW = w;
    document.documentElement.style.setProperty('--sidebar-w', w + 'px');
    const hidden = !!S.settings.sidebarHidden;
    document.documentElement.setAttribute('data-sidebar', hidden ? 'hidden' : 'shown');
    // 桌面端隐藏时把侧边栏移出无障碍树与 Tab 顺序；手机端始终保留抽屉语义
    const desktopHidden = hidden && !isMobileLayout();
    const sb = document.getElementById('sidebar');
    if (sb) {
      sb.inert = desktopHidden;
      if (desktopHidden) sb.setAttribute('aria-hidden', 'true'); else sb.removeAttribute('aria-hidden');
    }
    const fab = document.getElementById('sidebar-fab');
    if (fab) {
      fab.tabIndex = desktopHidden ? 0 : -1;
      if (desktopHidden) fab.removeAttribute('aria-hidden'); else fab.setAttribute('aria-hidden', 'true');
    }
  }
  function applyFx() {
    document.documentElement.setAttribute('data-fx', S.settings.fx === false ? 'off' : 'on');
  }
  function updateFullscreenBtn() {
    const on = !!document.fullscreenElement;
    // 手机端全屏时用 html.is-fullscreen 在顶部留出安全区空白，避免被刘海 / 状态栏遮挡
    document.documentElement.classList.toggle('is-fullscreen', on);
    const btn = document.getElementById('fs-btn');
    if (btn) { btn.classList.toggle('on', on); btn.title = on ? '退出全屏' : '全屏'; btn.setAttribute('aria-label', on ? '退出全屏' : '全屏'); }
    const mBtn = document.getElementById('mobile-fs-btn');
    if (mBtn) { mBtn.classList.toggle('on', on); mBtn.title = on ? '退出全屏' : '全屏'; mBtn.setAttribute('aria-label', on ? '退出全屏' : '全屏'); }
  }

  // 背景音乐：assets/bgm.mp3 循环播放，受侧边栏「BGM」开关与音量滑块控制。
  // 浏览器有自动播放限制：刷新后若无法自动播放，等用户第一次点击/按键再尝试。
  let bgmGestureArmed = false;
  let bgmFadeTimer = null;
  function armBgmGesture() {
    if (bgmGestureArmed) return;
    bgmGestureArmed = true;
    const retry = function () {
      bgmGestureArmed = false;
      document.removeEventListener('pointerdown', retry, true);
      document.removeEventListener('keydown', retry, true);
      if (S.settings && S.settings.bgm) applyBgm();
    };
    document.addEventListener('pointerdown', retry, true);
    document.addEventListener('keydown', retry, true);
  }
  function fadeBgm(a, target, ms, done) {
    if (bgmFadeTimer) { clearInterval(bgmFadeTimer); bgmFadeTimer = null; }
    const start = a.volume;
    const t0 = performance.now();
    const step = function () {
      const p = Math.min(1, (performance.now() - t0) / Math.max(1, ms));
      const ease = 1 - Math.pow(1 - p, 2);
      a.volume = Math.max(0, Math.min(1, start + (target - start) * ease));
      if (p >= 1) { clearInterval(bgmFadeTimer); bgmFadeTimer = null; if (done) done(); }
    };
    bgmFadeTimer = setInterval(step, 30);
    step();
  }
  function applyBgm() {
    const a = document.getElementById('bgm-audio'); if (!a) return;
    const target = Math.max(0, Math.min(1, typeof S.settings.bgmVol === 'number' ? S.settings.bgmVol : 0.6));
    if (S.settings.bgm) {
      if (a.paused) {
        a.volume = 0;
        try {
          const p = a.play();
          if (p && typeof p.catch === 'function') p.catch(function () {
            if (bgmFadeTimer) { clearInterval(bgmFadeTimer); bgmFadeTimer = null; }
            a.volume = target;
            armBgmGesture();
          });
          if (!a.paused) fadeBgm(a, target, 420); else a.volume = target;
        } catch (e) { a.volume = target; armBgmGesture(); }
      } else {
        fadeBgm(a, target, 160);
      }
    } else {
      if (a.paused) { a.volume = target; return; }
      fadeBgm(a, 0, 280, function () {
        if (!S.settings.bgm) { try { a.pause(); } catch (e) { /* 忽略 */ } a.volume = target; }
      });
    }
  }

  // v0.2.0：把旧版 {skip, mastered} 合并迁移为单个 done 标记
  function migrateMarks() {
    let changed = false;
    Object.keys(S.marks).forEach(function (qid) {
      const l = S.marks[qid] || {};
      if (typeof l.done !== 'boolean' || l.skip !== undefined || l.mastered !== undefined) {
        const m = getMark(qid);
        S.marks[qid] = { done: !!m.done, star: !!m.star, unsure: !!m.unsure };
        changed = true;
      }
    });
    if (changed) saveLS(LS.marks, S.marks);
  }

  function boot() {
    const reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const savedSettings = loadLS(LS.settings, {});
    S.settings = Object.assign({ theme: 'system', currentBank: null, fx: !reduceMotion, sound: true, bgm: false, sfxVol: 1, bgmVol: 0.6, sidebarW: 230, sidebarHidden: false, shuffleOptions: false, skipDone: false, randomKind: 'random', randomCount: '20', examMix: false, diffFilter: [], typeFilter: [], wrongTypeFilter: [], wrongDiffFilter: [], wrongShuffleQuestions: true, wrongShuffleDefault: 'on', keyBindings: Object.assign({}, DEFAULT_KEYMAP), bankPracticeKind: 'random', bankPracticeCount: '20', syncIntervalMin: 10 }, isPlainObject(savedSettings) ? savedSettings : {});
    // v0.23.0：错题本「题目乱序」默认改为开启。旧版已保存的设置迁移一次；之后用户手动关闭仍会保留
    if (isPlainObject(savedSettings) && Object.keys(savedSettings).length && savedSettings.wrongShuffleDefault !== 'on') {
      S.settings.wrongShuffleQuestions = true;
      S.settings.wrongShuffleDefault = 'on';
      saveLS(LS.settings, S.settings);
    }
    if (['light', 'dark', 'system'].indexOf(S.settings.theme) < 0) S.settings.theme = 'system';
    if (['random', 'seq'].indexOf(S.settings.randomKind) < 0) S.settings.randomKind = 'random';
    if (SYNC_INTERVALS.indexOf(Number(S.settings.syncIntervalMin)) < 0) S.settings.syncIntervalMin = 10;
    if (['10', '20', '30', '50', '100', 'all'].indexOf(S.settings.randomCount) < 0) S.settings.randomCount = '20';
    // 筛选条件统一归一为数组（兼容旧版保存的单值字符串，如 '难' / 'single'）
    S.settings.diffFilter = normDiffList(S.settings.diffFilter);
    S.settings.typeFilter = normTypeList(S.settings.typeFilter);
    S.settings.wrongTypeFilter = normTypeList(S.settings.wrongTypeFilter);
    S.settings.wrongDiffFilter = normDiffList(S.settings.wrongDiffFilter);
    if (typeof S.settings.sfxVol !== 'number' || !isFinite(S.settings.sfxVol)) S.settings.sfxVol = 1;
    else S.settings.sfxVol = Math.max(0, Math.min(1, S.settings.sfxVol));
    if (typeof S.settings.bgmVol !== 'number' || !isFinite(S.settings.bgmVol)) S.settings.bgmVol = 0.6;
    else S.settings.bgmVol = Math.max(0, Math.min(1, S.settings.bgmVol));
    if (typeof S.settings.sidebarW !== 'number' || !isFinite(S.settings.sidebarW)) S.settings.sidebarW = 230;
    else S.settings.sidebarW = Math.max(180, Math.min(460, Math.round(S.settings.sidebarW)));
    S.settings.examMix = !!S.settings.examMix;
    S.settings.skipDone = !!S.settings.skipDone;
    S.settings.shuffleOptions = !!S.settings.shuffleOptions;
    S.settings.wrongShuffleQuestions = S.settings.wrongShuffleQuestions !== false;
    S.settings.keyBindings = normKeyBindings(S.settings.keyBindings);
    if (['random', 'seq'].indexOf(S.settings.bankPracticeKind) < 0) S.settings.bankPracticeKind = 'random';
    if (['10', '20', '30', '50', '100', 'all'].indexOf(S.settings.bankPracticeCount) < 0) S.settings.bankPracticeCount = '20';
    if (S.settings.themeExplicit !== true && S.settings.theme !== 'system') S.settings.theme = 'system';
    S.progress = sanitizeProgressMap(loadLS(LS.progress, {})) || {};
    S.marks = sanitizeMarksMap(loadLS(LS.marks, {})) || {};
    S.localNotes = sanitizeNotesMap(loadLS(LS.notes, {})) || {};
    S.sessions = sanitizeSessions(loadLS(LS.sessions, [])) || [];
    S.userBanks = sanitizeUserBanks(loadLS(LS.banks, [])) || [];
    S.builtinBanks = Array.isArray(BUILTIN_BANKS) ? BUILTIN_BANKS : [];
    syncCfg = loadSyncCfg();
    if (!Array.isArray(S.sessions)) S.sessions = [];
    if (!isPlainObject(S.settings)) S.settings = {};
    migrateMarks();
    if (['skip', 'done'].indexOf(S.bankFilter.mark) >= 0) S.bankFilter.mark = 'mastered';
    if (S.bankFilter.mark && ['wrong', 'unseen', 'mastered', 'star', 'unsure'].indexOf(S.bankFilter.mark) < 0) S.bankFilter.mark = '';
    if (S.bankFilter.diff && ['难', '中', '易'].indexOf(S.bankFilter.diff) < 0) S.bankFilter.diff = '';
    rebuildBanks();
    const savedQuiz = loadLS(LS.quiz, null);
    S.quiz = sanitizeQuizState(savedQuiz);
    if (savedQuiz && !S.quiz) { try { localStorage.removeItem(LS.quiz); } catch (e) { /* 忽略 */ } }
    applyTheme();
    applyFx();
    applySidebar();
    setMobileSidebar(false);
    initModalA11y();
    render();
    applyBgm();
  // 每次打开应用自动同步一次（拉取云端进度 / 上传待同步改动），随后按设定间隔定时同步
    if (syncIsEnabled()) {
      setTimeout(function () { syncSmart(false); startSyncTicker(); }, 1200);
    }
    window.addEventListener('resize', function () { if (!isMobileLayout() && mobileSidebarOpen()) setMobileSidebar(false); applySidebar(); });
    if (window.matchMedia) {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      const onSchemeChange = function () { if (S.settings.theme === 'system') { applyTheme(); renderSidebar(); } };
      if (mq.addEventListener) mq.addEventListener('change', onSchemeChange);
      else if (mq.addListener) mq.addListener(onSchemeChange);
    }
    // 计时器
    setInterval(function () {
      if (S.view === 'quiz' && S.quiz) {
        const el = document.getElementById('quiz-clock');
        if (el) { el.textContent = quizClockText(S.quiz); el.classList.toggle('is-low', quizClockLow(S.quiz)); }
        checkMockExamTimeout();
      }
    }, 1000);
    // 失焦 / 切到后台 / 离开答题页自动暂停计时，回来时自动继续
    document.addEventListener('fullscreenchange', updateFullscreenBtn);
    window.addEventListener('blur', pauseQuizTimer);
    window.addEventListener('focus', function () { syncQuizTimer(); });
    window.addEventListener('pagehide', pauseQuizTimer);
    document.addEventListener('visibilitychange', function () { syncQuizTimer(); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  // 暴露少量接口便于调试与回归测试
  window.__MTQ__ = {
    version: APP_VERSION,
    state: S,
    forecast: function (bank) {
      const b = bank && Array.isArray(bank.questions) ? bank : ((bank && S.banks.find(function (x) { return x.id === bank; })) || currentBank());
      return b ? examForecast(b) : null;
    }
  };
})();
