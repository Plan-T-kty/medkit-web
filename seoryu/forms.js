/* 서류 종류 정의 — 2년간 만든 서류를 만든 순서대로. 양식 파일은 tpl/<tpl>.hwp */
(function (root) {
  'use strict';
  /* 본문 글 → 문단 목록. 규칙: '# 제목'(또는 hre에 맞는 줄)은 소제목, 'a | b | c' 줄이 이어지면 표(첫 줄이 제목 줄), 나머지는 본문 줄 */
  function parseBody(text, f) {
    var lines = String(text || '').replace(/\r/g, '').split('\n'), out = [], i = 0;
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    while (i < lines.length) {
      var ln = lines[i];
      if (f.table !== false && ln.indexOf('|') >= 0) {
        var rows = [];
        while (i < lines.length && lines[i].indexOf('|') >= 0) { rows.push(lines[i].split('|').map(function (s) { return s.trim().replace(/\s*\/\/\s*/g, '\n'); })); i++; }
        var n = 0; rows.forEach(function (r) { n = Math.max(n, r.length); });
        rows.forEach(function (r) { while (r.length < n) r.push(''); });
        out.push({ v: 't', head: rows[0], rows: rows.slice(1).map(function (r) { return { c: r }; }) });
        continue;
      }
      var isH = /^#\s*/.test(ln) || !!(f.hre && f.hre.test(ln)), t = ln.replace(/^#\s*/, '');
      if (isH) out.push({ v: 'h', t: (f.hpre && !/^\s/.test(t) ? f.hpre : '') + t });
      else out.push({ v: 'd', t: (t && f.dpre && !/^\s/.test(t) ? f.dpre : '') + t });
      i++;
    }
    return out.length ? out : [{ v: 'd', t: '' }];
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

  var PERSON = '담당';
  var FORMS = [
    { id: 'meeting', name: '준비 모임 회의록', when: '선교 준비 시작', tpl: 'meeting', hint: '첫 준비 모임 내용을 회의록으로 남깁니다.',
      fields: [
        { k: 'title', label: '제목', def: function (c) { return j(c.no ? c.no + '차' : '', c.place, '단기선교 준비 모임'); } },
        { k: 'when', label: '일자', ph: '2026.12.20. 오전 9시 30분' },
        { k: 'attendees', label: '참석자', ph: '이름을 쉼표로 구분' },
        { k: 'body', label: '내용', type: 'body', table: false, hre: /^\d+\.\s/, rows: 12, ph: '1. 안건 제목\n내용 줄\n내용 줄\n\n2. 결론\n내용 줄' }
      ] },
    { id: 'plan', name: '선교 계획서·예산안', when: '1월 무렵', tpl: 'plan', hint: '개요와 예산표, 일정을 한 장으로 정리합니다. 합계는 자동으로 계산됩니다.',
      fields: [
        { k: 'title', label: '제목', def: function (c) { return '< ' + j(c.year ? c.year + '년' : '', c.no ? '제' + c.no + '차' : '', c.place, '단기선교') + ' >'; } },
        { k: 'meta', label: '개요', type: 'lines', rows: 9, def: function (c) { return ['참석자 : ', '장소 및 일자 : ', '', '선교지: ' + (c.place || ''), '선교사: ', '일자: ' + (c.period || ''), '', '참가 부서 : ' + (c.parts || ''), '사역 내용 : ', '참가 명단 (예정) : ', '인솔목회자 : ' + (c.pastor || '')].join('\n'); } },
        { k: 'income', label: '수입', type: 'rows', cols: [{ k: 'name', label: '과목' }, { k: 'desc', label: '적요' }, { k: 'amount', label: '예산(원)', money: true }, { k: 'note', label: '비고' }], def: function () { return [{ name: '개인부담금' }, { name: '교회지원' }, { name: '후원금' }]; } },
        { k: 'dom', label: '지출 — 국내', type: 'rows', cols: [{ k: 'name', label: '과목' }, { k: 'desc', label: '적요' }, { k: 'amount', label: '예산(원)', money: true }, { k: 'note', label: '비고' }], def: function () { return [{ name: '항공료' }, { name: '약품,의료재' }, { name: '선교 준비 및 기타 비용' }]; } },
        { k: 'local', label: '지출 — 현지', type: 'rows', cols: [{ k: 'name', label: '과목' }, { k: 'desc', label: '적요' }, { k: 'amount', label: '예산(원)', money: true }, { k: 'note', label: '비고' }], def: function () { return [{ name: '숙박비' }, { name: '교통비' }, { name: '현지사역비' }, { name: '예비비' }]; } },
        { k: 'body', label: '일정·기타', type: 'body', hre: /^\[.*\]\s*$/, rows: 10, def: function (c) { return ['[선교일정]', '□ 기간 : ' + (c.period || ''), '일 | 지역 | 주요일정', ' |  | ', '[기타]', '- '].join('\n'); } }
      ],
      toData: function (d) {
        ['income', 'dom', 'local'].forEach(function (k) { d[k] = (d[k] || []).map(function (r) { return { name: r.name || '', desc: r.desc || '', amount: won(r.amount), note: r.note || '' }; }); });
        d.income_total = sum(d.income); d.dom_total = sum(d.dom); d.local_total = sum(d.local);
        d.spend_total = sum((d.dom || []).concat(d.local || []));
        return d;
      } },
    { id: 'leaders', name: '팀장 모임 자료', when: '2월 ~ 5월, 모임마다', tpl: 'leaders', hint: '안건을 적으면 양식에 맞춰 들어갑니다. 표는 칸 사이에 | 를 넣으세요.',
      fields: [
        { k: 'title', label: '선교 이름', def: function (c) { return j(c.no ? '제' + c.no + '차' : '', (c.parts || '').replace(/[·‧∙]/g, ', '), '선교'); } },
        { k: 'kind', label: '모임 이름', def: function () { return '팀장 선교 준비 모임'; } },
        { k: 'subtitle', label: '기간·지역', def: function (c) { return j(c.period, c.place, '-'); } },
        { k: 'when', label: '일자 및 장소', ph: '27.5.9 13:00 701호' },
        { k: 'pray1', label: '시작 기도' }, { k: 'pray2', label: '마침 기도' },
        { k: 'attendees', label: '참석자' },
        { k: 'body', label: '안건', type: 'body', hre: /^\d+\.\s/, rows: 14, ph: '1. 팀원 명단\n- 미발권자 확인\n의료 (3) | 이미용 (2) | 다음세대 (2)\n홍길동 | 김영희 | 이철수\n\n2. 비행편\n- 인천 -> 현지 : 07:50 -> 10:50' }
      ] },
    { id: 'proposal', name: '제안서', when: '필요할 때', tpl: 'proposal', hint: '단장·부장께 올리는 제안을 정리합니다.',
      fields: [
        { k: 'title', label: '제목', def: function (c) { return j(c.no ? '제 ' + c.no + '차' : '', c.place, '단기 선교 제안서'); } },
        { k: 'note', label: '머리말(없으면 비움)', ph: '(단장님, 1~3번은 금일 컨펌을 부탁드립니다.)' },
        { k: 'body', label: '제안 내용', type: 'body', hre: /^\d+\.\s/, rows: 14, ph: '1. 제안 제목\n(1) 내용\n역할 | 인원\n박스 제작 | 4명' },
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
        { k: 'flag', label: '선교지 국기 그림', type: 'image', bin: 'BIN0004.jpg', w: 1200, h: 600, common: 'flag' },
        { k: 'logo1', type: 'image', bin: 'BIN0002.jpg', w: 492, h: 200, common: 'logo1', hidden: true },
        { k: 'logo2', type: 'image', bin: 'BIN0003.jpg', w: 738, h: 200, common: 'logo2', hidden: true }
      ] },
    { id: 'pledge', name: '단기선교 참여자 서약서', when: '전체 모임 초반', tpl: 'pledge', hint: '선교지와 기간만 넣으면 배포용 서약서가 됩니다.',
      fields: [
        { k: 'region', label: '선교국 및 장소', def: function (c) { return c.place || ''; } },
        { k: 'period', label: '선교 기간', def: function (c) { var y = c.year || '20  '; return y + '  년    월    일 ~ ' + y + '  년    월    일'; } },
        { k: 'theme', label: '주제 문구', def: function (c) { return c.theme ? '“' + c.theme + '”' + (c.themeRef ? '(' + c.themeRef + ')' : '') : ''; } },
        { k: 'mission', label: '선교 이름', def: function (c) { return j(c.place, c.parts, '단기선교'); } },
        { k: 'to', label: '받는 이', def: function (c) { return j(c.church, '담임목사 귀하'); } }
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
        { k: 'title', label: '제목', def: function (c) { return j(c.year ? c.year + '년도' : '', '단기선교 결과보고서'); } },
        { k: 'dept', label: '부서명', def: function (c) { return c.dept || ''; } },
        { k: 'period', label: '일정', def: function (c) { return c.period || ''; } },
        { k: 'pastor', label: '목회자', half: true, def: function (c) { return c.pastor || ''; } },
        { k: 'leader', label: '단장', half: true, def: function (c) { return c.leader || ''; } },
        { k: 'director', label: '선교부장', half: true, def: function (c) { return c.director || ''; } },
        { k: 'region', label: '선교지역', half: true, def: function (c) { return c.place || ''; } },
        { sec: '1. 참여 인원' },
        { k: 'team_summary', label: '국내 참여 인원 요약', ph: '( 목회 인솔 1명, 의료진 18, 미용 5, 다음세대 10, 총 34명)' },
        { k: 'team', label: '국내 참여 인원', type: 'rows', cols: [{ k: 'role', label: '구분' }, { k: 'names', label: '이름', area: true }], def: function () { return ['목회인솔', '단장', '선교부장', '진료 부장', '의료', '회계', '이미용', '말씀선교\n(다음세대)'].map(function (r) { return { role: r }; }); } },
        { k: 'local_summary', label: '현지 참여 인원 요약', ph: '( 선교사 4명 )' },
        { k: 'local', label: '현지 참여 인원', type: 'rows', cols: [{ k: 'role', label: '구분' }, { k: 'names', label: '내용', area: true }], def: function () { return [{ role: '현지선교사' }]; } },
        { sec: '2. 사역 내용 및 일정별 주요 활동' },
        { k: 'stats', label: '사역 통계', type: 'lines', pre: '   ', rows: 3, ph: '진료 : 총   명,  미용 :   명,  다음세대 :   명\n합계 :   명' },
        { k: 'days', label: '날짜별 활동', type: 'body', table: false, hre: /^\s*\d+\)\s/, hpre: '  ', dpre: '   ‧ ', rows: 14, ph: '1) 9월 12일 일요일\n11:00 – 교회 파송식\n18:40 – 인천공항 출발\n\n2) 9월 13일 월요일\n09:00 ~ 17:00 – 의료 ‧ 이미용 사역\n       ┌ 진료 : 174명' },
        { sec: '3. 향후 계획' },
        { k: 'next', label: '차기년도 선교방향', type: 'lines', pre: '   ‧ ', rows: 3 },
        { k: 'follow', label: '후속조치', type: 'lines', pre: '   ‧ ', rows: 3 },
        { sec: '4. 보완할 점 및 건의사항' },
        { k: 'good', label: '잘된 점 및 보완할 사항', type: 'lines', pre: '   ‧ ', rows: 5 },
        { k: 'asks', label: '선교사 요구사항', type: 'lines', pre: '   ‧ ', rows: 3 }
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
    ['준비', '준비 모임 회의록 작성', 'meeting'], ['준비', '선교 계획서·예산안 작성', 'plan'], ['준비', '팀원 연락처·명단 정리 (엑셀)', ''],
    ['준비', '팀장 모임 자료 작성 (모임마다)', 'leaders'], ['준비', '제안서 작성', 'proposal'], ['준비', '선교 피드백·체크리스트 정리 (엑셀)', ''],
    ['전체 모임', '전체 기도회 순서지 (매주)', 'order'], ['전체 모임', '서약서 제작·배포·회수', 'pledge'], ['전체 모임', '공지 카드·톡방 요약', ''],
    ['전체 모임', '기도제목·중보기도 카드, 릴레이 기도표', ''], ['전체 모임', '이름표·명찰', ''], ['전체 모임', '화물 번호표·주소 라벨', 'labels'],
    ['전체 모임', '특송 악보·현지어 발음 자료', ''], ['전체 모임', '가이드북 제작·인쇄', ''], ['전체 모임', '명단 최종 리스트 (인원 체크표·보험·방 배정)', ''], ['전체 모임', '의약품 목록 정리', ''],
    ['선교 후', '단기선교 결과보고서', 'report'], ['선교 후', '사무총회 기관 보고 (12월)', 'annual'], ['선교 후', '감사 인사·후원 보고', '']
  ];
  var PHASES = ['준비', '전체 모임', '선교 후', '기타'];
  var COMMON = [
    { k: 'church', label: '교회 이름', ph: '○○교회' }, { k: 'no', label: '차수', half: true, ph: '27' }, { k: 'year', label: '연도', half: true, ph: '2027' },
    { k: 'place', label: '선교지', ph: '나라 (지역)' }, { k: 'period', label: '기간', ph: '9.12 (일) ~ 9.18 (토)' },
    { k: 'parts', label: '사역', ph: '의료·이미용·다음세대' }, { k: 'dept', label: '부서명', ph: '의료 ‧ 이미용 ‧ 다음세대 선교단' },
    { k: 'theme', label: '주제', half: true, ph: '예수님의 증인들' }, { k: 'themeRef', label: '주제 말씀 장절', half: true, ph: '행 1:8' },
    { k: 'verse', label: '주제 말씀 본문', type: 'area', rows: 2 },
    { k: 'pastor', label: '인솔 목회자', half: true }, { k: 'leader', label: '단장', half: true }, { k: 'director', label: '선교부장', half: true },
    { k: 'flag', label: '선교지 국기 그림', type: 'image', w: 1200, h: 600 },
    { k: 'logo1', label: '교회 로고 (순서지 아래 왼쪽)', type: 'image', w: 492, h: 200 }, { k: 'logo2', label: '협력 기관 로고 (순서지 아래 오른쪽)', type: 'image', w: 738, h: 200 }
  ];
  root.SEORYU = { FORMS: FORMS, CHECKS: CHECKS, PHASES: PHASES, COMMON: COMMON, parseBody: parseBody, parseLines: parseLines };
  if (typeof module === 'object' && module.exports) module.exports = root.SEORYU;
})(typeof self !== 'undefined' ? self : this);
