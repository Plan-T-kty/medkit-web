/* 선교 서류 — 내용만 넣으면 양식(한글·워드)으로 만들어 주고, 서류 처리 체크리스트를 팀과 함께 쓰는 웹앱 */
(function () {
  'use strict';
  var S = SEORYU, FORMS = S.FORMS, VERSION = '1.4.0', KEY = 'seoryu.db', SEED_AT = '2026-01-01T00:00:00.000Z';
  var NATIVE = window.SeoryuNative || null;   // 안드로이드 앱(APK) 안에서 열렸을 때만 있다
  var WEB_URL = 'https://plan-t-kty.github.io/medkit-web/seoryu/';   // 앱에서 만드는 초대 링크는 웹 버전 주소로 (앱에서는 로그인 화면에 붙여 넣는다)
  var MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', bmp: 'image/bmp', gif: 'image/gif' };
  var $ = function (q, el) { return (el || document).querySelector(q); };
  function h(tag, props) {
    var el = document.createElement(tag), k;
    for (k in (props || {})) {
      var v = props[k];
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v; else if (k === 'text') el.textContent = v; else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v); else if (k === 'style') el.style.cssText = v; else if (k in el && k !== 'list') el[k] = v; else el.setAttribute(k, v);
    }
    for (var i = 2; i < arguments.length; i++) { var c = arguments[i]; if (c == null || c === false) continue; (Array.isArray(c) ? c : [c]).forEach(function (x) { if (x != null && x !== false) el.appendChild(typeof x === 'string' ? document.createTextNode(x) : x); }); }
    return el;
  }
  function toast(msg, act, fn) {   // act·fn: 알림 안의 단추(예: 되돌리기)
    var t = $('#toast'); t.textContent = msg; t.classList.toggle('act', !!act);
    if (act) t.appendChild(h('button', { type: 'button', text: act, onclick: function () { t.classList.remove('on', 'act'); fn(); } }));
    t.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(function () { t.classList.remove('on', 'act'); }, act ? 6000 : 2600);
  }
  function fmtDate(iso) { var d = new Date(iso); if (isNaN(d)) return ''; return (d.getMonth() + 1) + '.' + d.getDate() + ' ' + ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }
  function uid(p) { return p + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

  /* ---------------- 저장 ---------------- */
  var DB = (function () {
    try { var d = JSON.parse(localStorage.getItem(KEY) || 'null'); if (d && d.v === 1 && d.recs) { if (d.sync && !d.sync.url) d.sync = null; return d; } } catch (e) { }
    return { v: 1, recs: {}, sync: null, me: '', lastPull: 0 };
  })();
  function saveDB() { try { localStorage.setItem(KEY, JSON.stringify(DB)); } catch (e) { toast('이 기기의 저장 공간이 부족합니다'); } }
  function all(kind) { return Object.keys(DB.recs).map(function (k) { return DB.recs[k]; }).filter(function (r) { return r.kind === kind && !r.deleted; }); }
  function put(rec) { rec.updatedAt = new Date().toISOString(); rec.by = DB.me || rec.by || ''; rec.dirty = true; DB.recs[rec.id] = rec; saveDB(); queueSync(); }
  function info() {   // 공통 정보(비어 있는 칸은 기본값: 교회 이름 등)
    var r = DB.recs.info, d = (r && !r.deleted && r.data) || {}, out = {}, k;
    S.COMMON.forEach(function (f) { if (f.k && f.def !== undefined && typeof f.def !== 'function') out[f.k] = f.def; });
    for (k in d) if (d[k] != null && d[k] !== '') out[k] = d[k];
    return out;
  }
  function formOf(id) { for (var i = 0; i < FORMS.length; i++) if (FORMS[i].id === id) return FORMS[i]; return null; }
  if (!DB.seeded) {
    S.CHECKS.forEach(function (c, i) { var id = 'seed-' + ('0' + (i + 1)).slice(-2); if (!DB.recs[id]) DB.recs[id] = { id: id, kind: 'check', title: c[1], updatedAt: SEED_AT, by: '', data: { phase: c[0], text: c[1], doc: c[2], order: i + 1 } }; });
    DB.seeded = true; saveDB();
  }

  /* ---------------- 그림 (이 기기의 IndexedDB) ---------------- */
  var idb = null;
  function openIdb() { return new Promise(function (res, rej) { if (idb) return res(idb); var rq = indexedDB.open('seoryu', 1); rq.onupgradeneeded = function () { rq.result.createObjectStore('img', { keyPath: 'id' }); }; rq.onsuccess = function () { idb = rq.result; res(idb); }; rq.onerror = function () { rej(rq.error); }; }); }
  function imgGet(id) { return openIdb().then(function (db) { return new Promise(function (res) { var rq = db.transaction('img').objectStore('img').get(id); rq.onsuccess = function () { res(rq.result || null); }; rq.onerror = function () { res(null); }; }); }).catch(function () { return null; }); }
  function imgPut(o) { return openIdb().then(function (db) { return new Promise(function (res, rej) { var tx = db.transaction('img', 'readwrite'); tx.objectStore('img').put(o); tx.oncomplete = function () { res(o); }; tx.onerror = function () { rej(tx.error); }; }); }); }
  function hex(buf) { return Array.prototype.map.call(new Uint8Array(buf), function (x) { return ('0' + x.toString(16)).slice(-2); }).join(''); }
  function sha256(str) { return crypto.subtle.digest('SHA-256', new TextEncoder().encode(str)).then(hex); }
  /* 고른 그림을 양식의 그림 자리 크기(w×h)에 맞춘 JPG로 바꿔 저장한다(남는 곳은 흰색) */
  function importImage(file, w, hh, bg) {
    return new Promise(function (res, rej) { var url = URL.createObjectURL(file), im = new Image(); im.onload = function () { URL.revokeObjectURL(url); res(im); }; im.onerror = function () { URL.revokeObjectURL(url); rej(new Error('그림을 열 수 없습니다')); }; im.src = url; })
      .then(function (im) {
        var cv = document.createElement('canvas'); cv.width = w; cv.height = hh;
        var g = cv.getContext('2d'); g.fillStyle = bg || '#fff'; g.fillRect(0, 0, w, hh);
        var s = Math.min(w / im.naturalWidth, hh / im.naturalHeight), dw = im.naturalWidth * s, dh = im.naturalHeight * s;
        g.drawImage(im, (w - dw) / 2, (hh - dh) / 2, dw, dh);
        return new Promise(function (res) { cv.toBlob(res, 'image/jpeg', 0.88); });
      }).then(function (blob) { return blob.arrayBuffer(); }).then(function (buf) {
        var b = new Uint8Array(buf);
        if (b[2] === 0xFF && b[3] === 0xE0 && b[6] === 0x4A && b[7] === 0x46) { b[13] = 1; b[14] = 0; b[15] = 96; b[16] = 0; b[17] = 96; }   // 96dpi로 표시(한글이 그림 크기를 그대로 읽도록)
        return crypto.subtle.digest('SHA-1', b).then(function (d) { return imgPut({ id: 'i' + hex(d).slice(0, 20), data: b.buffer, up: false }); });
      });
  }
  function b64(bytes) { var s = ''; for (var i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s); }
  function unb64(str) { var s = atob(str), b = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); return b; }

  /* ---------------- 팀 공유 (약품 앱과 같은 Apps Script 서버) ---------------- */
  var syncing = false, syncAgain = false, syncTimer = null, syncErr = '', lastSync = 0;
  function call(action, payload, sy) {
    sy = sy || DB.sync;
    var body = { action: action }, k;
    if (sy.teamId) { body.team = sy.teamId; body.auth = sy.auth; }
    for (k in (payload || {})) body[k] = payload[k];
    return fetch(sy.url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) }).then(function (r) { return r.json(); });
  }
  function wire(r) { return { id: r.id, kind: r.kind, title: r.title || '', updatedAt: r.updatedAt, deleted: !!r.deleted, by: r.by || '', data: r.data || {} }; }
  function take(remote, force) {
    if (!remote || !remote.id || !remote.kind) return false;
    var cur = DB.recs[remote.id];
    if (cur && !force) { var tc = Date.parse(cur.updatedAt) || 0, tr = Date.parse(remote.updatedAt) || 0; if (tr <= tc) return false; }
    DB.recs[remote.id] = { id: remote.id, kind: remote.kind, title: remote.title || '', updatedAt: remote.updatedAt, deleted: !!remote.deleted, by: remote.by || '', data: remote.data || {} };
    return true;
  }
  function refImages() {
    var ids = {};
    Object.keys(DB.recs).forEach(function (k) {
      var r = DB.recs[k]; if (r.deleted || !r.data) return;
      if (r.kind === 'info') ['flag', 'logo1', 'logo2'].forEach(function (k) { if (r.data[k]) ids[r.data[k]] = 1; });
      if (r.kind === 'doc') { var f = formOf(r.data.form); if (f) f.fields.forEach(function (x) { var v = x.type === 'image' && r.data.values && r.data.values[x.k]; if (v) ids[v] = 1; }); }
    });
    return Object.keys(ids);
  }
  function syncImages() {
    return refImages().reduce(function (p, id) {
      return p.then(function () { return imgGet(id); }).then(function (o) {
        if (o && o.up) return null;
        if (o) return call('paperFile', { id: id, data: b64(new Uint8Array(o.data)) }).then(function (res) { if (res.ok) { o.up = true; return imgPut(o); } });
        return call('paperFileGet', { id: id }).then(function (res) { if (res.ok && res.data) return imgPut({ id: id, data: unb64(res.data).buffer, up: true }); });
      }).catch(function () { });
    }, Promise.resolve());
  }
  function queueSync() { paintState(); if (!DB.sync) return; clearTimeout(syncTimer); syncTimer = setTimeout(syncNow, 1500); }
  function syncNow() {
    if (!DB.sync) return Promise.resolve();
    if (syncing) { syncAgain = true; return Promise.resolve(); }
    syncing = true; clearTimeout(syncTimer); paintState();
    var dirty = Object.keys(DB.recs).map(function (k) { return DB.recs[k]; }).filter(function (r) { return r.dirty; }), sent = {};
    dirty.forEach(function (r) { sent[r.id] = r.updatedAt; });
    var changed = false;
    return (dirty.length ? call('paperPush', { records: dirty.map(wire) }) : Promise.resolve({ ok: true }))
      .then(function (res) {
        if (!res.ok) throw res;
        (res.applied || []).forEach(function (id) { var r = DB.recs[id]; if (r && r.updatedAt === sent[id]) delete r.dirty; });
        (res.rejected || []).forEach(function (x) { if (x.record && take(x.record, true)) changed = true; });
        return call('paperPull', { since: DB.lastPull || 0 });
      }).then(function (res) {
        if (!res.ok) throw res;
        (res.records || []).forEach(function (r) { if (take(r)) changed = true; });
        DB.lastPull = res.time || 0; DB.sync.old = false; saveDB(); syncErr = ''; lastSync = Date.now();
        return syncImages();
      }).catch(function (e) {
        var msg = String((e && (e.error || e.message)) || e);
        if (/unknown action/.test(msg)) { DB.sync.old = true; saveDB(); syncErr = ''; }
        else if (e && e.code === 'auth') syncErr = '다시 로그인해 주세요';
        else syncErr = '연결 안 됨';
      }).then(function () {
        syncing = false; paintState();
        if (changed && !editing) render();
        if (syncAgain) { syncAgain = false; queueSync(); }
      });
  }
  function paintState() {
    var el = $('#state'), n = Object.keys(DB.recs).filter(function (k) { return DB.recs[k].dirty; }).length, cls = '', txt;
    if (!DB.sync) txt = '이 기기에만 저장';
    else if (DB.sync.old) { cls = 'warn'; txt = '서버 업데이트 필요'; }
    else if (syncing) { cls = 'busy'; txt = '동기화 중'; }
    else if (syncErr) { cls = 'warn'; txt = syncErr; }
    else { cls = 'on'; txt = n ? '올리는 중 ' + n : '팀 공유 중'; }
    el.className = cls; el.lastChild.textContent = txt;
  }
  function login(url, id, pw, auth) {
    url = String(url || '').trim();
    if (/[?&]team=/.test(url)) { var q = new URLSearchParams(url.slice(url.indexOf('?') + 1)); url = q.get('team') || ''; if (!String(id || '').trim()) id = q.get('id') || ''; }   // 초대 링크를 통째로 붙인 경우
    id = String(id || '').trim().toLowerCase();
    if (!/^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)/.test(url)) return Promise.reject(new Error('서버 주소를 확인해 주세요'));
    if (!id) return Promise.reject(new Error('팀 아이디를 넣어 주세요'));
    return (auth ? Promise.resolve(auth) : sha256(id + ':' + pw)).then(function (a) {
      return call('teamLogin', { id: id, auth: a }, { url: url }).then(function (res) {
        if (!res.ok) throw new Error(res.error || '로그인하지 못했습니다');
        DB.sync = { url: url, teamId: res.team.id, auth: a, name: res.team.name || id }; DB.lastPull = 0;
        Object.keys(DB.recs).forEach(function (k) { var r = DB.recs[k]; if (!(r.kind === 'check' && r.updatedAt === SEED_AT)) r.dirty = true; });
        saveDB(); return syncNow();
      });
    });
  }
  function medkit() { try { var m = JSON.parse(localStorage.getItem('medkit.db') || 'null'), s = m && m.settings && m.settings.sync; if (s && /^https:/.test(s.url || '') && s.teamId && s.auth) return s; } catch (e) { } return null; }
  var invite = (function () { var q = new URLSearchParams(location.search), u = q.get('team'); if (!u) return null; try { history.replaceState(null, '', location.pathname); } catch (e) { } return { url: u, id: q.get('id') || '' }; })();

  /* ---------------- 서류 만들기 ---------------- */
  var tplCache = {};
  function tpl(name) { return tplCache[name] ? Promise.resolve(tplCache[name]) : fetch('tpl/' + name + '.hwp').then(function (r) { if (!r.ok) throw new Error('양식 파일을 불러오지 못했습니다'); return r.arrayBuffer(); }).then(function (b) { return (tplCache[name] = new Uint8Array(b)); }); }
  function build(rec) {
    var f = formOf(rec.data.form), c = info(), vals = S.upgrade(f, Object.assign({}, rec.data.values || {}), c, DB.me), d = S.fillData(f, vals, c), imgs = {}, jobs = [];
    f.fields.forEach(function (x) {
      if (x.type !== 'image') return;
      var id = vals[x.k] || (x.common && c[x.common]);
      if (id) jobs.push(imgGet(id).then(function (o) { if (o) imgs[x.bin] = new Uint8Array(o.data); }));
    });
    return Promise.all(jobs.concat([tpl(f.tpl)])).then(function (r) { return HwpFill.fill(r[r.length - 1], d, imgs); });
  }
  function fileName(rec, ext) { return ((rec.title || '서류').replace(/[\\/:*?"<>|]+/g, ' ').trim() || '서류') + '.' + ext; }
  function download(bytes, name, mime) {
    if (NATIVE) return nativeSave(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), name, mime);
    var a = h('a', { href: URL.createObjectURL(new Blob([bytes], { type: mime })), download: name }); document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 5000);
    return false;
  }
  function nativeSave(bytes, name, mime) {
    var res = String(NATIVE.save(name, mime, b64(bytes)) || '');
    if (res.indexOf('ok:') !== 0) { toast('파일을 저장하지 못했습니다'); return true; }
    var where = res.slice(3);
    openSheet([h('h3', { text: '파일을 만들었습니다' }), h('div', { style: 'font-weight:600;word-break:break-all', text: name }),
      h('div', { class: 'sub', style: 'margin:4px 0 14px', text: where ? '‘' + where.replace(/\/[^/]*$/, '') + '’ 폴더에도 저장했습니다.' : '열기나 보내기로 꺼내 쓰세요.' }),
      h('div', { class: 'row' }, h('button', { class: 'btn pri grow', type: 'button', text: '열기', onclick: function () { NATIVE.open(name, mime); } }),
        h('button', { class: 'btn soft grow', type: 'button', text: '보내기', onclick: function () { NATIVE.share(name, mime); } }), h('button', { class: 'btn', type: 'button', text: '닫기', onclick: closeSheet }))]);
    return true;
  }
  function run(btn, job) { var old = btn.textContent; btn.disabled = true; btn.textContent = '만드는 중…'; return job().catch(function (e) { toast((e && e.message) || '만들지 못했습니다'); if (window.console) console.error(e); }).then(function () { btn.disabled = false; btn.textContent = old; }); }
  function saveHwp(rec) { return build(rec).then(function (b) { if (!download(b, fileName(rec, 'hwp'), 'application/x-hwp')) toast('한글 파일을 받았습니다'); }); }
  function saveDocx(rec) { return build(rec).then(function (b) { return HwpConv.toDocx(HwpFill.open(b), JSZip); }).then(function (b) { if (!download(b, fileName(rec, 'docx'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')) toast('워드 파일을 받았습니다'); }); }
  function preview(rec) {
    return build(rec).then(function (b) {
      var urls = [], out = HwpConv.toHtml(HwpFill.open(b), { imageUrl: function (data, r) { if (!data) return null; var u = URL.createObjectURL(new Blob([data], { type: MIME[r.ext] || 'image/png' })); urls.push(u); return u; } });
      var pv = h('div', { id: 'pv' }), wrap = h('div'), zoom = function () { };
      wrap.innerHTML = out.html; pv.appendChild(wrap);
      openSheet([h('div', { class: 'row', style: 'margin-bottom:8px' }, h('div', { class: 'grow' }, h('h3', { style: 'margin:0', text: '미리보기' }), h('div', { class: 'sub', text: '줄 바꿈·쪽 나눔은 실제 파일과 조금 다를 수 있습니다' })),
        h('button', { class: 'btn sm', type: 'button', text: '−', title: '작게', onclick: function () { zoom(1 / 1.3); } }), h('button', { class: 'btn sm', type: 'button', text: '+', title: '크게', onclick: function () { zoom(1.3); } }),
        h('button', { class: 'btn sm', type: 'button', text: '닫기', onclick: closeSheet })), pv], true, function () { urls.forEach(function (u) { URL.revokeObjectURL(u); }); });
      var page = wrap.firstChild, fit = Math.min(1, (pv.clientWidth - 20) / out.width), s = fit;   // 처음에는 쪽 너비가 화면에 다 들어오게, + − 로 크기를 바꾼다
      // 일반 다단(배분이 아닌 단)은 한글처럼 왼쪽 단을 쪽 끝까지 채운 뒤 오른쪽으로 넘어가게 한다. 한 쪽에 다 못 담으면 그대로 둔다
      Array.prototype.forEach.call(page.querySelectorAll('[data-fill=auto]'), function (z) {
        var pgEl = z.parentNode, cs = getComputedStyle(pgEl), room = pgEl.getBoundingClientRect().top + parseFloat(cs.minHeight) - parseFloat(cs.paddingBottom) - z.getBoundingClientRect().top;
        if (z.nextElementSibling || room < 40) return;
        z.style.columnFill = 'auto'; z.style.height = Math.floor(room) + 'px';
        if (z.scrollWidth > z.clientWidth + 2) { z.style.columnFill = 'balance'; z.style.height = ''; }
      });
      page.style.transformOrigin = '0 0'; wrap.style.overflow = 'hidden';
      zoom = function (k) { s = Math.max(fit, Math.min(2, s * k)); page.style.transform = 'scale(' + s + ')'; wrap.style.width = Math.ceil(out.width * s) + 'px'; wrap.style.height = Math.ceil(page.offsetHeight * s) + 'px'; };
      zoom(1);
    });
  }

  /* ---------------- 화면 ---------------- */
  var tab = 'docs', editing = null, onlyLeft = false, sheetClose = null;
  function openSheet(kids, wide, onclose) { var sh = $('#sheet'); sh.className = wide ? 'wide' : ''; sh.innerHTML = ''; kids.forEach(function (k) { if (k) sh.appendChild(k); }); sheetClose = onclose || null; $('#mask').hidden = false; }
  function closeSheet() { $('#mask').hidden = true; $('#sheet').innerHTML = ''; if (sheetClose) { var f = sheetClose; sheetClose = null; f(); } }
  $('#mask').addEventListener('click', function (e) { if (e.target.id === 'mask') closeSheet(); });
  function field(f, val, onchange) {
    var inp;
    if (f.type === 'area' || f.type === 'lines' || f.type === 'body') inp = h('textarea', { rows: f.rows || 4, placeholder: f.ph || '', value: val || '' });
    else inp = h('input', { type: f.type === 'number' ? 'number' : (f.type === 'date' ? 'date' : 'text'), inputMode: f.money ? 'numeric' : null, placeholder: f.ph || '', value: val == null ? '' : val, autocomplete: 'off' });
    inp.addEventListener('input', function () { onchange(inp.value); });
    return h('label', { class: 'field' }, h('span', { text: f.label }), inp);
  }
  function imageField(f, getId, setId, fallbackNote) {
    var th = h('div', { class: 'th' }), file = h('input', { type: 'file', accept: 'image/*', style: 'display:none' }), note = h('div', { class: 'sub' }), url = null;
    function paint() {
      var id = getId();
      if (url) { URL.revokeObjectURL(url); url = null; }
      th.style.backgroundImage = ''; note.textContent = id ? '넣음' : (fallbackNote || '없음');
      if (id) imgGet(id).then(function (o) { if (!o) { note.textContent = '이 기기에 그림이 없습니다 (동기화하면 받아옵니다)'; return; } url = URL.createObjectURL(new Blob([o.data], { type: 'image/jpeg' })); th.style.backgroundImage = 'url(' + url + ')'; });
    }
    file.addEventListener('change', function () { var fl = file.files[0]; if (!fl) return; note.textContent = '넣는 중…'; importImage(fl, f.w, f.h, f.bg).then(function (o) { setId(o.id); paint(); }).catch(function (e) { toast(e.message || '그림을 넣지 못했습니다'); paint(); }); file.value = ''; });
    paint();
    return h('div', null, h('div', { class: 'sub', style: 'margin:0 0 4px 2px', text: f.label }), h('div', { class: 'img' }, th, h('div', { class: 'grow' }, note, h('div', { class: 'row', style: 'margin-top:6px' }, h('button', { class: 'btn sm', type: 'button', text: '그림 고르기', onclick: function () { file.click(); } }), h('button', { class: 'btn sm', type: 'button', text: '빼기', onclick: function () { setId(''); paint(); } }))), file));
  }
  /* ---------------- 표 입력 (칸 그리드 · 엑셀 파일 · 붙여넣기) ---------------- */
  function parseDelim(text, d) {
    var rows = [], row = [], cur = '', q = false, i, c;
    text = String(text || '').replace(/\r\n?/g, '\n');
    for (i = 0; i < text.length; i++) {
      c = text.charAt(i);
      if (q) { if (c === '"') { if (text.charAt(i + 1) === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
      else if (c === '"' && cur === '') q = true;
      else if (c === d) { row.push(cur); cur = ''; }
      else if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
      else cur += c;
    }
    if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
    rows = rows.map(function (r) { return r.map(function (x) { return x.trim(); }); });
    while (rows.length && !rows[rows.length - 1].some(function (x) { return x; })) rows.pop();
    return rows;
  }
  function parseTable(text) {   // 칸 나눔 글자: 탭이 있으면 탭(엑셀에서 복사), 아니면 첫 줄에 더 많이 나오는 쪽(쉼표 또는 |)
    text = String(text || '');
    if (text.indexOf('\t') >= 0) return parseDelim(text, '\t');
    var first = text.split(/\r?\n/).filter(function (l) { return l.trim(); })[0] || '';
    return parseDelim(text, first.split('|').length > first.split(',').length ? '|' : ',');
  }
  function fmtSerial(n) {   // 엑셀 날짜 숫자 → 2027.9.12 (시간이 있으면 뒤에 붙임)
    var ms = Math.round((n - 25569) * 86400000), d = new Date(ms), t = ('0' + d.getUTCHours()).slice(-2) + ':' + ('0' + d.getUTCMinutes()).slice(-2);
    if (n < 1) return t;
    return d.getUTCFullYear() + '.' + (d.getUTCMonth() + 1) + '.' + d.getUTCDate() + (Math.abs(n - Math.round(n)) > 1e-6 ? ' ' + t : '');
  }
  function readXlsx(buf, pickSheet) {
    return JSZip.loadAsync(buf).then(function (zip) {
      function txt(p) { var f = zip.file(p); return f ? f.async('string') : Promise.resolve(''); }
      function xml(s) { return new DOMParser().parseFromString(s, 'application/xml'); }
      function each(node, tag, fn) { Array.prototype.forEach.call(node.getElementsByTagName(tag), fn); }
      return Promise.all([txt('xl/workbook.xml'), txt('xl/_rels/workbook.xml.rels'), txt('xl/sharedStrings.xml'), txt('xl/styles.xml')]).then(function (a) {
        if (!a[0]) throw new Error('엑셀(.xlsx) 파일이 아닙니다');
        var sheets = [], rels = {}, shared = [], dates = {}, custom = {};
        if (a[1]) each(xml(a[1]), 'Relationship', function (r) { rels[r.getAttribute('Id')] = r.getAttribute('Target'); });
        each(xml(a[0]), 'sheet', function (sh) { if ((sh.getAttribute('state') || 'visible') === 'visible') sheets.push({ name: sh.getAttribute('name') || '', target: rels[sh.getAttribute('r:id')] || 'worksheets/sheet' + (sheets.length + 1) + '.xml' }); });
        if (!sheets.length) sheets.push({ name: '', target: 'worksheets/sheet1.xml' });
        if (a[2]) each(xml(a[2]), 'si', function (si) { var s = ''; each(si, 't', function (t) { if (t.parentNode.nodeName !== 'rPh') s += t.textContent; }); shared.push(s); });
        if (a[3]) {
          var st = xml(a[3]), xfs = st.getElementsByTagName('cellXfs')[0];
          each(st, 'numFmt', function (n) { var code = (n.getAttribute('formatCode') || '').replace(/"[^"]*"|\[[^\]]*\]|\\./g, ''); if (/[yd]|mm|h:|:ss/i.test(code) && !/[#?]/.test(code)) custom[n.getAttribute('numFmtId')] = 1; });
          if (xfs) each(xfs, 'xf', function (x, i) { var id = +x.getAttribute('numFmtId'); if ((id >= 14 && id <= 22) || (id >= 27 && id <= 36) || (id >= 45 && id <= 47) || (id >= 50 && id <= 58) || custom[id]) dates[i] = 1; });
        }
        return (sheets.length > 1 && pickSheet ? pickSheet(sheets.map(function (x) { return x.name; })) : Promise.resolve(0)).then(function (n) { var target = sheets[n].target; return txt(target.charAt(0) === '/' ? target.slice(1) : 'xl/' + target); }).then(function (sx) {
          var out = [], nc = 0;
          each(xml(sx), 'c', function (c) {
            var m = /^([A-Z]+)(\d+)$/.exec(c.getAttribute('r') || ''); if (!m) return;
            var col = 0, i, row = +m[2] - 1, t = c.getAttribute('t'), v = c.getElementsByTagName('v')[0], val = v ? v.textContent : '';
            for (i = 0; i < m[1].length; i++) col = col * 26 + (m[1].charCodeAt(i) - 64);
            col--; if (row > 499 || col > 29) return;
            if (t === 's') val = shared[+val] || '';
            else if (t === 'inlineStr') { val = ''; each(c, 't', function (x) { val += x.textContent; }); }
            else if (t === 'b') val = val === '1' ? 'TRUE' : 'FALSE';
            else if (!t || t === 'n') { if (val !== '' && dates[+c.getAttribute('s') || 0]) val = fmtSerial(+val); else if (/^-?\d+\.\d{7,}$/.test(val)) val = String(Math.round(+val * 1e6) / 1e6); }
            if (String(val).trim() === '') return;
            (out[row] = out[row] || [])[col] = String(val).replace(/\r\n?/g, '\n').trim(); if (col + 1 > nc) nc = col + 1;
          });
          var first = 0; while (first < out.length && !out[first]) first++;
          var mat = []; for (var r = first; r < out.length; r++) { var line = []; for (var k = 0; k < nc; k++) line.push((out[r] && out[r][k]) || ''); mat.push(line); }
          var skip = 0; while (nc && skip < nc - 1 && mat.every(function (l) { return !l[skip]; })) skip++;   // 왼쪽의 빈 열은 뺀다
          return skip ? mat.map(function (l) { return l.slice(skip); }) : mat;
        });
      });
    });
  }
  function askSheet(names) {   // 엑셀 파일에 시트가 여럿일 때 어느 시트를 넣을지 묻는다
    return new Promise(function (res, rej) {
      var done = false;
      openSheet([h('h3', { text: '어느 시트를 넣을까요?' }), h('div', { class: 'clist' }, names.map(function (nm, i) { return h('button', { class: 'crow', type: 'button', text: nm || ('시트 ' + (i + 1)), onclick: function () { done = true; closeSheet(); res(i); } }); }))], false, function () { if (!done) rej(new Error('취소했습니다')); });
    });
  }
  function readTable(file) {   // 파일 이름이 아니라 내용으로 종류를 가린다(휴대폰에서는 이름에 확장자가 없을 때가 있다)
    return file.arrayBuffer().then(function (buf) {
      var b = new Uint8Array(buf), text;
      if (b[0] === 0x50 && b[1] === 0x4B) return readXlsx(buf, askSheet);
      if (b[0] === 0xD0 && b[1] === 0xCF) throw new Error('옛 엑셀(.xls)은 읽지 못합니다. xlsx로 저장해 올려 주세요');
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(b); } catch (e) { text = new TextDecoder('euc-kr').decode(b); }   // 한글 엑셀의 CSV는 보통 EUC-KR
      if (/\u0000/.test(text)) throw new Error('표로 읽을 수 없는 파일입니다 (xlsx·csv만 됩니다)');
      return parseTable(text.replace(/^\uFEFF/, ''));
    });
  }
  /* M: 표 내용을 읽고 쓰는 창구(rows, cols, get, set, addRow, delRow, addCol, delCol, load). opt.labels 가 있으면 칸 이름이 고정된 표 */
  function gridEditor(M, opt, changed) {
    var wrap = h('div', { class: 'gridwrap' }), file = h('input', { type: 'file', accept: '.xlsx,.csv,.tsv,.txt', style: 'display:none' });
    function paint() {
      var nr = M.rows(), nc = M.cols(), tb = h('table', { class: 'grid' }), body = h('tbody');
      if (opt.labels) tb.appendChild(h('thead', null, h('tr', null, opt.labels.map(function (l) { return h('th', { text: l }); }), h('th'))));
      for (var i = 0; i < nr; i++) (function (i) {
        var tr = h('tr', { class: opt.head && opt.head() && i === 0 ? 'hd' : '' });
        for (var j = 0; j < nc; j++) (function (j) {
          var ta = h('textarea', { rows: 1, value: M.get(i, j) });
          function fit() { ta.style.height = 'auto'; ta.style.height = Math.max(36, ta.scrollHeight) + 'px'; }
          ta.addEventListener('input', function () { M.set(i, j, ta.value); fit(); changed(); });
          ta.addEventListener('paste', function (e) { var t = e.clipboardData && e.clipboardData.getData('text'); if (t && /[\t\n]/.test(t.replace(/[\r\n]+$/, ''))) { e.preventDefault(); putAt(i, j, parseTable(t)); } });
          tr.appendChild(h('td', null, ta)); setTimeout(fit, 0);
        })(j);
        tr.appendChild(h('td', { class: 'x' }, h('button', { type: 'button', title: '줄 지우기', text: '×', onclick: function () { M.delRow(i); changed(); paint(); } })));
        body.appendChild(tr);
      })(i);
      tb.appendChild(body); wrap.innerHTML = ''; wrap.appendChild(tb);
    }
    function putAt(i0, j0, mat) {   // 칸에 여러 칸짜리 내용을 붙여 넣으면 그 칸부터 펼쳐 넣는다
      mat.forEach(function (r, a) { while (M.rows() <= i0 + a) M.addRow(); r.forEach(function (v, b) { if (j0 + b >= M.cols()) { if (!opt.free) return; M.addCol(); } M.set(i0 + a, j0 + b, v); }); });
      changed(); paint();
    }
    function load(mat) {   // 표 전체를 새 내용으로
      if (!mat || !mat.length) return toast('넣을 내용이 없습니다');
      if (opt.labels && mat.length > 1 && mat[0].filter(function (x, k) { return opt.labels[k] && x.replace(/\s/g, '') === opt.labels[k].replace(/\s/g, ''); }).length * 2 >= opt.labels.length) mat = mat.slice(1);
      var has = false, i, j;
      for (i = 0; i < M.rows() && !has; i++) for (j = 0; j < M.cols(); j++) if (String(M.get(i, j) || '').trim()) { has = true; break; }
      if (has && !confirm('지금 표의 내용을 지우고 새 내용으로 바꿀까요?')) return;
      M.load(mat); changed(); paint(); toast(mat.length + '줄을 넣었습니다');
    }
    file.addEventListener('change', function () { var fl = file.files[0]; file.value = ''; if (fl) readTable(fl).then(load, function (e) { toast((e && e.message) || '파일을 읽지 못했습니다'); }); });
    function b(text, fn) { return h('button', { class: 'btn sm', type: 'button', text: text, onclick: fn }); }
    var tools = h('div', { class: 'row gtools' }, b('+ 줄', function () { M.addRow(); changed(); paint(); }),
      opt.free && b('+ 칸', function () { M.addCol(); changed(); paint(); }), opt.free && b('− 칸', function () { if (M.cols() <= 2) return toast('칸은 두 개 이상이어야 합니다'); M.delCol(); changed(); paint(); }),
      b('엑셀 파일', function () { file.click(); }),
      b('붙여넣기', function () { var ta = h('textarea', { rows: 7, placeholder: '엑셀에서 칸들을 복사해 여기에 붙여 넣으세요' }); openSheet([h('h3', { text: '표 붙여넣기' }), h('label', { class: 'field' }, ta), h('div', { class: 'row' }, h('div', { class: 'grow' }), h('button', { class: 'btn', type: 'button', text: '취소', onclick: closeSheet }), h('button', { class: 'btn pri', type: 'button', text: '표로 넣기', onclick: function () { var m = parseTable(ta.value); closeSheet(); load(m); } }))]); ta.focus(); }));
    paint();
    return h('div', null, wrap, tools, file);
  }
  function rowsField(f, list, changed) {   // 칸 이름이 정해진 표 (예산표, 명단 등)
    var M = { rows: function () { return list.length; }, cols: function () { return f.cols.length; }, get: function (i, j) { return list[i][f.cols[j].k] || ''; }, set: function (i, j, v) { list[i][f.cols[j].k] = v; },
      addRow: function () { list.push({}); }, delRow: function (i) { list.splice(i, 1); }, addCol: function () { }, delCol: function () { },
      load: function (mat) { list.length = 0; mat.forEach(function (r) { var o = {}; f.cols.forEach(function (c, j) { o[c.k] = r[j] == null ? '' : r[j]; }); list.push(o); }); } };
    return h('div', { 'data-k': f.k }, h('div', { class: 'sub', style: 'margin:0 0 4px 2px', text: f.label }), gridEditor(M, { labels: f.cols.map(function (c) { return c.label; }) }, changed));
  }
  function bodyField(f, vals, changed) {   // 글 묶음과 표 묶음을 차례로 쌓는 본문
    var blocks = S.toBlocks(vals[f.k]); vals[f.k] = blocks;
    var box = h('div', { class: 'body', 'data-k': f.k });
    function tableBlock(b) {
      if (!Array.isArray(b.cells) || !b.cells.length) b.cells = [['', ''], ['', '']];
      var M = { rows: function () { return b.cells.length; }, cols: function () { var n = 2; b.cells.forEach(function (r) { if (r.length > n) n = r.length; }); return n; },
        get: function (i, j) { return b.cells[i][j] || ''; }, set: function (i, j, v) { while (b.cells[i].length <= j) b.cells[i].push(''); b.cells[i][j] = v; },
        addRow: function () { var n = M.cols(), r = []; while (r.length < n) r.push(''); b.cells.push(r); }, delRow: function (i) { b.cells.splice(i, 1); if (!b.cells.length) M.addRow(); },
        addCol: function () { var n = M.cols(); b.cells.forEach(function (r) { while (r.length < n + 1) r.push(''); }); }, delCol: function () { var n = M.cols(); b.cells.forEach(function (r) { r.length = Math.min(r.length, n - 1); }); },
        load: function (mat) { b.cells = mat.map(function (r) { return r.slice(0, 30); }); } };
      var el = h('div'), st = S.styleOf(f, b), title = h('input', { type: 'text', placeholder: '표 제목 (없으면 비움)', value: b.title || '' }), cb = h('input', { type: 'checkbox', checked: b.head !== false });
      title.addEventListener('input', function () { b.title = title.value; changed(); });
      cb.addEventListener('change', function () { b.head = cb.checked; changed(); paint(); });
      if (f.styles && f.styles.length > 1) {
        var sel = h('select', null, f.styles.map(function (x) { return h('option', { value: x.id, text: x.name, selected: x.id === st.id }); }));
        sel.addEventListener('change', function () { b.style = sel.value; changed(); paint(); });
        el.appendChild(h('label', { class: 'field' }, h('span', { text: '표 모양' }), sel));
      }
      el.appendChild(h('label', { class: 'field' }, title));
      if (st.head) el.appendChild(h('label', { class: 'chkline' }, cb, '첫 줄은 구분 줄 (굵게)'));
      el.appendChild(gridEditor(M, { free: true, head: function () { return !!S.styleOf(f, b).head && b.head !== false; } }, changed));
      return el;
    }
    function paint() {
      box.innerHTML = '';
      blocks.forEach(function (b, i) {
        function mv(d) { return function () { blocks.splice(i, 1); blocks.splice(i + d, 0, b); changed(); paint(); }; }
        var el = h('div', { class: 'blk' }, h('div', { class: 'row bhead' }, h('span', { class: 'sub grow', text: b.t === 'table' ? '표' : '글' }),
          i > 0 && h('button', { class: 'btn sm', type: 'button', text: '▲', title: '위로', onclick: mv(-1) }), i < blocks.length - 1 && h('button', { class: 'btn sm', type: 'button', text: '▼', title: '아래로', onclick: mv(1) }),
          blocks.length > 1 && h('button', { class: 'btn sm danger', type: 'button', text: '빼기', onclick: function () { if (!confirm(b.t === 'table' ? '이 표를 뺄까요?' : '이 글을 뺄까요?')) return; blocks.splice(i, 1); changed(); paint(); } })));
        if (b.t === 'table') el.appendChild(tableBlock(b));
        else {   // 글 칸은 내용만큼 늘어난다
          var ta = h('textarea', { rows: blocks.length === 1 ? (f.rows || 6) : 3, placeholder: i === 0 ? (f.ph || '') : '', value: b.s || '' });
          var fit = function () { ta.style.height = 'auto'; ta.style.height = (ta.scrollHeight + 2) + 'px'; };
          ta.addEventListener('input', function () { b.s = ta.value; fit(); changed(); }); el.appendChild(ta); setTimeout(fit, 0);
        }
        box.appendChild(el);
      });
      box.appendChild(h('div', { class: 'row' }, h('button', { class: 'btn soft sm', type: 'button', text: '+ 글', onclick: function () { blocks.push({ t: 'text', s: '' }); changed(); paint(); } }),
        h('button', { class: 'btn soft sm', type: 'button', text: '+ 표', onclick: function () { blocks.push({ t: 'table', style: (f.styles && f.styles[0].id) || 't', title: '', head: true, cells: [['', ''], ['', '']] }); changed(); paint(); } })));
    }
    paint();
    return h('div', null, h('div', { class: 'sub', style: 'margin:0 0 4px 2px', text: f.label }), box, h('div', { class: 'hint', style: 'margin-top:6px', text: '소제목은 예시처럼 쓰거나 줄 앞에 # 을 붙입니다. 표는 ‘+ 표’로 넣고, 칸에 직접 쓰거나 엑셀 파일을 올리거나 엑셀에서 복사해 붙여 넣습니다.' }));
  }
  function countryField(f, vals, commit) {   // 나라를 고르면 그 나라 국기를 국기 그림 자리에 넣는다
    var cur = null; S.COUNTRIES.forEach(function (c) { if (c[0] === vals.country) cur = c; });
    function pick() {
      var q = h('input', { type: 'text', placeholder: '나라 이름 찾기', autocomplete: 'off' }), list = h('div', { class: 'clist' });
      function paint() {
        var s = q.value.trim(); list.innerHTML = '';
        if (!s && cur) list.appendChild(h('button', { class: 'crow', type: 'button', onclick: function () { closeSheet(); vals.country = ''; vals.flag = ''; commit(); toast('나라와 국기를 뺐습니다'); } }, h('span', { class: 'sub', text: '고르지 않음 (국기 빼기)' })));
        S.COUNTRIES.filter(function (c) { return !s || c[1].indexOf(s) >= 0; }).forEach(function (c) {
          list.appendChild(h('button', { class: 'crow', type: 'button', onclick: function () { closeSheet(); choose(c); } }, h('img', { src: 'flags/' + c[0] + '.png', loading: 'lazy', alt: '' }), h('span', { text: c[1] })));
        });
      }
      q.addEventListener('input', paint); paint();
      openSheet([h('h3', { text: '나라 고르기' }), h('label', { class: 'field' }, q), list]);
    }
    function choose(c) {
      vals.country = c[0];
      if (!String(vals.place || '').trim()) vals.place = c[1];
      fetch('flags/' + c[0] + '.png').then(function (r) { if (!r.ok) throw new Error('flag'); return r.blob(); }).then(function (b) { return importImage(b, S.FLAG.w, S.FLAG.h, S.FLAG.bg); })
        .then(function (o) { vals.flag = o.id; commit(); toast(c[1] + ' 국기를 넣었습니다'); }, function () { commit(); toast('국기 그림을 불러오지 못했습니다'); });
    }
    return h('div', { 'data-k': f.k }, h('div', { class: 'sub', style: 'margin:0 0 4px 2px', text: f.label }), h('div', { class: 'img' }, h('div', { class: 'th', style: cur ? 'background-image:url(flags/' + cur[0] + '.png)' : '' }),
      h('div', { class: 'grow' }, h('div', { style: 'font-weight:600', text: cur ? cur[1] : '고르지 않음' }), h('div', { class: 'row', style: 'margin-top:6px' }, h('button', { class: 'btn sm', type: 'button', text: '나라 고르기', onclick: pick })))));
  }
  function checkField(f, vals, changed) {   // 넣을지 말지 고르는 칸
    var cb = h('input', { type: 'checkbox', checked: vals[f.k] !== false });
    cb.addEventListener('change', function () { vals[f.k] = cb.checked; changed(); });
    return h('label', { class: 'chkline', 'data-k': f.k }, cb, f.label);
  }
  function fieldsInto(box, fields, vals, changed, flagNote, commit) {
    var grid = null;
    fields.forEach(function (f) {
      var el;
      if (f.hidden) return;
      if (f.sec) { grid = null; box.appendChild(h('div', { class: 'sec', text: f.sec })); return; }
      if (f.type === 'rows') { if (!Array.isArray(vals[f.k])) vals[f.k] = []; el = rowsField(f, vals[f.k], changed); }
      else if (f.type === 'body' && f.table !== false) el = bodyField(f, vals, changed);
      else if (f.type === 'country') el = countryField(f, vals, commit || changed);
      else if (f.type === 'check') el = checkField(f, vals, changed);
      else if (f.type === 'image') el = imageField(f, function () { return vals[f.k] || ''; }, function (id) { vals[f.k] = id; changed(); }, f.common ? flagNote : null);
      else el = field(f, vals[f.k], function (v) { vals[f.k] = v; changed(); });
      if (f.half) { if (!grid) { grid = h('div', { class: 'grid' }); box.appendChild(grid); } grid.appendChild(el); }
      else { grid = null; box.appendChild(el); if (f.type === 'body' && f.table === false && !f.def) box.appendChild(h('div', { class: 'hint', text: '소제목은 줄 앞에 # 을 붙이거나 예시처럼 쓰면 됩니다.' })); }
    });
  }
  function newDoc(f) {
    var c = info(), vals = {};
    f.fields.forEach(function (x) { if (x.k && x.def) vals[x.k] = x.def(c, DB.me); });
    var d = new Date(), rec = { id: uid('d'), kind: 'doc', title: f.name + ' ' + ('0' + (d.getMonth() + 1)).slice(-2) + '.' + ('0' + d.getDate()).slice(-2), data: { form: f.id, values: vals } };
    put(rec); editing = rec.id; render(); window.scrollTo(0, 0);
  }

  function viewDocs(main) {
    if (!info().place && !info().church) main.appendChild(h('div', { class: 'note' }, '‘팀·설정’에서 공통 정보(교회·선교지·기간)를 먼저 넣으면 새 서류에 자동으로 들어갑니다. ', h('button', { class: 'btn sm', text: '넣으러 가기', onclick: function () { tab = 'set'; render(); } })));
    var docs = all('doc');
    FORMS.forEach(function (f, i) {
      var mine = docs.filter(function (r) { return r.data.form === f.id; }).sort(function (a, b) { return a.updatedAt < b.updatedAt ? 1 : -1; });
      var card = h('div', { class: 'card' }, h('div', { class: 'row' }, h('div', { class: 'step', text: String(i + 1) }), h('div', { class: 'grow' }, h('h2', { text: f.name }), h('div', { class: 'sub', text: f.when })), h('button', { class: 'btn soft sm', type: 'button', text: '새로 만들기', onclick: function () { newDoc(f); } })));
      if (mine.length) card.appendChild(h('ul', { class: 'list' }, mine.map(function (r) { return h('li', { onclick: function () { editing = r.id; render(); window.scrollTo(0, 0); } }, h('div', { class: 'grow' }, h('b', { text: r.title || f.name }), h('div', { class: 'sub', text: fmtDate(r.updatedAt) + (r.by ? ' · ' + r.by : '') })), h('button', { class: 'btn sm danger', type: 'button', text: '삭제', onclick: function (e) { e.stopPropagation(); if (!confirm('‘' + (r.title || f.name) + '’ 서류를 지울까요?')) return; r.deleted = true; put(r); render(); toast('지웠습니다', '되돌리기', function () { r.deleted = false; put(r); render(); }); } }), h('span', { class: 'chev', text: '›' })); })));
      main.appendChild(card);
    });
    main.appendChild(h('p', { class: 'sub', style: 'text-align:center', text: '가이드북·이름표·공지 카드는 아직 양식에 없습니다.' }));
  }
  function viewEdit(main) {
    var rec = DB.recs[editing], f = rec && formOf(rec.data.form);
    if (!rec || rec.deleted || !f) { editing = null; return viewDocs(main); }
    var vals = S.upgrade(f, rec.data.values || (rec.data.values = {}), info(), DB.me), timer = null, saved = h('span', { class: 'sub', text: '자동 저장' });
    function changed() { saved.textContent = '저장 중…'; clearTimeout(timer); timer = setTimeout(function () { put(rec); saved.textContent = '저장됨'; }, 500); }
    var title = h('input', { value: rec.title || '', placeholder: '파일 이름' }); title.addEventListener('input', function () { rec.title = title.value; changed(); });
    var acts = h('div', { class: 'row', style: 'justify-content:flex-end;margin-top:10px' },
      h('button', { class: 'btn sm', type: 'button', text: '복제', onclick: function () { var cp = { id: uid('d'), kind: 'doc', title: (rec.title || f.name) + ' 사본', data: JSON.parse(JSON.stringify(rec.data)) }; put(cp); editing = cp.id; render(); window.scrollTo(0, 0); toast('복제했습니다'); } }),
      h('button', { class: 'btn sm danger', type: 'button', text: '삭제', onclick: function () { if (!confirm('이 서류를 지울까요?')) return; clearTimeout(timer); rec.deleted = true; put(rec); editing = null; render(); toast('지웠습니다', '되돌리기', function () { rec.deleted = false; put(rec); render(); }); } }));
    main.appendChild(h('div', { class: 'card' }, h('label', { class: 'field', style: 'margin:0' }, h('span', null, '파일 이름 ', saved), title), acts));
    var box = h('div', { class: 'card' }, h('div', { class: 'hint', style: 'margin:0 0 12px', text: f.hint }));
    fieldsInto(box, f.fields, vals, changed, info().flag ? '비우면 공통 정보의 국기를 씁니다' : '없음 (공통 정보에서 나라를 고르면 자동)');
    main.appendChild(box);
    var bar = $('#bar'); bar.innerHTML = ''; bar.hidden = false;
    function flush() { if (timer) { clearTimeout(timer); timer = null; put(rec); saved.textContent = '저장됨'; } }
    bar.appendChild(h('button', { class: 'btn', type: 'button', text: '미리보기', onclick: function (e) { flush(); run(e.currentTarget, function () { return preview(rec); }); } }));
    bar.appendChild(h('button', { class: 'btn pri', type: 'button', text: '한글 .hwp', onclick: function (e) { flush(); run(e.currentTarget, function () { return saveHwp(rec); }); } }));
    bar.appendChild(h('button', { class: 'btn pri', type: 'button', text: '워드 .docx', onclick: function (e) { flush(); run(e.currentTarget, function () { return saveDocx(rec); }); } }));
    viewEdit.flush = flush;
  }
  function editCheck(rec) {
    var isNew = !rec, d = rec ? JSON.parse(JSON.stringify(rec.data)) : { phase: S.PHASES[0], text: '', order: Date.now() };
    var sel = h('select', null, S.PHASES.map(function (p) { return h('option', { value: p, text: p, selected: d.phase === p }); }));
    var doc = h('select', null, [h('option', { value: '', text: '없음' })].concat(FORMS.map(function (f) { return h('option', { value: f.id, text: f.name, selected: d.doc === f.id }); })));
    var box = h('div');
    box.appendChild(field({ label: '할 일' }, d.text, function (v) { d.text = v; }));
    box.appendChild(h('div', { class: 'grid' }, h('label', { class: 'field' }, h('span', { text: '단계' }), sel), field({ label: '기한', type: 'date' }, d.due, function (v) { d.due = v; })));
    box.appendChild(h('div', { class: 'grid' }, field({ label: '담당' }, d.owner, function (v) { d.owner = v; }), h('label', { class: 'field' }, h('span', { text: '연결 서류' }), doc)));
    box.appendChild(field({ label: '메모' }, d.note, function (v) { d.note = v; }));
    openSheet([h('h3', { text: isNew ? '할 일 추가' : '할 일 고치기' }), box, h('div', { class: 'row' },
      !isNew && h('button', { class: 'btn danger', type: 'button', text: '삭제', onclick: function () { if (!confirm('이 항목을 지울까요?')) return; rec.deleted = true; put(rec); closeSheet(); render(); } }),
      h('div', { class: 'grow' }), h('button', { class: 'btn', type: 'button', text: '취소', onclick: closeSheet }),
      h('button', { class: 'btn pri', type: 'button', text: '저장', onclick: function () { d.phase = sel.value; d.doc = doc.value; if (!String(d.text || '').trim()) return toast('할 일을 적어 주세요'); var r = rec || { id: uid('c'), kind: 'check' }; r.data = d; r.title = d.text; put(r); closeSheet(); render(); } }))]);
  }
  function viewChecks(main) {
    var items = all('check'), done = items.filter(function (r) { return r.data.done; }).length;
    main.appendChild(h('div', { class: 'card' }, h('div', { class: 'row' }, h('div', { class: 'grow' }, h('h2', { text: '서류 처리 ' + done + ' / ' + items.length }), h('div', { class: 'prog' }, h('i', { style: 'width:' + (items.length ? Math.round(done / items.length * 100) : 0) + '%' }))),
      h('button', { class: 'btn sm' + (onlyLeft ? ' soft' : ''), type: 'button', text: onlyLeft ? '남은 일만' : '전체', onclick: function () { onlyLeft = !onlyLeft; render(); } }), h('button', { class: 'btn soft sm', type: 'button', text: '+ 추가', onclick: function () { editCheck(null); } }))));
    S.PHASES.forEach(function (ph) {
      var list = items.filter(function (r) { return (S.PHASES.indexOf(r.data.phase) >= 0 ? r.data.phase : '기타') === ph && !(onlyLeft && r.data.done); }).sort(function (a, b) { return (a.data.order || 0) - (b.data.order || 0); });
      if (!list.length) return;
      var card = h('div', { class: 'card' }, h('h2', { text: ph, style: 'margin-bottom:4px' }));
      list.forEach(function (r) {
        var d = r.data, cb = h('input', { type: 'checkbox', checked: !!d.done }), f = d.doc && formOf(d.doc);
        cb.addEventListener('change', function () { d.done = cb.checked; d.doneAt = cb.checked ? new Date().toISOString() : ''; d.doneBy = cb.checked ? (DB.me || '') : ''; put(r); render(); });
        var meta = [d.owner, d.due && ('~' + d.due.slice(5).replace('-', '.')), d.note, d.done && d.doneBy && (d.doneBy + ' 완료')].filter(Boolean).join(' · ');
        card.appendChild(h('div', { class: 'chk' + (d.done ? ' done' : '') }, cb, h('div', { class: 'grow', onclick: function () { editCheck(r); } }, h('div', { class: 't', text: d.text }), meta && h('div', { class: 'sub', text: meta })),
          f && h('button', { class: 'chip', type: 'button', text: '만들기 ›', onclick: function () { tab = 'docs'; newDoc(f); } })));
      });
      main.appendChild(card);
    });
  }
  function viewSet(main) {
    var card = h('div', { class: 'card' }), mk = medkit();
    if (DB.sync) {
      card.appendChild(h('h2', { text: '팀 ‘' + DB.sync.name + '’ 공유 중' }));
      card.appendChild(h('div', { class: 'sub', style: 'margin:4px 0 10px', text: DB.sync.old ? '' : (lastSync ? '마지막 동기화 ' + fmtDate(new Date(lastSync).toISOString()) : '같은 팀으로 로그인한 사람과 서류·체크리스트를 함께 씁니다.') }));
      if (DB.sync.old) card.appendChild(h('div', { class: 'note', text: '서버(약품 앱의 Apps Script)가 예전 버전이라 아직 공유되지 않습니다. 새 코드로 ‘새 버전 배포’를 하면 자동으로 공유가 시작됩니다. 그때까지는 이 기기에 저장됩니다.' }));
      card.appendChild(h('div', { class: 'row', style: 'flex-wrap:wrap' },
        h('button', { class: 'btn sm', type: 'button', text: '지금 동기화', onclick: function () { syncNow().then(function () { toast(DB.sync.old ? '서버 업데이트가 필요합니다' : (syncErr || '동기화했습니다')); render(); }); } }),
        h('button', { class: 'btn sm', type: 'button', text: '초대 링크 복사', onclick: function () { var u = (NATIVE ? WEB_URL : location.origin + location.pathname) + '?team=' + encodeURIComponent(DB.sync.url) + '&id=' + encodeURIComponent(DB.sync.teamId); (NATIVE ? (NATIVE.copy(u), Promise.resolve()) : navigator.clipboard ? navigator.clipboard.writeText(u) : Promise.reject()).then(function () { toast('복사했습니다. 비밀번호는 따로 알려 주세요'); }, function () { prompt('이 주소를 복사해 보내세요', u); }); } }),
        h('button', { class: 'btn sm danger', type: 'button', text: '로그아웃', onclick: function () { if (!confirm('로그아웃할까요? 이 기기의 서류는 그대로 남습니다.')) return; DB.sync = null; saveDB(); paintState(); render(); } })));
    } else {
      card.appendChild(h('h2', { text: '팀 로그인' }));
      card.appendChild(h('div', { class: 'sub', style: 'margin:4px 0 12px', text: '약품 앱과 같은 팀 아이디·비밀번호로 로그인하면 다른 사람과 함께 고칠 수 있습니다. 로그인하지 않아도 이 기기에서는 쓸 수 있습니다.' }));
      var v = { url: (invite && invite.url) || (mk && mk.url) || '', id: (invite && invite.id) || (mk && mk.teamId) || '', pw: '' }, btn;
      function go(auth) { btn.disabled = true; login(v.url, v.id, v.pw, auth).then(function () { toast('로그인했습니다'); render(); }, function (e) { btn.disabled = false; toast(e.message || '로그인하지 못했습니다'); }); }
      if (mk) card.appendChild(h('button', { class: 'btn soft', type: 'button', style: 'width:100%;margin-bottom:12px', text: '약품 앱의 팀 ‘' + (mk.name || mk.teamId) + '’ 그대로 쓰기', onclick: function () { v.url = mk.url; v.id = mk.teamId; go(mk.auth); } }));
      card.appendChild(field({ label: '서버 주소 (초대 링크를 붙여도 됩니다)', ph: 'https://script.google.com/macros/s/…/exec' }, v.url, function (x) { v.url = x; }));
      card.appendChild(h('div', { class: 'grid' }, field({ label: '팀 아이디' }, v.id, function (x) { v.id = x; }), (function () { var el = field({ label: '비밀번호' }, '', function (x) { v.pw = x; }); el.lastChild.type = 'password'; return el; })()));
      btn = h('button', { class: 'btn pri', type: 'button', style: 'width:100%', text: '로그인', onclick: function () { go(null); } });
      card.appendChild(btn);
    }
    main.appendChild(card);
    main.appendChild(h('div', { class: 'card' }, field({ label: '내 이름 (누가 고쳤는지 표시)' }, DB.me, function (x) { DB.me = x.trim(); saveDB(); })));
    var c = h('div', { class: 'card' }, h('h2', { text: '공통 정보', style: 'margin-bottom:4px' }), h('div', { class: 'hint', style: 'margin:0 0 12px', text: '새 서류를 만들 때 자동으로 들어갑니다. 팀과 함께 씁니다.' }));
    var rec = DB.recs.info && !DB.recs.info.deleted ? DB.recs.info : { id: 'info', kind: 'info', title: '공통 정보', data: {} }, t2 = null;
    S.COMMON.forEach(function (f) { if (f.k && f.def !== undefined && typeof f.def !== 'function' && (rec.data[f.k] == null || rec.data[f.k] === '')) rec.data[f.k] = f.def; });
    fieldsInto(c, S.COMMON, rec.data, function () { clearTimeout(t2); t2 = setTimeout(function () { rec.deleted = false; put(rec); }, 500); }, null, function () { clearTimeout(t2); rec.deleted = false; put(rec); render(); });
    main.appendChild(c);
    var imp = h('input', { type: 'file', accept: '.json,application/json', style: 'display:none' });
    imp.addEventListener('change', function () { var fl = imp.files[0]; if (!fl) return; fl.text().then(function (t) { var d = JSON.parse(t), n = 0; Object.keys(d.recs || {}).forEach(function (k) { if (take(d.recs[k])) { DB.recs[k].dirty = true; n++; } }); saveDB(); queueSync(); toast(n + '개를 가져왔습니다'); render(); }).catch(function () { toast('백업 파일을 읽지 못했습니다'); }); imp.value = ''; });
    main.appendChild(h('div', { class: 'card' }, h('h2', { text: '백업', style: 'margin-bottom:10px' }), h('div', { class: 'row' },
      h('button', { class: 'btn sm', type: 'button', text: '파일로 내보내기', onclick: function () { var d = new Date(); download(new TextEncoder().encode(JSON.stringify({ v: 1, recs: DB.recs })), '선교서류-백업-' + d.getFullYear() + ('0' + (d.getMonth() + 1)).slice(-2) + ('0' + d.getDate()).slice(-2) + '.json', 'application/json'); } }),
      h('button', { class: 'btn sm', type: 'button', text: '가져오기', onclick: function () { imp.click(); } }), imp), h('div', { class: 'sub', style: 'margin-top:8px', text: '그림(악보·국기)은 백업 파일에 들어가지 않습니다.' })));
    main.appendChild(h('p', { class: 'sub', style: 'text-align:center', text: '선교 서류 ' + VERSION + (NATIVE ? ' · 앱' : '') }));
  }
  function render() {
    var main = $('#view'), bar = $('#bar'), top = $('#top');
    if (viewEdit.flush && !editing) viewEdit.flush = null;
    main.innerHTML = ''; bar.hidden = true; bar.innerHTML = '';
    var old = $('.back', top); if (old) old.remove();
    Array.prototype.forEach.call(document.querySelectorAll('#tabs button'), function (b) { b.classList.toggle('on', b.dataset.t === tab); });
    if (tab === 'docs' && editing) {
      var f = DB.recs[editing] && formOf(DB.recs[editing].data.form);
      $('#title').textContent = f ? f.name : '서류';
      top.insertBefore(h('button', { class: 'back', type: 'button', text: '‹ 목록', onclick: function () { if (viewEdit.flush) viewEdit.flush(); editing = null; render(); } }), top.firstChild);
      viewEdit(main);
    } else { $('#title').textContent = tab === 'docs' ? '선교 서류' : (tab === 'checks' ? '체크리스트' : '팀·설정'); ({ docs: viewDocs, checks: viewChecks, set: viewSet })[tab](main); }
    paintState();
  }
  $('#tabs').addEventListener('click', function (e) { var b = e.target.closest('button'); if (!b) return; if (viewEdit.flush) viewEdit.flush(); tab = b.dataset.t; if (tab !== 'docs') editing = null; render(); window.scrollTo(0, 0); });
  $('#state').addEventListener('click', function () { if (DB.sync && !DB.sync.old) syncNow().then(function () { toast(syncErr || '동기화했습니다'); }); else { if (viewEdit.flush) viewEdit.flush(); tab = 'set'; editing = null; render(); } });
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') syncNow(); else if (viewEdit.flush) viewEdit.flush(); });
  window.addEventListener('pagehide', function () { if (viewEdit.flush) viewEdit.flush(); });
  setInterval(function () { if (document.visibilityState === 'visible') syncNow(); }, 60000);
  if (invite && !DB.sync) tab = 'set';
  render(); syncNow();
  if (!NATIVE && 'serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(function () { });
  function back() {   // 닫을 것이 있으면 닫고 true (앱의 뒤로 가기 단추)
    if (!$('#mask').hidden) { closeSheet(); return true; }
    if (tab === 'docs' && editing) { if (viewEdit.flush) viewEdit.flush(); editing = null; render(); return true; }
    if (tab !== 'docs') { tab = 'docs'; render(); return true; }
    return false;
  }
  if (NATIVE) {   // 자판이 올라와 있는 동안에는 아래 막대를 숨겨 글 쓸 자리를 넓힌다
    document.addEventListener('focusin', function (e) { if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && !/^(checkbox|file|date)$/.test(e.target.type)) document.body.classList.add('typing'); });
    document.addEventListener('focusout', function () { setTimeout(function () { var a = document.activeElement; if (!a || !/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) document.body.classList.remove('typing'); }, 150); });
  }
  window.SEORYU_APP = { DB: DB, build: build, syncNow: syncNow, version: VERSION, back: back, flush: function () { if (viewEdit.flush) viewEdit.flush(); } };
})();
