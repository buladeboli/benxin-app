/* =========================================================================
 * mod-cross.js — 亚盘三市场交叉（本心盘方向 × 欧赔→亚盘 EV 方向）
 *
 * 规则 V1（先冻结，不调参）：
 *   本心盘方向 == 欧赔→亚盘 EV 更高的一侧  → 候选
 *   不同向 / 本心盘无方向 / EV 无效          → 跳过
 *
 * 重要口径：
 *   - 本心盘方向来自当前记录的「盘口 + 水位 + 场面」；
 *   - 欧赔 EV 方向 = 4 家欧赔去水 → 泊松比分分布 → 用 3 家亚盘
 *     (book 5/31/92) 的盘口和赔率算主/客两边 EV，取 EV 更高的一侧；
 *   - T* = 你点「抓取快照」的时间。页面要求北京时间 20:30–21:30
 *     且必须早于开球，才算有效 T*；开球后抓到的只当收盘研究。
 *   - 台账独立存 localStorage，不会改你的记录库；赛果从记录库
 *     的「最终比分」读取并结算。
 * ========================================================================= */
(function () {
  'use strict';
  const C = window.Core, U = window.UI;
  const LS = 'benxin.ahx.ledger.v1';
  const RULE = 'AH-V1-同向';
  const KN = 14;
  const LOGF = [0];
  for (let i = 1; i <= KN; i++) LOGF[i] = LOGF[i - 1] + Math.log(i);

  /* ---------------- 纯数学：泊松 / 亚盘 EV / 结算 ---------------- */
  function pmf(lam) {
    lam = Math.max(Number(lam) || 1e-6, 1e-6);
    const p = new Array(KN + 1);
    let sum = 0;
    for (let k = 0; k <= KN; k++) {
      p[k] = Math.exp(k * Math.log(lam) - lam - LOGF[k]);
      sum += p[k];
    }
    for (let k = 0; k <= KN; k++) p[k] /= sum;
    return p;
  }
  function hda(lh, la) {
    const ph = pmf(lh), pa = pmf(la);
    let H = 0, D = 0, A = 0;
    const md = {};
    for (let h = 0; h <= KN; h++) {
      for (let a = 0; a <= KN; a++) {
        const p = ph[h] * pa[a];
        if (h > a) H += p; else if (h === a) D += p; else A += p;
        md[h - a] = (md[h - a] || 0) + p;
      }
    }
    return { H: H, D: D, A: A, md: md };
  }
  function solve(ph, pd) {
    const starts = [[1.3, 1.1], [2.0, 1.0], [1.0, 2.0], [0.8, 0.8], [1.6, 0.8]];
    for (let s = 0; s < starts.length; s++) {
      let lh = starts[s][0], la = starts[s][1];
      for (let it = 0; it < 60; it++) {
        const p = hda(lh, la), f1 = p.H - ph, f2 = p.D - pd;
        if (Math.abs(f1) + Math.abs(f2) < 1e-9) return [lh, la];
        const e = 1e-4;
        const p1 = hda(lh + e, la), p2 = hda(lh, la + e);
        const j00 = (p1.H - p.H) / e, j01 = (p2.H - p.H) / e;
        const j10 = (p1.D - p.D) / e, j11 = (p2.D - p.D) / e;
        const det = j00 * j11 - j01 * j10;
        if (!isFinite(det) || Math.abs(det) < 1e-12) break;
        const d0 = (j11 * (-f1) - j01 * (-f2)) / det;
        const d1 = (-j10 * (-f1) + j00 * (-f2)) / det;
        const mx = Math.max(Math.abs(d0), Math.abs(d1), 1e-9);
        const sc = Math.min(1, 0.5 / mx);
        lh = Math.max(0.08, lh + d0 * sc);
        la = Math.max(0.08, la + d1 * sc);
      }
    }
    return null;
  }
  function devig(h, d, a) {
    h = Number(h); d = Number(d); a = Number(a);
    if (!(h > 1 && d > 1 && a > 1)) return null;
    const v = [1 / h, 1 / d, 1 / a];
    const sum = v[0] + v[1] + v[2];
    if (!isFinite(sum) || sum <= 0) return null;
    return { H: v[0] / sum, D: v[1] / sum, A: v[2] / sum };
  }
  function onePay(m, line, odds) {
    const x = m + line;
    if (x > 1e-9) return odds - 1;
    if (x < -1e-9) return -1;
    return 0;
  }
  function pay(m, line, odds) {
    if (Math.abs(line * 2 - Math.round(line * 2)) < 1e-9) return onePay(m, line, odds);
    return 0.5 * (onePay(m, line - 0.25, odds) + onePay(m, line + 0.25, odds));
  }
  function ahEv(ph, pd, line, oh, oa) {
    const lam = solve(ph, pd);
    if (!lam) return null;
    const p = hda(lam[0], lam[1]);
    let evH = 0, evA = 0;
    for (const k in p.md) {
      const m = Number(k), pr = p.md[k];
      evH += pr * pay(m, line, oh);
      evA += pr * pay(-m, -line, oa);
    }
    return {
      lam: lam, H: p.H, D: p.D, A: p.A,
      evH: evH, evA: evA, dir: evH >= evA ? 'H' : 'A'
    };
  }
  function settleAH(side, line, odds, hs, as) {
    const margin = Number(hs) - Number(as);
    const profit = side === 'H' ? pay(margin, line, odds) : pay(-margin, -line, odds);
    let label = '走水';
    const winFull = odds - 1, winHalf = (odds - 1) / 2;
    if (Math.abs(profit - winFull) < 1e-6) label = '赢盘';
    else if (Math.abs(profit - winHalf) < 1e-6) label = '赢半';
    else if (Math.abs(profit) < 1e-6) label = '走水';
    else if (Math.abs(profit + 0.5) < 1e-6) label = '输半';
    else if (Math.abs(profit + 1) < 1e-6) label = '输盘';
    return { profit: profit, label: label };
  }

  /* ---------------- 本地台账 ---------------- */
  function loadLedger() {
    try {
      const a = JSON.parse(localStorage.getItem(LS) || '[]');
      return Array.isArray(a) ? a : [];
    } catch (e) { return []; }
  }
  function saveLedger() {
    try { localStorage.setItem(LS, JSON.stringify(S.ledger || [])); } catch (e) { }
  }
  const S = {
    seq: '', mid: '', busy: false, msg: '', msgKind: '', last: null,
    ledger: loadLedger()
  };

  function recBySeq(seq) {
    return C.store.rows.filter(function (r) { return String(r.seq) === String(seq); })[0] || null;
  }
  function ensureSeq() {
    const rows = C.store.rows || [];
    if (!rows.length) { S.seq = ''; return; }
    if (!S.seq || !recBySeq(S.seq)) {
      const pick = rows.slice().reverse().filter(function (r) { return !r.inp.scoreText; })[0] || rows[rows.length - 1];
      S.seq = String(pick.seq);
      S.mid = String(pick.inp.vzMid || '');
    }
    if (!S.mid) {
      const rec = recBySeq(S.seq);
      if (rec && rec.inp.vzMid) S.mid = String(rec.inp.vzMid);
    }
  }
  function pad2(n) { return String(n).padStart(2, '0'); }
  function fmtBJ(tsMs) {
    if (!tsMs && tsMs !== 0) return '—';
    const d = new Date(Number(tsMs) + 8 * 3600 * 1000);
    return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate()) +
      ' ' + pad2(d.getUTCHours()) + ':' + pad2(d.getUTCMinutes());
  }
  function fmtSec(sec) { return sec ? fmtBJ(Number(sec) * 1000) : '—'; }
  function bjMins(tsMs) {
    const d = new Date(Number(tsMs) + 8 * 3600 * 1000);
    return d.getUTCHours() * 60 + d.getUTCMinutes();
  }
  function toNet(v) {
    const n = Number(v);
    if (!isFinite(n) || n <= 0) return NaN;
    return n > 1.2 ? Math.round((n - 1) * 100) / 100 : n;
  }
  function teamSide(t) { return t === '主队' ? 'H' : (t === '客队' ? 'A' : null); }
  function sideName(s) { return s === 'H' ? '主队' : (s === 'A' ? '客队' : '—'); }
  function dirName(d) { return d === 'up' ? '上盘' : (d === 'down' ? '下盘' : '不选'); }
  function fmtEv(v) { return (v >= 0 ? '+' : '') + (v * 100).toFixed(1) + '%'; }

  function parseScore(s) {
    const m = String(s || '').replace('：', ':').match(/(-?\d+)\s*:\s*(-?\d+)/);
    return m ? [parseInt(m[1], 10), parseInt(m[2], 10)] : null;
  }

  function entrySettle(e) {
    const rec = recBySeq(e.seq);
    if (!rec) return null;
    const sc = parseScore(rec.inp.scoreText);
    if (!sc) return null;
    const out = { hs: sc[0], as: sc[1] };
    if (e.modelSide && e.modelLine !== null && e.modelLine !== undefined) {
      const odds = e.modelSide === 'H' ? e.modelOh : e.modelOa;
      if (odds > 1) out.model = settleAH(e.modelSide, e.modelLine, odds, sc[0], sc[1]);
    }
    if (e.evDir && e.evLine !== null && e.evLine !== undefined) {
      const odds = e.evDir === 'H' ? e.evOh : e.evOa;
      if (odds > 1) out.ev = settleAH(e.evDir, e.evLine, odds, sc[0], sc[1]);
    }
    return out;
  }

  function statLine(entries, pickFn) {
    let n = 0, hit = 0, sum = 0;
    (entries || []).forEach(function (e) {
      const st = entrySettle(e);
      if (!st) return;
      const p = pickFn(st);
      if (!p) return;
      n++;
      if (p.profit > 0) hit++;
      sum += p.profit;
    });
    return { n: n, hit: hit, rate: n ? hit / n : null, roi: n ? sum / n : null };
  }

  function csvEsc(v) {
    const s = String(v === null || v === undefined ? '' : v);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  /* ---------------- 抓取 + 计算 ---------------- */
  function doFetch() {
    if (S.busy) return;
    if (!window.VZ || !window.VZ.oddsSnapshot) {
      S.msg = 'VZ 模块没加载，抓不到赔率'; S.msgKind = 'bad'; window.App.refresh(); return;
    }
    const rec = recBySeq(S.seq);
    if (!rec) { S.msg = '先在记录库里选一场'; S.msgKind = 'bad'; window.App.refresh(); return; }
    const rawId = String(S.mid || rec.inp.vzMid || '').trim();
    const id = window.VZ.parseId(rawId);
    if (!id) { S.msg = '没认出 V站比赛 ID（8 位数字）'; S.msgKind = 'bad'; window.App.refresh(); return; }
    const prevStar = S.ledger.filter(function (e) {
      return String(e.mid) === String(id) && e.tStar;
    }).sort(function (a, b) { return b.ts - a.ts; })[0];
    if (prevStar) {
      S.last = prevStar;
      S.msg = '这场已有有效 T* 快照（' + fmtBJ(prevStar.ts) + '），不重复抓取；要重抓先在台账里「清空」再记。';
      S.msgKind = 'warn'; window.App.refresh(); return;
    }
    S.mid = id;
    S.busy = true; S.msg = '正在抓取 8 项赔率（串行、每项约 0.9 秒，请别关页面）…'; S.msgKind = '';
    window.App.refresh();

    window.VZ.oddsSnapshot(id).then(function (snap) {
      const P = C.store.P, LIB = C.store.LIB;
      const ah6 = snap.ah6 && snap.ah6.ok ? snap.ah6 : null;
      const inp = Object.assign({}, rec.inp);
      let modelFromSnapshot = false;
      if (ah6) {
        inp.close = ah6.line;
        const hw = toNet(ah6.home), aw = toNet(ah6.away);
        if (isFinite(hw) && isFinite(aw)) {
          const up = C.upperWaterSide(ah6.line, hw, aw);
          inp.closeWater = up.up;
          inp.closeWaterLow = up.low;
        }
        inp.closeTime = fmtBJ(ah6.ts * 1000);
        modelFromSnapshot = true;
      }
      const r = C.evaluate(inp, P, LIB);
      const agg = C.groupRates(C.store.rows, P, LIB);
      const rc = C.recommend(r, agg);
      const mSide = teamSide(rc.team);

      const euOk = ['eu5', 'eu7', 'eu31', 'eu92'].map(function (k) { return snap[k]; })
        .filter(function (x) { return x && x.ok; });
      const ahOk = ['ah5', 'ah31', 'ah92'].map(function (k) { return snap[k]; })
        .filter(function (x) { return x && x.ok; });
      const errs = ['eu5', 'eu7', 'eu31', 'eu92', 'ah5', 'ah31', 'ah92', 'ah6'].map(function (k) {
        return snap[k] && !snap[k].ok ? (k + ': ' + (snap[k].error || '失败')) : null;
      }).filter(Boolean).join('；');
      if (euOk.length < 2) throw new Error('欧赔可取的公司不足 2 家，无法算 EV' + (errs ? '（' + errs + '）' : ''));
      if (!ahOk.length && !ah6) throw new Error('亚盘数据全部抓不到，无法算 EV' + (errs ? '（' + errs + '）' : ''));

      let ph = 0, pd = 0, pa = 0, euN = 0;
      euOk.forEach(function (x) {
        const p = devig(x.h, x.d, x.a);
        if (p) { ph += p.H; pd += p.D; pa += p.A; euN++; }
      });
      if (!euN) throw new Error('欧赔去水失败');
      ph /= euN; pd /= euN; pa /= euN;
      const norm = ph + pd + pa;
      ph /= norm; pd /= norm; pa /= norm;

      let ahUse = ahOk.length ? ahOk : [ah6];
      const cnt = {};
      ahUse.forEach(function (x) { cnt[x.line] = (cnt[x.line] || 0) + 1; });
      let evLine = null, bestN = -1;
      Object.keys(cnt).forEach(function (k) {
        if (cnt[k] > bestN) { bestN = cnt[k]; evLine = Number(k); }
      });
      const atLine = ahUse.filter(function (x) { return Number(x.line) === evLine; });
      const evOh = atLine.reduce(function (a, x) { return a + x.home; }, 0) / atLine.length;
      const evOa = atLine.reduce(function (a, x) { return a + x.away; }, 0) / atLine.length;
      const ev = ahEv(ph, pd, evLine, evOh, evOa);
      if (!ev) throw new Error('泊松定价失败');

      const nowSec = Math.floor(snap.ts / 1000);
      const pre = snap.kickoff ? (nowSec < snap.kickoff) : null;
      const mins = bjMins(snap.ts);
      const windowOk = mins >= 20 * 60 + 30 && mins <= 21 * 60 + 30;
      const tStar = !!(pre === true && windowOk && modelFromSnapshot);
      const same = !!(mSide && mSide === ev.dir);
      const candidate = !!(same && tStar);

      const entry = {
        id: String(snap.ts) + '-' + id, rule: RULE,
        ts: snap.ts, mid: id, seq: rec.seq,
        league: rec.inp.league || '', home: rec.inp.home || '', away: rec.inp.away || '',
        kickoff: snap.kickoff || null, pre: pre, windowOk: windowOk, tStar: tStar,
        modelDir: rc.dir, modelSide: mSide, modelTeam: rc.team || '',
        modelCase: rc.caseKey || '', modelCaseName: rc.caseName || '',
        modelLine: ah6 ? ah6.line : null, modelOh: ah6 ? ah6.home : null, modelOa: ah6 ? ah6.away : null,
        evLine: evLine, evOh: evOh, evOa: evOa, evDir: ev.dir,
        evH: ev.evH, evA: ev.evA, ph: ph, pd: pd, pa: pa,
        same: same, candidate: candidate, ah6Ts: ah6 ? ah6.ts : null
      };
      S.ledger.push(entry);
      saveLedger();
      S.last = entry;
      S.busy = false;
      let why = '';
      if (!same) why = mSide ? '本心盘方向与 EV 方向不同向' : '本心盘本场没有方向';
      else if (pre === false) why = '已开球：这是收盘/赛后数据';
      else if (pre === null) why = '开球时间未知，不能确认为 T*';
      else if (!windowOk) why = '不在北京时间 20:30–21:30 窗口';
      else if (!modelFromSnapshot) why = '没抓到韦* T* 快照，模型方向未冻结';
      S.msg = candidate ? '同向 → 候选，已记入台账' : ('跳过：' + why + '；已记入台账供复盘');
      S.msgKind = candidate ? 'ok' : 'warn';
      window.App.refresh();
    }).catch(function (e) {
      S.busy = false;
      S.msg = '抓取失败：' + (e && e.message ? e.message : e) + '（403 就先停，隔一段时间再试）';
      S.msgKind = 'bad';
      window.App.refresh();
    });
  }

  /* ---------------- 渲染 ---------------- */
  function page(host) {
    ensureSeq();
    const rec = recBySeq(S.seq);

    host.appendChild(U.note(
      '<b>规则 V1（先冻结）</b>：本心盘方向 == 欧赔→亚盘 EV 方向 → 候选；不同向 / 无方向 → 跳过。<br>' +
      '<b>T*</b>：你点抓取的时间；只在<b>北京时间 20:30–21:30 且开球前</b>才算有效。开球后抓到的只作收盘研究。<br>' +
      '这个版本<b>不加欧赔离散度、不加盘路变化</b>；那些等 V1 跑出样本再一个一个加。', ''));
    host.appendChild(U.note('口径：本心盘方向 = 把记录里的「终盘/终盘水位」换成<b>韦*(book6)</b> 的 T* 快照后重算；' +
      '欧赔 EV = <b>book5/7/31/92</b> 四家去水取平均，再用 <b>book5/31/92</b> 三家亚盘的 T* 平均盘口/赔率算 EV。' +
      '两套盘口来源不同是故意的：本心盘用你平时用的韦*，EV 用市场平均。', ''));

    /* 选场次 */
    const c1 = U.el('div', { class: 'card' });
    c1.appendChild(U.el('h2', { text: '① 选本心盘场次（记录库里已经算好的）' }));
    if (!C.store.rows.length) {
      c1.appendChild(U.note('记录库是空的，先去「批量计算」录一场。', 'warn'));
      host.appendChild(c1);
      return;
    }
    const opts = C.store.rows.slice().reverse().map(function (r) {
      const i = r.inp || {};
      return {
        v: String(r.seq),
        n: '#' + r.seq + '　' + (i.league || '?') + '　' + (i.home || '?') + ' vs ' + (i.away || '?') +
          (i.scoreText ? '　[' + i.scoreText + ']' : '') + (i.vzMid ? '　VZ:' + i.vzMid : '')
      };
    });
    const row = U.el('div', { class: 'row' });
    row.appendChild(U.select(opts, S.seq, function (v) {
      S.seq = v;
      const rr = recBySeq(v);
      S.mid = rr ? String(rr.inp.vzMid || '') : '';
      S.last = null; S.msg = '';
      window.App.refresh();
    }));
    c1.appendChild(row);
    if (rec) {
      c1.appendChild(U.note('本场：<b>' + U.esc(rec.inp.home || '') + ' vs ' + U.esc(rec.inp.away || '') + '</b>' +
        '　开盘 ' + (rec.inp.open === '' || rec.inp.open === undefined ? '—' : U.esc(rec.inp.open)) +
        '　记录终盘 ' + (rec.inp.close === '' || rec.inp.close === undefined ? '—' : U.esc(rec.inp.close)) +
        (rec.inp.openTime ? '　初盘时间 ' + U.esc(rec.inp.openTime) : '') +
        (rec.inp.closeTime ? '　记录终盘时间 ' + U.esc(rec.inp.closeTime) : ''), ''));
    }

    const row2 = U.el('div', { class: 'row' });
    const midInput = U.input(S.mid || '', function (v) { S.mid = v; }, { placeholder: 'V站比赛 ID（8 位数字，如 13892692）', style: { flex: '1 1 240px' } });
    row2.appendChild(midInput);
    const btn = U.btn(S.busy ? '抓取中…' : '② 抓当前赔率并计算', doFetch, 'pri');
    if (S.busy) btn.disabled = true;
    row2.appendChild(btn);
    c1.appendChild(row2);
    if (S.msg) c1.appendChild(U.note(U.esc(S.msg), S.msgKind || ''));
    c1.appendChild(U.note('抓取是串行的（约 8~10 秒/场），不会并发轰炸 V站；遇到 403 请停 30 分钟以上。' +
      '先确认这一场是你要打 T* 的场次，再点。', ''));
    host.appendChild(c1);

    /* 最近一次结果 */
    if (S.last) {
      const e = S.last;
      const c2 = U.el('div', { class: 'card' });
      c2.appendChild(U.el('h2', { text: '② 最近一次快照' }));
      const lines = [
        '快照时间：' + fmtBJ(e.ts) + '　（北京时间）',
        '开球：' + fmtSec(e.kickoff) + '　' + (e.pre === true ? '开球前' : (e.pre === false ? '已开球' : '未知')) +
          '　' + (e.windowOk ? '在 20:30–21:30 窗口' : '不在窗口'),
        '本心盘：' + dirName(e.modelDir) + ' · ' + (e.modelTeam || '—') +
          (e.modelCaseName ? '　（' + e.modelCaseName + '）' : '') +
          '　（盘口 ' + (e.modelLine === null ? '—' : U.fmt(e.modelLine, 2)) +
          '，韦* 赔率 ' + U.fmt(e.modelOh, 2) + '/' + U.fmt(e.modelOa, 2) + '）',
        '欧赔→亚盘 EV：' + sideName(e.evDir) + '　EV主 ' + fmtEv(e.evH) + '　EV客 ' + fmtEv(e.evA) +
          '　（盘口 ' + U.fmt(e.evLine, 2) + '，赔率 ' + U.fmt(e.evOh, 2) + '/' + U.fmt(e.evOa, 2) + '）',
        '交叉：' + (e.same ? '同向' : '不同向') + '　　' + (e.candidate ? '✅ 候选' : '跳过'),
        '欧赔去水：主 ' + U.pct(e.ph) + '　平 ' + U.pct(e.pd) + '　客 ' + U.pct(e.pa)
      ];
      lines.forEach(function (t) { c2.appendChild(U.el('div', { class: 'mini', style: { marginTop: '5px' }, text: t })); });
      host.appendChild(c2);
    }

    /* 台账 */
    const c3 = U.el('div', { class: 'card' });
    c3.appendChild(U.el('h2', { text: '③ 交叉台账（只记录，不自动下注）' }));
    const led = S.ledger.slice().reverse();
    if (!led.length) {
      c3.appendChild(U.note('还没有快照记录。选一场 → 点「抓当前赔率并计算」就会记进来。', ''));
    } else {
      const valid = led.filter(function (e) { return e.tStar; });
      const cand = led.filter(function (e) { return e.candidate; });
      const sAll = statLine(valid, function (st) { return st.model; });
      const sEv = statLine(valid, function (st) { return st.ev; });
      const sCand = statLine(cand, function (st) { return st.ev; });
      c3.appendChild(U.note('有效 T* 快照 ' + valid.length + ' 条；候选 ' + cand.length + ' 条。' +
        '下面命中/ROI 只统计记录库里已经填入比分的场次。', ''));
      [['本心盘方向', sAll], ['欧赔EV方向', sEv], ['同向候选', sCand]].forEach(function (it) {
        const s = it[1];
        c3.appendChild(U.el('div', {
          class: 'mini', style: { marginTop: '4px', lineHeight: '1.7' },
          text: it[0] + '：已结算 ' + s.n + ' 场，赢 ' + s.hit + ' 场，命中 ' +
            (s.rate === null ? '—' : U.pct(s.rate)) + '，ROI/注 ' +
            (s.roi === null ? '—' : fmtEv(s.roi))
        }));
      });

      const trs = led.slice(0, 30).map(function (e) {
        const st = entrySettle(e);
        const ms = (st && st.model) ? (st.model.label + ' ' + fmtEv(st.model.profit)) : '—';
        const ev = (st && st.ev) ? (st.ev.label + ' ' + fmtEv(st.ev.profit)) : '—';
        const cand = e.candidate ? (st && st.ev ? (st.ev.label + ' ' + fmtEv(st.ev.profit)) : '待结算') : '—';
        let tag = '跳过';
        if (e.candidate) tag = '✅候选';
        else if (e.pre === false) tag = '已开球';
        else if (!e.windowOk) tag = '不在窗口';
        else if (e.pre === null) tag = '开球时间未知';
        else if (!e.tStar) tag = '非T*';
        return {
          time: fmtBJ(e.ts).slice(5), game: (e.league || '') + ' ' + (e.home || '?') + ' vs ' + (e.away || '?'),
          model: dirName(e.modelDir) + ' ' + sideName(e.modelSide) + '　' + ms,
          ev: sideName(e.evDir) + '　' + ev,
          tag: tag, cand: cand
        };
      });
      c3.appendChild(U.el('div', { html: U.table([
        { k: 'time', n: '时间' }, { k: 'game', n: '比赛' },
        { k: 'model', n: '本心盘' }, { k: 'ev', n: '欧赔EV' }, { k: 'tag', n: '候选' }, { k: 'cand', n: '候选盈亏' }
      ], trs) }));
    }
    const last = U.el('div', { class: 'row' });
    last.appendChild(U.btn('导出交叉台账 CSV', function () {
      const head = ['时间', '联赛', '主队', '客队', '开球', '本心盘方向', '本心盘队', '欧赔EV主', '欧赔EV客',
        'EV方向', '是否同向', '候选', 'T*有效', 'EV盘口', 'EV主赔', 'EV客赔', '规则'];
      const lines = [head.join(',')];
      S.ledger.forEach(function (e) {
        lines.push([fmtBJ(e.ts), e.league, e.home, e.away, fmtSec(e.kickoff), dirName(e.modelDir), e.modelTeam || '',
          (e.evH * 100).toFixed(2) + '%', (e.evA * 100).toFixed(2) + '%', sideName(e.evDir),
          e.same ? '是' : '否', e.candidate ? '是' : '否', e.tStar ? '是' : '否', e.evLine,
          e.evOh, e.evOa, e.rule].map(csvEsc).join(','));
      });
      U.download('亚盘交叉台账.csv', '\ufeff' + lines.join('\r\n'), 'text/csv;charset=utf-8');
    }, 'ghost'));
    last.appendChild(U.btn('清空交叉台账', function () {
      U.confirmBox('清空全部交叉台账？（不会动你的记录库）', function () {
        S.ledger = []; S.last = null; saveLedger(); window.App.refresh();
      });
    }, 'ghost'));
    c3.appendChild(last);
    c3.appendChild(U.note('提醒：这是纸面台账；先按冻结规则记满 200 场再谈结论。' +
      '本心盘参数可能已经在你的 208 场里调过，历史成绩有样本内乐观偏差。', 'warn'));
    host.appendChild(c3);
  }

  window.App.register({
    id: 'ahx', title: '亚盘交叉', icon: '⇄', group: '分析',
    desc: '本心盘方向 + 欧赔→亚盘 EV 方向：同向才算候选。T* 快照 + 纸面台账。',
    render: page
  });

  window.AHX = {
    devig: devig, ahEv: ahEv, settleAH: settleAH, entrySettle: entrySettle,
    state: S, doFetch: doFetch,
    _math: { pmf: pmf, hda: hda, solve: solve, pay: pay }
  };
})();
