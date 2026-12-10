/* =========================================================================
 * mod-dash.js — 模块 ① 数据总览
 *   首页：样本概况 · 当前生效的核心系数 · 最近记录 · 记录库体检
 * ========================================================================= */
(function () {
  'use strict';
  const C = window.Core, U = window.UI;

  function results() {
    return C.store.rows.map(function (r, i) { return { rec: r, r: C.evaluate(r.inp), i: i }; });
  }

  function kpi(label, value, sub, kind) {
    const b = U.el('div', { class: 'kpi' });
    b.appendChild(U.el('div', { class: 'v', style: kind ? { color: kind } : null, text: value }));
    b.appendChild(U.el('div', { class: 'l', text: label }));
    if (sub) b.appendChild(U.el('div', { class: 'sub', text: sub }));
    return b;
  }

  /* ------------------------------------------------------------------ 总览 */
  function renderDash(host) {
    const rs = results();
    const isMob = !!(window.App && window.App.isMobile && window.App.isMobile());
    /* ★ v15.23 手机端：把「全部记录」放到最上面（手机屏小，先给能筛的列表） */
    if (isMob) host.appendChild(allRecordsCard(rs));
    const withResult = rs.filter(function (x) { return x.r.actual; });
    const win = withResult.filter(function (x) { return x.r.actual === '赢盘'; }).length;
    const push = withResult.filter(function (x) { return x.r.actual === '走水'; }).length;
    const lose = withResult.filter(function (x) { return x.r.actual === '输盘'; }).length;
    const decided = win + lose;
    const strong = rs.filter(function (x) { return x.r.strength === '强'; });
    const strongDecided = strong.filter(function (x) { return x.r.actual === '赢盘' || x.r.actual === '输盘'; });
    const strongWin = strongDecided.filter(function (x) { return x.r.actual === '赢盘'; }).length;
    const veto = rs.filter(function (x) { return C.arbIsVeto(x.r); });

    const grid = U.el('div', { class: 'grid g4' });
    grid.appendChild(kpi('样本场次', String(rs.length), '已录入的比赛'));
    grid.appendChild(kpi('上盘赢盘率', decided ? U.pct(win / decided) : '—',
      win + ' 赢 / ' + lose + ' 输 / ' + push + ' 走水', decided && win / decided >= 0.5 ? 'var(--ok)' : 'var(--bad)'));
    grid.appendChild(kpi('强信号命中率', strongDecided.length ? U.pct(strongWin / strongDecided.length) : '—',
      '强信号 ' + strong.length + ' 场，已开奖 ' + strongDecided.length + ' 场'));
    grid.appendChild(kpi('一票否决场次', String(veto.length), '机构让球方向与模型长期+短期全面背离'));
    host.appendChild(grid);

    /* —— 当前生效的核心系数 —— */
    const quick = U.el('div', { class: 'card' });
    quick.appendChild(U.el('h2', {}, [document.createTextNode('当前生效的核心系数'),
      U.el('span', { class: 'hint', text: '全部参数在「调参中心」' })]));
    const qg = U.el('div', { class: 'grid g4' });
    [
      ['D值权重', 'AD_DFW'], ['排名权重', 'RANK_W'],
      ['主战绩基础系数 a', 'FORM_A'], ['主战绩斜率 b', 'FORM_B'],
      ['一票否决阈值', 'VETO_ABS'], ['强信号分界', 'STRONG_SCORE'],
      ['深度雄厚线', 'DEPTH_HI'], ['深度薄弱线', 'DEPTH_LO'],
    ].forEach(function (t) {
      const b = U.el('div', { class: 'kpi' });
      b.appendChild(U.el('div', { class: 'v', text: U.fmt(C.store.P[t[1]], 4) }));
      b.appendChild(U.el('div', { class: 'l', text: t[0] }));
      qg.appendChild(b);
    });
    quick.appendChild(qg);
    const qa = U.el('div', { class: 'row', style: { marginTop: '10px' } });
    qa.appendChild(U.btn('去调参 →', function () { window.App.go('params'); }, 'pri'));
    qa.appendChild(U.btn('去录入一场 →', function () { window.App.go('batch'); }, 'ghost'));
    qa.appendChild(U.btn('去统计分析 →', function () { window.App.go('stats'); }, 'ghost'));
    qa.appendChild(U.btn('去导出 / 备份 →', function () { window.App.go('export'); }, 'ghost'));
    quick.appendChild(qa);
    host.appendChild(quick);

    /* —— 全部记录（可筛选 / 分页 / 带主客水位）—— */
    if (!isMob) host.appendChild(allRecordsCard(rs));

    /* —— 记录库体检 —— */
    host.appendChild(dataAuditCard());
  }

  /* ---------------------------------------------------------- 全部记录（筛选+分页） */
  const DS = {
    page: 1, size: 20,
    lg: '',            // 联赛
    hot: 'all',        // 投注热门：all | hot | normal
    res: 'all',        // 结果：all | open | win | lose | push
    scene: '',         // 场景 / 水档
    openBand: '',      // 机构初盘档
    closeBand: '',     // 机构终盘档
    hwBand: '',        // 主队水位档
    awBand: '',        // 客队水位档
  };

  /** 盘口值 → 档（忽略让/受方向；空值单独一档） */
  function hcpBand(v) {
    if (v === null || v === undefined) return '未填';
    const a = Math.abs(Number(v));
    if (!isFinite(a)) return '未填';
    if (a <= 0.125) return '平手 0';
    if (a <= 0.375) return '平半 ±0.25';
    if (a <= 0.75) return '半球/半一 ±0.5/0.75';
    if (a <= 1.25) return '一球 ±1';
    if (a <= 1.75) return '一球半 ±1.5';
    return '两球+ ±2';
  }
  const HCP_BANDS = ['平手 0', '平半 ±0.25', '半球/半一 ±0.5/0.75', '一球 ±1', '一球半 ±1.5', '两球+ ±2', '未填'];

  /** 水位值 → 档（绝对阈值，仅用于筛选；场景判档仍按盘口分档） */
  function wBand(v) {
    if (v === null || v === undefined) return '未填';
    const n = Number(v);
    if (!isFinite(n)) return '未填';
    if (n <= 0.80) return '超低水 ≤0.80';
    if (n <= 0.90) return '低水 0.80~0.90';
    if (n <= 0.99) return '中水 0.90~0.99';
    if (n <= 1.09) return '高水 0.99~1.09';
    return '超高水 >1.09';
  }
  const W_BANDS = ['超低水 ≤0.80', '低水 0.80~0.90', '中水 0.90~0.99', '高水 0.99~1.09', '超高水 >1.09', '未填'];

  /** 某个键的取值分布（给下拉框写场次数用） */
  function countBy(list, fn) {
    const m = {};
    list.forEach(function (x) { const k = fn(x); m[k] = (m[k] || 0) + 1; });
    return m;
  }
  function bandOpts(bands, counts, allLabel) {
    return [{ v: '', n: allLabel }].concat(bands.map(function (b) {
      return { v: b, n: b + '（' + (counts[b] || 0) + '）' };
    }));
  }

  function num0(v) { const n = Number(v); return (v === '' || v === null || v === undefined || !isFinite(n)) ? null : n; }

  /** 主队/客队水位（用「上盘水位 + 下盘水位」按上盘方还原） */
  function homeAwayWater(r, inp) {
    const up = num0(inp.openWater), low = num0(inp.openWaterLow);
    if (up === null && low === null) return { h: null, a: null, sum: null };
    const upHome = r.upSide === '主队';
    const upAway = r.upSide === '客队';
    let h = null, a = null;
    if (up !== null && low !== null) {
      h = upHome ? up : (upAway ? low : up);
      a = upHome ? low : (upAway ? up : low);
    } else {
      h = up; a = null;
    }
    const sum = (up !== null && low !== null) ? Math.round((up + low) * 100) / 100 : null;
    return { h: h, a: a, sum: sum };
  }

  function allRecordsCard(rs) {
    const isMob = !!(window.App && window.App.isMobile && window.App.isMobile());
    const c = U.el('div', { class: 'card' });
    c.appendChild(U.el('h2', {}, [document.createTextNode('全部记录'),
      U.el('span', { class: 'hint', text: '可筛选 / 分页 · 含主客队水位 / 推荐方向 / 投注热门' })]));

    /* ---- 筛选条：联赛 / 投注热门 / 结果 / 场景 / 初盘 / 终盘 / 主队水位 / 客队水位 / 每页 ---- */
    const fRow = isMob
      ? U.el('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px', marginBottom: '8px' } })
      : U.el('div', { class: 'row', style: { marginBottom: '8px', alignItems: 'flex-end', flexWrap: 'wrap' } });

    const wa0 = function (x) { return homeAwayWater(x.r, x.rec.inp); };
    const cLg = countBy(rs, function (x) { return x.rec.inp.league || '（空）'; });
    const cHot = countBy(rs, function (x) { return (x.rec.inp.hot && String(x.rec.inp.hot) !== '') ? 'hot' : 'normal'; });
    const cRes = countBy(rs, function (x) {
      const a = x.r.actual || '';
      return a === '赢盘' ? 'win' : a === '输盘' ? 'lose' : a === '走水' ? 'push' : 'open';
    });
    const cScene = countBy(rs, function (x) { return x.r.scene || '（无）'; });
    const cOpen = countBy(rs, function (x) { return hcpBand(num0(x.rec.inp.open)); });
    const cClose = countBy(rs, function (x) { return hcpBand(num0(x.rec.inp.close)); });
    const cHw = countBy(rs, function (x) { return wBand(wa0(x).h); });
    const cAw = countBy(rs, function (x) { return wBand(wa0(x).a); });

    // ① 联赛
    fRow.appendChild(U.field('联赛', U.select(
      [{ v: '', n: '全部（' + rs.length + '）' }].concat(
        Object.keys(cLg).sort(function (a, b) { return cLg[b] - cLg[a]; })
          .map(function (l) { return { v: l === '（空）' ? '__EMPTY__' : l, n: l + '（' + cLg[l] + '）' }; })
      ), DS.lg, function (v) { DS.lg = v; DS.page = 1; window.App.refresh(); },
      { style: { minWidth: '124px' } })));

    // ② 投注热门
    fRow.appendChild(U.field('投注热门', U.select([
      { v: 'all', n: '全部（' + rs.length + '）' },
      { v: 'hot', n: '🔥 仅热门（' + (cHot.hot || 0) + '）' },
      { v: 'normal', n: '仅非热门（' + (cHot.normal || 0) + '）' },
    ], DS.hot, function (v) { DS.hot = v; DS.page = 1; window.App.refresh(); },
      { style: { minWidth: '128px' } })));

    // ③ 结果
    fRow.appendChild(U.field('结果', U.select([
      { v: 'all', n: '全部（' + rs.length + '）' },
      { v: 'open', n: '待开奖（' + (cRes.open || 0) + '）' },
      { v: 'win', n: '上盘赢盘（' + (cRes.win || 0) + '）' },
      { v: 'lose', n: '上盘输盘（' + (cRes.lose || 0) + '）' },
      { v: 'push', n: '走水（' + (cRes.push || 0) + '）' },
    ], DS.res, function (v) { DS.res = v; DS.page = 1; window.App.refresh(); },
      { style: { minWidth: '122px' } })));

    // ④ 场景 / 水档
    fRow.appendChild(U.field('场景 / 水档', U.select(
      [{ v: '', n: '全部' }].concat(
        Object.keys(cScene).sort(function (a, b) { return cScene[b] - cScene[a]; })
          .map(function (k) { return { v: k, n: k + '（' + cScene[k] + '）' }; })
      ), DS.scene, function (v) { DS.scene = v; DS.page = 1; window.App.refresh(); },
      { style: { minWidth: '212px' } })));

    // ⑤ 机构初盘
    fRow.appendChild(U.field('机构初盘', U.select(bandOpts(HCP_BANDS, cOpen, '全部'),
      DS.openBand, function (v) { DS.openBand = v; DS.page = 1; window.App.refresh(); },
      { style: { minWidth: '146px' } })));

    // ⑥ 机构终盘
    fRow.appendChild(U.field('机构终盘', U.select(bandOpts(HCP_BANDS, cClose, '全部'),
      DS.closeBand, function (v) { DS.closeBand = v; DS.page = 1; window.App.refresh(); },
      { style: { minWidth: '146px' } })));

    // ⑦ 主队水位
    fRow.appendChild(U.field('主队水位', U.select(bandOpts(W_BANDS, cHw, '全部'),
      DS.hwBand, function (v) { DS.hwBand = v; DS.page = 1; window.App.refresh(); },
      { style: { minWidth: '128px' } })));

    // ⑧ 客队水位
    fRow.appendChild(U.field('客队水位', U.select(bandOpts(W_BANDS, cAw, '全部'),
      DS.awBand, function (v) { DS.awBand = v; DS.page = 1; window.App.refresh(); },
      { style: { minWidth: '128px' } })));

    // ⑨ 每页
    fRow.appendChild(U.field('每页', U.select(
      [20, 50, 100, 200].map(function (n) { return { v: String(n), n: n + ' 场' }; }),
      String(DS.size), function (v) { DS.size = Number(v); DS.page = 1; window.App.refresh(); },
      { style: { minWidth: '84px' } })));

    fRow.appendChild(U.btn('重置筛选', function () {
      DS.lg = ''; DS.hot = 'all'; DS.res = 'all'; DS.scene = '';
      DS.openBand = ''; DS.closeBand = ''; DS.hwBand = ''; DS.awBand = ''; DS.page = 1;
      window.App.refresh();
    }, 'sm ghost'));

    c.appendChild(fRow);

    /* ---- 过滤 ---- */
    const list = rs.filter(function (x) {
      const inp = x.rec.inp, r = x.r;
      const wa = wa0(x);
      if (DS.lg) {
        const lg = inp.league || '（空）';
        if (DS.lg === '__EMPTY__' ? lg !== '（空）' : lg !== DS.lg) return false;
      }
      if (DS.hot !== 'all') {
        const isHot = !!(inp.hot && String(inp.hot) !== '');
        if (DS.hot === 'hot' && !isHot) return false;
        if (DS.hot === 'normal' && isHot) return false;
      }
      if (DS.res !== 'all') {
        const a = r.actual || '';
        if (DS.res === 'open' && a) return false;
        if (DS.res === 'win' && a !== '赢盘') return false;
        if (DS.res === 'lose' && a !== '输盘') return false;
        if (DS.res === 'push' && a !== '走水') return false;
      }
      if (DS.scene && (r.scene || '（无）') !== DS.scene) return false;
      if (DS.openBand && hcpBand(num0(inp.open)) !== DS.openBand) return false;
      if (DS.closeBand && hcpBand(num0(inp.close)) !== DS.closeBand) return false;
      if (DS.hwBand && wBand(wa.h) !== DS.hwBand) return false;
      if (DS.awBand && wBand(wa.a) !== DS.awBand) return false;
      return true;
    });

    /* ---- 分页（总数 → 页码）---- */
    const total = list.length;
    const pages = Math.max(1, Math.ceil(total / DS.size));
    if (DS.page > pages) DS.page = pages;
    if (DS.page < 1) DS.page = 1;
    const shown = list.slice((DS.page - 1) * DS.size, DS.page * DS.size);

    c.appendChild(U.el('div', {
      class: 'mini', style: { margin: '2px 0 8px' },
      text: '共 ' + total + ' 场（全部 ' + rs.length + ' 场）　第 ' + DS.page + ' / ' + pages + ' 页' +
        (DS.hot === 'hot' ? '　🔥 热门 ' + rs.filter(function (x) { return x.rec.inp.hot && String(x.rec.inp.hot) !== ''; }).length + ' 场' : '')
    }));

    const cols = [
      { k: 'seq', n: '#', w: '44px' },
      { k: 'league', n: '联赛', w: '52px' },
      { k: 'round', n: '轮次', w: '44px' },
      { k: 'match', n: '对阵', w: '146px' },
      { k: 'hot', n: '热门', w: '44px' },
      { k: 'core', n: '本心实力盘', w: '136px' },
      { k: 'up', n: '初盘/终盘', w: '118px' },
      { k: 'hwa', n: '主队水位 初/终', w: '104px' },
      { k: 'awa', n: '客队水位 初/终', w: '104px' },
      { k: 'sum', n: '两边和', w: '58px' },
      { k: 'water', n: '上盘水位 初/终', w: '104px' },
      { k: 'tag', n: '深/浅开', w: '56px' },
      { k: 'scene', n: '场景', w: '168px' },
      { k: 'dir', n: '推荐方向', w: '132px' },
      { k: 'sc', n: '比分', w: '54px' },
      { k: 'act', n: '结果', w: '58px' },
    ];

    const rows = shown.map(function (x) {
      const inp = x.rec.inp, r = x.r;
      const sd = C.sideOf(r, C.store.LIB);
      const wa = homeAwayWater(r, inp);
      const upHome = r.upSide === '主队';
      const lowC = num0(inp.closeWaterLow);
      const upC = num0(inp.closeWater);
      // 主/客 的终盘水位（同理按上盘方还原）
      const hC = (upC === null && lowC === null) ? null
        : (upHome ? upC : (r.upSide === '客队' ? lowC : upC));
      const aC = (upC === null && lowC === null) ? null
        : (upHome ? lowC : (r.upSide === '客队' ? upC : lowC));
      const f2 = function (v) { return (v === null || v === undefined) ? '—' : U.fmt(v, 2); };
      return {
        seq: x.rec.seq,
        league: inp.league || '',
        round: (inp.round === undefined || inp.round === '') ? '' : inp.round,
        match: (inp.home || '?') + ' vs ' + (inp.away || '?'),
        hot: (inp.hot && String(inp.hot) !== '') ? U.pill('🔥', 'warn') : '',
        core: '<span class="pill info">' + U.esc(r.corePanText || '') + '</span>' +
          (r.crit ? '<span class="mini"> 临界</span>' : ''),
        up: f2(num0(inp.open)) + ' / ' + f2(num0(inp.close)),
        hwa: f2(wa.h) + ' / ' + f2(hC),
        awa: f2(wa.a) + ' / ' + f2(aC),
        sum: f2(wa.sum),
        water: f2(num0(inp.openWater)) + ' / ' + f2(upC) + (r.upSide && r.upSide !== '平手' ? '<span class="mini">(' + r.upSide + ')</span>' : ''),
        tag: r.Q || '',
        scene: '<span class="ellip" title="' + U.esc(r.scene) + '">' + U.esc(r.scene) + '</span>',
        dir: sd.dir === 'none' ? '<span class="mini">不参与</span>' : U.esc(sd.team + '（' + sd.side + '）'),
        sc: inp.scoreText || '',
        act: r.actual ? (r.actual === '赢盘' ? U.pill('赢盘', 'ok') : r.actual === '输盘' ? U.pill('输盘', 'bad') : U.pill('走水', 'mute'))
          : '<span class="mini">待开奖</span>',
      };
    });

    if (!rows.length) {
      c.appendChild(U.note('没有符合条件的记录。试试「重置筛选」。', 'warn'));
    } else if (isMob) {
      /* ★ v15.23 手机端：16 列的宽表在手机上没法看 → 改成一场一张卡 */
      const listBox = U.el('div', { class: 'rec-list' });
      shown.forEach(function (x) {
        const inp = x.rec.inp, r = x.r;
        const sd = C.sideOf(r, C.store.LIB);
        const wa = homeAwayWater(r, inp);
        const isHot = !!(inp.hot && String(inp.hot) !== '');
        const item = U.el('div', { class: 'rec-item' + (isHot ? ' hot' : '') });

        const r1 = U.el('div', { class: 'r1' });
        r1.appendChild(U.el('span', { style: { color: 'var(--acc)' }, text: '#' + x.rec.seq }));
        if (isHot) r1.appendChild(U.el('span', { class: 'hot-tag', text: '🔥热门' }));
        r1.appendChild(U.el('span', {
          text: (inp.league || '') + '　第' + ((inp.round === undefined || inp.round === '') ? '?' : inp.round) + '轮',
          style: { color: 'var(--txt-2)', fontWeight: '500' }
        }));
        r1.appendChild(U.el('span', { style: { flex: '1 1 auto' } }));
        if (r.actual) {
          r1.appendChild(U.el('span', {
            class: 'pill ' + (r.actual === '赢盘' ? 'ok' : r.actual === '输盘' ? 'bad' : 'mute'),
            text: r.actual + (inp.scoreText ? ' ' + inp.scoreText : '')
          }));
        } else {
          r1.appendChild(U.el('span', { class: 'pill mute', text: '待开奖' }));
        }
        item.appendChild(r1);

        item.appendChild(U.el('div', {
          class: 'r2', style: { fontWeight: '600', color: 'var(--txt)' },
          text: (inp.home || '?') + ' vs ' + (inp.away || '?')
        }));

        const f2 = function (v) { return (v === null || v === undefined) ? '—' : U.fmt(v, 2); };
        item.appendChild(U.el('div', {
          class: 'r3',
          text: '本心 ' + (r.corePanText || '—') +
            '　初/终 ' + f2(num0(inp.open)) + '/' + f2(num0(inp.close))
        }));
        const upHome2 = (r.upSide === '主队');
        const upC2 = num0(inp.closeWater), lowC2 = num0(inp.closeWaterLow);
        const hC2 = (upC2 === null && lowC2 === null) ? null
          : (upHome2 ? upC2 : (r.upSide === '客队' ? lowC2 : upC2));
        const aC2 = (upC2 === null && lowC2 === null) ? null
          : (upHome2 ? lowC2 : (r.upSide === '客队' ? upC2 : lowC2));
        item.appendChild(U.el('div', {
          class: 'r3',
          text: '主水 ' + f2(wa.h) + '/' + f2(hC2) + '　客水 ' + f2(wa.a) + '/' + f2(aC2) + '　和 ' + f2(wa.sum)
        }));
        item.appendChild(U.el('div', {
          class: 'r3',
          text: (r.Q || '—') + ' · ' + (r.scene || '—')
        }));
        item.appendChild(U.el('div', {
          class: 'r3',
          text: '推荐：' + (sd.dir === 'none' ? '不参与' : (sd.team + '（' + sd.side + '）'))
        }));
        listBox.appendChild(item);
      });
      c.appendChild(listBox);
    } else {
      c.appendChild(U.el('div', { html: U.table(cols, rows), style: { maxHeight: '62vh', overflow: 'auto' } }));
    }

    /* ---- 翻页 ---- */
    if (pages > 1) {
      const pg = U.el('div', { class: 'row', style: { marginTop: '8px', alignItems: 'center' } });
      pg.appendChild(U.btn('« 首页', function () { DS.page = 1; window.App.refresh(); }, 'sm ghost'));
      pg.appendChild(U.btn('‹ 上一页', function () { DS.page = Math.max(1, DS.page - 1); window.App.refresh(); }, 'sm'));
      pg.appendChild(U.el('span', { class: 'mini', text: DS.page + ' / ' + pages }));
      pg.appendChild(U.btn('下一页 ›', function () { DS.page = Math.min(pages, DS.page + 1); window.App.refresh(); }, 'sm'));
      pg.appendChild(U.btn('末页 »', function () { DS.page = pages; window.App.refresh(); }, 'sm ghost'));
      const jump = U.el('input', { type: 'number', min: '1', max: String(pages), style: { width: '70px' } });
      pg.appendChild(U.btn('跳到', function () {
        const v = Math.max(1, Math.min(pages, Number(jump.value) || 1));
        DS.page = v; window.App.refresh();
      }, 'sm ghost'));
      pg.appendChild(jump);
      c.appendChild(pg);
    }

    return c;
  }

  /* -------------------------------------------------------------- 记录库体检 */
  const MISS_LABEL = {
    hADGames: '主队近6场实际场次', aADGames: '客队近6场实际场次',
    league: '联赛（不在映射表里）', open: '机构初盘', openWater: '初盘水位',
  };
  function dataAuditCard() {
    const box = U.el('div', { class: 'card' });
    box.appendChild(U.el('h2', {}, [document.createTextNode('记录库体检'),
      U.el('span', { class: 'hint', text: '查缺失的关键字段' })]));
    const list = C.auditRows();
    if (!list.length) {
      box.appendChild(U.note('✅ 所有记录的关键字段齐全（联赛 / 机构初盘 / 初盘水位 / 近 6 场实际场次）。', 'ok'));
      return box;
    }
    box.appendChild(U.note('下面这些记录缺关键字段，<b>算出来的结论会不准</b>：<br>' +
      '· 缺「近 6 场实际场次」→ 程序按近 6 场非空槽位数估算，心盘会偏；<br>' +
      '· 缺「初盘水位」→ 水档判成「未知」，<b>八大场景直接判不出来</b>（这种场次请务必补上，或在录入页手动指定上盘方）。', 'warn'));
    const tw = U.el('div', { class: 'tw' });
    const tb = U.el('table');
    tb.innerHTML = '<thead><tr><th>#</th><th>比赛</th><th>缺失字段</th>' +
      '<th>主队近6场实际场次</th><th>客队近6场实际场次</th><th>非空槽位</th></tr></thead>';
    const bd = U.el('tbody');
    list.forEach(function (a) {
      const tr = U.el('tr');
      tr.appendChild(U.el('td', { text: a.seq }));
      tr.appendChild(U.el('td', { text: a.label }));
      tr.appendChild(U.el('td', { html: a.miss.map(function (m) {
        return U.pill(MISS_LABEL[m] || m, 'warn');
      }).join(' ') }));
      ['hADGames', 'aADGames'].forEach(function (k) {
        const td = U.el('td');
        if (a.miss.indexOf(k) >= 0) {
          const i = U.el('input', {
            type: 'number', step: '1', min: '0', style: { width: '80px' },
            placeholder: String(k === 'hADGames' ? a.slotsH : a.slotsA),
          });
          i.addEventListener('change', function () {
            a.rec.inp[k] = i.value === '' ? '' : Number(i.value);
            C.saveRows();
            U.toast('已更新 #' + a.seq + ' 的「' + (k === 'hADGames' ? '主队' : '客队') + '近6场实际场次」', 'ok');
            window.App.refresh();
          });
          td.appendChild(i);
        } else {
          td.appendChild(U.el('span', { class: 'mini', text: String(a.rec.inp[k]) }));
        }
        tr.appendChild(td);
      });
      tr.appendChild(U.el('td', { class: 'mini', text: '主 ' + a.slotsH + ' / 客 ' + a.slotsA }));
      bd.appendChild(tr);
    });
    tb.appendChild(bd);
    tw.appendChild(tb);
    box.appendChild(tw);
    const r = U.el('div', { class: 'row' });
    r.appendChild(U.btn('一键补齐（用出厂样例里存的已知值）', function () {
      const n = C.migrateRows();
      U.toast(n ? '已补齐 ' + n + ' 个字段' : '没有可自动补齐的字段', n ? 'ok' : 'warn');
      window.App.refresh();
    }, 'pri'));
    r.appendChild(U.btn('刷新', function () { window.App.refresh(); }, 'ghost'));
    box.appendChild(r);
    return box;
  }

  /* --------------------------------------------------------------- 页面注册 */
  window.App.register({
    id: 'dash', title: '数据总览', icon: '▦', group: '总览',
    desc: '一眼看清样本量、上盘赢盘率、强信号表现，当前生效的核心系数，以及记录库里有没有缺关键字段。',
    render: renderDash,
  });

  window.Dash = { results: results, dataAuditCard: dataAuditCard };
  /* 兼容旧引用 */
  window.Effects = window.Dash;
})();
