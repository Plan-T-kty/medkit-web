/* 서류 종류 정의 — 2년간 만든 서류를 만든 순서대로. 양식 파일은 tpl/<tpl>.hwp */
(function (root) {
  'use strict';
  /* 본문(글 묶음·표 묶음) → 양식에 넣을 문단 목록.
     글: '# 제목'(또는 hre에 맞는 줄)은 소제목(h), 나머지는 본문 줄(d).  표: 표 모양(styles)에 맞춰 제목 줄·구분 줄·내용 줄로 나눈다. */
  function vis(s) { var best = 0; String(s == null ? '' : s).split('\n').forEach(function (ln) { var k = 0; for (var i = 0; i < ln.length; i++) k += ln.charCodeAt(i) > 0x2E7F ? 2 : 1; if (k > best) best = k; }); return best; }
  function textItems(text, f) {
    return String(text == null ? '' : text).replace(/\r/g, '').split('\n').map(function (ln) {
      var isH = /^#\s*/.test(ln) || !!(f.hre && f.hre.test(ln)), t = ln.replace(/^#\s*/, '');
      return isH ? { v: 'h', t: (f.hpre && !/^\s/.test(t) ? f.hpre : '') + t } : { v: 'd', t: (t && f.dpre && !/^\s/.test(t) ? f.dpre : '') + t };
    });
  }
  /* 저장된 값(예전의 한 덩어리 글 또는 묶음 목록)을 묶음 목록으로. 예전 글에서 'a | b' 줄은 표가 된다 */
  function toBlocks(v) {
    if (Array.isArray(v)) return v.length ? v : [{ t: 'text', s: '' }];
    var lines = String(v == null ? '' : v).replace(/\r/g, '').split('\n'), out = [], buf = [], i = 0;
    function flush() { if (buf.length) { out.push({ t: 'text', s: buf.join('\n') }); buf = []; } }
    while (i < lines.length) {
      if (lines[i].indexOf('|') >= 0) {
        flush(); var rows = [];
        while (i < lines.length && lines[i].indexOf('|') >= 0) { rows.push(lines[i].split('|').map(function (x) { return x.trim().replace(/\s*\/\/\s*/g, '\n'); })); i++; }
        out.push({ t: 'table', title: '', head: true, cells: rows });
      } else buf.push(lines[i++]);
    }
    flush();
    return out.length ? out : [{ t: 'text', s: '' }];
  }
  function cleanCells(cells) {   // 끝의 빈 줄·빈 칸을 빼고 네모로 맞춘다(적어도 두 칸)
    var rows = (cells || []).map(function (r) { return (r || []).map(function (x) { return x == null ? '' : String(x); }); }), n = 2;
    while (rows.length && !rows[rows.length - 1].some(function (x) { return x.trim(); })) rows.pop();
    rows.forEach(function (r) { for (var k = r.length; k > n; k--) if (r[k - 1].trim()) { n = k; break; } });
    return rows.map(function (r) { r = r.slice(0, n); while (r.length < n) r.push(''); return r; });
  }
  function styleOf(f, b) { var list = f.styles || [{ id: 't', name: '표', head: true }], st = list[0]; list.forEach(function (x) { if (x.id === b.style) st = x; }); return st; }
  function tableItems(b, f) {
    var st = styleOf(f, b), cells = cleanCells(b.cells), out = [];
    if (!cells.length) return out;
    var n = cells[0].length, w = st.w && st.w.length === n ? st.w : null, k;
    if (!w) {   // 칸 너비: 칸마다 가장 긴 낱말이 쪼개지지 않을 만큼은 먼저 주고, 남는 너비를 내용 길이에 비례해 나눈다
      var tw = st.tw || 30000, pt = (st.pt || 10) / 10, pad = st.pad || 1250, need = [], len = [], sumNeed = 0, sumLen = 0;
      for (k = 0; k < n; k++) {
        var word = 0, vl = 4;
        cells.forEach(function (r) {
          String(r[k]).split(/\s+/).forEach(function (x) { var ww = 0; for (var q = 0; q < x.length; q++) { var c = x.charCodeAt(q); ww += c >= 0x1100 ? 1000 : (c >= 48 && c <= 57) || (c >= 65 && c <= 122) ? 720 : 480; } if (ww > word) word = ww; });
          vl = Math.max(vl, Math.min(vis(r[k]), 40));
        });
        need[k] = Math.min(word * pt, tw * 0.6) + pad; len[k] = vl; sumNeed += need[k]; sumLen += vl;
      }
      w = need.map(function (x, q) { return Math.max(1, Math.round(sumNeed <= tw ? x + (tw - sumNeed) * len[q] / sumLen : x / sumNeed * tw)); });
    }
    var useHead = !!st.head && b.head !== false, head = useHead ? cells[0] : null, body = useHead ? cells.slice(1) : cells, title = String(b.title || '').trim();
    function row(r) { return { a: r[0], r: r.slice(1), w: w }; }
    if (title && !st.title) out.push({ v: 'd', t: title });
    var last = st.last && body.length ? [row(body.pop())] : [];   // 마지막 줄의 모양(굵은 아래 테두리)이 따로 있는 표
    out.push({ v: st.id, wide: !!st.wide, titles: title && st.title ? [title] : [], heads: head ? [row(head)] : [], rows: body.map(row), last: last });
    return out;
  }
  function parseBody(v, f) {
    var out = [];
    if (f.table === false) out = textItems(v, f);
    else toBlocks(v).forEach(function (b) { out = out.concat(b.t === 'table' ? tableItems(b, f) : textItems(b.s, f)); });
    while (out.length > 1 && out[out.length - 1].v === 'd' && !out[out.length - 1].t) out.pop();
    if (!out.length) out = [{ v: 'd', t: '' }];
    if (f.first) {   // 두 단이 시작되는 줄: 본문의 첫 줄, 그리고 쪽 너비 표(한 단 구역) 바로 뒤의 줄
      for (var k = out.length - 1; k >= 0; k--) {
        if (!(k === 0 || out[k - 1].wide) || out[k].wide) continue;
        if (out[k].v === 'h') out[k].v = 'h0'; else if (out[k].v === 'd') out[k].v = 'd0'; else out.splice(k, 0, { v: 'd0', t: '' });
      }
      var z = -1;   // 쪽 너비 표 앞에서 끝나는 두 단 구역은 양쪽 단 높이를 맞춘다(배분 다단)
      out.forEach(function (it, n) { if (it.wide) { if (z >= 0) out[z].v += 'b'; z = -1; } else if (it.v === 'h0' || it.v === 'd0') z = n; });
    }
    return out;
  }
  function parseLines(text, f) {
    var lines = String(text || '').replace(/\r/g, '').split('\n');
    while (lines.length > 1 && !lines[lines.length - 1].trim()) lines.pop();
    return lines.map(function (t) { return (t && f.pre && !/^\s/.test(t) ? f.pre : '') + t; });
  }
  function num(s) { var m = String(s == null ? '' : s).replace(/[,\s원]/g, ''); return /^-?\d+(\.\d+)?$/.test(m) ? Number(m) : null; }
  function comma(n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  function won(s) { var n = num(s); return n == null ? String(s || '') : comma(n) + ' 원'; }
  function sum(rows) { var t = 0, any = false; (rows || []).forEach(function (r) { var n = num(r.amount); if (n != null) { t += n; any = true; } }); return any ? comma(t) + ' 원' : ''; }
  function j() { return Array.prototype.filter.call(arguments, function (x) { return x != null && String(x).trim() !== ''; }).join(' '); }

  /* 입력값 → 양식에 넣을 값 (그림은 따로) */
  function fillData(f, vals, c) {
    var d = {};
    f.fields.forEach(function (x) {
      if (!x.k || x.type === 'image') return;
      var v = vals[x.k];
      if (x.type === 'body') d[x.k] = parseBody(v, x);
      else if (x.type === 'lines') d[x.k] = parseLines(v, x);
      else if (x.type === 'check') d[x.k] = v == null ? true : (v !== false && v !== 'false' && v !== 0);
      else if (x.type === 'rows') d[x.k] = (v || []).filter(function (r) { return x.cols.some(function (cl) { return String(r[cl.k] == null ? '' : r[cl.k]).trim(); }); }).map(function (r) { var o = {}; x.cols.forEach(function (cl) { o[cl.k] = r[cl.k] == null ? '' : String(r[cl.k]); }); return o; });
      else d[x.k] = v == null ? '' : String(v);
    });
    if (f.toData) d = f.toData(d, c || {}) || d;
    return d;
  }
  /* 예전 판에서 만든 서류를 지금 칸에 맞춘다: 옮길 값은 옮기고, 새로 생긴 칸에는 기본값을 넣는다 */
  function upgrade(f, vals, c, me) {
    if (f.migrate) f.migrate(vals);
    f.fields.forEach(function (x) { if (x.k && x.def && vals[x.k] === undefined) vals[x.k] = x.def(c || {}, me); });
    return vals;
  }
  var PERSON = '담당';
  /* 국기 그림 틀: 순서지의 국기 자리 비율. 비율이 다른 국기는 자르지 않고, 남는 곳은 그 칸의 바탕색으로 채운다 */
  var FLAG = { w: 1150, h: 600, bg: '#B2B2B2' };
  /* 모임 자료의 표 모양 — 원본(25.5.11 팀장 모임)에 있던 표 네 가지 */
  var MEET_TABLES = [
    { id: 't1', name: '명단 표 (제목 줄 + 구분 줄)', title: true, head: true, last: true, tw: 28785, pad: 1250 },
    { id: 't2', name: '조 편성 표 (첫 칸 좁게)', head: true, w: [7110, 27895], tw: 35005, pad: 500 },
    { id: 't3', name: '점검표 (쪽 너비로 넓게)', head: true, wide: true, w: [26605, 13590, 31985], tw: 72180, pt: 11, pad: 1950 },
    { id: 't4', name: '일정표 (제목 줄, 구분 줄 없음)', title: true, head: false, w: [6500, 20910, 7510], tw: 34920, pad: 1250 }
  ];
  function meet(kind) {
    return [
      { k: 'title', label: '선교 이름', def: function (c) { return j(c.no ? '제' + c.no + '차' : '', (c.parts || '').replace(/[·‧∙]/g, ', '), '선교'); } },
      { k: 'kind', label: '모임 이름', def: function () { return kind; } },
      { k: 'subtitle', label: '기간·지역', def: function (c) { return j(c.period, c.place, '-'); } },
      { k: 'when', label: '일자 및 장소', ph: '27.5.9 13:00 701호' },
      { k: 'pray1', label: '시작 기도', half: true }, { k: 'pray2', label: '마침 기도', half: true },
      { k: 'attendees', label: '참석자' },
      { k: 'body', label: '안건', type: 'body', first: true, hre: /^\d+\.\s/, styles: MEET_TABLES, rows: 8, ph: '1. 팀원 명단\n- 미발권자 확인\n\n2. 비행편\n- 인천 -> 현지 : 07:50 -> 10:50' }
    ];
  }
  var FORMS = [
    { id: 'meeting', name: '준비 모임 자료', when: '선교 준비 시작', tpl: 'leaders', hint: '모임 자료 양식 그대로(가로 용지, 위에 머리 표, 아래 두 단)에 준비 모임 내용을 넣습니다.', fields: meet('준비 모임') },
    { id: 'plan', name: '선교 계획서·예산안', when: '1월 무렵', tpl: 'plan', hint: '개요와 예산표, 일정을 한 장으로 정리합니다. 합계는 자동으로 계산됩니다.',
      fields: [
        { k: 'title', label: '제목', def: function (c) { return '< ' + j(c.year ? c.year + '년' : '', c.no ? '제' + c.no + '차' : '', c.place, '단기선교') + ' >'; } },
        { sec: '개요' },
        { k: 'm_attend', label: '참석자' }, { k: 'm_where', label: '장소 및 일자', ph: '7층 목회자실, 2027.01.17 일' },
        { k: 'm_place', label: '선교지', half: true, def: function (c) { return c.place || ''; } }, { k: 'm_who', label: '선교사', half: true },
        { k: 'm_period', label: '일자', def: function (c) { return c.period || ''; } },
        { k: 'm_dept', label: '참가 부서', def: function (c) { return c.parts || ''; } }, { k: 'm_work', label: '사역 내용' },
        { k: 'm_members', label: '참가 명단 (예정)', half: true }, { k: 'm_pastor', label: '인솔목회자', half: true, def: function (c) { return c.pastor || ''; } },
        { sec: '예산안 (첫째 쪽)' },
        { k: 'income', label: '수입', type: 'rows', cols: [{ k: 'name', label: '과목' }, { k: 'desc', label: '적요' }, { k: 'amount', label: '예산(원)', money: true }, { k: 'note', label: '비고' }], def: function () { return [{ name: '개인부담금' }, { name: '교회지원' }, { name: '후원금' }]; } },
        { k: 'dom', label: '지출 — 국내', type: 'rows', cols: [{ k: 'name', label: '과목' }, { k: 'desc', label: '적요' }, { k: 'amount', label: '예산(원)', money: true }, { k: 'note', label: '비고' }], def: function () { return [{ name: '항공료' }, { name: '약품,의료재' }, { name: '선교 준비 및 기타 비용' }]; } },
        { k: 'local', label: '지출 — 현지', type: 'rows', cols: [{ k: 'name', label: '과목' }, { k: 'desc', label: '적요' }, { k: 'amount', label: '예산(원)', money: true }, { k: 'note', label: '비고' }], def: function () { return [{ name: '숙박비' }, { name: '교통비' }, { name: '현지사역비' }, { name: '예비비' }]; } },
        { sec: '선교일정 (둘째 쪽)' },
        { k: 'sched', label: '일정 줄 (□ 로 시작하면 굵은 줄)', type: 'body', table: false, hre: /^□/, rows: 4, def: function (c) { return ['□ 기간 : ' + (c.period || ''), '□ 항공 스케쥴', '  - 출국편: ', '  - 입국편: '].join('\n'); } },
        { k: 'days_title', label: '왼쪽 일정표 제목', def: function () { return ' □ 선교 세부 일정'; } },
        { k: 'days', label: '왼쪽 일정표', type: 'rows', cols: [{ k: 'd', label: '일' }, { k: 'where', label: '지역' }, { k: 'what', label: '주요일정' }] },
        { k: 'days2_title', label: '오른쪽 일정표 제목' },
        { k: 'days2', label: '오른쪽 일정표 (비우면 왼쪽 일정을 둘로 나눠 넣습니다)', type: 'rows', cols: [{ k: 'd', label: '일' }, { k: 'where', label: '지역' }, { k: 'what', label: '주요일정' }] },
        { k: 'days2_note', label: '오른쪽 표 아래 알림', type: 'lines', rows: 2 },
        { k: 'etc', label: '기타', type: 'lines', rows: 5, ph: '- 현수막 제작\n- ' }
      ],
      migrate: function (v) {   // 1.1 판에서 쓰던 '개요' 한 덩어리 글과 '일정·기타' 글을 새 칸으로 옮긴다
        var M = [[/^참석자\s*:\s*/, 'm_attend'], [/^장소 및 일자\s*:\s*/, 'm_where'], [/^선교지\s*:\s*/, 'm_place'], [/^선교사\s*:\s*/, 'm_who'], [/^일자\s*:\s*/, 'm_period'], [/^참가 부서\s*:\s*/, 'm_dept'], [/^사역 내용\s*:\s*/, 'm_work'], [/^참가 명단[^:]*:\s*/, 'm_members'], [/^인솔\s*목회자\s*:\s*/, 'm_pastor']];
        if (typeof v.meta === 'string' && v.m_attend === undefined) {
          v.meta.split('\n').forEach(function (ln) { M.forEach(function (m) { if (m[0].test(ln) && v[m[1]] === undefined) v[m[1]] = ln.replace(m[0], ''); }); });
          M.forEach(function (m) { if (v[m[1]] === undefined) v[m[1]] = ''; });
        }
        if (typeof v.body === 'string' && v.sched === undefined) {
          var sched = [], etc = [], days = [], inEtc = false;
          v.body.split('\n').forEach(function (ln) {
            if (/^\[기타\]/.test(ln)) { inEtc = true; return; }
            if (/^\[선교일정\]/.test(ln)) return;
            if (ln.indexOf('|') >= 0) { var c = ln.split('|').map(function (x) { return x.trim().replace(/\s*\/\/\s*/g, '\n'); }); if (c[0] !== '일' && c.join('')) days.push({ d: c[0] || '', where: c[1] || '', what: c.slice(2).join(' ') }); return; }
            (inEtc ? etc : sched).push(ln);
          });
          v.sched = sched.join('\n'); v.etc = etc.join('\n'); if (v.days === undefined) v.days = days;
        }
      },
      toData: function (d) {
        ['income', 'dom', 'local'].forEach(function (k) { d[k] = (d[k] || []).map(function (r) { return { name: r.name || '', desc: r.desc || '', amount: won(r.amount), note: r.note || '' }; }); });
        d.income_total = sum(d.income); d.dom_total = sum(d.dom); d.local_total = sum(d.local);
        d.spend_total = sum((d.dom || []).concat(d.local || []));
        if (!(d.days2 || []).length && (d.days || []).length > 3) {   // 오른쪽 표를 비워 두면 일정을 좌우로 나눈다
          var half = Math.ceil(d.days.length / 2);
          d.days2 = d.days.slice(half); d.days = d.days.slice(0, half);
          if (!String(d.days2_title || '').trim()) d.days2_title = String(d.days_title || '').replace(/\s+$/, '') + ' (이어서)';
        }
        return d;
      } },
    { id: 'leaders', name: '팀장 모임 자료', when: '2월 ~ 5월, 모임마다', tpl: 'leaders', hint: '가로 용지, 위에 머리 표, 아래 두 단. 안건을 적고 표는 ‘+ 표’로 넣습니다(엑셀 파일·붙여넣기 가능).', fields: meet('팀장 선교 준비 모임') },
    { id: 'proposal', name: '제안서', when: '필요할 때', tpl: 'proposal', hint: '단장·부장께 올리는 제안을 정리합니다.',
      fields: [
        { k: 'title', label: '제목', def: function (c) { return j(c.no ? '제 ' + c.no + '차' : '', c.place, '단기 선교 제안서'); } },
        { k: 'note', label: '머리말(없으면 비움)', ph: '(단장님, 1~3번은 금일 컨펌을 부탁드립니다.)' },
        { k: 'body', label: '제안 내용', type: 'body', hre: /^\d+\.\s/, styles: [{ id: 't', name: '표', head: true, tw: 53292, pad: 1250 }], rows: 8, ph: '1. 제안 제목\n(1) 내용' },
        { k: 'by', label: '제안자', def: function (c, me) { return me || ''; } }
      ] },
    { id: 'order', name: '전체 기도회 순서지', when: '6월 ~ 출발 전, 매주', tpl: 'order', hint: '표지·순서·광고·찬송가·성경 봉독까지 한 번에 채웁니다.',
      fields: [
        { k: 'datetime', label: '일시', ph: '2027년 07월 04일 오후 2시' },
        { k: 'place', label: '장소', ph: '202호' },
        { k: 'title', label: '표지 제목', def: function (c) { return j(c.year, c.church, c.place, '단기선교') + (c.parts ? ' - ' + c.parts + ' -' : ''); } },
        { k: 'period', label: '기간', def: function (c) { return c.period || ''; } },
        { k: 'region', label: '지역', def: function (c) { return c.place ? c.place + ' 지역' : ''; } },
        { k: 'theme', label: '주제', def: function (c) { return c.theme ? c.theme + (c.themeRef ? ' (' + c.themeRef + ')' : '') : ''; } },
        { k: 'verse', label: '주제 말씀', type: 'area', rows: 2, def: function (c) { return c.verse || ''; } },
        { sec: '1부 경건회' },
        { k: 'hymn', label: '찬양', half: true, ph: '찬송가 191장' }, { k: 'p_hymn', label: '찬양 ' + PERSON, half: true },
        { k: 'scripture', label: '성경봉독', half: true, ph: '시편 113편' }, { k: 'p_reading', label: '봉독 ' + PERSON, half: true },
        { k: 'sermon', label: '말씀 제목', half: true }, { k: 'p_sermon', label: '말씀 ' + PERSON, half: true },
        { k: 'p_creed', label: '사도신경', half: true, def: function () { return '다같이'; } }, { k: 'p_prayer', label: '기도 ' + PERSON, half: true },
        { k: 'p_unison', label: '합심기도', half: true, def: function () { return '다같이'; } }, { k: 'p_benediction', label: '축도', half: true },
        { sec: '2부 선교훈련' },
        { k: 'training', label: '선교훈련 내용', half: true }, { k: 'p_training', label: '훈련 ' + PERSON, half: true },
        { k: 'p_closing', label: '마침기도', half: true },
        { sec: '광고·악보·성경 본문' },
        { k: 'notices', label: '광고', type: 'body', table: false, hre: /^[•◎■●]/, rows: 8, ph: '• 참가비 추가 부담금 입금 안내\n ⇨ 계좌번호: \n• 수하물 안내\n  - 개인짐 : 기내 반입용 캐리어' },
        { k: 'score', label: '찬송가 악보 그림', type: 'image', bin: 'BIN0001.jpg', w: 1427, h: 2103 },
        { k: 'verses', label: '성경 봉독 본문', type: 'lines', rows: 8, ph: '1 절 본문\n2 절 본문' },
        { k: 'flag', label: '선교지 국기 그림', type: 'image', bin: 'BIN0004.jpg', w: FLAG.w, h: FLAG.h, bg: FLAG.bg, common: 'flag' },
        { sec: '표지 아래 로고 (넣을 것만 고르기)' },
        { k: 'logo_church', label: '교회 로고', type: 'check', def: function (c) { return c.logo_church !== false; } },
        { k: 'logo_partner', label: '협력 기관 로고 (글로벌사랑나눔)', type: 'check', def: function (c) { return c.logo_partner !== false; } }
      ] },
    { id: 'pledge', name: '단기선교 참여자 서약서', when: '전체 모임 초반', tpl: 'pledge', hint: '선교지와 기간만 넣으면 배포용 서약서가 됩니다.',
      fields: [
        { k: 'region', label: '선교국 및 장소', def: function (c) { return c.place || ''; } },
        { k: 'period', label: '선교 기간', def: function (c) { var y = c.year || '20  '; return y + '  년    월    일 ~ ' + y + '  년    월    일'; } },
        { k: 'theme', label: '주제 문구', def: function (c) { return c.theme ? '“' + c.theme + '”' + (c.themeRef ? '(' + c.themeRef + ')' : '') : ''; } },
        { k: 'mission', label: '선교 이름', def: function (c) { return j(c.place, c.parts, '단기선교'); } },
        { k: 'to', label: '받는 이', def: function (c) { return j('말씀삶 공동체', c.church, '담임목사 귀하'); } }
      ] },
    { id: 'labels', name: '화물 번호표', when: '화물 보내기 전', tpl: 'labels', hint: '시작·끝 번호만 넣으면 한 줄에 두 장씩 번호표가 나옵니다.',
      fields: [
        { k: 'from', label: '시작 번호', type: 'number', half: true, def: function () { return '1'; } },
        { k: 'to', label: '끝 번호', type: 'number', half: true, def: function () { return '16'; } }
      ],
      toData: function (d) {
        var a = parseInt(d.from, 10) || 1, b = Math.min(parseInt(d.to, 10) || a, a + 399), rows = [];
        for (var n = a; n <= b; n += 2) rows.push({ a: String(n), b: n + 1 <= b ? String(n + 1) : '' });
        return { rows: rows };
      } },
    { id: 'report', name: '단기선교 결과보고서', when: '선교 직후', tpl: 'report', hint: '참여 인원, 날짜별 활동, 향후 계획과 보완점을 보고서 양식에 넣습니다.',
      fields: [
        { k: 'title', label: '제목', def: function (c) { return j(c.year, c.place, '단기선교'); } },
        { k: 'dept', label: '부서명', def: function (c) { return c.dept || ''; } },
        { k: 'period', label: '일정', def: function (c) { return c.period || ''; } },
        { k: 'pastor', label: '목회자', half: true, def: function (c) { return c.pastor || ''; } },
        { k: 'leader', label: '단장', half: true, def: function (c) { return c.leader || ''; } },
        { k: 'director', label: '선교부장', half: true, def: function (c) { return c.director || ''; } },
        { k: 'region', label: '선교지역', half: true, def: function (c) { return c.place || ''; } },
        { sec: '1. 선교팀 구성' },
        { k: 'team_summary', label: '국내 참여 인원 요약', ph: '( 목회 인솔 1명, 의료진 18, 미용 5, 다음세대 10, 총 34명)' },
        { k: 'team', label: '국내 참여 인원', type: 'rows', cols: [{ k: 'role', label: '구분' }, { k: 'names', label: '이름', area: true }], def: function () { return ['목회인솔', '단장', '선교부장', '진료 부장', '의료', '회계', '이미용', '말씀선교\n(다음세대)'].map(function (r) { return { role: r }; }); } },
        { k: 'local_summary', label: '현지 참여 인원 요약', ph: '( 선교사 4명 )' },
        { k: 'local', label: '현지 참여 인원', type: 'rows', cols: [{ k: 'role', label: '구분' }, { k: 'names', label: '내용', area: true }], def: function () { return [{ role: '현지선교사' }]; } },
        { sec: '2. 사역 내용 및 일정별 주요 활동' },
        { k: 'stats', label: '사역 통계', type: 'lines', pre: '   ', rows: 3, ph: '진료 : 총   명,  미용 :   명,  다음세대 :   명\n합계 :   명' },
        { k: 'days', label: '날짜별 활동', type: 'body', table: false, hre: /^\s*\d+\)\s/, hpre: '  ', dpre: '   ‧ ', rows: 14, ph: '1) 9월 12일 일요일\n11:00 – 교회 파송식\n18:40 – 인천공항 출발\n\n2) 9월 13일 월요일\n09:00 ~ 17:00 – 의료 ‧ 이미용 사역\n       ┌ 진료 : 174명' },
        { sec: '3. 보완할 점 및 건의사항' },
        { k: 'good', label: '잘된 점 및 보완할 사항', type: 'lines', pre: '   ‧ ', rows: 5 },
        { k: 'asks', label: '선교사 요구사항', type: 'lines', pre: '   ‧ ', rows: 3 },
        { sec: '4. 향후 계획' },
        { k: 'next', label: '차기년도 선교방향', type: 'lines', pre: '   ‧ ', rows: 3 },
        { k: 'follow', label: '후속조치', type: 'lines', pre: '   ‧ ', rows: 4 },
        { sec: '5. 재정보고 · 6. 첨부자료' },
        { k: 'finance', label: '재정보고', type: 'lines', pre: '  ', rows: 2, def: function () { return '- 별첨문서'; } },
        { k: 'attach', label: '첨부자료', type: 'lines', pre: '  ', rows: 2, def: function () { return '- 사진, 동영상'; } }
      ] },
    { id: 'annual', name: '사무총회 기관 보고', when: '12월', tpl: 'annual', hint: '올해 보고와 내년 계획을 교회 기관 보고 양식에 넣습니다.',
      fields: [
        { k: 'no', label: '사무총회 차수', half: true, ph: '59' },
        { k: 'org', label: '기관명', half: true, def: function () { return '의료선교부'; } },
        { k: 'year', label: '보고 연도', half: true, def: function () { return String(new Date().getFullYear()); } },
        { k: 'next', label: '계획 연도', half: true, def: function () { return String(new Date().getFullYear() + 1); } },
        { sec: 'A. 올해 보고' },
        { k: 'a_people', label: '인사보고', type: 'lines', pre: '    ', rows: 6, ph: '부장 :    부감 : \n회계 : \n서기 : ' },
        { k: 'carry', label: '이월금', half: true, money: true }, { k: 'income', label: '총수입', half: true, money: true },
        { k: 'spend', label: '총지출', half: true, money: true }, { k: 'balance', label: '잔액(비우면 자동)', half: true, money: true },
        { k: 'a_work', label: '사역보고', type: 'lines', pre: '   ', rows: 8, ph: '1) 해외 단기 선교\n   ▹선교 : \n   ▹기간 : \n   ▹참여 인원 : ' },
        { sec: 'B. 내년 계획' },
        { k: 'b_people', label: '인사계획', type: 'lines', pre: '    ', rows: 6 },
        { k: 'b_money', label: '재정계획', type: 'lines', pre: '   ', rows: 3 },
        { k: 'b_work', label: '사역계획', type: 'lines', pre: '  ', rows: 6 },
        { k: 'b_plan', label: '사역 일정표', type: 'rows', cols: [{ k: 'when', label: '시기' }, { k: 'what', label: '봉사 장소·내용', area: true }, { k: 'addr', label: '주소' }, { k: 'note', label: '비고' }], def: function () { return [{ when: '전반기' }, { when: '후반기' }]; } },
        { k: 'reporter', label: '보고자', half: true },
        { k: 'note', label: '맨 아래 안내문', ph: '※12월  일까지 행정실로 보내주세요.' }
      ],
      toData: function (d) {
        var c = num(d.carry), i = num(d.income), s = num(d.spend);
        ['carry', 'income', 'spend', 'balance'].forEach(function (k) { var n = num(d[k]); if (n != null) d[k] = comma(n); });
        if (!String(d.balance || '').trim() && i != null && s != null) d.balance = comma((c || 0) + i - s);
        return d;
      } }
  ];

  /* 체크리스트 기본 항목 (서류 처리 순서) */
  var CHECKS = [
    ['준비', '준비 모임 자료 작성', 'meeting'], ['준비', '선교 계획서·예산안 작성', 'plan'], ['준비', '팀원 연락처·명단 정리 (엑셀)', ''],
    ['준비', '팀장 모임 자료 작성 (모임마다)', 'leaders'], ['준비', '제안서 작성', 'proposal'], ['준비', '선교 피드백·체크리스트 정리 (엑셀)', ''],
    ['전체 모임', '전체 기도회 순서지 (매주)', 'order'], ['전체 모임', '서약서 제작·배포·회수', 'pledge'], ['전체 모임', '공지 카드·톡방 요약', ''],
    ['전체 모임', '기도제목·중보기도 카드, 릴레이 기도표', ''], ['전체 모임', '이름표·명찰', ''], ['전체 모임', '화물 번호표·주소 라벨', 'labels'],
    ['전체 모임', '특송 악보·현지어 발음 자료', ''], ['전체 모임', '가이드북 제작·인쇄', ''], ['전체 모임', '명단 최종 리스트 (인원 체크표·보험·방 배정)', ''], ['전체 모임', '의약품 목록 정리', ''],
    ['선교 후', '단기선교 결과보고서', 'report'], ['선교 후', '사무총회 기관 보고 (12월)', 'annual'], ['선교 후', '감사 인사·후원 보고', '']
  ];
  var PHASES = ['준비', '전체 모임', '선교 후', '기타'];
  var COMMON = [
    { k: 'church', label: '교회 이름', def: '성락성결교회' }, { k: 'no', label: '차수', half: true, ph: '27' }, { k: 'year', label: '연도', half: true, ph: '2027' },
    { k: 'country', label: '선교지 나라 (고르면 국기가 자동으로 들어갑니다)', type: 'country' },
    { k: 'place', label: '선교지 (서류에 적히는 이름)', ph: '나라 (지역)' }, { k: 'period', label: '기간', ph: '9.12 (일) ~ 9.18 (토)' },
    { k: 'parts', label: '사역', ph: '의료·이미용·다음세대' }, { k: 'dept', label: '부서명', ph: '의료 ‧ 이미용 ‧ 다음세대 선교단' },
    { k: 'theme', label: '주제', half: true, ph: '예수님의 증인들' }, { k: 'themeRef', label: '주제 말씀 장절', half: true, ph: '행 1:8' },
    { k: 'verse', label: '주제 말씀 본문', type: 'area', rows: 2 },
    { k: 'pastor', label: '인솔 목회자', half: true }, { k: 'leader', label: '단장', half: true }, { k: 'director', label: '선교부장', half: true },
    { k: 'flag', label: '국기 그림 (나라를 고르면 자동, 다른 그림으로 바꿀 수도 있음)', type: 'image', w: FLAG.w, h: FLAG.h, bg: FLAG.bg },
    { sec: '순서지 로고 (새 순서지의 기본값, 서류마다 바꿀 수 있음)' },
    { k: 'logo_church', label: '교회 로고 넣기', type: 'check', def: true },
    { k: 'logo_partner', label: '협력 기관 로고 넣기 (글로벌사랑나눔)', type: 'check', def: true }
  ];
  /* 나라 목록 (국기 그림은 flags/<코드>.png) */
  var COUNTRIES = 'gh:가나,ga:가봉,gy:가이아나,gm:감비아,gt:과테말라,gd:그레나다,gr:그리스,gn:기니,gw:기니비사우,na:나미비아,nr:나우루,ng:나이지리아,ss:남수단,za:남아프리카공화국,nl:네덜란드,np:네팔,no:노르웨이,nz:뉴질랜드,ne:니제르,ni:니카라과,tw:대만,kr:대한민국,dk:덴마크,dm:도미니카 연방,do:도미니카 공화국,de:독일,tl:동티모르,la:라오스,lr:라이베리아,lv:라트비아,ru:러시아,lb:레바논,ls:레소토,ro:루마니아,lu:룩셈부르크,rw:르완다,ly:리비아,lt:리투아니아,li:리히텐슈타인,mg:마다가스카르,mh:마셜 제도,mo:마카오,mw:말라위,my:말레이시아,ml:말리,mx:멕시코,mc:모나코,ma:모로코,mu:모리셔스,mr:모리타니,mz:모잠비크,me:몬테네그로,md:몰도바,mv:몰디브,mt:몰타,mn:몽골,us:미국,mm:미얀마,fm:미크로네시아,vu:바누아투,bh:바레인,bb:바베이도스,va:바티칸,bs:바하마,bd:방글라데시,bj:베냉,ve:베네수엘라,vn:베트남,be:벨기에,by:벨라루스,bz:벨리즈,ba:보스니아 헤르체고비나,bw:보츠와나,bo:볼리비아,bi:부룬디,bf:부르키나파소,bt:부탄,mk:북마케도니아,kp:북한,bg:불가리아,br:브라질,bn:브루나이,ws:사모아,sa:사우디아라비아,sm:산마리노,st:상투메 프린시페,sn:세네갈,rs:세르비아,sc:세이셸,lc:세인트루시아,vc:세인트빈센트 그레나딘,kn:세인트키츠 네비스,so:소말리아,sb:솔로몬 제도,sd:수단,sr:수리남,lk:스리랑카,se:스웨덴,ch:스위스,es:스페인,sk:슬로바키아,si:슬로베니아,sy:시리아,sl:시에라리온,sg:싱가포르,ae:아랍에미리트,am:아르메니아,ar:아르헨티나,is:아이슬란드,ht:아이티,ie:아일랜드,az:아제르바이잔,af:아프가니스탄,ad:안도라,al:알바니아,dz:알제리,ao:앙골라,ag:앤티가 바부다,er:에리트레아,sz:에스와티니,ee:에스토니아,ec:에콰도르,et:에티오피아,sv:엘살바도르,gb:영국,ye:예멘,om:오만,at:오스트리아,hn:온두라스,jo:요르단,ug:우간다,uy:우루과이,uz:우즈베키스탄,ua:우크라이나,iq:이라크,ir:이란,il:이스라엘,eg:이집트,it:이탈리아,in:인도,id:인도네시아,jp:일본,jm:자메이카,zm:잠비아,gq:적도 기니,ge:조지아,cn:중국,cf:중앙아프리카공화국,dj:지부티,zw:짐바브웨,td:차드,cz:체코,cl:칠레,cm:카메룬,cv:카보베르데,kz:카자흐스탄,qa:카타르,kh:캄보디아,ca:캐나다,ke:케냐,km:코모로,xk:코소보,cr:코스타리카,ci:코트디부아르,co:콜롬비아,cg:콩고공화국,cd:콩고민주공화국,cu:쿠바,kw:쿠웨이트,hr:크로아티아,kg:키르기스스탄,ki:키리바시,cy:키프로스,tj:타지키스탄,tz:탄자니아,th:태국,tg:토고,to:통가,tm:투르크메니스탄,tv:투발루,tn:튀니지,tr:튀르키예,tt:트리니다드 토바고,pa:파나마,py:파라과이,pk:파키스탄,pg:파푸아뉴기니,pw:팔라우,ps:팔레스타인,pe:페루,pt:포르투갈,pl:폴란드,fr:프랑스,fj:피지,fi:핀란드,ph:필리핀,hu:헝가리,au:호주,hk:홍콩'.split(',').map(function (x) { return x.split(':'); }).sort(function (a, b) { return a[1].localeCompare(b[1], 'ko'); });
  root.SEORYU = { FORMS: FORMS, CHECKS: CHECKS, PHASES: PHASES, COMMON: COMMON, COUNTRIES: COUNTRIES, FLAG: FLAG, parseBody: parseBody, parseLines: parseLines, toBlocks: toBlocks, styleOf: styleOf, fillData: fillData, upgrade: upgrade };
  if (typeof module === 'object' && module.exports) module.exports = root.SEORYU;
})(typeof self !== 'undefined' ? self : this);
