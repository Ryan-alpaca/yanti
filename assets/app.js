/* 研题 · 学习通题库刷题与复习 — 纯本地单页应用（无外部依赖） */
(function () {
  'use strict';

  const APP_VERSION = '0.13.0';
  const LS = {
    banks: 'mtq.banks.v1',
    progress: 'mtq.progress.v1',
    marks: 'mtq.marks.v1',
    notes: 'mtq.notes.v1',
    sessions: 'mtq.sessions.v1',
    settings: 'mtq.settings.v1',
    quiz: 'mtq.quiz.v1'
  };
  const TYPE_LABEL = { single: '单选题', multiple: '多选题', judgment: '判断题', fill: '填空题' };
  const TYPE_ORDER = ['single', 'multiple', 'judgment', 'fill'];
  const ERROR_TAGS = ['概念不清', '记忆混淆', '审题失误', '漏选/多选', '粗心', '蒙的'];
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
    bankFilter: { q: '', cat: '', type: '', mark: '' },
    bankLimit: 60,
    expanded: new Set(),
    bankShowAll: false
  };

  // ---------------------------------------------------------------------------
  // 基础工具
  // ---------------------------------------------------------------------------
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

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
    try { localStorage.setItem(key, JSON.stringify(val)); return true; }
    catch (e) { toast('本地存储写入失败（可能空间不足），请及时导出备份'); return false; }
  }

  let toastTimer = null;
  function toast(msg) {
    const root = $('#toast-root'); if (!root) return;
    const el = document.createElement('div');
    el.className = 'toast'; el.textContent = msg;
    root.appendChild(el);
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
      const gains = { tick: 1.6, right: 1.05, wrong: 1.8, finish: 1.1 };
      const seq = seqs[kind] || [];
      const now = sfxAudio.currentTime;
      const master = 0.30 * (S.settings && typeof S.settings.sfxVol === 'number' ? S.settings.sfxVol : 1) * (gains[kind] || 1);
      seq.forEach(function (n) {
        const o = sfxAudio.createOscillator(), g = sfxAudio.createGain();
        o.type = kind === 'wrong' ? 'sawtooth' : 'sine';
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
      else return null; // 仅保留客观题；无法归入单选/多选/判断/填空的题直接跳过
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
      explanation: String(r.explanation || '').trim(),
      memoryKeywords: Array.isArray(r.memoryKeywords) ? r.memoryKeywords.map(String) : []
    };
  }

  function makeBank(raw) {
    const name = String(raw && raw.name || '未命名题库').trim();
    const id = 'b' + fnv1a(name);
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
    return { id: id, name: name, source: raw.source || '', questions: questions, skipped: skipped };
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

  // 题目标记：「已掌握 / 不用写」合并为同一个标记 done（v0.2.0 起）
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
    if (S.view === 'bank') { renderBankList(); renderSidebar(); }
    else { refreshMarkUI(qid); }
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

  function recordAnswer(qid, correct, elapsedMs) {
    let p = S.progress[qid];
    if (!p) {
      p = { attempts: 0, correct: 0, wrong: 0, streak: 0, last: null, lastAt: 0, firstAt: 0, timeMs: 0, errorTags: {}, history: [] };
      S.progress[qid] = p;
    }
    const now = Date.now();
    p.attempts = (p.attempts || 0) + 1;
    p.timeMs = (p.timeMs || 0) + Math.max(0, Number(elapsedMs) || 0);
    if (correct) { p.correct = (p.correct || 0) + 1; p.streak = (p.streak || 0) + 1; p.last = 'correct'; }
    else { p.wrong = (p.wrong || 0) + 1; p.streak = 0; p.last = 'wrong'; }
    p.lastAt = now; if (!p.firstAt) p.firstAt = now;
    if (!Array.isArray(p.history)) p.history = [];
    p.history.push({ t: now, r: correct ? 'c' : 'w' });
    if (p.history.length > 40) p.history.splice(0, p.history.length - 40);
    saveLS(LS.progress, S.progress);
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

  // 计分：单选/判断/填空 对 1 错 0；多选全对 1、少选（无错选且少选）0.5、选错或未选 0
  function gradeAnswer(q, chosen) {
    if (chosen === null || chosen === undefined) return { score: 0, correct: false, partial: false };
    if (q.type === 'multiple') {
      const ans = String(q.answer || '').toUpperCase().split('').sort().join('');
      let arr = Array.isArray(chosen) ? chosen.slice() : (String(chosen).toUpperCase().match(/[A-H]/g) || []);
      arr = Array.from(new Set(arr.map(function (x) { return String(x).toUpperCase(); }))).sort();
      const picked = arr.join('');
      if (!picked) return { score: 0, correct: false, partial: false };
      if (picked === ans) return { score: 1, correct: true, partial: false };
      const noWrong = arr.every(function (l) { return ans.indexOf(l) >= 0; });
      if (noWrong && picked.length < ans.length) return { score: 0.5, correct: false, partial: true };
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
  // 练习候选：排除手动标记“已掌握 / 不用写”的题
  function eligibleQuestions(bank) {
    return bank.questions.filter(function (q) { return !isDone(q.qid); });
  }

  function bankStats(bank) {
    const all = bank.questions;
    const byCat = new Map(), byType = new Map();
    let doneCount = 0, autoMastered = 0, attempted = 0, pendingWrong = 0, consolidate = 0, unseen = 0, attempts = 0, correct = 0, timeMs = 0;

    all.forEach(function (q) {
      const p = pget(q.qid);
      const cat = q.category || '未分类';
      if (!byCat.has(cat)) byCat.set(cat, { name: cat, total: 0, attempted: 0, attempts: 0, correct: 0, wrongCount: 0, mastered: 0, unseen: 0 });
      if (!byType.has(q.type)) byType.set(q.type, { type: q.type, total: 0, attempted: 0, attempts: 0, correct: 0, wrongCount: 0, mastered: 0, unseen: 0 });
      const c = byCat.get(cat), t = byType.get(q.type);
      c.total++; t.total++;

      const hadAttempts = !!(p && p.attempts);
      if (hadAttempts) {
        attempted++;
        attempts += p.attempts; correct += p.correct; timeMs += p.timeMs || 0;
        c.attempted++; t.attempted++; c.attempts += p.attempts; t.attempts += p.attempts; c.correct += p.correct; t.correct += p.correct;
      }
      if (isDone(q.qid)) { doneCount++; c.mastered++; t.mastered++; return; }
      if (hadAttempts && p.last === 'correct' && p.streak >= 2) { autoMastered++; c.mastered++; t.mastered++; return; }
      if (!hadAttempts) { unseen++; c.unseen++; t.unseen++; return; }
      if (p.last === 'wrong') { pendingWrong++; c.wrongCount++; t.wrongCount++; }
      else consolidate++;
    });

    return {
      totalAll: all.length, eligible: all.length - doneCount, doneCount: doneCount,
      attempted: attempted, mastered: doneCount + autoMastered, autoMastered: autoMastered,
      pendingWrong: pendingWrong, consolidate: consolidate, unseen: unseen,
      attempts: attempts, correct: correct, timeMs: timeMs,
      accuracy: attempts ? correct / attempts : null,
      byCat: Array.from(byCat.values()),
      byType: Array.from(byType.values())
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

  function accOf(x) { return x.attempts ? x.correct / x.attempts : 0; }
  function gradeCls(a) { return a >= 0.8 ? 'ok' : (a >= 0.6 ? 'mid' : 'bad'); }
  function accCls(a) { return a >= 0.8 ? 'acc-good' : (a >= 0.6 ? 'acc-mid' : 'acc-bad'); }

  function recommendations(bank, st) {
    const recs = [];
    if (st.attempted === 0) {
      recs.push({
        level: 'info', title: '还没有开始做题',
        text: '当前题库有 ' + st.eligible + ' 题需要练' + (st.doneCount ? '（另有 ' + st.doneCount + ' 题已标记为“已掌握 / 不用写”，不进入练习与统计）' : '') + '。建议先做一轮顺序练习摸底，再回来看分析。',
        btn: { label: '开始顺序练习', act: 'act', action: 'seq' }
      });
      return recs;
    }
    if (st.pendingWrong > 0) {
      recs.push({
        level: 'high', title: st.pendingWrong + ' 道错题等待订正',
        text: '把错题重做一遍并答对才算初步订正；同一题连续答对 2 次会自动记为“已掌握”。',
        btn: { label: '重做错题', act: 'act', action: 'wrong' }
      });
    }
    const weakCats = st.byCat.filter(function (c) { return c.name !== '未分类' && c.attempts >= 3 && accOf(c) < 0.7; })
      .sort(function (a, b) { return accOf(a) - accOf(b); }).slice(0, 2);
    weakCats.forEach(function (c) {
      recs.push({
        level: 'high', title: '薄弱章节：' + c.name,
        text: '正确率 ' + pct(accOf(c)) + '（' + c.correct + '/' + c.attempts + '），共 ' + c.total + ' 题' + (c.unseen > 0 ? '，还有 ' + c.unseen + ' 题没做过' : '，全都做过但正确率偏低') + '。',
        btn: { label: '专项练习本章', act: 'act', action: 'cat', arg: c.name }
      });
    });
    if (st.unseen > 0) {
      recs.push({
        level: 'mid', title: '还有 ' + st.unseen + ' 题从未做过',
        text: '先把没见过的题过一遍，避免考场上第一次见。',
        btn: { label: '练习未做题', act: 'act', action: 'unseen' }
      });
    }
    const weakType = st.byType.filter(function (t) { return t.attempts >= 4 && accOf(t) < 0.75; })
      .sort(function (a, b) { return accOf(a) - accOf(b); })[0];
    if (weakType) {
      const tip = weakType.type === 'multiple'
        ? '多选题要求全对才得分：逐项判断、宁缺毋滥，没把握的选项不要选。'
        : (weakType.type === 'judgment' ? '判断题注意绝对化措辞（“一定”“全部”“唯一”常是错的）。'
          : '回看错题解析，先把概念和关键词对齐。');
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
        '概念不清': '建议回到教材/课件把相关概念的定义、关键词重新过一遍，再用“速记”给自己写一句话总结。',
        '记忆混淆': '把容易混的成对概念列成对照表（谁是谁、区别在哪），隔天再自测 2–3 遍。',
        '审题失误': '读题时圈出“正确/错误”“不属于”“根本/直接”等限定词，再作答。',
        '漏选/多选': '多选题逐项判断，每项问自己“这句话对吗”，不要凭整体印象。',
        '粗心': '放慢点击速度，选完先扫一眼再提交。',
        '蒙的': '蒙对不算会，把这类题点“重点”，隔天再做一次。'
      }[tag] || '';
      recs.push({ level: 'info', title: '主要错因：' + tag + '（' + n + ' 次）', text: advice });
    }
    if (st.attempted >= 10 && st.eligible > 0 && (st.mastered / st.eligible) < 0.3) {
      recs.push({ level: 'info', title: '已掌握比例偏低', text: '同一道题隔一段时间再做一遍，连续两次答对会转为“已掌握”；确定不考的题可以标记“已掌握 / 不用写”。' });
    }
    if (!recs.length) {
      recs.push({
        level: 'info', title: '状态不错',
        text: '已掌握 ' + st.mastered + ' / ' + st.totalAll + ' 题。可以做一组随机测验检验一下。',
        btn: { label: '随机测验', act: 'open-random' }
      });
    }
    return recs.slice(0, 5);
  }

  // ---------------------------------------------------------------------------
  // 答题引擎
  // ---------------------------------------------------------------------------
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
  function pauseQuizTimer() {
    const quiz = S.quiz; if (!quiz || !quiz.activeSince) return;
    touchElapsed();
    quiz.activeSince = null;
    saveQuiz();
    const el = document.getElementById('quiz-clock');
    if (el) el.textContent = fmtDuration(quizElapsedMs(quiz));
  }
  function resumeQuizTimer() {
    const quiz = S.quiz; if (!quiz || quiz.activeSince || quiz.manualPaused) return;
    quiz.activeSince = Date.now();
    saveQuiz();
    const el = document.getElementById('quiz-clock');
    if (el) el.textContent = fmtDuration(quizElapsedMs(quiz));
  }
  function syncInputs() {
    const it = curItem(); if (!it) return;
    const fi = document.getElementById('fill-input');
    if (fi) it.chosen = fi.value;
  }

  function startQuiz(opts) {
    const bank = currentBank(); if (!bank) { toast('请先选择题库'); return; }
    const qids = (opts.qids || []).filter(function (qid) { return S.qmap.has(qid); });
    if (!qids.length) { toast('没有符合条件的题目'); return; }
    S.quiz = {
      id: 's' + Date.now().toString(36),
      bankId: bank.id, mode: opts.mode || 'practice', title: opts.title || '练习', exam: !!opts.exam,
      createdAt: Date.now(), activeSince: Date.now(), activeMs: 0, index: 0, isMock: !!opts.isMock, sequential: !!opts.sequential, manualPaused: false,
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
    saveQuiz();
    S.view = 'quiz'; S.freshView = true;
    render();
  }

  function startSequential(category) {
    const bank = currentBank(); if (!bank) return;
    let list = eligibleQuestions(bank);
    if (category) list = list.filter(function (q) { return q.category === category; });
    const skip = !!S.settings.skipDone;
    let skipped = 0;
    if (skip) {
      const before = list.length;
      list = list.filter(function (q) { const p = pget(q.qid); return !(p && p.attempts); });
      skipped = before - list.length;
    }
    if (!list.length) {
      toast(skip ? '没有未做过的题了（可在侧边栏关闭“跳过已做题”）' : '没有可练习的题目');
      return;
    }
    startQuiz({ mode: 'practice', title: category ? ('章节练习 · ' + category) : '顺序练习', qids: list.map(function (q) { return q.qid; }), sequential: true });
    if (skip && skipped) toast('已跳过 ' + skipped + ' 道做过的题');
  }
  function startWrongQuiz(qids) {
    const bank = currentBank(); if (!bank) return;
    const list = qids && qids.length ? qids : wrongList(bank, false).map(function (q) { return q.qid; });
    if (!list.length) { toast('没有待订正的错题'); return; }
    startQuiz({ mode: 'practice', title: '错题重做（' + list.length + ' 题）', qids: list });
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
  function runAction(action, arg) {
    if (action === 'seq') startSequential();
    else if (action === 'wrong') startWrongQuiz();
    else if (action === 'unseen') startUnseenQuiz();
    else if (action === 'star') startMarkedQuiz('star');
    else if (action === 'unsure') startMarkedQuiz('unsure');
    else if (action === 'cat') startSequential(arg);
    else if (action === 'type') startTypeQuiz(arg);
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
      // 填空题按答案自动判分；不一致直接记为答错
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
    recordAnswer(it.qid, it.correct, it.elapsedMs || 0);
    sfx(it.correct ? 'right' : 'wrong');
    saveQuiz();
    refreshQuizCard();
  }
  function nextQuestion() {
    const quiz = S.quiz; if (!quiz) return;
    syncInputs(); touchElapsed();
    if (quiz.index >= quiz.items.length - 1) { finishQuiz(); return; }
    quiz.index++;
    quiz.activeSince = quiz.activeSince === null ? null : Date.now();
    saveQuiz();
    S.freshView = true;
    render();
  }
  function prevQuestion() {
    const quiz = S.quiz; if (!quiz) return;
    syncInputs(); touchElapsed();
    if (quiz.index <= 0) return;
    quiz.index--;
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
    quiz.activeSince = quiz.activeSince === null ? null : Date.now();
    saveQuiz();
    S.freshView = true;
    render();
  }
  function jumpTo(i) {
    const quiz = S.quiz; if (!quiz) return;
    if (i < 0 || i >= quiz.items.length) return;
    syncInputs(); touchElapsed();
    quiz.index = i;
    quiz.activeSince = quiz.activeSince === null ? null : Date.now();
    S.showSheet = false;
    saveQuiz();
    S.freshView = true;
    render();
  }
  function exitQuiz() {
    if (!S.quiz) { navigate('home'); return; }
    if (!confirm('确定退出本次练习吗？已提交的题目记录会保留，但本次未完成的进度会丢失。')) return;
    S.quiz = null; S.showSheet = false;
    saveQuiz();
    navigate('home');
  }
  function endPractice() {
    const quiz = S.quiz; if (!quiz || quiz.exam) return;
    let un = 0; quiz.items.forEach(function (it) { if (!isAnswered(it) && !it.submitted) un++; });
    const msg = un > 0 ? ('还有 ' + un + ' 题未作答，结束后只按已作答的部分生成结果。确定结束本次练习吗？') : '确定结束本次练习并查看结果吗？';
    if (!confirm(msg)) return;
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
      toast('已暂停，计时停止');
    }
  }
  function finishExam() {
    const quiz = S.quiz; if (!quiz || !quiz.exam) return;
    syncInputs();
    let un = 0; quiz.items.forEach(function (it) { if (!isAnswered(it)) un++; });
    const msg = un > 0 ? ('还有 ' + un + ' 题未作答，交卷后未作答将按错误计入。确定交卷吗？') : '确定交卷吗？';
    if (!confirm(msg)) return;
    finishQuiz();
  }

  function finishQuiz() {
    const quiz = S.quiz; if (!quiz) return;
    syncInputs(); touchElapsed();
    const now = Date.now();
    const detail = [];
    quiz.items.forEach(function (it) {
      const entry = S.qmap.get(it.qid);
      const q = entry ? entry.q : null;
      if (!q) return;
      const answered = isAnswered(it);
      if (!it.recorded) {
        if (answered || quiz.exam) {
          let g;
          if (it.submitted && typeof it.score === 'number') g = { score: it.score, correct: !!it.correct, partial: !!it.partial };
          else if (it.submitted && it.correct !== null) g = { score: it.correct ? 1 : 0, correct: !!it.correct, partial: false };
          else if (answered) g = gradeAnswer(q, it.chosen);
          else g = { score: 0, correct: false, partial: false };
          recordAnswer(it.qid, g.correct, it.elapsedMs || 0);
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
    const total = detail.length;
    const graded = detail.filter(function (d) { return d.correct !== null; });
    const correct = detail.filter(function (d) { return d.correct === true; }).length;
    const partial = detail.filter(function (d) { return d.correct === false && d.partial; }).length;
    const wrong = graded.length - correct - partial;
    const blank = total - graded.length;
    const unanswered = detail.filter(function (d) { return !d.answered; }).length;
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
  }

  // ---------------------------------------------------------------------------
  // 组件 HTML
  // ---------------------------------------------------------------------------
  function typePill(type) { return '<span class="pill type-' + type + '">' + (TYPE_LABEL[type] || type) + '</span>'; }
  function catPill(cat) { return cat && cat !== '未分类' ? '<span class="pill cat">' + esc(cat) + '</span>' : ''; }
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

  function knowledgeHTML(q) {
    const n = getNote(q.qid);
    const optKeys = Object.keys(n.options).filter(function (k) { return n.options[k]; });
    const kws = q.memoryKeywords && q.memoryKeywords.length;
    if (!n.mnemonic && !n.note && !optKeys.length && !kws) return '';
    let html = '<div class="fb-block knowledge"><div class="fb-label">补充知识</div>';
    if (kws) html += '<div class="row" style="gap:6px;margin-bottom:6px">' + q.memoryKeywords.map(function (k) { return '<span class="pill amber">' + esc(k) + '</span>'; }).join('') + '</div>';
    if (n.mnemonic) html += '<div class="ans-text"><b>速记：</b>' + esc(n.mnemonic) + '</div>';
    if (n.note) html += '<div class="ans-text" style="margin-top:4px"><b>说明：</b>' + esc(n.note) + '</div>';
    if (optKeys.length) {
      html += '<div class="opt-note-list">' + q.options.map(function (opt, i) {
        const L = letterOf(i), t = n.options[L];
        if (!t) return '';
        return '<div class="opt-note-item"><span class="k">' + L + ' 项</span><span class="v">' + esc(t) + '</span></div>';
      }).join('') + '</div>';
    }
    return html + '</div>';
  }

  function markLabel(key, on) {
    if (key === 'done') return (on ? '✓ ' : '') + '已掌握 / 不用写';
    if (key === 'star') return (on ? '★ ' : '☆ ') + '重点';
    if (key === 'unsure') return (on ? '● ' : '○ ') + '存疑';
    return '';
  }
  function markPillsHTML(qid) {
    const m = getMark(qid);
    return (m.done ? '<span class="pill ok">已掌握 / 不用写</span>' : (isAutoMastered(qid) ? '<span class="pill ok">已掌握</span>' : ''))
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

  function markButtonsHTML(qid) {
    const m = getMark(qid);
    const b = function (key, on) {
      return '<button class="btn sm ' + (on ? 'active-chip' : '') + '" data-act="mark" data-key="' + key + '" data-id="' + qid + '">' + markLabel(key, on) + '</button>';
    };
    return b('done', m.done) + b('star', m.star) + b('unsure', m.unsure);
  }

  function feedbackHTML(q, item) {
    const ok = !!item.correct;
    const partial = !ok && !!item.partial;
    let html = '<div class="feedback fb-in">';
    html += '<div class="fb-banner fb-in ' + (ok ? 'ok' : (partial ? 'warn' : 'bad')) + '">' + (ok ? '回答正确' : (partial ? '部分正确（多选少选，得 0.5 分）' : '回答错误')) + '</div>';
    // 答对时选项已标绿（或填空答案唯一），不再重复列“你的答案 / 正确答案”
    if (!ok) {
      html += '<div class="fb-answers"><span>你的答案：<span class="ans-bad">' + esc(chosenTextDisplay(q, item.chosen, item)) + '</span></span>'
        + '<span>正确答案：<span class="ans-ok">' + esc(formatAnswerTextDisplay(q, q.answer, item)) + '</span></span></div>';
    } else if (q.type === 'fill') {
      html += '<div class="fb-answers"><span>答案：<span class="ans-ok">' + esc(formatAnswerText(q, q.answer)) + '</span></span></div>';
    }
    if (q.explanation) html += '<div class="fb-block"><div class="fb-label">题库解析</div><div class="ans-text">' + esc(q.explanation) + '</div></div>';
    html += knowledgeHTML(q);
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
      + '<div class="paused-ico"><svg viewBox="0 0 24 24"><rect x="6" y="5" width="4" height="14" rx="1.2"/><rect x="14" y="5" width="4" height="14" rx="1.2"/></svg></div>'
      + '<h3>练习已暂停</h3>'
      + '<p>计时已停止，题目已隐藏。休息好后点击“继续答题”。</p>'
      + '<button class="btn primary" data-act="toggle-pause">继续答题</button></div>';
  }

  function quizCardHTML() {
    const quiz = S.quiz; if (!quiz) return '';
    const item = curItem(), q = curQ();
    if (!item || !q) return '<div class="empty"><p>题目数据缺失</p></div>';
    const locked = item.submitted;
    const m = getMark(q.qid);
    let html = '<div class="q-meta">'
      + typePill(q.type) + catPill(q.category)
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
      html += '<div class="fill-area"><input class="input" id="fill-input" type="text" placeholder="输入答案（多个空可用；或，分隔）" value="' + esc(item.chosen === null || item.chosen === undefined ? '' : item.chosen) + '" ' + (locked ? 'disabled' : '') + ' autocomplete="off"></div>';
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
        + '<span class="kbd-hint">Enter 继续</span></div>';
    } else if (!item.submitted && !quiz.exam) {
      if (q.type === 'single') {
        actions = '<div class="quiz-actions"><span class="kbd-hint">点击选项（或按数字键 1–' + Math.min(q.options.length, 8) + '，A–H 亦可）即刻提交并判分</span></div>';
      } else if (q.type === 'judgment') {
        actions = '<div class="quiz-actions"><span class="kbd-hint">点击“正确 / 错误”（或按 1 / 2）即刻提交并判分</span></div>';
      } else {
        actions = '<div class="quiz-actions"><button class="btn primary" data-act="submit">提交答案</button>'
          + '<span class="kbd-hint">' + (q.type === 'fill' ? '输入后按 Enter 提交' : '按数字键 1–' + Math.min(q.options.length, 8) + '（A–H 亦可）选择，Enter 提交') + '</span></div>';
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
    const cells = quiz.items.map(function (it, i) {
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
    }).join('');
    const legend = quiz.exam
      ? '<span><i style="background:var(--accent-soft);border:1px solid var(--accent)"></i>已作答</span><span>交卷后统一判分</span>'
      : '<span><i style="background:var(--ok-soft);border:1px solid var(--ok)"></i>答对</span><span><i style="background:var(--amber-soft);border:1px solid var(--amber)"></i>半对（少选）</span><span><i style="background:var(--bad-soft);border:1px solid var(--bad)"></i>答错</span>'
        + (quiz.sequential ? '<span><i style="background:var(--ok-soft);border:1px dashed var(--ok)"></i>之前答对</span><span><i style="background:var(--bad-soft);border:1px dashed var(--bad)"></i>之前答错</span>' : '')
        + '<span><i style="box-shadow:0 0 0 2px var(--accent) inset;background:var(--surface-2)"></i>当前</span>';
    return '<div class="sheet-grid">' + cells + '</div><div class="sheet-legend">' + legend + '</div>';
  }

  function refreshQuizCard() {
    const card = document.getElementById('qcard');
    if (card) card.innerHTML = S.quiz && S.quiz.manualPaused ? pausedCardHTML() : quizCardHTML();
    const sheet = document.getElementById('answer-sheet');
    if (sheet) sheet.innerHTML = sheetHTML();
    const stBtn = document.getElementById('sheet-toggle');
    if (stBtn && S.quiz) stBtn.textContent = '答题卡 · ' + answeredCount() + ' / ' + S.quiz.items.length;
  }
  function answeredCount() {
    if (!S.quiz) return 0;
    let n = 0;
    S.quiz.items.forEach(function (it) { if (it.submitted || (S.quiz.exam && isAnswered(it))) n++; });
    return n;
  }

  function reviewCardHTML(q, d, idx) {
    if (!q) return '<div class="review-card"><span class="muted">题目已不在当前题库中（可能题库被替换）</span></div>';
    const status = d.correct === true ? 'right' : (d.correct === false ? 'wrong' : '');
    let html = '<div class="review-card ' + status + '">';
    html += '<div class="q-meta"><span class="q-no">#' + (idx + 1) + '</span>' + typePill(q.type) + catPill(q.category)
      + (d.correct === true ? '<span class="pill ok">答对</span>' : (d.correct === false ? (d.partial ? '<span class="pill amber">半对（少选）</span>' : '<span class="pill bad">答错</span>') : '<span class="pill">未作答</span>'))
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
    // 答对时选项已标绿（或填空答案唯一），不再重复列“你的答案 / 正确答案”
    let line = '';
    if (d.correct === true) {
      if (q.type === 'fill') line += '<span>答案：<b class="ok">' + esc(formatAnswerText(q, q.answer)) + '</b></span>';
    } else {
      line += '<span>你的答案：<b class="' + (d.correct === false ? 'bad' : '') + '">' + esc(chosenText(q, d.chosen)) + '</b></span>'
        + '<span>正确答案：<b class="ok">' + esc(formatAnswerText(q, q.answer)) + '</b></span>';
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
    skip: '<path d="M5 4l10 8-10 8z"/><path d="M19 5v14"/>'
  };

  function setRow(key, label, on, act) {
    return '<div class="set-row"><svg class="set-ico" viewBox="0 0 24 24">' + SETTING_ICONS[key] + '</svg>'
      + '<span class="set-label">' + label + '</span>'
      + '<button class="switch' + (on ? ' on' : '') + '" data-act="' + act + '" role="switch" aria-checked="' + (on ? 'true' : 'false') + '" aria-label="' + label + '"></button></div>';
  }
  function volRow(key, label, val) {
    return '<div class="set-row vol-row"><svg class="set-ico" viewBox="0 0 24 24">' + (key === 'bgm' ? SETTING_ICONS.bgm : SETTING_ICONS.sound) + '</svg>'
      + '<span class="set-label">' + label + '</span>'
      + '<input type="range" class="vol-slider" id="vol-' + key + '" min="0" max="100" value="' + val + '" style="--pct:' + val + '%" aria-label="' + label + '"></div>';
  }

  function themeRow() {
    const cur = S.settings.theme === 'system' ? 'system' : (S.settings.theme === 'dark' ? 'dark' : 'light');
    const btn = function (v, label) {
      return '<button class="theme-seg-btn' + (cur === v ? ' on' : '') + '" data-act="set-theme" data-theme="' + v + '" aria-pressed="' + (cur === v ? 'true' : 'false') + '">' + label + '</button>';
    };
    return '<div class="set-theme"><div class="set-row"><svg class="set-ico" viewBox="0 0 24 24">' + SETTING_ICONS.dark + '</svg>'
      + '<span class="set-label">深色模式</span></div>'
      + '<div class="theme-seg" role="group" aria-label="深色模式">' + btn('light', '关闭') + btn('dark', '开启') + btn('system', '跟随系统') + '</div></div>';
  }

  function renderSidebar() {
    const sb = $('#sidebar'); if (!sb) return;
    const bank = currentBank();
    let pending = 0;
    if (bank) pending = wrongList(bank, false).length;
    const navDefs = [
      ['home', '总览'],
      S.quiz
        ? ['quiz', '继续答题', '<span class="nav-count" style="background:var(--accent-soft);color:var(--accent)">' + answeredCount() + '/' + S.quiz.items.length + '</span>']
        : ['start', '开始练习', ''],
      ['wrongbook', '错题本', pending ? '<span class="nav-count">' + pending + '</span>' : ''],
      ['bank', '题库与标注', ''],
      ['analysis', '学习分析', ''],
      ['data', '记录与导出', ''],
      ['about', '关于', '']
    ];
    let html = '<div class="brand"><div class="brand-mark">研</div><div class="brand-info"><div class="brand-name">研题</div><div class="brand-sub">学习通题库 · 刷题与复习</div></div>'
      + '<button class="side-hide-btn" data-act="toggle-sidebar" title="隐藏侧边栏" aria-label="隐藏侧边栏"><svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg></button></div>';
    html += '<div class="bank-pick"><label>当前课程</label><select id="bank-select">';
    if (!S.banks.length) html += '<option>暂无题库</option>';
    else S.banks.forEach(function (b) {
      html += '<option value="' + esc(b.id) + '" ' + (b.id === S.bankId ? 'selected' : '') + '>' + esc(b.name) + '</option>';
    });
    html += '</select></div>';
    html += '<nav class="nav">';
    navDefs.forEach(function (d) {
      const active = S.view === d[0] || (S.view === 'result' && d[0] === 'home');
      html += '<button class="nav-item ' + (active ? 'active' : '') + '" data-act="nav" data-view="' + d[0] + '">'
        + '<svg viewBox="0 0 24 24">' + ICONS[d[0]] + '</svg><span>' + d[1] + '</span>' + (d[2] || '') + '</button>';
    });
    html += '</nav>';
    html += '<div class="side-foot settings">'
      + setRow('fx', '动效', S.settings.fx !== false, 'toggle-fx')
      + setRow('sound', '音效', S.settings.sound !== false, 'toggle-sound')
      + setRow('bgm', 'BGM', !!S.settings.bgm, 'toggle-bgm')
      + themeRow()
      + volRow('sfx', '音效音量', Math.round((S.settings.sfxVol === undefined ? 1 : S.settings.sfxVol) * 100))
      + volRow('bgm', 'BGM 音量', Math.round((S.settings.bgmVol === undefined ? 0.6 : S.settings.bgmVol) * 100))
      + '<div class="ver">v' + APP_VERSION + ' · 本地离线</div>'
      + '</div>';
    sb.innerHTML = html;
  }

  // ---------------------------------------------------------------------------
  // 视图：空状态
  // ---------------------------------------------------------------------------
  function viewEmpty() {
    return '<div class="main-inner"><div class="empty">'
      + '<h2>还没有题库</h2>'
      + '<p>把学习通导出的 <code>.qbank.json</code> 文件导入即可开始刷题。也可以先在 <code>exports/</code> 里放导出文件，再运行 <code>scripts/import_banks.py</code> 生成内置题库。</p>'
      + '<p class="hint-text">所有数据只保存在本机浏览器里，不会上传到任何服务器。</p>'
      + '<div class="row" style="justify-content:center;margin-top:16px">'
      + '<button class="btn primary" data-act="trigger-import">导入题库文件</button>'
      + '<button class="btn" data-act="nav" data-view="data">查看导入说明</button>'
      + '</div></div></div>';
  }

  // ---------------------------------------------------------------------------
  // 视图：开始练习（模式选择 + 相关设置）
  // ---------------------------------------------------------------------------
  function viewStart() {
    const bank = currentBank();
    if (!bank) return viewEmpty();
    const st = bankStats(bank);
    let html = '<div class="main-inner">';
    html += '<div class="page-head"><div><h1>开始练习</h1><p class="sub">' + esc(bank.name) + ' · 可用 ' + st.eligible + ' 题' + (st.attempted ? ' · 已做 ' + st.attempted + ' 题' : '') + '</p></div></div>';
    html += '<div class="start-modes">'
      + '<button class="mode-tile practice" data-act="start-mode" data-mode="practice">'
      + '<span class="mode-ico"><svg viewBox="0 0 24 24"><path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z"/><path d="M5 17a3 3 0 0 1 3-3h11"/><path d="M9.5 8.5l4.5 2.5-4.5 2.5z"/></svg></span>'
      + '<h2>练习模式</h2>'
      + '<p>边做边学：每题提交后立刻判分并显示答案与解析。可选择随机抽题或顺序练习，也可以使用「考试题型」（100 题：单选 60 / 多选 20 / 判断 20）。</p>'
      + '<span class="mode-cta">进入练习 <svg viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></svg></span>'
      + '</button>'
      + '<button class="mode-tile exam" data-act="start-mode" data-mode="exam">'
      + '<span class="mode-ico"><svg viewBox="0 0 24 24"><rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V2.8h6V4M9 10h6M9 14h6M9 18h4"/></svg></span>'
      + '<h2>模拟模式</h2>'
      + '<p>按考试节奏：交卷后统一判分并显示得分，未作答按错误计入。默认 100 题，并默认勾选「考试题型」（单选 60 / 多选 20 / 判断 20），也可自行调整。</p>'
      + '<span class="mode-cta">进入模拟 <svg viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></svg></span>'
      + '</button>'
      + '</div>';
    html += '<div class="card start-settings"><h3 class="card-title">练习设置 <span class="hint">对之后新开始的练习生效</span></h3>'
      + '<div class="start-settings-list">'
      + setRow('shuffle', '选项乱序', !!S.settings.shuffleOptions, 'toggle-shuffle')
      + setRow('skip', '跳过已做题', !!S.settings.skipDone, 'toggle-skipdone')
      + '</div>'
      + '<p class="hint-text" style="margin:10px 0 0">「选项乱序」开启后，新开始的单选 / 多选题选项随机打乱显示（判分与结果仍按原始选项记录）。「跳过已做题」只影响顺序练习 / 章节练习：自动跳过做过至少一次的题。</p>'
      + '</div>';
    html += '</div>';
    return html;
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
    let html = '<div class="main-inner">' + resume;
    html += '<div class="page-head"><div><h1>' + esc(bank.name) + '</h1>'
      + '<p class="sub">共 ' + st.totalAll + ' 题' + (st.doneCount ? ' · 已掌握/不用写 ' + st.doneCount + ' 题' : '') + (bank.source ? ' · ' + esc(bank.source) : '') + '</p></div>'
      + '<div class="head-actions"><button class="btn" data-act="nav" data-view="start">随机测验</button><button class="btn primary" data-act="nav" data-view="start">顺序练习</button></div></div>';

    html += '<div class="stat-row">'
      + '<div class="stat"><div class="k">已做 / 可用</div><div class="v">' + st.attempted + '<small>/ ' + st.eligible + '</small></div><div class="d">覆盖 ' + pct(st.eligible ? Math.min(1, st.attempted / st.eligible) : 0) + '</div></div>'
      + '<div class="stat accent"><div class="k">正确率</div><div class="v">' + (st.accuracy === null ? '—' : pct(st.accuracy)) + '</div><div class="d">累计作答 ' + st.attempts + ' 次，对 ' + st.correct + ' 次</div></div>'
      + '<div class="stat bad"><div class="k">待订正</div><div class="v">' + st.pendingWrong + '</div><div class="d">最近一次做错的题</div></div>'
      + '<div class="stat ok"><div class="k">已掌握 / 不用写</div><div class="v">' + st.mastered + '</div><div class="d">手动标记，或连对 2 次</div></div>'
      + '<div class="stat"><div class="k">未做</div><div class="v">' + st.unseen + '</div><div class="d">还没开始做的题</div></div>'
      + '</div>';

    html += '<div class="section grid-2">';
    // 掌握进度
    html += '<div class="card"><h3 class="card-title">掌握进度</h3><div class="seg-bar">';
    if (st.totalAll > 0) {
      const segs = [['seg-mastered', st.mastered], ['seg-consolidate', st.consolidate], ['seg-wrong', st.pendingWrong], ['seg-unseen', st.unseen]];
      segs.forEach(function (sg) { if (sg[1] > 0) html += '<span class="' + sg[0] + '" style="width:' + pctOf(sg[1]) + '%"></span>'; });
    }
    html += '</div><div class="legend">'
      + '<span><i style="background:var(--ok)"></i>已掌握 / 不用写 ' + st.mastered + '</span>'
      + '<span><i style="background:var(--accent)"></i>待巩固 ' + st.consolidate + '</span>'
      + '<span><i style="background:var(--bad)"></i>待订正 ' + st.pendingWrong + '</span>'
      + '<span><i style="background:var(--line)"></i>未做 ' + st.unseen + '</span>'
      + '</div>'
      + '<p class="hint-text" style="margin:12px 0 0">“已掌握 / 不用写”：手动标记（不再进入练习和未做统计），或同一题连续答对 2 次自动记为已掌握。</p></div>';
    // 快速开始
    const unseenCount = st.unseen;
    html += '<div class="card"><h3 class="card-title">快速开始</h3><div class="quick-grid">'
      + '<button class="quick-btn" data-act="act" data-action="wrong"><b>错题重做 <span class="n">' + st.pendingWrong + '</span></b><span>只做最近答错的题</span></button>'
      + '<button class="quick-btn" data-act="act" data-action="unseen"><b>未做题 <span class="n">' + unseenCount + '</span></b><span>把没见过的题过一遍</span></button>'
      + '<button class="quick-btn" data-act="act" data-action="star"><b>重点题</b><span>已标记“重点”的题</span></button>'
      + '<button class="quick-btn" data-act="nav" data-view="bank"><b>题库 · 背题模式</b><span>看题看答案、打标记、写补充</span></button>'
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
    if (!recent.length) html += '<p class="hint-text" style="margin:0">还没有完成过一组练习。做完一组后这里会显示成绩，也能点进去看逐题解析。</p>';
    else {
      recent.forEach(function (s) {
        html += '<div class="session-row"><div style="flex:1;min-width:0"><div class="s-title">' + esc(s.title) + '</div><div class="s-meta">' + fmtDateTime(s.finishedAt) + ' · 用时 ' + fmtDuration(s.durationMs) + ' · 共 ' + s.total + ' 题</div></div>'
          + '<span class="score-chip ' + (s.accuracy >= 0.8 ? 'good' : (s.accuracy >= 0.6 ? 'mid' : 'poor')) + '">' + pct(s.accuracy) + '</span>'
          + '<button class="btn sm" data-act="view-session" data-id="' + esc(s.id) + '">查看解析</button></div>';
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
      return '<div class="main-inner"><div class="empty"><h2>没有进行中的练习</h2><p>到总览页选一个练习模式开始吧。</p><div class="row" style="justify-content:center;margin-top:12px"><button class="btn primary" data-act="nav" data-view="home">返回总览</button></div></div></div>';
    }
    const n = quiz.items.length;
    const paused = !!quiz.manualPaused;
    const examBar = quiz.exam
      ? '<button class="btn" data-act="prev-q" ' + (quiz.index === 0 ? 'disabled' : '') + '>上一题</button>'
        + '<button class="btn" data-act="next-q-exam" ' + (quiz.index === n - 1 ? 'disabled' : '') + '>下一题</button>'
        + '<button class="btn primary" data-act="finish-exam">交卷</button>'
      : '<button class="btn" data-act="finish-practice">结束练习</button>';
    const pauseBar = '<button class="btn" data-act="toggle-pause">' + (paused ? '继续' : '暂停') + '</button>';
    const sheetPanel = (S.showSheet && !paused) ? '<div class="sheet-panel" id="answer-sheet">' + sheetHTML() + '</div>' : '';
    return '<div class="main-inner"><div class="quiz-wrap">'
      + '<div class="quiz-top"><span class="q-title">' + esc(quiz.title) + '</span>'
      + '<span class="q-pos" id="quiz-pos">' + (quiz.index + 1) + ' / ' + n + '</span>'
      + '<span class="quiz-clock" id="quiz-clock">' + fmtDuration(quizElapsedMs(quiz)) + '</span>'
      + '<span class="spacer"></span>' + examBar + pauseBar
      + '<button class="btn sm ghost-btn" data-act="exit-quiz">退出</button></div>'
      + '<div class="qcard' + (paused ? ' is-paused' : '') + '" id="qcard">' + (paused ? pausedCardHTML() : quizCardHTML()) + '</div>'
      + (paused ? '' : '<div class="row" style="margin-top:14px">'
        + '<button class="btn sheet-btn" id="sheet-toggle" data-act="toggle-sheet">答题卡 · ' + answeredCount() + ' / ' + n + '</button>'
        + '<span class="kbd-hint">' + (quiz.exam ? '选择后自动保存；← → 切换题目，全部答完后点“交卷”统一判分。' : '快捷键：数字键 1–8 对应选项 A–H（A–H 亦可；单选/判断点选即判分）；多选/填空 Enter 提交；Enter 下一题；← → 切题。') + '</span>'
        + '</div>' + sheetPanel)
      + '</div></div>';
  }

  // ---------------------------------------------------------------------------
  // 视图：结果
  // ---------------------------------------------------------------------------
  function viewResult() {
    const r = S.result;
    if (!r) {
      return '<div class="main-inner"><div class="empty"><h2>还没有可查看的成绩</h2><div class="row" style="justify-content:center;margin-top:12px"><button class="btn primary" data-act="nav" data-view="home">返回总览</button></div></div></div>';
    }
    const acc = clamp01(r.accuracy);
    const partialN = r.partial || 0;
    const wrongOnly = r.wrong || 0;
    const isMock = !!r.isMock;
    const earned = typeof r.earned === 'number' ? r.earned : r.correct;
    const parts = [
      { label: '答对', value: r.correct, color: 'var(--ok)' }
    ];
    if (partialN) parts.push({ label: '半对', value: partialN, color: 'var(--amber)' });
    parts.push({ label: '答错', value: wrongOnly, color: 'var(--bad)' }, { label: '未作答', value: r.blank, color: 'var(--line)' });
    let html = '<div class="main-inner">';
    html += '<div class="page-head"><div><h1>' + esc(r.title) + ' · 结果</h1><p class="sub">' + fmtDateTime(r.finishedAt) + ' · 用时 ' + fmtDuration(r.durationMs) + ' · 共 ' + r.total + ' 题 · 已作答 ' + r.answered + ' 题</p></div>'
      + '<div class="head-actions">'
      + ((r.wrong + partialN) > 0 ? '<button class="btn primary" data-act="result-redo-wrong">重做错题（' + (r.wrong + partialN) + '）</button>' : '')
      + '<button class="btn" data-act="open-random">再来一组</button>'
      + '<button class="btn" data-act="export-session-json">导出记录 JSON</button>'
      + '<button class="btn" data-act="export-session-csv">导出记录 CSV</button>'
      + '<button class="btn ghost-btn" data-act="nav" data-view="home">返回总览</button>'
      + '</div></div>';
    html += '<div class="card result-hero">' + confettiHTML(acc) + '<div>' + donutSVG(parts, 132, 16) + '</div>'
      + '<div class="result-nums">'
      + (isMock
        ? '<div class="rn"><div class="k">得分</div><div class="v">' + fmtScore(earned) + '<small style="font-size:12px;color:var(--muted);font-weight:500"> / 100 分</small></div></div>'
        : '<div class="rn"><div class="k">正确率</div><div class="v">' + pct(acc) + '</div></div>')
      + '<div class="rn ok"><div class="k">答对</div><div class="v">' + r.correct + '</div></div>'
      + (partialN ? '<div class="rn"><div class="k">半对（少选）</div><div class="v" style="color:var(--amber)">' + partialN + '</div></div>' : '')
      + '<div class="rn bad"><div class="k">答错</div><div class="v">' + wrongOnly + '</div></div>'
      + '<div class="rn"><div class="k">用时</div><div class="v">' + fmtDuration(r.durationMs) + '</div></div>'
      + '</div>'
      + '<div class="hint-text" style="width:100%">' + (isMock ? '100 题模拟：每题 1 分，多选少选（无错选）得 0.5 分、选错不得分。' : '') + (r.exam ? '考试模式：' : '练习模式：') + '答错/半对的题已进入错题本；同一题连续答对 2 次会自动转为“已掌握”。' + (r.unanswered > 0 ? ' 本次有 ' + r.unanswered + ' 题未作答' + (r.exam ? '（按错误计入）' : '（不计入对错）') + '。' : '') + '</div>'
      + '</div>';
    // 逐题回顾：按结果筛选 + 分批展示，避免几百题一次塞进页面
    const wrongN = r.detail.filter(function (d) { return d.correct === false; }).length;
    const rightN = r.detail.filter(function (d) { return d.correct === true; }).length;
    const blankN = r.detail.filter(function (d) { return d.correct === null; }).length;
    const filter = S.resultFilter || 'wrong';
    const tabs = [
      ['wrong', '错题', wrongN],
      ['all', '全部', r.detail.length],
      ['right', '答对', rightN],
      ['blank', '未作答', blankN]
    ];
    const idxMap = [];
    r.detail.forEach(function (d, i) {
      if (filter === 'all') idxMap.push(i);
      else if (filter === 'wrong' && d.correct === false) idxMap.push(i);
      else if (filter === 'right' && d.correct === true) idxMap.push(i);
      else if (filter === 'blank' && d.correct === null) idxMap.push(i);
    });
    const shown = Math.min(idxMap.length, S.resultShown || 12);
    html += '<div class="section"><div class="row between" style="margin-bottom:10px;align-items:center">'
      + '<h3 class="card-title" style="margin:0">逐题回顾 <span class="hint">可继续打标记、写补充知识</span></h3>'
      + '<div class="row" style="gap:6px">' + tabs.map(function (t) {
        return '<button class="btn sm ' + (filter === t[0] ? 'active-chip' : '') + '" data-act="result-filter" data-filter="' + t[0] + '">' + t[1] + ' ' + t[2] + '</button>';
      }).join('') + '</div></div>';
    if (!idxMap.length) {
      html += '<div class="empty" style="padding:30px 16px"><p>' + (filter === 'wrong' ? '这一组没有错题，很棒。' : (filter === 'right' ? '这一组没有答对的题。' : (filter === 'blank' ? '没有未作答的题。' : '没有可回顾的题目。'))) + '</p></div>';
    } else {
      idxMap.slice(0, shown).forEach(function (i) {
        const d = r.detail[i];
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
  function viewWrongBook() {
    const bank = currentBank();
    if (!bank) return viewEmpty();
    const pending = wrongList(bank, false);
    const fixed = wrongList(bank, true).filter(function (q) { return pending.indexOf(q) < 0; });
    const totalWrong = pending.length + fixed.length;
    const row = function (q, fixedFlag) {
      const p = S.progress[q.qid];
      const tags = p.errorTags ? Object.keys(p.errorTags).filter(function (k) { return p.errorTags[k] > 0; }) : [];
      return '<div class="bank-item"><div class="bi-head">' + typePill(q.type) + catPill(q.category)
        + '<span class="q-no">#' + q.no + '</span>'
        + '<span class="pill bad">错 ' + p.wrong + ' 次</span>'
        + (fixedFlag ? '<span class="pill ok">已订正 · 待巩固</span>' : '')
        + (p.streak >= 1 ? '<span class="pill">连对 ' + p.streak + '</span>' : '')
        + (tags.map(function (t) { return '<span class="pill amber">' + esc(t) + '</span>'; }).join(''))
        + '</div>'
        + '<div class="stem">' + renderStem(q.stem) + '</div>'
        + '<div class="hint-text">正确答案：' + esc(formatAnswerText(q, q.answer)) + ' · 上次作答：' + fmtDateTime(p.lastAt) + '</div>'
        + '<div class="bi-foot">'
        + '<button class="btn sm primary" data-act="redo-one" data-id="' + q.qid + '">重做此题</button>'
        + '<button class="btn sm" data-act="note-edit" data-id="' + q.qid + '">补充知识 / 解析</button>'
        + markButtonsHTML(q.qid)
        + '</div></div>';
    };
    let html = '<div class="main-inner">';
    html += '<div class="page-head"><div><h1>错题本</h1><p class="sub">' + esc(bank.name) + ' · 待订正 ' + pending.length + ' 题，已订正待巩固 ' + fixed.length + ' 题（已掌握 / 不用写的不再显示）</p></div>'
      + '<div class="head-actions"><button class="btn primary" data-act="act" data-action="wrong" ' + (pending.length ? '' : 'disabled') + '>重做待订正（' + pending.length + '）</button>'
      + '<button class="btn" data-act="redo-all-wrong" ' + (totalWrong ? '' : 'disabled') + '>重做全部错题（' + totalWrong + '）</button>'
      + '<button class="btn" data-act="ai-wrong" ' + (totalWrong ? '' : 'disabled') + '>AI 生成解析（' + totalWrong + '）</button></div></div>';
    if (!totalWrong) {
      html += '<div class="empty"><h2>错题本是空的</h2><p>做错的题会自动进入这里。如果之前做错过并已订正、又连续答对 2 次，也会自动移出。</p></div>';
    } else {
      if (pending.length) {
        html += '<div class="section"><h3 class="card-title">待订正 <span class="hint">最近一次作答是错误的</span></h3>';
        pending.forEach(function (q) { html += row(q, false); });
        html += '</div>';
      }
      if (fixed.length) {
        html += '<div class="section"><h3 class="card-title">已订正 · 待巩固 <span class="hint">重做答对过一次，连对 2 次或标“已掌握 / 不用写”后移出</span></h3>';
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
    const maxTag = (function () { const t = Object.values(aggregateErrorTags(bank)); return t.length ? Math.max.apply(null, t) : 1; })();
    const parts = [
      { label: '已掌握 / 不用写', value: st.mastered, color: 'var(--ok)' },
      { label: '待巩固', value: st.consolidate, color: 'var(--accent)' },
      { label: '待订正', value: st.pendingWrong, color: 'var(--bad)' },
      { label: '未做', value: st.unseen, color: 'var(--line)' }
    ];

    let html = '<div class="main-inner">';
    html += '<div class="page-head"><div><h1>学习分析</h1><p class="sub">' + esc(bank.name) + ' · 数据来自本机做题记录，随做题实时更新</p></div>'
      + '<div class="head-actions"><button class="btn primary" data-act="act" data-action="wrong" ' + (st.pendingWrong ? '' : 'disabled') + '>重做错题</button><button class="btn" data-act="open-random">随机测验</button></div></div>';

    // 总览 + 掌握分布
    html += '<div class="analysis-grid">';
    html += '<div class="card"><h3 class="card-title">掌握分布</h3><div class="donut-wrap">' + donutSVG(parts, 132, 16)
      + '<div class="donut-legend">' + parts.map(function (p) { return '<div class="dl"><i style="background:' + p.color + '"></i>' + p.label + '<span class="n">' + p.value + ' 题</span></div>'; }).join('') + '</div></div>'
      + '<p class="hint-text" style="margin:12px 0 0">共 ' + st.totalAll + ' 题' + (st.doneCount ? '（其中手动标记“已掌握 / 不用写” ' + st.doneCount + ' 题）' : '') + '；已练 ' + st.attempted + ' 题，累计作答 ' + st.attempts + ' 次。</p></div>';

    html += '<div class="card"><h3 class="card-title">整体指标</h3><div class="stat-row" style="grid-template-columns:repeat(3,1fr);box-shadow:none">'
      + '<div class="stat" style="box-shadow:none"><div class="k">正确率（按作答次数）</div><div class="v">' + (st.accuracy === null ? '—' : pct(st.accuracy)) + '</div><div class="d">' + st.correct + ' / ' + st.attempts + '</div></div>'
      + '<div class="stat" style="box-shadow:none"><div class="k">题目掌握率</div><div class="v">' + pct(st.totalAll ? st.mastered / st.totalAll : 0) + '</div><div class="d">已掌握 ' + st.mastered + ' / ' + st.totalAll + '</div></div>'
      + '<div class="stat" style="box-shadow:none"><div class="k">累计用时</div><div class="v" style="font-size:22px">' + fmtDuration(st.timeMs) + '</div><div class="d">平均每题 ' + (st.attempts ? fmtDuration(st.timeMs / st.attempts) : '—') + '</div></div>'
      + '</div></div></div>';

    // 题型
    html += '<div class="section grid-2 equal"><div class="card"><h3 class="card-title">题型正确率</h3>';
    const typeRows = TYPE_ORDER.map(function (tp) { return st.byType.find(function (x) { return x.type === tp; }); }).filter(Boolean);
    if (!typeRows.length) html += '<p class="hint-text">暂无数据</p>';
    typeRows.forEach(function (t) {
      const a = accOf(t); const g = gradeCls(a);
      html += '<div class="hbar-row"><span>' + TYPE_LABEL[t.type] + ' <span class="muted">' + t.attempted + '/' + t.total + '</span></span>'
        + '<div class="hbar-track"><div class="hbar-fill ' + g + '" style="width:' + (t.attempts ? Math.round(a * 100) : 0) + '%"></div></div>'
        + '<span class="hv">' + (t.attempts ? pct(a) + ' (' + t.correct + '/' + t.attempts + ')' : '未练') + '</span></div>';
    });
    html += '</div>';

    // 错因分布
    html += '<div class="card"><h3 class="card-title">错因分布 <span class="hint">来自错题上的错因标注</span></h3>';
    const tagEntries = Object.entries(aggregateErrorTags(bank)).sort(function (a, b) { return b[1] - a[1]; });
    if (!tagEntries.length) html += '<p class="hint-text" style="margin:0">还没有错因标注。答错时在反馈区点一个错因，这里就会开始统计。</p>';
    else tagEntries.forEach(function (e) {
      html += '<div class="hbar-row"><span>' + esc(e[0]) + '</span><div class="hbar-track"><div class="hbar-fill bad" style="width:' + Math.round(e[1] / maxTag * 100) + '%"></div></div><span class="hv">' + e[1] + ' 次</span></div>';
    });
    html += '</div></div>';

    // 章节掌握（题库本身没有章节信息时整块不显示）
    if (bankHasCats(bank)) {
      html += '<div class="section card"><h3 class="card-title">章节掌握 <span class="hint">按正确率从低到高排列，优先复习靠前的章节</span></h3>';
      const cats = st.byCat.filter(function (c) { return c.name !== '未分类'; }).sort(function (a, b) {
        const aa = a.attempts ? accOf(a) : 2, bb = b.attempts ? accOf(b) : 2;
        return aa - bb || a.name.localeCompare(b.name, 'zh');
      });
      html += '<div style="overflow-x:auto"><table class="tbl"><thead><tr><th>章节</th><th class="num">题数</th><th class="num">已做</th><th class="num">正确率</th><th class="num">待订正</th><th class="num">已掌握</th><th>正确率</th><th></th></tr></thead><tbody>';
      cats.forEach(function (c) {
        const a = accOf(c);
        html += '<tr><td><b>' + esc(c.name) + '</b></td><td class="num">' + c.total + '</td><td class="num">' + c.attempted + '</td>'
          + '<td class="num">' + (c.attempts ? '<span class="' + accCls(a) + '">' + pct(a) + '</span><br><span class="muted" style="font-size:11.5px">' + c.correct + '/' + c.attempts + '</span>' : '—') + '</td>'
          + '<td class="num">' + (c.wrongCount || '—') + '</td><td class="num">' + c.mastered + '</td>'
          + '<td style="width:110px"><div class="mini-bar ' + (c.attempts ? accCls(a) : '') + '"><span style="width:' + (c.attempts ? Math.round(a * 100) : 0) + '%"></span></div></td>'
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
      html += '<div class="top-wrong-item"><span class="wrong-count">错 ' + x.p.wrong + ' 次</span><div class="tw-stem">' + renderStem(x.q.stem) + '</div>'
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
        + '<button class="btn sm" data-act="note-edit" data-id="' + q.qid + '">编辑标注与补充知识</button>'
        + '<button class="btn sm" data-act="ai-one" data-id="' + q.qid + '">AI 解析</button>'
        + (p && p.attempts ? '<button class="btn sm" data-act="redo-one" data-id="' + q.qid + '">重做此题</button>' : '')
        + '</div></div>';
    } else if (q.options.length) {
      detail = '<div class="hint-text">' + q.options.length + ' 个选项（点下方“答案 / 解析”查看）</div>';
    }
    let html = '<div class="bank-item"><div class="bi-head">'
      + typePill(q.type) + catPill(q.category) + '<span class="q-no">#' + q.no + '</span>'
      + (isDone(q.qid) ? '<span class="pill ok">已掌握 / 不用写</span>' : (isAutoMastered(q.qid) ? '<span class="pill ok">已掌握</span>' : ''))
      + (isStar(q.qid) ? '<span class="pill amber">重点</span>' : '')
      + (isUnsure(q.qid) ? '<span class="pill amber">存疑</span>' : '')
      + (p && p.wrong > 0 && !isMastered(q.qid) ? '<span class="pill bad">错 ' + p.wrong + ' 次</span>' : '')
      + (usedNote ? '<span class="pill ok">有补充</span>' : '')
      + '</div>'
      + '<div class="stem">' + renderStem(q.stem) + '</div>'
      + (showAns ? opts : '')
      + detail
      + '<div class="bi-foot">'
      + (S.bankShowAll ? '' : '<button class="btn sm" data-act="toggle-expand" data-id="' + q.qid + '">' + (expanded ? '收起' : '答案 / 解析') + '</button>')
      + markButtonsHTML(q.qid)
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
  }

  function viewBank() {
    const bank = currentBank();
    if (!bank) return viewEmpty();
    const cats = Array.from(new Set(bank.questions.map(function (q) { return q.category; }).filter(function (c) { return c && c !== '未分类'; }))).sort(function (a, b) { return chapterNo(a) - chapterNo(b); });
    const f = S.bankFilter;
    let html = '<div class="main-inner"><div class="page-head"><div><h1>题库与标注</h1>'
      + '<p class="sub">' + esc(bank.name) + ' · 共 ' + bank.questions.length + ' 题' + (bank.skipped ? '（导入时跳过 ' + bank.skipped + ' 道无法解析的题）' : '') + ' · 在这里浏览题目、标记“已掌握 / 不用写”或重点、写速记与选项辨析</p></div></div>';
    html += '<div class="filter-bar">'
      + '<input class="input" id="bank-search" type="search" placeholder="搜索题干或选项…" value="' + esc(f.q) + '">'
      + (cats.length ? '<select class="select" id="bank-cat"><option value="">全部章节</option>' + cats.map(function (c) { return '<option value="' + esc(c) + '" ' + (f.cat === c ? 'selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select>' : '')
      + '<select class="select" id="bank-type"><option value="">全部题型</option>' + TYPE_ORDER.filter(function (t) { return bank.questions.some(function (q) { return q.type === t; }); }).map(function (t) { return '<option value="' + t + '" ' + (f.type === t ? 'selected' : '') + '>' + TYPE_LABEL[t] + '</option>'; }).join('') + '</select>'
      + '<select class="select" id="bank-mark"><option value="">全部状态</option><option value="wrong" ' + (f.mark === 'wrong' ? 'selected' : '') + '>错题（未掌握）</option><option value="unseen" ' + (f.mark === 'unseen' ? 'selected' : '') + '>未做</option><option value="mastered" ' + (f.mark === 'mastered' ? 'selected' : '') + '>已掌握 / 不用写</option><option value="star" ' + (f.mark === 'star' ? 'selected' : '') + '>重点</option><option value="unsure" ' + (f.mark === 'unsure' ? 'selected' : '') + '>存疑</option></select>'
      + '<button class="btn sm ' + (S.bankShowAll ? 'active-chip' : '') + '" data-act="bank-showall">背题模式：' + (S.bankShowAll ? '开' : '关') + '</button>'
      + '<button class="btn sm" data-act="ai-batch">AI 批量解析</button>'
      + '<span class="muted" id="bank-count" style="font-size:12.5px"></span>'
      + '</div><div id="bank-list"></div></div>';
    // 首次渲染后填充列表
    setTimeout(renderBankList, 0);
    return html;
  }

  // ---------------------------------------------------------------------------
  // 视图：记录与导出
  // ---------------------------------------------------------------------------
  function viewData() {
    const bank = currentBank();
    let html = '<div class="main-inner"><div class="page-head"><div><h1>记录与导出</h1><p class="sub">做题记录、标注笔记和导入的题库都保存在本机浏览器的 localStorage 中；换浏览器或清缓存前请先导出备份</p></div></div>';
    html += '<div class="card"><div class="data-block"><h4>题库导入</h4>'
      + '<p>支持学习通导出工具 <code>xxt</code> 生成的 <code>.qbank.json</code>（或 <code>.json</code>）文件，可多选导入。导入后题目会自动去重并生成内容指纹，重复导入同一题库不会丢失做题记录。</p>'
      + '<div class="row"><button class="btn primary" data-act="trigger-import">导入题库文件</button><span class="muted" style="font-size:12.5px">已加载：内置 ' + S.builtinBanks.length + ' 个题库，手动导入 ' + S.userBanks.length + ' 个</span></div>';
    if (S.userBanks.length) {
      html += '<div style="margin-top:10px">';
      S.userBanks.forEach(function (b, i) {
        html += '<div class="session-row"><div style="flex:1;min-width:0"><div class="s-title">' + esc(b.name) + '</div><div class="s-meta">' + (b.questions ? b.questions.length : 0) + ' 题 · ' + esc(b.source || '') + '</div></div><button class="btn sm danger" data-act="del-user-bank" data-idx="' + i + '">移除</button></div>';
      });
      html += '</div>';
    }
    html += '</div>';

    html += '<div class="data-block"><h4>备份与导出</h4><p>导出全部数据（做题记录 + 标注笔记 + 标记 + 导入的题库），或单独导出做题记录 CSV / 标注 JSON。</p>'
      + '<div class="row"><button class="btn" data-act="export-backup">导出全部备份 JSON</button><button class="btn" data-act="export-csv-all">导出做题记录 CSV</button><button class="btn" data-act="export-notes">导出标注与补充 JSON</button><button class="btn" data-act="trigger-import">导入备份 / 标注 / 题库</button></div></div>';

    html += '<div class="data-block"><h4>重置</h4><p>清空做题记录不会删除标注笔记和题库；操作不可撤销，建议先导出备份。</p>'
      + '<div class="row"><button class="btn danger" data-act="clear-progress">清空做题记录</button><button class="btn danger" data-act="clear-notes">清空我的标注与补充</button></div></div></div>';

    // 历史成绩
    html += '<div class="section card"><h3 class="card-title">历史成绩 <span class="hint">最多保留最近 60 次</span></h3>';
    if (!S.sessions.length) html += '<p class="hint-text" style="margin:0">还没有完成过练习。</p>';
    else {
      const cur = S.sessions.filter(function (s) { return bank && s.bankId === bank.id; });
      const others = S.sessions.filter(function (s) { return !bank || s.bankId !== bank.id; });
      const draw = function (title, list) {
        if (!list.length) return '';
        let out = '<div class="hint-text" style="margin:6px 0 2px;font-weight:600">' + esc(title) + '</div>';
        list.slice(0, 20).forEach(function (s) {
          out += '<div class="session-row"><div style="flex:1;min-width:0"><div class="s-title">' + esc(s.title) + '</div><div class="s-meta">' + fmtDateTime(s.finishedAt) + ' · ' + (s.isMock ? '得分 ' + fmtScore(s.earned) + '/100' : '正确率 ' + pct(s.accuracy) + ' · ' + s.correct + '/' + s.total + ' 全对') + ((s.partial || 0) ? ' · 半对 ' + s.partial : '') + ' · 用时 ' + fmtDuration(s.durationMs) + '</div></div>'
            + '<span class="score-chip ' + (s.accuracy >= 0.8 ? 'good' : (s.accuracy >= 0.6 ? 'mid' : 'poor')) + '">' + (s.isMock ? fmtScore(s.earned) + '分' : pct(s.accuracy)) + '</span>'
            + '<button class="btn sm" data-act="view-session" data-id="' + esc(s.id) + '">查看解析</button></div>';
        });
        return out;
      };
      html += draw(bank ? '当前课程：' + bank.name : '', cur) + draw('其他课程', others);
    }
    html += '</div>';

    html += '<div class="section card"><h3 class="card-title">关于</h3><p style="margin:0 0 6px;font-size:14px">题目来自于湖北工业大学马克思主义学院 2026 年秋季学生自测题库。</p>'
      + '<p class="hint-text" style="margin:0">研题 v' + APP_VERSION + ' —— 纯前端、无网络请求、无第三方依赖，双击 index.html 即可使用；仅供个人学习使用。</p></div>';
    html += '</div>';
    return html;
  }

  // ---------------------------------------------------------------------------
  // 视图：关于
  // ---------------------------------------------------------------------------
  function viewAbout() {
    return '<div class="main-inner">'
      + '<div class="page-head"><div><h1>关于</h1><p class="sub">研题 · 学习通题库刷题与复习</p></div></div>'
      + '<div class="card"><h3 class="card-title">题目来源</h3>'
      + '<p style="margin:0;font-size:15px;line-height:1.85">题目来自于湖北工业大学马克思主义学院 2026 年秋季学生自测题库。</p></div>'
      + '<div class="card" style="margin-top:14px"><h3 class="card-title">说明</h3>'
      + '<p class="hint-text" style="margin:0 0 6px">研题 v' + APP_VERSION + ' · 纯前端本地运行，无网络请求、无第三方依赖，双击 index.html 即可使用。</p>'
      + '<p class="hint-text" style="margin:0">做题记录、错题本、标注与笔记只保存在当前浏览器的 localStorage 中，不会上传到服务器；换设备或清缓存前请先到「记录与导出」导出备份。</p></div>'
      + '</div>';
  }

  // ---------------------------------------------------------------------------
  // 模态框
  // ---------------------------------------------------------------------------
  function modalOpen() { const r = $('#modal-root'); return !!(r && r.innerHTML.trim()); }
  function closeModal() { const r = $('#modal-root'); if (r) r.innerHTML = ''; }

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
      '请为下面每道题写“简明解析”和“速记口诀”（用于期末复习）。',
      '要求：',
      '1. 解析（note）：1～3 句话，讲清为什么选该答案 / 为什么判断对错，点出易错点；只依据题目和给出的答案，不要编造。',
      '2. 口诀（mnemonic）：可选，有合适记忆点时写一句 15 字以内的口诀；没有就填空字符串 ""。',
      '3. 每道题开头都有“题目ID：q…………”，返回的 qid 字段必须与它逐字一致，不能遗漏、不能改号，也不要照抄示例里的占位 qid。',
      '',
      '只输出一个 JSON 数组，不要用 markdown 代码块，不要任何额外解释。格式示例（q00000000 仅为占位）：',
      '[{"qid":"q00000000","note":"……","mnemonic":"……"}]',
      '',
      '题目列表（共 ' + questions.length + ' 题）：',
      ''
    ];
    questions.forEach(function (q) { lines.push(aiQuestionLines(q, bank)); lines.push(''); });
    return lines.join('\n');
  }

  function aiQuestionsByMode(mode, qid) {
    const bank = currentBank(); if (!bank) return [];
    if (mode === 'single') { const e = S.qmap.get(qid); return e ? [e.q] : []; }
    if (mode === 'all') return eligibleQuestions(bank);
    if (mode === 'wrong') return wrongList(bank, true);
    if (mode === 'wrongPending') return wrongList(bank, false);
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
    const promptPreview = list.length && list.length <= 30 ? buildAiPrompt(list, bank) : '';
    let html = '<div class="modal-mask" data-act="modal-mask"><div class="modal ai-modal" role="dialog" aria-modal="true">'
      + '<h3>AI 生成解析与口诀</h3>'
      + '<div class="modal-sub">点「复制题目 + 提示词」→ 发给任意 AI（DeepSeek、豆包、元宝等）→ 把 AI 回复整段粘贴到下面 → 点「识别并保存」。</div>';
    if (single) {
      html += '<div class="ai-target">当前题目：<b>' + esc(single.q.qid) + '</b> · ' + esc(TYPE_LABEL[single.q.type] || single.q.type) + ' · ' + esc(truncate(single.q.stem, 44)) + '</div>';
    } else {
      const wrongScope = aiModalMode === 'wrong' || aiModalMode === 'wrongPending';
      const scopeHtml = wrongScope
        ? '<label><input type="radio" name="ai-scope" value="wrong" ' + (aiModalMode === 'wrong' ? 'checked' : '') + '>错题本全部（' + wrongAll.length + ' 题）</label>'
          + '<label><input type="radio" name="ai-scope" value="wrongPending" ' + (aiModalMode === 'wrongPending' ? 'checked' : '') + '>仅待订正（' + wrongPending.length + ' 题）</label>'
        : '<label><input type="radio" name="ai-scope" value="filtered" ' + (aiModalMode === 'filtered' ? 'checked' : '') + '>当前筛选结果（' + filtered.length + ' 题）</label>'
          + '<label><input type="radio" name="ai-scope" value="all" ' + (aiModalMode === 'all' ? 'checked' : '') + '>整个题库（' + all.length + ' 题）</label>';
      html += '<div class="form-row"><label class="field-label">题目范围（提示词会包含以下全部题目）</label><div class="radio-pills">' + scopeHtml + '</div></div>';
    }
    html += '<div class="row" style="margin:2px 0 12px;align-items:center"><button class="btn primary" data-act="ai-copy">复制题目 + 提示词（' + list.length + ' 题）</button>'
      + '<span class="hint-text">题目很多时 AI 可能一次答不完，可先缩小范围分批发。</span></div>'
      + (promptPreview
        ? '<details class="ai-prompt-box"><summary>查看本次提示词（' + promptPreview.length + ' 字，可手动全选复制）</summary><textarea class="input ai-result" id="ai-prompt-text" rows="7" readonly>' + esc(promptPreview) + '</textarea></details>'
        : '')
      + '<div class="form-row"><label class="field-label" for="ai-result-input">粘贴 AI 返回结果（支持 JSON 数组、多条 JSON，或带 qid 的分块文本；单题模式即使没写 qid 也能保存）</label>'
      + '<textarea class="input ai-result" id="ai-result-input" rows="9" placeholder=\'例：[{"qid":"q00000000","note":"……","mnemonic":"……"}]\'></textarea></div>'
      + '<div class="m-actions"><span class="muted" id="ai-modal-count" style="font-size:12px;margin-right:auto">' + (list.length ? '本次提示词包含 ' + list.length + ' 题' : '没有可用的题目') + '</span>'
      + '<button class="btn" data-act="modal-close">关闭</button>'
      + '<button class="btn primary" data-act="ai-save">识别并保存</button></div>'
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
    if (Array.isArray(note)) note = note.join(' ');
    note = String(note === null || note === undefined ? '' : note).trim();
    mnemonic = String(mnemonic === null || mnemonic === undefined ? '' : mnemonic).trim();
    if (!note && !mnemonic) return;
    out.push({ qid: qid, note: note, mnemonic: mnemonic });
  }

  function extractNoteMnemonic(raw) {
    let t = String(raw || '').trim().replace(/^```[a-zA-Z]*\s*/g, '').replace(/```\s*$/g, '').trim();
    if (!t) return { note: '', mnemonic: '' };
    const obj = tryParseAiJson(t);
    if (obj && typeof obj === 'object' && !Array.isArray(obj) && !obj.qid && !obj.id) {
      const pick = function (keys) { for (let i = 0; i < keys.length; i++) { if (obj[keys[i]] !== undefined && obj[keys[i]] !== null) return obj[keys[i]]; } return ''; };
      return { note: String(pick(['note', 'explanation', 'analysis', '解析', '简明解析', '补充说明', '说明']) || '').trim(), mnemonic: String(pick(['mnemonic', '口诀', '速记', '速记口诀']) || '').trim() };
    }
    let mn = '';
    const mm = t.match(/(?:口诀|速记口诀|速记|mnemonic)\s*[:：]\s*([^\n]+)/i);
    if (mm) { mn = mm[1].trim(); t = t.replace(mm[0], ''); }
    let note = t;
    const nm = t.match(/(?:简明解析|解析|补充说明|说明|note)\s*[:：]\s*([\s\S]+)/i);
    if (nm) note = nm[1].trim();
    note = note.replace(/^[\s:：\-—"“]+|["”]+$/g, '').trim();
    mn = mn.replace(/^["“]+|["”]+$/g, '').trim();
    return { note: note, mnemonic: mn };
  }

  function parseAiAnnotations(text) {
    let t = String(text || '').trim();
    if (!t) return [];
    t = t.replace(/^```[a-zA-Z]*\s*/g, '').replace(/```\s*$/g, '').trim();
    const map = new Map();
    const add = function (it) { if (!it || !it.qid) return; const prev = map.get(it.qid) || {}; map.set(it.qid, { qid: it.qid, note: it.note || prev.note || '', mnemonic: it.mnemonic || prev.mnemonic || '' }); };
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
      if (ex.note || ex.mnemonic) { items = [{ qid: aiModalQid, note: ex.note, mnemonic: ex.mnemonic }]; usedFallback = true; }
    }
    if (!items.length) { toast('没识别到有效结果：请粘贴 AI 的回复（含解析内容；单题模式可省略 qid，批量模式每题需保留题目ID）'); return; }
    let saved = 0; const missed = []; const savedQids = [];
    items.forEach(function (it) {
      if (!S.qmap.has(it.qid)) { missed.push(it.qid); return; }
      const cur = S.localNotes[it.qid] || {};
      const next = Object.assign({}, cur);
      if (it.note) next.note = it.note;
      if (it.mnemonic) next.mnemonic = it.mnemonic;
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

  let randomPreset = null; // null = 旧入口（可选练习/考试）；'practice' | 'exam' = 练习/模拟模式入口

  function syncRandomModalState() {
    const kindEl = document.querySelector('input[name="rd-kind"]:checked');
    const seq = !!(kindEl && kindEl.value === 'seq');
    const mix = $('#rd-exam-mix');
    const unseen = $('#rd-unseen');
    if (mix) mix.disabled = seq;
    if (unseen) unseen.disabled = seq;
    const examMix = !!(mix && mix.checked && !seq);
    document.querySelectorAll('input[name="rd-count"]').forEach(function (inp) { inp.disabled = seq || examMix; });
    if (examMix) {
      const c = document.querySelector('input[name="rd-count"][value="100"]');
      if (c) c.checked = true;
    }
  }

  function openRandomModal(preset) {
    const bank = currentBank(); if (!bank) return;
    randomPreset = (preset === 'practice' || preset === 'exam') ? preset : null;
    const total = eligibleQuestions(bank).length;
    const title = randomPreset === 'practice' ? '练习模式' : (randomPreset === 'exam' ? '模拟模式' : '随机测验');
    const sub = randomPreset === 'practice'
      ? '练习模式：每题提交后立即判分并显示答案与解析；从“' + esc(bank.name) + '”的可用题（' + total + ' 题）中抽题'
      : (randomPreset === 'exam'
        ? '模拟模式：交卷后统一判分，未作答按错误计入；从“' + esc(bank.name) + '”的可用题（' + total + ' 题）中抽题'
        : '从“' + esc(bank.name) + '”的可用题（' + total + ' 题）中随机抽题');
    const defaultCount = randomPreset === 'exam' ? '100' : '20';
    const examMixDefault = randomPreset === 'exam';
    const modeRow = randomPreset
      ? '<div class="form-row"><label class="field-label">模式</label><div class="ai-target" style="margin:0">'
        + (randomPreset === 'exam'
          ? '模拟模式（考试）：交卷后统一判分，未作答按错误计入。'
          : '练习模式：每题提交后立即判分并显示答案与解析。')
        + '</div></div>'
      : '<div class="form-row"><label class="field-label">模式</label><div class="radio-pills">'
        + '<label><input type="radio" name="rd-mode" value="practice" checked>练习（每题提交后立即看答案）</label>'
        + '<label><input type="radio" name="rd-mode" value="exam">考试（交卷后统一看答案）</label>'
        + '</div></div>';
    const kindRow = randomPreset === 'practice'
      ? '<div class="form-row"><label class="field-label">抽题方式</label><div class="radio-pills">'
        + '<label><input type="radio" name="rd-kind" value="random" checked>随机抽题</label>'
        + '<label><input type="radio" name="rd-kind" value="seq">顺序练习（全部可用题' + (S.settings.skipDone ? '，按设置跳过已做题' : '') + '）</label>'
        + '</div></div>'
      : '';
    $('#modal-root').innerHTML = '<div class="modal-mask" data-act="modal-mask"><div class="modal" role="dialog" aria-modal="true">'
      + '<h3>' + title + '</h3><div class="modal-sub">' + sub + '</div>'
      + modeRow + kindRow
      + '<div class="form-row"><label class="field-label">抽多少题</label><div class="radio-pills">'
      + ['10', '20', '30', '50', '100', 'all'].map(function (v) {
        return '<label><input type="radio" name="rd-count" value="' + v + '" ' + (v === defaultCount ? 'checked' : '') + '>' + (v === 'all' ? '全部' : v + ' 题') + '</label>';
      }).join('')
      + '</div></div>'
      + '<div class="form-row"><div class="check-row">'
      + '<label><input type="checkbox" id="rd-unseen"> 只抽没做过的题</label>'
      + '<label><input type="checkbox" id="rd-exam-mix" ' + (examMixDefault ? 'checked' : '') + '> 考试题型（固定 100 题：单选 60 / 多选 20 / 判断 20；练习模式也可用）</label>'
      + '</div></div>'
      + '<div class="m-actions"><button class="btn" data-act="modal-close">取消</button><button class="btn primary" data-act="random-go">开始</button></div>'
      + '</div></div>';
    syncRandomModalState();
  }

  function startRandomFromModal() {
    const bank = currentBank(); if (!bank) return;
    const kindEl = document.querySelector('input[name="rd-kind"]:checked');
    if (kindEl && kindEl.value === 'seq') { closeModal(); startSequential(); return; }
    const examMix = !!($('#rd-exam-mix') && $('#rd-exam-mix').checked);
    let count = (document.querySelector('input[name="rd-count"]:checked') || {}).value || '20';
    const modeVal = randomPreset || (document.querySelector('input[name="rd-mode"]:checked') || {}).value || 'practice';
    const exam = modeVal === 'exam';
    if (examMix) count = '100';
    const onlyUnseen = !!($('#rd-unseen') && $('#rd-unseen').checked);
    let pool = eligibleQuestions(bank);
    if (onlyUnseen) pool = pool.filter(function (q) { const p = pget(q.qid); return !p || !p.attempts; });
    let picked = [];
    if (examMix) {
      const needs = { single: 60, multiple: 20, judgment: 20 };
      const got = { single: [], multiple: [], judgment: [] };
      Object.keys(needs).forEach(function (tp) {
        got[tp] = shuffle(pool.filter(function (q) { return q.type === tp; })).slice(0, needs[tp]);
      });
      const lack = [];
      Object.keys(needs).forEach(function (tp) { if (got[tp].length < needs[tp]) lack.push((TYPE_LABEL[tp] || tp) + ' ' + got[tp].length + '/' + needs[tp]); });
      if (lack.length) { toast('符合条件的题量不足，无法组成 100 题考试题型：' + lack.join('、')); return; }
      picked = got.single.concat(got.multiple, got.judgment);
    } else {
      pool = shuffle(pool.slice());
      const n = count === 'all' ? pool.length : Math.min(parseInt(count, 10) || 20, pool.length);
      const raw = pool.slice(0, n);
      picked = raw.map(function (q, i) { return { q: q, i: i }; }).sort(function (a, b) {
        const ta = TYPE_ORDER.indexOf(a.q.type), tb = TYPE_ORDER.indexOf(b.q.type);
        return (ta < 0 ? 99 : ta) - (tb < 0 ? 99 : tb) || a.i - b.i;
      }).map(function (o) { return o.q; });
    }
    if (!picked.length) { toast('没有符合条件的题目'); return; }
    const isMock = count === '100' || examMix;
    const base = examMix ? (exam ? '模拟考试' : '考试题型练习')
      : (exam ? '模拟考试' : (isMock ? '百题测验' : '随机练习'));
    closeModal();
    startQuiz({
      mode: exam ? 'exam' : 'practice',
      title: base + '（' + picked.length + ' 题）',
      qids: picked.map(function (q) { return q.qid; }),
      exam: exam,
      isMock: isMock
    });
  }

  function openNoteEditor(qid) {
    const entry = S.qmap.get(qid); if (!entry) return;
    const q = entry.q;
    const note = getNote(qid);
    const m = getMark(qid);
    const optRows = q.options.length ? '<div class="form-row"><label class="field-label">选项辨析（为什么对 / 为什么错 / 易混点）</label>'
      + q.options.map(function (o, i) {
        const L = letterOf(i);
        return '<div class="opt-note-row"><span class="opt-key">' + L + '</span><span class="opt-text">' + esc(o) + '</span>'
          + '<textarea class="input" data-opt-note="' + L + '" rows="1" placeholder="写一句：为什么对/错…">' + esc(note.options[L] || '') + '</textarea></div>';
      }).join('') + '</div>' : '';
    $('#modal-root').innerHTML = '<div class="modal-mask" data-act="modal-mask"><div class="modal" role="dialog" aria-modal="true">'
      + '<h3>补充知识与标注</h3>'
      + '<div class="modal-sub">' + TYPE_LABEL[q.type] + (q.category ? ' · ' + esc(q.category) : '') + ' — ' + esc(truncate(q.stem, 70)) + '</div>'
      + '<div class="form-row"><label class="field-label" for="note-mnemonic">速记技巧 / 口诀</label><textarea class="input" id="note-mnemonic" rows="2" placeholder="例：关键词串联、对比记忆、一句话口诀…">' + esc(note.mnemonic) + '</textarea></div>'
      + '<div class="form-row"><label class="field-label" for="note-text">补充说明</label><textarea class="input" id="note-text" rows="2" placeholder="知识点补充、易错提醒…">' + esc(note.note) + '</textarea></div>'
      + optRows
      + '<div class="form-row"><label class="field-label">题目标记</label><div class="check-row">'
      + '<label><input type="checkbox" id="mark-done" ' + (m.done ? 'checked' : '') + '> 已掌握 / 不用写（不再进入练习与未做统计）</label>'
      + '<label><input type="checkbox" id="mark-star" ' + (m.star ? 'checked' : '') + '> 重点</label>'
      + '<label><input type="checkbox" id="mark-unsure" ' + (m.unsure ? 'checked' : '') + '> 存疑</label>'
      + '</div></div>'
      + '<div class="m-actions"><button class="btn ghost-btn" data-act="note-clear" data-id="' + qid + '">清空我的标注</button><span class="spacer"></span>'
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

  function clearNoteEditor(qid) {
    if (!confirm('清空自己给这道题写的速记和补充说明？（题库自带解析不受影响；内置补充会恢复显示）')) return;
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
      out.push({ name: baseName, questions: data.questions });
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
    let summary = { banks: 0, restored: false, notes: 0, failed: 0 };
    files.forEach(function (file) {
      chain = chain.then(function () {
        return file.text().then(function (text) {
          let data;
          try { data = JSON.parse(text); } catch (e) { toast(file.name + ' 不是有效的 JSON 文件'); summary.failed++; return; }
          if (data && data.app === 'mtq-backup') {
            if (!confirm('导入备份将覆盖当前的做题记录、标注与手动导入的题库，确定继续吗？')) return;
            restoreBackup(data); summary.restored = true; return;
          }
          if (data && data.app === 'mtq-annotations') {
            let n = 0;
            Object.keys(data.notes || {}).forEach(function (k) { S.localNotes[k] = data.notes[k]; n++; });
            Object.keys(data.marks || {}).forEach(function (k) { S.marks[k] = data.marks[k]; });
            saveLS(LS.notes, S.localNotes); saveLS(LS.marks, S.marks);
            summary.notes += n; return;
          }
          const banks = extractBanksFromJson(data, file.name);
          if (banks.length) {
            banks.forEach(function (b) { addUserBank(b.name, b.questions, '导入：' + file.name); summary.banks++; });
          } else {
            toast(file.name + ' 无法识别为题库 / 备份 / 标注文件'); summary.failed++;
          }
        });
      });
    });
    chain.then(function () {
      if (summary.restored) { rebuildBanks(); S.bankId = currentBank() ? S.bankId : null; }
      else if (summary.banks) rebuildBanks();
      const bank = currentBank();
      if (bank && S.banks.some(function (b) { return b.id === S.bankId; })) { S.settings.currentBank = S.bankId; saveLS(LS.settings, S.settings); }
      const parts = [];
      if (summary.banks) parts.push('导入 ' + summary.banks + ' 个题库');
      if (summary.restored) parts.push('已从备份恢复');
      if (summary.notes) parts.push('合并 ' + summary.notes + ' 条标注');
      if (summary.failed) parts.push(summary.failed + ' 个文件未识别');
      if (parts.length) toast(parts.join('，'));
      S.bankLimit = 60;
      render();
    }).catch(function (err) { toast('导入出错：' + (err && err.message ? err.message : err)); });
  }

  function restoreBackup(data) {
    const d = data.data || {};
    if (Array.isArray(d.userBanks)) { S.userBanks = d.userBanks; saveLS(LS.banks, S.userBanks); }
    if (d.progress && typeof d.progress === 'object') { S.progress = d.progress; saveLS(LS.progress, S.progress); }
    if (d.marks && typeof d.marks === 'object') { S.marks = d.marks; migrateMarks(); saveLS(LS.marks, S.marks); }
    if (d.localNotes && typeof d.localNotes === 'object') { S.localNotes = d.localNotes; saveLS(LS.notes, S.localNotes); }
    if (Array.isArray(d.sessions)) { S.sessions = d.sessions; saveLS(LS.sessions, S.sessions); }
    rebuildBanks();
  }

  function exportBackup() {
    const payload = {
      app: 'mtq-backup', version: APP_VERSION, exportedAt: new Date().toISOString(),
      data: { userBanks: S.userBanks, progress: S.progress, marks: S.marks, localNotes: S.localNotes, sessions: S.sessions, settings: S.settings }
    };
    download('研题备份-' + dateStamp() + '.json', JSON.stringify(payload, null, 2));
  }
  function exportNotes() {
    const payload = { app: 'mtq-annotations', version: APP_VERSION, exportedAt: new Date().toISOString(), notes: S.localNotes, marks: S.marks };
    download('研题标注-' + dateStamp() + '.json', JSON.stringify(payload, null, 2));
  }

  function csvCell(v) {
    const s = String(v === null || v === undefined ? '' : v);
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function toCSV(rows) { return '\uFEFF' + rows.map(function (r) { return r.map(csvCell).join(','); }).join('\r\n'); }

  function exportSessionJSON() {
    const r = S.result; if (!r) return;
    const out = {
      title: r.title, bankName: r.bankName, mode: r.mode, finishedAt: new Date(r.finishedAt).toISOString(),
      durationMs: r.durationMs, total: r.total, answered: r.answered, correct: r.correct, partial: r.partial || 0, wrong: r.wrong, accuracy: r.accuracy, score: r.isMock ? r.earned : undefined,
      items: r.detail.map(function (d, i) {
        const q = (S.qmap.get(d.qid) || {}).q;
        return {
          no: i + 1, qid: d.qid, type: q ? q.type : '', category: q ? q.category : '',
          question: q ? q.stem : '', options: q ? q.options : [],
          yourAnswer: q ? chosenText(q, d.chosen) : String(d.chosen), correctAnswer: q ? formatAnswerText(q, q.answer) : '',
          result: d.correct === true ? 'correct' : (d.correct === false ? (d.partial ? 'partial' : (d.answered ? 'wrong' : 'blank_wrong')) : 'blank'),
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
      if (m.done) status = '已掌握/不用写';
      else if (!p.attempts) status = '未做';
      else if (isMastered(q.qid)) status = '已掌握';
      else if (p.last === 'wrong') status = '待订正';
      else status = '待巩固';
      const tags = p.errorTags ? Object.keys(p.errorTags).filter(function (k) { return p.errorTags[k] > 0; }).map(function (k) { return k + '×' + p.errorTags[k]; }).join('；') : '';
      const marks = [m.done ? '已掌握/不用写' : '', m.star ? '重点' : '', m.unsure ? '存疑' : ''].filter(Boolean).join('；');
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
    const viewChanged = S.view !== S.lastView;
    renderSidebar();
    const main = $('#main');
    if (!main) return;
    const fn = VIEWS[S.view] || viewHome;
    main.innerHTML = fn();
    if (S.freshView) { window.scrollTo(0, 0); S.freshView = false; }
    if (viewChanged) {
      S.lastView = S.view;
      const wrap = main.querySelector('.main-inner'); if (wrap) wrap.classList.add('view-in');
      const card = main.querySelector('#qcard'); if (card) card.classList.add('card-in');
    }
  }

  function navigate(view) {
    if (view !== 'quiz' && S.quiz && S.view === 'quiz' && !confirm('离开后本次未完成的答题进度会保留在“继续答题”里，确定离开吗？')) return;
    S.view = view; S.freshView = true;
    render();
  }

  // ---------------------------------------------------------------------------
  // 事件
  // ---------------------------------------------------------------------------
  const ACTIONS = {
    'nav': function (el) {
      const v = el.dataset.view;
      if (v === 'quiz' && !S.quiz) { navigate('start'); return; }
      navigate(v);
    },
    'set-theme': function (el) {
      const v = el.dataset.theme;
      if (['light', 'dark', 'system'].indexOf(v) < 0) return;
      S.settings.theme = v;
      S.settings.themeExplicit = v !== 'system';
      saveLS(LS.settings, S.settings); applyTheme(); render();
    },
    'toggle-fx': function () {
      S.settings.fx = S.settings.fx === false;
      saveLS(LS.settings, S.settings); applyFx(); sfx('tick'); render();
    },
    'toggle-sound': function () {
      S.settings.sound = S.settings.sound === false;
      saveLS(LS.settings, S.settings); render(); sfx('right');
    },
    'toggle-bgm': function () {
      S.settings.bgm = !S.settings.bgm;
      saveLS(LS.settings, S.settings); applyBgm(); render();
    },
    'toggle-shuffle': function () {
      S.settings.shuffleOptions = !S.settings.shuffleOptions;
      saveLS(LS.settings, S.settings); render();
      toast(S.settings.shuffleOptions ? '选项乱序已开启（新开始的练习生效）' : '选项乱序已关闭（新开始的练习生效）');
    },
    'toggle-skipdone': function () {
      S.settings.skipDone = !S.settings.skipDone;
      saveLS(LS.settings, S.settings); render();
      toast(S.settings.skipDone ? '顺序练习将跳过做过的题' : '顺序练习不再跳过做过的题');
    },
    'toggle-sidebar': function () {
      S.settings.sidebarHidden = !S.settings.sidebarHidden;
      saveLS(LS.settings, S.settings); applySidebar();
    },
    'act': function (el) { runAction(el.dataset.action, el.dataset.arg || ''); },
    'open-random': function () { openRandomModal(); },
    'start-mode': function (el) { openRandomModal(el.dataset.mode === 'exam' ? 'exam' : 'practice'); },
    'random-go': function () { startRandomFromModal(); },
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
    'modal-close': function () { closeModal(); },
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
    'exit-quiz': function () { exitQuiz(); },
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
    'bank-more': function () { S.bankLimit += 60; renderBankList(); },
    'bank-showall': function () { S.bankShowAll = !S.bankShowAll; render(); },
    'result-redo-wrong': function () {
      const r = S.result; if (!r) return;
      const qids = r.detail.filter(function (d) { return d.correct === false; }).map(function (d) { return d.qid; });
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
    'redo-all-wrong': function () {
      const bank = currentBank(); if (!bank) return;
      const list = wrongList(bank, true).map(function (q) { return q.qid; });
      if (!list.length) { toast('错题本为空'); return; }
      startQuiz({ mode: 'practice', title: '重做全部错题（' + list.length + ' 题）', qids: list });
    },
    'trigger-import': function () { const fi = $('#file-import'); if (fi) { fi.value = ''; fi.click(); } },
    'export-backup': function () { exportBackup(); },
    'export-notes': function () { exportNotes(); },
    'export-session-json': function () { exportSessionJSON(); },
    'export-session-csv': function () { exportSessionCSV(); },
    'export-csv-all': function () { exportAllCSV(); },
    'clear-progress': function () {
      if (!confirm('确定清空全部做题记录吗？（错题本、正确率、成绩历史都会清空，标注和笔记保留；不可撤销）')) return;
      if (!confirm('再确认一次：真的要清空做题记录吗？')) return;
      S.progress = {}; S.sessions = []; S.result = null;
      saveLS(LS.progress, S.progress); saveLS(LS.sessions, S.sessions);
      toast('做题记录已清空'); render();
    },
    'clear-notes': function () {
      if (!confirm('确定清空你写的所有速记、补充说明和题目标记吗？（做题记录保留；内置补充会恢复显示）')) return;
      S.localNotes = {}; S.marks = {};
      saveLS(LS.notes, S.localNotes); saveLS(LS.marks, S.marks);
      toast('标注与补充已清空'); render();
    },
    'del-user-bank': function (el) {
      const idx = parseInt(el.dataset.idx, 10);
      const b = S.userBanks[idx]; if (!b) return;
      if (!confirm('确定移除导入的题库“' + b.name + '”吗？（做题记录和标注会保留在本地，重新导入同名题库可以恢复关联）')) return;
      S.userBanks.splice(idx, 1);
      saveLS(LS.banks, S.userBanks);
      rebuildBanks();
      render();
    }
  };

  document.addEventListener('click', function (e) {
    // 只有直接点中遮罩本身才关闭弹窗；点弹窗内部（含 input / label）不触发
    if (e.target && e.target.classList && e.target.classList.contains('modal-mask')) { closeModal(); return; }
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
    const startX = e.clientX;
    const startW = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--sidebar-w'), 10) || 230;
    rz.classList.add('dragging');
    const move = function (ev) {
      const w = Math.max(180, Math.min(460, Math.round(startW + ev.clientX - startX)));
      S.settings.sidebarW = w;
      document.documentElement.style.setProperty('--sidebar-w', w + 'px');
    };
    const up = function () {
      rz.classList.remove('dragging');
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      saveLS(LS.settings, S.settings);
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
  });

  document.addEventListener('input', function (e) {
    const t = e.target;
    if (!t) return;
    if (t.id === 'bank-search') {
      S.bankFilter.q = t.value; S.bankLimit = 60; renderBankList();
    }
    if (t.id === 'vol-sfx' || t.id === 'vol-bgm') {
      const v = Math.max(0, Math.min(100, parseInt(t.value, 10) || 0));
      t.style.setProperty('--pct', v + '%');
      if (t.id === 'vol-sfx') S.settings.sfxVol = v / 100;
      else { S.settings.bgmVol = v / 100; applyBgm(); }
      saveLS(LS.settings, S.settings);
      return;
    }
    if (t.id === 'fill-input') {
      const it = curItem(); if (it && !it.submitted) it.chosen = t.value;
    }
  });

  document.addEventListener('change', function (e) {
    const t = e.target; if (!t) return;
    if (t.id === 'rd-exam-mix' || t.name === 'rd-kind') { syncRandomModalState(); return; }
    if (t.name === 'ai-scope') { aiModalMode = t.value; aiModalQid = null; renderAiModal(); return; }
    if (t.id === 'bank-select') {
      const val = t.value;
      if (S.quiz && !confirm('切换课程会放弃当前未完成的练习，确定切换吗？')) { t.value = S.bankId || ''; return; }
      S.quiz = null; saveQuiz();
      S.bankId = val; S.settings.currentBank = val; saveLS(LS.settings, S.settings);
      S.bankFilter = { q: '', cat: '', type: '', mark: '' }; S.bankLimit = 60; S.expanded = new Set(); S.showSheet = false;
      if (S.view === 'quiz' || S.view === 'result') S.view = 'home';
      render();
      return;
    }
    if (t.id === 'bank-cat') { S.bankFilter.cat = t.value; S.bankLimit = 60; renderBankList(); return; }
    if (t.id === 'bank-type') { S.bankFilter.type = t.value; S.bankLimit = 60; renderBankList(); return; }
    if (t.id === 'bank-mark') { S.bankFilter.mark = t.value; S.bankLimit = 60; renderBankList(); return; }
    if (t.id === 'file-import') { handleImportFiles(t.files); t.value = ''; return; }
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { if (modalOpen()) closeModal(); return; }
    if (modalOpen()) return;
    if (S.view !== 'quiz') return;
    handleQuizKey(e);
  });

  function handleQuizKey(e) {
    const quiz = S.quiz; if (!quiz || quiz.manualPaused) return;
    const it = curItem(), q = curQ(); if (!it || !q) return;
    const tag = (e.target && e.target.tagName || '').toLowerCase();
    if (tag === 'textarea') return;
    if (tag === 'input') {
      if (e.key === 'Enter' && !quiz.exam && e.target.id === 'fill-input') { e.preventDefault(); if (!it.submitted) submitCurrent(); }
      return;
    }
    if (e.key === 'Enter') {
      if (tag === 'button' || tag === 'select') return; // 让按钮自身响应
      e.preventDefault();
      if (quiz.exam) return;
      if (!it.submitted) submitCurrent(); else nextQuestion();
      return;
    }
    if (e.key === 'ArrowLeft') { e.preventDefault(); prevQuestion(); return; }
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      if (quiz.exam) { if (quiz.index < quiz.items.length - 1) nextQuestionExam(); else toast('已是最后一题'); }
      else nextQuestion();
      return;
    }
    if (q.type === 'single' || q.type === 'multiple') {
      const k = String(e.key || '').toUpperCase();
      let idx = -1;
      if (k.length === 1 && k >= 'A' && k <= 'H') idx = LETTERS.indexOf(k);        // 字母键 A–H
      else if (k.length === 1 && k >= '1' && k <= '8') idx = k.charCodeAt(0) - 49; // 数字键 1–8 → A–H
      if (idx >= 0 && idx < q.options.length) { e.preventDefault(); pickOption(letterOf(idx)); }
    } else if (q.type === 'judgment') {
      const k = String(e.key || '').toLowerCase();
      if (k === '1' || k === 't') { e.preventDefault(); pickJudgment(true); }
      else if (k === '2' || k === 'f') { e.preventDefault(); pickJudgment(false); }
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
    document.documentElement.setAttribute('data-sidebar', S.settings.sidebarHidden ? 'hidden' : 'shown');
  }
  function applyFx() {
    document.documentElement.setAttribute('data-fx', S.settings.fx === false ? 'off' : 'on');
  }

  // 背景音乐：assets/bgm.mp3 循环播放，音量 45%，受侧边栏「BGM」开关控制。
  // 浏览器有自动播放限制：刷新后若无法自动播放，等用户第一次点击/按键再尝试。
  let bgmGestureArmed = false;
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
  function applyBgm() {
    const a = document.getElementById('bgm-audio'); if (!a) return;
    a.volume = Math.max(0, Math.min(1, typeof S.settings.bgmVol === 'number' ? S.settings.bgmVol : 0.6));
    if (S.settings.bgm) {
      try {
        const p = a.play();
        if (p && typeof p.catch === 'function') p.catch(armBgmGesture);
      } catch (e) { armBgmGesture(); }
    } else {
      try { a.pause(); } catch (e) { /* 忽略 */ }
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
    S.settings = Object.assign({ theme: 'system', currentBank: null, fx: !reduceMotion, sound: true, bgm: false, sfxVol: 1, bgmVol: 0.6, sidebarW: 230, sidebarHidden: false, shuffleOptions: false, skipDone: false }, loadLS(LS.settings, {}));
    if (S.settings.themeExplicit !== true && S.settings.theme !== 'system') S.settings.theme = 'system';
    S.progress = loadLS(LS.progress, {});
    S.marks = loadLS(LS.marks, {});
    S.localNotes = loadLS(LS.notes, {});
    S.sessions = loadLS(LS.sessions, []);
    S.userBanks = loadLS(LS.banks, []);
    S.builtinBanks = Array.isArray(BUILTIN_BANKS) ? BUILTIN_BANKS : [];
    if (!Array.isArray(S.sessions)) S.sessions = [];
    if (!S.progress || typeof S.progress !== 'object') S.progress = {};
    if (!S.marks || typeof S.marks !== 'object') S.marks = {};
    if (!S.localNotes || typeof S.localNotes !== 'object') S.localNotes = {};
    if (!Array.isArray(S.userBanks)) S.userBanks = [];
    migrateMarks();
    if (['skip', 'done'].indexOf(S.bankFilter.mark) >= 0) S.bankFilter.mark = 'mastered';
    if (S.bankFilter.mark && ['wrong', 'unseen', 'mastered', 'star', 'unsure'].indexOf(S.bankFilter.mark) < 0) S.bankFilter.mark = '';
    rebuildBanks();
    const savedQuiz = loadLS(LS.quiz, null);
    if (savedQuiz && Array.isArray(savedQuiz.items) && savedQuiz.items.length) {
      S.quiz = savedQuiz;
      if (typeof savedQuiz.activeMs !== 'number') {
        savedQuiz.activeMs = savedQuiz.items.reduce(function (sum, it) { return sum + (Number(it && it.elapsedMs) || 0); }, 0);
      }
      savedQuiz.manualPaused = !!savedQuiz.manualPaused;
      savedQuiz.activeSince = (savedQuiz.manualPaused || document.hidden) ? null : Date.now();
    }
    applyTheme();
    applyFx();
    applySidebar();
    render();
    applyBgm();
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
        if (el) el.textContent = fmtDuration(quizElapsedMs(S.quiz));
      }
    }, 1000);
    // 失焦 / 切到后台自动暂停答题计时，回来时继续
    window.addEventListener('blur', pauseQuizTimer);
    window.addEventListener('focus', function () { if (!document.hidden) resumeQuizTimer(); });
    window.addEventListener('pagehide', pauseQuizTimer);
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) pauseQuizTimer(); else resumeQuizTimer();
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  // 暴露少量接口便于调试
  window.__MTQ__ = { version: APP_VERSION, state: S };
})();
