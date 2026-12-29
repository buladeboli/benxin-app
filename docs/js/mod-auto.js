/* =========================================================================
 * mod-auto.js — 批量自动抓取（只在手机/电脑页面里跑，必须保持页面打开）
 *
 * 输入：一行一场，例如
 *   热刺-vs-伯恩茅斯-13905612。https://zq.titan007.com/analysis/3004018cn.htm
 *
 * 规则：
 *   - 只抓「未来新比赛」；必须北京时间 20:30–21:30 且开球前
 *   - VZ 慢速串行（1.5 秒一个请求）；球探本地后端 2 秒、GitHub 快照更慢
 *   - 任一 403 立即停；不并发、不重试轰炸
 *   - 手机端请保持页面在前台；尝试申请屏幕常亮
 *   - 抓完播放提示音
 * ========================================================================= */
(function () {
  'use strict';
  const C = window.Core, U = window.UI;
  const LS_RES = 'benxin.auto.results.v1';
  const LS_LINES = 'benxin.auto.lines.v1';
  const S = {
    lines: (function () { try { return localStorage.getItem(LS_LINES) || ''; } catch (e) { return ''; } })(),
    busy: false, stop: false, current: 0, total: 0,
    results: (function () { try { const a = JSON.parse(localStorage.getItem(LS_RES) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } })(),
    msg: '', msgKind: '', useTitan: true, wakeLock: null, audio: null
  };

  function saveResults() {
    try { localStorage.setItem(LS_RES, JSON.stringify(S.results.slice(-80))); } catch (e) { }
  }
  function saveLines() {
    try { localStorage.setItem(LS_LINES, S.lines); } catch (e) { }
  }
  function pad2(n) { return String(n).padStart(2, '0'); }
  function fmtBJ(ms) {
    if (ms === null || ms === undefined || ms === '') return '—';
    const d = new Date(Number(ms) + 8 * 3600 * 1000);
    return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate()) +
      ' ' + pad2(d.getUTCHours()) + ':' + pad2(d.getUTCMinutes());
  }
  function fmtSec(sec) { return sec ? fmtBJ(Number(sec) * 1000) : '—'; }
  function bjMins(ms) {
    const d = new Date(Number(ms) + 8 * 3600 * 1000);
    return d.getUTCHours() * 60 + d.getUTCMinutes();
  }
  function windowOk(ms) { const m = bjMins(ms); return m >= 20 * 60 + 30 && m <= 21 * 60 + 30; }
  function toNet(v) {
    const n = Number(v);
    if (!isFinite(n) || n <= 0) return NaN;
    return n > 1.2 ? Math.round((n - 1) * 100) / 100 : n;
  }
  function sideName(s) { return s === 'H' ? '主队' : (s === 'A' ? '客队' : '—'); }
  function dirName(d) { return d === 'up' ? '上盘' : (d === 'down' ? '下盘' : '不选'); }
  function teamSide(t) { return t === '主队' ? 'H' : (t === '客队' ? 'A' : null); }
  function setMsg(text, kind) {
    S.msg = text || '';
    S.msgKind = kind || '';
    const el = document.getElementById('autoMsg');
    if (el) {
      el.className = 'note ' + S.msgKind;
      el.textContent = S.msg;
    }
  }

  /** 解析一行：先取球探 analysis/ 后的数字，再从去掉链接的文本里取 7~9 位 VZ ID */
  function parseLines(text) {
    const out = [], seen = {};
    String(text || '').split(/\r?\n/).forEach(function (raw) {
      const line = raw.trim();
      if (!line) return;
      let titan = '';
      const tm = line.match(/analysis\/[a-z]*\/?(\d{4,9})/i);
      if (tm) titan = tm[1];
      const rest = line.replace(/https?:\/\/\S+/ig, ' ');
      const nums = rest.match(/\d{7,9}/g) || [];
      const vz = nums.length ? nums[nums.length - 1] : '';
      const label = rest.replace(/\d+/g, ' ')
        .replace(/[。.,，;；:：\-—|\\/()（）]+/g, ' ')
        .replace(/\s+/g, ' ').trim() || vz || line.slice(0, 30);
      if (!vz) { out.push({ line: line, vz: '', titan: titan, label: label, error: '没有认出 VZ 比赛 ID（7~9 位数字）' }); return; }
      if (seen[vz]) return;
      seen[vz] = 1;
      out.push({ line: line, vz: vz, titan: titan, label: label, error: '' });
    });
    return out;
  }

  function audio() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      if (!S.audio) S.audio = new AC();
      if (S.audio.state === 'suspended') S.audio.resume();
      return S.audio;
    } catch (e) { return null; }
  }
  function beep() {
    try {
      const a = audio();
      if (!a) return;
      const t = a.currentTime;
      [0, 0.38].forEach(function (delay, i) {
        const o = a.createOscillator(), g = a.createGain();
        o.type = 'sine';
        o.frequency.value = i ? 660 : 880;
        g.gain.setValueAtTime(0.0001, t + delay);
        g.gain.exponentialRampToValueAtTime(0.22, t + delay + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + delay + 0.30);
        o.connect(g); g.connect(a.destination);
        o.start(t + delay); o.stop(t + delay + 0.34);
      });
    } catch (e) { }
  }
  async function wake() {
    try {
      if (!navigator.wakeLock || !navigator.wakeLock.request) return;
      S.wakeLock = await navigator.wakeLock.request('screen');
    } catch (e) { }
  }
  function releaseWake() {
    try { if (S.wakeLock) S.wakeLock.release(); } catch (e) { }
    S.wakeLock = null;
  }
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && S.busy) wake();
  });

  function evFromSnapshot(snap) {
    if (!window.AHX || !window.AHX.devig || !window.AHX.ahEv) return { error: 'EV 模块未加载' };
    const euOk = ['eu5', 'eu7', 'eu31', 'eu92'].map(function (k) { return snap[k]; })
      .filter(function (x) { return x && x.ok; });
    const ahOk = ['ah5', 'ah31', 'ah92'].map(function (k) { return snap[k]; })
      .filter(function (x) { return x && x.ok; });
    if (euOk.length < 2) return { error: '欧赔可取公司不足 2 家' };
    let ph = 0, pd = 0, pa = 0, n = 0;
    euOk.forEach(function (x) {
      const p = window.AHX.devig(x.h, x.d, x.a);
      if (p) { ph += p.H; pd += p.D; pa += p.A; n++; }
    });
    if (!n) return { error: '欧赔去水失败' };
    ph /= n; pd /= n; pa /= n;
    const sum = ph + pd + pa;
    ph /= sum; pd /= sum; pa /= sum;
    const ahUse = ahOk.length ? ahOk : ([snap.ah6].filter(function (x) { return x && x.ok; }));
    if (!ahUse.length) return { error: '亚盘数据不可用' };
    const cnt = {};
    ahUse.forEach(function (x) { cnt[x.line] = (cnt[x.line] || 0) + 1; });
    let line = null, best = -1;
    Object.keys(cnt).forEach(function (k) { if (cnt[k] > best) { best = cnt[k]; line = Number(k); } });
    const at = ahUse.filter(function (x) { return Number(x.line) === line; });
    const oh = at.reduce(function (a, x) { return a + x.home; }, 0) / at.length;
    const oa = at.reduce(function (a, x) { return a + x.away; }, 0) / at.length;
    const ev = window.AHX.ahEv(ph, pd, line, oh, oa);
    if (!ev) return { error: '泊松定价失败' };
    return { ph: ph, pd: pd, pa: pa, line: line, oh: oh, oa: oa, ev: ev };
  }

  async function runOne(item, index) {
    const res = {
      vzId: item.vz, titanId: item.titan || '', label: item.label || item.vz,
      ok: false, message: '', ts: Date.now(), seq: null
    };
    if (item.error) { res.message = item.error; return res; }
    if (!window.VZ || !window.VZ.buildPatch || !window.VZ.oddsSnapshot) { res.message = 'VZ 模块未加载'; return res; }
    if (window.VZ.isBlocked && window.VZ.isBlocked()) {
      res.blocked = true; res.message = 'VZ 403 限流中，已停手；等 30 分钟或换网络后再试'; return res;
    }
    let base;
    try {
      base = await window.VZ.baseInfo(item.vz);
    } catch (e) {
      res.blocked = !!(window.VZ.isBlocked && window.VZ.isBlocked());
      res.message = 'VZ 基础信息失败：' + (e && e.message ? e.message : e); return res;
    }
    const kickoff = Number(base && base.match_time) || 0;
    res.kickoff = kickoff || null;
    res.league = (base && base.tournament && base.tournament.tournament_name) || '';
    res.home = (base && base.home_team_name) || '';
    res.away = (base && base.away_team_name) || '';
    if (!kickoff) { res.message = '没有开球时间，跳过'; return res; }
    const now = Date.now();
    if (!windowOk(now)) { res.message = '当前不在北京时间 20:30–21:30 窗口，不做 T* 快照'; return res; }
    if (Math.floor(now / 1000) >= kickoff) { res.message = '已开球，跳过（只抓未来新比赛）'; return res; }
    if (kickoff - Math.floor(now / 1000) > 12 * 3600) { res.message = '开球还早（超过12小时），不到 T*，不抓'; return res; }

    setMsg('第 ' + (index + 1) + '/' + S.total + ' 场 · ' + (res.home || item.label) + ' vs ' + (res.away || '') + ' · 正在抓 VZ 赔率快照…', '');
    let snap;
    try {
      snap = await window.VZ.oddsSnapshot(item.vz);
    } catch (e) {
      res.blocked = !!(window.VZ.isBlocked && window.VZ.isBlocked());
      res.message = 'VZ 赔率快照失败：' + (e && e.message ? e.message : e); return res;
    }
    const ts = snap.ts || Date.now();
    res.ts = ts;
    if (!windowOk(ts)) { res.message = '赔率快照已不在 20:30–21:30 窗口，未入库'; return res; }
    if (snap.kickoff && Math.floor(ts / 1000) >= snap.kickoff) { res.message = '已开球，快照不在开球前，未入库'; return res; }

    setMsg('第 ' + (index + 1) + '/' + S.total + ' 场 · ' + (res.home || item.label) + ' · 正在自动填本心盘输入（VZ 慢速）…', '');
    let built;
    try {
      built = await window.VZ.buildPatch(item.vz, function (msg) { setMsg('第 ' + (index + 1) + '/' + S.total + ' 场 · VZ：' + msg, ''); });
    } catch (e) {
      res.blocked = !!(window.VZ.isBlocked && window.VZ.isBlocked());
      res.message = 'VZ 自动填充失败：' + (e && e.message ? e.message : e); return res;
    }
    const patch = Object.assign({}, built && built.patch ? built.patch : {});
    const ah6 = snap.ah6 && snap.ah6.ok ? snap.ah6 : null;
    if (ah6) {
      const hw = toNet(ah6.home), aw = toNet(ah6.away);
      const up = C.upperWaterSide(ah6.line, hw, aw);
      patch.close = String(ah6.line);
      patch.closeWater = String(up.up);
      patch.closeWaterLow = String(up.low);
      patch.closeTime = fmtBJ(ah6.ts * 1000);
    }

    const inp = Object.assign(C.blankInput(), patch);
    inp.vzMid = item.vz;
    inp.titanId = item.titan || '';
    inp.autoSource = 'vz+titan';
    inp.autoAt = fmtBJ(now);

    const pendingTitan = !!(item.titan && S.useTitan && window.Players &&
      window.Players.fetchTitanRaw && window.Players.computeInjuryFromTitan);
    res.pendingTitan = pendingTitan;
    res.injuryAuto = false;
    res.injuryError = !item.titan ? '没有球探链接' :
      (!S.useTitan ? '本次手动关闭了球探伤停' :
        (pendingTitan ? '待球探快照' : '球探抓取接口未加载'));

    const P = C.store.P, LIB = C.store.LIB;
    const r = C.evaluate(inp, P, LIB);
    const agg = C.groupRates(C.store.rows, P, LIB);
    const rc = C.recommend(r, agg);
    const modelSide = teamSide(rc.team);
    const evInfo = evFromSnapshot(snap);
    const ev = evInfo && evInfo.ev ? evInfo.ev : null;
    const same = !!(modelSide && ev && modelSide === ev.dir);
    const pre = !!(snap.kickoff && Math.floor(ts / 1000) < snap.kickoff);
    const wn = windowOk(ts);
    const tStar = !!(pre && wn && ah6);
    const tentative = !!(same && tStar);
    /* 候选必须 VZ + 球探伤停都自动补齐；只抓 VZ 只能当参考，不算候选 */
    const candidate = false;

    res.ok = true;
    res.ts = ts;
    res.modelDir = rc.dir;
    res.modelSide = modelSide;
    res.modelTeam = rc.team || '';
    res.modelCase = rc.caseKey || '';
    res.modelCaseName = rc.caseName || '';
    res.same = same;
    res.tStar = tStar;
    res.tentativeCandidate = tentative;
    res.candidate = candidate;
    res.modelDirVz = rc.dir;
    res.modelSideVz = modelSide;
    res.modelTeamVz = rc.team || '';
    res.modelCaseVz = rc.caseKey || '';
    res.evDir = ev ? ev.dir : null;
    res.evH = ev ? ev.evH : null;
    res.evA = ev ? ev.evA : null;
    res.evLine = evInfo ? evInfo.line : null;
    res.evOh = evInfo ? evInfo.oh : null;
    res.evOa = evInfo ? evInfo.oa : null;
    res.evError = evInfo && evInfo.error ? evInfo.error : '';
    res.windowOk = wn;
    res.pre = pre;

    let rec = null;
    const dup = C.store.rows.filter(function (x) {
      return String(x.inp && x.inp.vzMid) === String(item.vz) && String(x.inp && x.inp.autoSource || '').indexOf('vz') === 0;
    })[0];
    if (!dup) {
      rec = C.newRecord(inp);
      rec.note = '自动抓取 ' + fmtBJ(now);
      C.store.rows.push(rec);
      C.saveRows();
      if (window.App && window.App.updateFoot) window.App.updateFoot();
    } else rec = dup;
    res.seq = rec ? rec.seq : null;
    res.message = pendingTitan ? 'VZ 已抓，待球探伤停补全' :
      (!same ? '不同向 / 无方向，跳过' :
        (!tStar ? '非有效 T*，跳过' : '伤停未自动，VZ-only 参考，不算候选'));
    return res;
  }

  async function enrichOne(res, index) {
    if (!res || !res.pendingTitan) return res;
    const rec = res.seq === null || res.seq === undefined ? null :
      C.store.rows.filter(function (x) { return String(x.seq) === String(res.seq); })[0];
    if (!rec) {
      res.pendingTitan = false; res.injuryAuto = false;
      res.injuryError = '记录不存在，无法写入伤停'; res.candidate = false;
      res.message = '球探伤停未写入：记录不存在'; return res;
    }
    setMsg('补球探伤停 ' + (index + 1) + '/' + S.total + ' · ' + (res.home || res.label) + '（可能较慢）…', '');
    let td;
    try {
      td = await window.Players.fetchTitanRaw(res.titanId);
    } catch (e) {
      res.pendingTitan = false; res.injuryAuto = false;
      res.injuryError = '球探抓取失败：' + (e && e.message ? e.message : e);
      res.candidate = false; res.message = '球探伤停未抓到，不算候选'; return res;
    }
    let ij;
    try {
      ij = window.Players.computeInjuryFromTitan(td, rec.inp.league, rec.inp.home, rec.inp.away);
    } catch (e) {
      ij = { ok: false, error: '伤停标签计算失败：' + (e && e.message ? e.message : e) };
    }
    res.titanAt = Date.now();
    res.titanLate = !windowOk(res.titanAt) || !!(res.kickoff && Math.floor(res.titanAt / 1000) >= res.kickoff);
    if (!ij.ok) {
      res.pendingTitan = false; res.injuryAuto = false;
      res.injuryError = ij.error || '伤停标签算不出来';
      res.candidate = false; res.message = '球探伤停未算出来，本场不算候选'; return res;
    }
    rec.inp.hInjury = ij.home.injury; rec.inp.hDepth = ij.home.depth; rec.inp.hSuspend = ij.home.suspend;
    rec.inp.aInjury = ij.away.injury; rec.inp.aDepth = ij.away.depth; rec.inp.aSuspend = ij.away.suspend;
    rec.inp.autoSource = 'vz+titan';
    C.saveRows();
    res.titan = td;
    res.pendingTitan = false;
    res.injuryAuto = true;
    res.injuryError = '';
    const P = C.store.P, LIB = C.store.LIB;
    const r = C.evaluate(rec.inp, P, LIB);
    const agg = C.groupRates(C.store.rows, P, LIB);
    const rc = C.recommend(r, agg);
    const modelSide = teamSide(rc.team);
    const same = !!(modelSide && res.evDir && modelSide === res.evDir);
    res.modelDir = rc.dir; res.modelSide = modelSide; res.modelTeam = rc.team || '';
    res.modelCase = rc.caseKey || ''; res.modelCaseName = rc.caseName || '';
    res.same = same;
    res.candidate = !!(same && res.tStar);
    res.message = res.candidate ? '同向 → 候选' : (!same ? '不同向 / 无方向，跳过' : '非有效 T*，跳过');
    return res;
  }

  async function start() {
    if (S.busy) return;
    if (!window.VZ || !window.VZ.setSlow) { setMsg('VZ 模块未加载或版本太旧，先刷新页面', 'bad'); return; }
    audio();
    const items = parseLines(S.lines);
    if (!items.length) { setMsg('先粘贴至少一行： 名字-VZ ID。球探链接', 'warn'); window.App.refresh(); return; }
    if (window.VZ.isBlocked && window.VZ.isBlocked()) {
      setMsg('VZ 还在 403 限流中；等 30 分钟或换网络后再试（别连续点）', 'warn');
      window.App.refresh(); return;
    }
    S.busy = true; S.stop = false; S.results = []; S.current = 0; S.total = items.length;
    setMsg('开始：共 ' + items.length + ' 场。VZ 已切到慢速串行；请保持本页在前台，不要切应用/锁屏。', '');
    window.VZ.setSlow(true);
    await wake();
    window.App.refresh();
    try {
      let vzBlocked = false;
      /* 第一步：只抓 VZ（含盘口/欧赔/本心盘输入）。这一步必须在 20:30–21:30 内做完，
       * 避免球探的慢请求把后面比赛的 T* 拖出窗口。 */
      for (let i = 0; i < items.length; i++) {
        if (S.stop) break;
        S.current = i + 1;
        const res = await runOne(items[i], i);
        S.results.push(res);
        saveResults();
        window.App.refresh();
        if (res.blocked) {
          vzBlocked = true;
          setMsg('VZ 403：已自动停手。' + res.message + '（这次先停，等 30 分钟以上再试）', 'bad');
          break;
        }
      }
      /* 第二步：VZ 先全部抓完，再慢慢补球探伤停；手机 GitHub 快照慢，不能插在每场 VZ 前面。 */
      if (!S.stop && S.useTitan) {
        for (let i = 0; i < S.results.length; i++) {
          if (S.stop) break;
          if (!S.results[i].pendingTitan) continue;
          await enrichOne(S.results[i], i);
          saveResults();
          window.App.refresh();
        }
      }
      if (S.stop) setMsg('已停止（当前场抓完后停）；已抓到 ' + S.results.length + ' 场。', 'warn');
      else {
        const c = S.results.filter(function (x) { return x.candidate; }).length;
        const injN = S.results.filter(function (x) { return x.injuryAuto; }).length;
        const pending = S.results.filter(function (x) { return x.pendingTitan; }).length;
        let m = '完成：' + S.results.length + ' 场，候选 ' + c + ' 场，伤停自动 ' + injN + ' 场' +
          (pending ? '，还有 ' + pending + ' 场待补球探' : '') + '。已保存到记录库/结果表。';
        if (vzBlocked) m = 'VZ 403 已停手；' + m;
        setMsg(m, vzBlocked ? 'warn' : 'ok');
        beep();
      }
    } catch (e) {
      setMsg('批量中断：' + (e && e.message ? e.message : e), 'bad');
    } finally {
      S.busy = false;
      try { window.VZ.setSlow(false); } catch (e) { }
      releaseWake();
      window.App.refresh();
    }
  }
  function stop() {
    if (!S.busy) return;
    S.stop = true;
    setMsg('已请求停止：当前这一场抓完后停（已经发出的请求不会撤回）。', 'warn');
  }

  function page(host) {
    const intro = U.el('div', { class: 'card' });
    intro.appendChild(U.el('h2', { text: '批量自动抓取（只抓未来新比赛）' }));
    intro.appendChild(U.note(
      '<b>规则</b>：一行一场，例如<br>' +
      '<code>热刺-vs-伯恩茅斯-13905612。https://zq.titan007.com/analysis/3004018cn.htm</code><br>' +
      '只抓<b>北京时间 20:30–21:30 且开球前</b>的比赛；开球后/超过 12 小时都不抓。<br>' +
      'VZ 已切到<b>串行慢速</b>（每请求约 1.5 秒）；球探本地后端约 2 秒/场，GitHub 快照约 1–3 分钟/场。<br>' +
      '<b>顺序</b>：先把所有比赛的 VZ/T* 快照抓完（约每场几十秒），再逐场补球探伤停。' +
      '这样手机球探慢，也不会把后面比赛的 T* 拖出 20:30–21:30。<br>' +
      '<b>同一时间只在一台设备上跑</b>；手机端请保持页面在前台，不切应用、不锁屏（页面会尝试申请屏幕常亮）。<br>' +
      '20 场 VZ 大约要 10–15 分钟；<b>建议 20:30–20:45 就点开始</b>，太晚开始后面会出 21:30 窗口。<br>' +
      '<b>候选条件</b>：本心盘方向 = 欧赔→亚盘 EV 方向，且 VZ/T* + 球探伤停都自动补齐；' +
      '只抓 VZ、伤停没补的场次只作参考，不算候选。<br>' +
      '抓完会响铃（请先点一次「试响铃」确认音量/浏览器没静音）。', ''));
    intro.appendChild(U.note(
      '抓取通道：电脑端用 <code>http://127.0.0.1:8765</code>（球探走后端）；' +
      '手机端用 GitHub Pages（球探走 GitHub 快照，需要在「生成录入→伤停量化」里配好 GitHub 令牌），' +
      '或手机打开电脑的局域网地址 <code>http://电脑IP:8765</code>（球探走后端）。' +
      '手机端如果球探没配置好，会自动只抓 VZ、伤停留空并标红，不会假装已填。', ''));
    host.appendChild(intro);

    const c1 = U.el('div', { class: 'card' });
    c1.appendChild(U.el('h2', { text: '① 粘贴比赛（一行一场）' }));
    const ta = U.textarea(S.lines, function (v) { S.lines = v; saveLines(); }, {
      rows: 6,
      placeholder: '热刺-vs-伯恩茅斯-13905612。https://zq.titan007.com/analysis/3004018cn.htm'
    });
    c1.appendChild(ta);
    const row = U.el('div', { class: 'row' });
    const startBtn = U.btn(S.busy ? '抓取中…' : '开始自动抓取', start, 'pri');
    if (S.busy) startBtn.disabled = true;
    row.appendChild(startBtn);
    const stopBtn = U.btn('停止（当前场后停）', stop, 'ghost');
    if (!S.busy) stopBtn.disabled = true;
    row.appendChild(stopBtn);
    row.appendChild(U.btn('试响铃', function () { audio(); beep(); }, 'ghost'));
    c1.appendChild(row);
    const chk = U.el('label', { style: { display: 'flex', alignItems: 'center', gap: '6px', marginTop: '8px', fontSize: '12.5px' } });
    const cb = U.el('input', { type: 'checkbox' });
    cb.checked = !!S.useTitan;
    cb.addEventListener('change', function () { S.useTitan = !!cb.checked; });
    chk.appendChild(cb);
    chk.appendChild(document.createTextNode('球探伤停也自动抓（手机 GitHub 快照很慢；关掉则只抓 VZ，伤停留空）'));
    c1.appendChild(chk);
    c1.appendChild(U.el('div', { id: 'autoMsg', class: 'note ' + (S.msgKind || ''), text: S.msg || (S.busy ? '正在抓取…' : '还没开始。') }));
    c1.appendChild(U.note('当前模式：' + (/\.github\.io$/i.test(location.hostname) ? 'GitHub Pages（手机/远程）' : '本地或局域网（电脑/手机同 WiFi）') +
      '。VZ 遇到 403 会自动停 30 分钟；球探本地后端也会熔断。', ''));
    host.appendChild(c1);

    const c2 = U.el('div', { class: 'card' });
    c2.appendChild(U.el('h2', { text: '② 本次结果' }));
    c2.appendChild(U.note('已处理 ' + S.results.length + ' 场；候选 ' + S.results.filter(function (x) { return x.candidate; }).length +
      ' 场。结果在记录库里也能看到（自动抓取会新建记录）。', ''));
    const rows = S.results.slice().reverse().map(function (r) {
      const game = (r.league ? r.league + ' ' : '') + (r.home || r.label || '?') + ' vs ' + (r.away || '?');
      let model = '—';
      if (r.ok && r.modelSide) model = dirName(r.modelDir) + ' ' + sideName(r.modelSide) + (r.modelCaseName ? '（' + r.modelCaseName + '）' : '');
      else if (r.modelDir === 'none') model = '不选';
      let ev = '—';
      if (r.evDir) ev = sideName(r.evDir) + '　主' + (r.evH >= 0 ? '+' : '') + (r.evH === null ? '—' : (r.evH * 100).toFixed(1) + '%') +
        ' / 客' + (r.evA === null ? '—' : (r.evA * 100).toFixed(1) + '%');
      let concl = '—';
      if (r.pendingTitan) concl = 'VZ 已抓，待球探';
      else if (r.candidate) concl = '✅ 候选';
      else if (r.ok) concl = (r.message || (r.same ? '同向但非T*' : '跳过'));
      else concl = r.message || '失败';
      const inj = r.pendingTitan ? '待球探' :
        (r.ok ? (r.injuryAuto ? '自动' + (r.titanLate ? '（晚）' : '') :
          ('未自动' + (r.injuryError ? '：' + r.injuryError : ''))) : '—');
      return {
        time: fmtBJ(r.ts).slice(5),
        game: game,
        model: model,
        ev: ev,
        concl: concl,
        inj: inj
      };
    });
    if (rows.length) {
      c2.appendChild(U.el('div', { html: U.table([
        { k: 'time', n: '时间' }, { k: 'game', n: '比赛' },
        { k: 'model', n: '本心盘' }, { k: 'ev', n: '欧赔EV' }, { k: 'concl', n: '结论' }, { k: 'inj', n: '伤停' }
      ], rows) }));
    } else {
      c2.appendChild(U.note('还没有结果。粘贴后点「开始自动抓取」。', ''));
    }
    const row2 = U.el('div', { class: 'row' });
    row2.appendChild(U.btn('清空本次结果表（不动记录库）', function () {
      U.confirmBox('清空结果表？记录库里已经生成的自动记录不会删。', function () {
        S.results = []; saveResults(); window.App.refresh();
      });
    }, 'ghost'));
    c2.appendChild(row2);
    c2.appendChild(U.note('提醒：自动抓取的伤停标签是用球探伤停 + 你的球员库算的；球员库缺队/缺人时会标「未自动」，该场的方向就还是 VZ-only，不能当最终本心盘。抓完建议抽检 3–5 场。', 'warn'));
    host.appendChild(c2);
  }

  window.App.register({
    id: 'auto', title: '批量自动', icon: '▶', group: '分析',
    desc: '粘贴 VZ ID + 球探链接，串行慢速自动抓 VZ/球探、运行本心盘、写记录与结果表。只抓未来新比赛。',
    render: page
  });

  window.Auto = {
    state: S, parseLines: parseLines, start: start, stop: stop,
    runOne: runOne, beep: beep, windowOk: windowOk
  };
})();
