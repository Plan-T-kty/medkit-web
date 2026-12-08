/* hwpfill.js — 한글(HWP 5.0) 양식의 {{자리표시}}에 내용을 채운다. Node와 브라우저에서 같이 쓴다.
   자리표시: {{이름}} 값 · {{*목록}}/{{*목록|종류}} 문단 반복 · {{@목록}} 표 행 반복 · {{?이름}} 값이 없으면 문단(표 포함) 삭제
   반복 안: {{.}} 항목 자체, {{.칸}} 항목의 칸, {{#}} 순번 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('cfb'), require('pako'));
  else root.HwpFill = factory(root.CFB, root.pako);
})(typeof self !== 'undefined' ? self : this, function (CFB, pako) {
  'use strict';
  var T = { PH: 66, PT: 67, PCS: 68, PLS: 69, CTRL: 71, LIST: 72, TABLE: 77 };
  var CTRL8 = { 1: 1, 2: 1, 3: 1, 4: 1, 5: 1, 6: 1, 7: 1, 8: 1, 9: 1, 11: 1, 12: 1, 14: 1, 15: 1, 16: 1, 17: 1, 18: 1, 19: 1, 20: 1, 21: 1, 22: 1, 23: 1 };
  var OBJ = '￼', TBL = 0x74626c20;

  function u16(d, o) { return d[o] | (d[o + 1] << 8); }
  function u32(d, o) { return (d[o] | (d[o + 1] << 8) | (d[o + 2] << 16) | (d[o + 3] << 24)) >>> 0; }
  function w16(d, o, v) { d[o] = v & 255; d[o + 1] = (v >>> 8) & 255; }
  function w32(d, o, v) { d[o] = v & 255; d[o + 1] = (v >>> 8) & 255; d[o + 2] = (v >>> 16) & 255; d[o + 3] = (v >>> 24) & 255; }

  function parseRecords(buf) {
    var out = [], p = 0, n = buf.length;
    while (p + 4 <= n) {
      var h = u32(buf, p); p += 4;
      var size = h >>> 20;
      if (size === 0xfff) { size = u32(buf, p); p += 4; }
      out.push({ tag: h & 0x3ff, level: (h >>> 10) & 0x3ff, data: buf.slice(p, p + size) });
      p += size;
    }
    return out;
  }
  function buildRecords(recs) {
    var total = 0, i;
    for (i = 0; i < recs.length; i++) total += 4 + (recs[i].data.length >= 0xfff ? 4 : 0) + recs[i].data.length;
    var out = new Uint8Array(total), p = 0;
    for (i = 0; i < recs.length; i++) {
      var r = recs[i], len = r.data.length, big = len >= 0xfff;
      w32(out, p, ((r.tag & 0x3ff) | ((r.level & 0x3ff) << 10) | ((big ? 0xfff : len) << 20)) >>> 0); p += 4;
      if (big) { w32(out, p, len); p += 4; }
      out.set(r.data, p); p += len;
    }
    return out;
  }
  function clone(r) { var c = { tag: r.tag, level: r.level, data: r.data.slice() }; if (r.filler) c.filler = true; return c; }
  function end(R, i) { var L = R[i].level, j = i + 1; while (j < R.length && R[j].level > L) j++; return j; }
  function hasText(R, i) { return !!(R[i + 1] && R[i + 1].tag === T.PT && R[i + 1].level === R[i].level + 1); }

  /* 문단 글자: 제어 문자(표·그림·탭 등 8칸짜리)는 OBJ 한 글자로 바꿔 돌려준다 */
  function paraText(R, i) {
    var plain = '', ctrls = [], starts = [], total = 0;
    if (hasText(R, i)) {
      var d = R[i + 1].data, n = d.length >> 1, k = 0;
      while (k < n) {
        var c = u16(d, k * 2);
        if (CTRL8[c]) { starts.push(k); ctrls.push(d.slice(k * 2, k * 2 + 16)); plain += OBJ; k += 8; total = k; continue; }
        if (c === 13) { k++; continue; }
        starts.push(k); plain += (c === 10 ? '\n' : String.fromCharCode(c)); k++; total = k;
      }
    }
    return { plain: plain, ctrls: ctrls, starts: starts, total: total };
  }
  function clean(s) { return String(s == null ? '' : s).replace(/\r\n?/g, '\n').replace(/\t/g, ' ').replace(/[\u0000-\u0009\u000b-\u001f￼]/g, ''); }

  function writePara(R, i, plain, ctrls, remap) {
    var units = [], ci = 0, k;
    for (k = 0; k < plain.length; k++) {
      var ch = plain.charCodeAt(k);
      if (ch === 0xFFFC) { var c = ctrls[ci++]; if (c) for (var b = 0; b < 16; b += 2) units.push(u16(c, b)); }
      else units.push(ch);
    }
    units.push(13);
    var L = R[i].level, data = new Uint8Array(units.length * 2);
    for (k = 0; k < units.length; k++) w16(data, k * 2, units[k]);
    if (units.length > 1) { if (hasText(R, i)) R[i + 1].data = data; else R.splice(i + 1, 0, { tag: T.PT, level: L + 1, data: data }); }
    else if (hasText(R, i)) R.splice(i + 1, 1);
    var h = R[i].data;
    w32(h, 0, ((u32(h, 0) & 0x80000000) | units.length) >>> 0);
    var e = end(R, i);
    for (var j = i + 1; j < e; j++) if (R[j].level === L + 1 && R[j].tag === T.PCS) {
      var d = R[j].data, cnt = d.length >> 3, items = [];
      for (k = 0; k < cnt; k++) { var np = remap(u32(d, k * 8)); if (np != null && np < units.length) items.push([np, u32(d, k * 8 + 4)]); }
      var ded = [];
      items.forEach(function (it) { if (ded.length && ded[ded.length - 1][0] === it[0]) ded[ded.length - 1] = it; else ded.push(it); });
      if (!ded.length || ded[0][0] !== 0) ded.unshift([0, cnt ? u32(d, 4) : 0]);
      var nd = new Uint8Array(ded.length * 8);
      ded.forEach(function (it, x) { w32(nd, x * 8, it[0]); w32(nd, x * 8 + 4, it[1]); });
      R[j].data = nd; w16(h, 12, ded.length);
    }
  }

  /* 문단 i의 글자를 정규식으로 바꾼다. fn(match...) → 새 글자, null이면 그대로 */
  function subPara(R, i, re, fn) {
    var t = paraText(R, i), segs = [], last = 0, m, changed = false;
    re.lastIndex = 0;
    while ((m = re.exec(t.plain))) {
      if (m[0] === '') { if (!re.global) break; re.lastIndex++; continue; }
      var v = fn.apply(null, m);
      if (v != null) {
        changed = true;
        if (m.index > last) segs.push({ s: last, e: m.index, text: t.plain.slice(last, m.index) });
        segs.push({ s: m.index, e: m.index + m[0].length, text: v, tok: true });
        last = m.index + m[0].length;
      }
      if (!re.global) break;
    }
    if (!changed) return false;
    if (last < t.plain.length) segs.push({ s: last, e: t.plain.length, text: t.plain.slice(last) });
    function oldU(k) { return k < t.starts.length ? t.starts[k] : t.total; }
    function ulen(s) { var n = 0; for (var k = 0; k < s.length; k++) n += s.charCodeAt(k) === 0xFFFC ? 8 : 1; return n; }
    var pos = 0;
    segs.forEach(function (sg) { sg.os = oldU(sg.s); sg.oe = oldU(sg.e); sg.ns = pos; pos += ulen(sg.text); });
    function remap(p) {
      for (var x = 0; x < segs.length; x++) {
        var sg = segs[x];
        if (p >= sg.os && p < sg.oe) return sg.tok ? (p === sg.os ? sg.ns : null) : sg.ns + (p - sg.os);
      }
      return p === 0 ? 0 : null;
    }
    writePara(R, i, segs.map(function (sg) { return sg.text; }).join(''), t.ctrls, remap);
    return true;
  }
  /* 문단 글자를 통째로 바꾼다(제어 문자는 뒤에 그대로 둔다) */
  function setPara(R, i, text) {
    var t = paraText(R, i), objs = t.plain.replace(/[^￼]/g, '');
    writePara(R, i, clean(text) + objs, t.ctrls, function (p) { return p === 0 ? 0 : null; });
  }

  var TOKEN = /\{\{([^{}]*)\}\}/g;
  function lookup(scope, name) {
    if (name === '.') return scope.item;
    if (name === '#') return scope.index;
    var obj = name.charAt(0) === '.' ? scope.item : scope.data, path = name.replace(/^\./, '').split('.');
    for (var k = 0; k < path.length && obj != null; k++) obj = obj[path[k]];
    return obj;
  }
  function truthy(v) { return Array.isArray(v) ? v.length > 0 : (typeof v === 'string' ? v.trim() !== '' : !!v); }
  function str(v) { return v == null || v === false ? '' : (Array.isArray(v) ? v.join('\n') : String(v)); }
  function deferred(scope, name) { return name.charAt(0) === '.' && scope.item === undefined; }   // 반복 안에서만 풀 수 있는 이름
  /* {{^이름}} 바로 뒤의 개체(그림·표): 값이 없으면 그 개체를 뺀다. 자리 표시는 늘 지운다 */
  var GATE = /\{\{\^([^{}]*)\}\}/;
  function gateObjects(R, i, scope) {
    for (var guard = 0; guard < 30; guard++) {
      var t = paraText(R, i), m = GATE.exec(t.plain);
      if (!m) return;
      var name = m[1].trim();
      if (deferred(scope, name)) return;
      var at = m.index + m[0].length, drop = !truthy(lookup(scope, name)) && t.plain.charAt(at) === OBJ, ctrls = t.ctrls.slice(), q;
      if (drop) {
        var oi = 0, ext = 0, L = R[i].level;
        for (q = 0; q < at; q++) if (t.plain.charAt(q) === OBJ) oi++;
        for (q = 0; q < oi; q++) if (EXT[u16(ctrls[q], 0)]) ext++;
        if (EXT[u16(ctrls[oi], 0)]) {   // 딸린 제어 기록(과 그 아래 기록)을 지운다
          for (var j = i + 1, e = end(R, i), seen = 0; j < e; j++) if (R[j].tag === T.CTRL && R[j].level === L + 1 && seen++ === ext) { R.splice(j, end(R, j) - j); break; }
        }
        ctrls.splice(oi, 1);
      }
      var a = m.index < t.starts.length ? t.starts[m.index] : t.total, cutTo = at + (drop ? 1 : 0), b = cutTo < t.starts.length ? t.starts[cutTo] : t.total;
      writePara(R, i, t.plain.slice(0, m.index) + t.plain.slice(cutTo), ctrls, function (p) { return p < a ? p : (p >= b ? p - (b - a) : a); });
    }
  }
  function fillScope(R, scope, from, to) {
    for (var i = (to == null ? R.length : to) - 1; i >= (from || 0); i--) {
      if (R[i].tag !== T.PH) continue;
      gateObjects(R, i, scope);
      var nl = false;
      subPara(R, i, TOKEN, function (all, name) {
        name = name.trim();
        var c = name.charAt(0);
        if (c === '~') { R[i].filler = true; return ''; }   // 채움 문단: 단이 넘치면 빼도 되는 빈 문단(본문 조판에서 쓴다)
        if (c === '*' || c === '@' || c === '?' || c === '|' || c === '^') return deferred(scope, name.slice(1).split('|')[0].trim()) ? null : '';
        if (deferred(scope, name) || name === '#' && scope.index === undefined) return null;
        var v = clean(str(lookup(scope, name)));
        if (v.indexOf('\n') >= 0) nl = true;
        return v;
      });
      if (nl) splitLines(R, i);
    }
  }
  /* 여러 줄 값이 들어간 문단은 줄마다 문단으로 나눈다(양쪽 정렬에서 줄 바꿈 글자가 벌어지는 것을 막음). 표·그림이 든 문단은 그대로 둔다 */
  function splitLines(R, i) {
    var t = paraText(R, i);
    if (t.ctrls.length || t.plain.indexOf('\n') < 0) return;
    var e = end(R, i), block = R.slice(i, e), L = R[i].level, lines = t.plain.split('\n'), out = [], pos = 0, shapes = [], j, k;
    for (j = i + 1; j < e; j++) if (R[j].level === L + 1 && R[j].tag === T.PCS) { var d = R[j].data; for (k = 0; k + 8 <= d.length; k += 8) shapes.push(u32(d, k)); }
    function oldU(x) { return x < t.starts.length ? t.starts[x] : t.total; }
    lines.forEach(function (line) {
      var cp = block.map(clone), a = oldU(pos), b = oldU(pos + line.length), eff = 0;
      shapes.forEach(function (p) { if (p <= a) eff = p; });
      writePara(cp, 0, line, [], function (p) { return p <= a ? (p === eff ? 0 : null) : (p < b ? p - a : null); });
      out = out.concat(cp);
      pos += line.length + 1;
    });
    R.splice.apply(R, [i, e - i].concat(out));
  }
  function marker(R, i, kinds, scope) {
    var m = new RegExp('\\{\\{([' + kinds + '])([^{}|]+)(?:\\|([^{}]*))?\\}\\}').exec(paraText(R, i).plain);
    if (!m) return null;
    var name = m[2].trim();
    return scope && deferred(scope, name) ? null : { kind: m[1], name: name, variant: (m[3] || '').trim() };
  }

  function tableInfo(R, ci) {
    var L = R[ci].level, e = end(R, ci), ti = -1, cells = [], j;
    for (j = ci + 1; j < e; j++) {
      if (R[j].level !== L + 1) continue;
      if (R[j].tag === T.TABLE && ti < 0) ti = j;
      else if (R[j].tag === T.LIST && ti >= 0) cells.push({ i: j, col: u16(R[j].data, 8), row: u16(R[j].data, 10), cs: u16(R[j].data, 12), rs: u16(R[j].data, 14), w: u32(R[j].data, 16), h: u32(R[j].data, 20) });
    }
    for (j = 0; j < cells.length; j++) cells[j].e = j + 1 < cells.length ? cells[j + 1].i : e;
    return { ci: ci, ti: ti, e: e, cells: cells };
  }
  function isTable(r) { return r.tag === T.CTRL && r.data.length >= 4 && u32(r.data, 0) === TBL; }
  /* 칸 목록에 맞춰 표 정보(행 수·열 수·행마다 칸 수)를 다시 적는다 */
  function fixTable(R, ci) {
    var t = tableInfo(R, ci); if (t.ti < 0) return;
    (function () {   // 한 칸짜리 행(표 제목 행)은 다른 행의 칸 수·너비에 맞춰 표 전체로 넓힌다
      var rows = {}, cover = {}, full = 0, cols = 0;
      t.cells.forEach(function (c) { (rows[c.row] = rows[c.row] || []).push(c); for (var a = 0; a < c.rs; a++) cover[c.row + a] = (cover[c.row + a] || 0) + c.cs; });
      Object.keys(rows).forEach(function (r) { var w = 0, n = 0; if (rows[r].length < 2) return; rows[r].forEach(function (c) { w += c.w; n = Math.max(n, c.col + c.cs); }); if (w > full) full = w; if (n > cols) cols = n; });
      if (!cols) return;
      Object.keys(rows).forEach(function (r) {
        var c = rows[r][0], d = R[c.i].data;
        if (rows[r].length !== 1 || c.col !== 0 || cover[r] !== c.cs || c.cs === cols) return;
        w16(d, 12, cols); w32(d, 16, full); if (d.length >= 38) w32(d, 34, full);
      });
      t = tableInfo(R, ci);
    })();
    var td = R[t.ti].data, oldRows = u16(td, 4), nRows = 0, nCols = 0, sizes = [];
    t.cells.forEach(function (c) { nRows = Math.max(nRows, c.row + 1); nCols = Math.max(nCols, c.col + c.cs); sizes[c.row] = (sizes[c.row] || 0) + 1; });
    var nd = new Uint8Array(td.length + (nRows - oldRows) * 2);
    nd.set(td.subarray(0, 18)); w16(nd, 4, nRows); w16(nd, 6, nCols);
    for (var r = 0; r < nRows; r++) w16(nd, 18 + r * 2, sizes[r] || 0);
    nd.set(td.subarray(18 + oldRows * 2), 18 + nRows * 2);
    R[t.ti].data = nd;
  }
  /* 한 행의 레코드 묶음에서 {{|목록}} 이 든 칸을 목록 개수만큼 옆으로 늘린다(너비는 나눠 가짐) */
  function expandColsInRow(block, L, scope) {
    var starts = [], k, out = [], shift = 0, hit = false;
    for (k = 0; k < block.length; k++) if (block[k].tag === T.LIST && block[k].level === L + 1) starts.push(k);
    starts.forEach(function (s, n) {
      var cell = block.slice(s, n + 1 < starts.length ? starts[n + 1] : block.length), mk = null;
      for (k = 1; k < cell.length && !mk; k++) if (cell[k].tag === T.PH && cell[k].level === L + 1) mk = marker(cell, k, '|', scope);
      var col = u16(cell[0].data, 8) + shift;
      w16(cell[0].data, 8, col);
      if (!mk) { out = out.concat(cell); return; }
      hit = true;
      var list = lookup(scope, mk.name);
      if (!Array.isArray(list) || !list.length) list = [''];
      var w = u32(cell[0].data, 16), each = Math.floor(w / list.length);
      list.forEach(function (item, j) {
        var cp = cell.map(clone);
        var nw = j === list.length - 1 ? w - each * (list.length - 1) : each;
        w16(cp[0].data, 8, col + j); w32(cp[0].data, 16, nw); if (cp[0].data.length >= 38) w32(cp[0].data, 34, nw);   // 칸 너비는 두 곳에 적혀 있다
        fillScope(cp, { data: scope.data, item: item, index: j + 1 });
        out = out.concat(cp);
      });
      shift += list.length - 1;
    });
    // 행 값에 w(칸 너비 비율)가 있고 칸 수와 맞으면 그 비율로 행 전체 너비를 다시 나눈다
    var wa = scope.item && scope.item.w;
    if (Array.isArray(wa)) {
      var at = [], tot = 0, sum = 0, used = 0;
      for (k = 0; k < out.length; k++) if (out[k].tag === T.LIST && out[k].level === L + 1) { at.push(k); tot += u32(out[k].data, 16); }
      wa.forEach(function (x) { sum += Math.max(0, Number(x) || 0); });
      if (at.length === wa.length && at.length > 1 && sum > 0) {
        at.forEach(function (q, n) {
          var nw = n === at.length - 1 ? tot - used : Math.max(300, Math.round(tot * Math.max(0, Number(wa[n]) || 0) / sum));
          used += nw; w32(out[q].data, 16, nw); if (out[q].data.length >= 38) w32(out[q].data, 34, nw);
        });
        hit = true;
      }
    }
    return hit ? out : block;
  }

  /* 복제한 표·그림에는 새 고유 번호를 준다(같은 번호의 개체가 둘 생기지 않게) */
  var ids = { used: {}, next: 0x7B000001 };
  function isObj(r) { if (r.tag !== T.CTRL || r.data.length < 40) return false; var id = u32(r.data, 0); return id === TBL || id === 0x67736f20 || id === 0x65716564 || id === 0x666f726d; }
  function freshIds(recs) { recs.forEach(function (r) { if (!isObj(r)) return; while (ids.used[ids.next]) ids.next++; w32(r.data, 36, ids.next); ids.used[ids.next] = 1; ids.next++; }); }
  /* 표의 row 행을 items 개수만큼 늘린다(0개면 그 행을 지운다).
     그 행에서 시작하는 세로 병합 칸(예: '수입' 제목 칸)은 복제하지 않고 아래로 늘린다. */
  function expandRow(R, ci, row, items, data) {
    var t = tableInfo(R, ci), proto = t.cells.filter(function (c) { return c.row === row; });
    if (!proto.length || t.ti < 0) return;
    var L = R[ci].level, spanners = proto.filter(function (c) { return c.rs > 1; });
    if (spanners.length && !items.length) items = [{}];
    if (!items.length && t.cells.every(function (c) { return c.row === row; })) items = [{}];   // 표에 이 행뿐이면 빈 행 하나는 남긴다(행이 없는 표는 잘못된 파일)
    var first = proto[0].i, last = proto[proto.length - 1].e;
    var rowH = 0; proto.forEach(function (c) { if (c.rs === 1 && c.h > rowH) rowH = c.h; });
    var out = [], delta = items.length - 1;
    items.forEach(function (item, n) {
      var cp = [], sc = { data: data, item: item, index: n + 1 };
      proto.forEach(function (c) {
        if (n > 0 && c.rs > 1) return;
        var cell = R.slice(c.i, c.e).map(clone);
        w16(cell[0].data, 10, row + n);
        if (c.rs > 1) { w16(cell[0].data, 14, c.rs + delta); w32(cell[0].data, 20, Math.max(0, c.h + delta * rowH)); }
        cp = cp.concat(cell);
      });
      if (n > 0) freshIds(cp);
      cp = expandColsInRow(cp, L, sc);
      fillScope(cp, sc);
      out = out.concat(cp);
    });
    t.cells.forEach(function (c) {
      if (c.row > row) w16(R[c.i].data, 10, c.row + delta);
      else if (c.row < row && c.row + c.rs > row) { w16(R[c.i].data, 14, Math.max(1, c.rs + delta)); w32(R[c.i].data, 20, Math.max(0, c.h + delta * rowH)); }
    });
    var cd = R[ci].data; w32(cd, 20, Math.max(0, u32(cd, 20) + delta * rowH));
    R.splice.apply(R, [first, last - first].concat(out));
    fixTable(R, ci);
  }
  /* 표 안의 행 반복 {{@목록}} 과 칸 반복 {{|목록}} 을 푼다 (뒤에서부터) */
  function expandTables(R, scope) {
    var i, j, k;
    for (i = R.length - 1; i >= 0; i--) {
      if (!isTable(R[i])) continue;
      var L = R[i].level;
      for (var guard = 0; guard < 50; guard++) {
        var t = tableInfo(R, i), hit = null;
        for (j = 0; j < t.cells.length && !hit; j++) {
          for (k = t.cells[j].i + 1; k < t.cells[j].e && !hit; k++) {
            if (R[k].tag === T.PH && R[k].level === L + 1) { var mk = marker(R, k, '@', scope); if (mk) hit = { row: t.cells[j].row, name: mk.name }; }
          }
        }
        if (!hit) break;
        var items = lookup(scope, hit.name);
        expandRow(R, i, hit.row, Array.isArray(items) ? items : [], scope.data);
      }
      // 반복 행이 아닌 행(제목 행 등)의 칸 반복
      var t2 = tableInfo(R, i), rows = {};
      t2.cells.forEach(function (c) { (rows[c.row] = rows[c.row] || []).push(c); });
      Object.keys(rows).map(Number).sort(function (a, b) { return b - a; }).forEach(function (r) {
        var cs = rows[r], s = cs[0].i, e = cs[cs.length - 1].e, block = R.slice(s, e), nb = expandColsInRow(block, L, scope);
        if (nb !== block) R.splice.apply(R, [s, e - s].concat(nb));
      });
      fixTable(R, i);
    }
  }

  function fillRecords(R, data) {
    var i, top = { data: data };
    ids.used = {}; ids.next = 0x7B000001; R.forEach(function (r) { if (isObj(r)) ids.used[u32(r.data, 36)] = 1; });
    expandTables(R, top);
    // 문단 반복·조건
    for (i = 0; i < R.length; i++) {
      if (R[i].tag !== T.PH) continue;
      var m = marker(R, i, '*?', top);
      if (!m) continue;
      if (m.kind === '?') {
        if (!truthy(lookup(top, m.name))) { R.splice(i, end(R, i) - i); i--; }
        else subPara(R, i, /\{\{\?[^{}]*\}\}/g, function () { return ''; });
        continue;
      }
      var protos = [], p = i;
      while (p < R.length && R[p].tag === T.PH && R[p].level === R[i].level) {
        var mm = marker(R, p, '*');
        if (!mm || mm.name !== m.name) break;
        var pe = end(R, p); protos.push({ v: mm.variant, recs: R.slice(p, pe) }); p = pe;
      }
      var list = lookup(top, m.name), out = [];
      if (!Array.isArray(list) || !list.length) list = [''];
      list.forEach(function (item, n) {
        var want = item && typeof item === 'object' && item.v != null ? String(item.v) : null, pr = protos[0];
        if (want != null) protos.forEach(function (x) { if (x.v === want) pr = x; });
        var cp = pr.recs.map(clone), sc = { data: data, item: item, index: n + 1 };
        freshIds(cp);
        expandTables(cp, sc);
        fillScope(cp, sc);
        out = out.concat(cp);
      });
      R.splice.apply(R, [i, p - i].concat(out));
      i += out.length - 1;
    }
    fillScope(R, top);
    fixLists(R);
  }

  /* 문단 머리의 제어 문자 표시값: 글자에 들어 있는 제어 문자(32 미만, 문단 끝 13 제외)마다 그 번호의 비트를 켠다 */
  function ctrlMask(R, i) {
    var m = 0;
    if (hasText(R, i)) { var d = R[i + 1].data, n = d.length >> 1, k = 0; while (k < n) { var c = u16(d, k * 2); if (c < 32 && c !== 13) m |= (1 << c); k += CTRL8[c] ? 8 : 1; } }
    return m >>> 0;
  }
  /* 줄 나눔 캐시를 지우고(한글이 열 때 다시 계산) 문단 수·마지막 문단 표시·제어 문자 표시값을 맞춘다 */
  function fixLists(R) {
    var i;
    for (i = R.length - 1; i >= 0; i--) if (R[i].tag === T.PLS) R.splice(i, 1);
    var lastOf = {}, countOf = {}, owner = [];   // owner[level] = 그 레벨 문단 목록의 주인(LIST 레코드 번호, 최상위는 -1)
    owner[0] = -1;
    for (i = 0; i < R.length; i++) {
      var r = R[i];
      owner.length = Math.min(owner.length, r.level + 1);
      if (r.tag === T.LIST) { owner[r.level] = i; countOf[i] = 0; continue; }
      if (r.tag === T.CTRL) { owner[r.level + 1] = undefined; continue; }
      if (r.tag !== T.PH) continue;
      w16(r.data, 16, 0);
      w32(r.data, 0, u32(r.data, 0) & 0x7fffffff);
      w32(r.data, 4, ctrlMask(R, i));
      var o = owner[r.level];
      if (o === undefined) continue;
      lastOf[o] = i; if (o >= 0) countOf[o]++;
    }
    Object.keys(lastOf).forEach(function (o) { var d = R[lastOf[o]].data; w32(d, 0, (u32(d, 0) | 0x80000000) >>> 0); });
    Object.keys(countOf).forEach(function (o) { if (countOf[o] > 0) w16(R[o].data, 0, countOf[o]); });
  }

  function bytes(c) { return c instanceof Uint8Array ? c : new Uint8Array(c); }
  function open(input) {
    var cfb = CFB.parse(bytes(input)), doc = { cfb: cfb, sections: [] };
    var fh = CFB.find(cfb, '/FileHeader');
    if (!fh) throw new Error('한글(HWP 5.0) 파일이 아닙니다');
    var flags = u32(bytes(fh.content), 36);
    if (flags & 2) throw new Error('암호가 걸린 문서는 쓸 수 없습니다');
    doc.compressed = !!(flags & 1);
    cfb.FullPaths.forEach(function (p, idx) {
      var m = /\/BodyText\/Section(\d+)$/.exec(p);
      if (!m) return;
      var raw = bytes(cfb.FileIndex[idx].content);
      doc.sections.push({ n: +m[1], path: p.replace(/^[^/]*/, ''), recs: parseRecords(doc.compressed ? pako.inflateRaw(raw) : raw) });
    });
    doc.sections.sort(function (a, b) { return a.n - b.n; });
    return doc;
  }
  function put(doc, path, content) { CFB.utils.cfb_add(doc.cfb, path, content); }
  var MARK = '/\u0001Sh33tJ5';   // 라이브러리가 쓸 때마다 덧붙이는 표식 스트림 — 한글 파일에는 넣지 않는다
  function save(doc) {
    doc.sections.forEach(function (s) { var b = buildRecords(s.recs); put(doc, s.path, doc.compressed ? pako.deflateRaw(b) : b); });
    if (CFB.find(doc.cfb, MARK)) CFB.utils.cfb_del(doc.cfb, MARK);
    var find = CFB.find, out;
    CFB.find = function (c, path) { return path === MARK ? {} : find.apply(CFB, arguments); };
    try { CFB.utils.cfb_gc(doc.cfb); out = CFB.write(doc.cfb, { type: 'array' }); } finally { CFB.find = find; }
    return fixAlloc(bytes(out));
  }
  /* 복합 파일의 할당표 끝 정리: 라이브러리는 파일 끝을 넘는 자리(FAT)와 작은 스트림 영역을 넘는 자리(mini FAT)를
     '사슬 끝'으로 채우는데, 규격(MS-CFB)과 한글이 쓰는 값은 '빈 자리'(FFFFFFFF)다. 엄격한 프로그램도 열 수 있게 바꾼다. */
  function fixAlloc(b) {
    if (b.length < 1024 || u16(b, 30) !== 9) return b;   // 512바이트 섹터 파일만
    var FREE = 0xFFFFFFFF, n = (b.length - 512) >>> 9, nfat = u32(b, 44), fatSecs = [], k, e, at, guard = 0;
    for (k = 0; k < 109 && fatSecs.length < nfat; k++) fatSecs.push(u32(b, 76 + k * 4));
    for (var ds = u32(b, 68); ds < n && fatSecs.length < nfat && guard++ < 100000; ds = u32(b, 512 + ds * 512 + 508))   // 큰 파일: FAT 섹터 목록이 이어지는 섹터(DIFAT)
      for (e = 0; e < 127 && fatSecs.length < nfat; e++) fatSecs.push(u32(b, 512 + ds * 512 + e * 4));
    function fat(i) { var sec = fatSecs[i >>> 7]; return sec == null || sec >= n ? FREE : u32(b, 512 + sec * 512 + (i & 127) * 4); }
    for (k = 0; k < fatSecs.length; k++) if (fatSecs[k] < n) for (e = 0; e < 128; e++) if (k * 128 + e >= n) w32(b, 512 + fatSecs[k] * 512 + e * 4, FREE);
    // mini FAT: 뿌리 항목의 크기로 작은 섹터 수를 알아낸다
    var dir = u32(b, 48), mini = u32(b, 60);
    if (dir >= n) return b;
    var minis = Math.ceil(u32(b, 512 + dir * 512 + 120) / 64), idx = 0;
    for (guard = 0; mini < n && guard++ < 100000; mini = fat(mini))
      for (e = 0; e < 128; e++, idx++) { at = 512 + mini * 512 + e * 4; if (idx >= minis && u32(b, at) !== FREE) w32(b, at, FREE); }
    return b;
  }
  /* ---------------- 표 칸 조판: 줄 배치(LINE_SEG)와 칸 높이 ----------------
     한글이 저장한 파일은 칸 안 문단마다 줄 배치(몇 줄인지, 줄마다 어디서 시작하고 높이가 얼마인지)를 적어 두고,
     프로그램들은 이것으로 칸 안 문단을 쌓고 행 높이를 정한다. 줄 배치가 없으면 문단이 한자리에 겹쳐 그려지는 프로그램이 있다.
     그래서 칸 안 문단은 직접 줄을 나눠 적는다. 글자 너비는 넉넉하게(한글 1em, 빈칸 0.5em, 영문·숫자는 나눔스퀘어 네오 기준) 잡아
     실제보다 일찍 줄을 바꾸는 일은 있어도 줄이 칸 밖으로 넘치거나 겹치는 일은 없게 한다. 칸 밖(본문) 문단은 아래 '본문 조판'(layoutBody)에서 적는다. */
  var ASCW = [243, 274, 427, 794, 667, 959, 719, 238, 384, 384, 500, 653, 228, 460, 237, 451, 713, 458, 673, 689, 716, 674, 691, 631, 716, 691, 277, 277, 593, 623, 593, 550, 996, 758, 736, 750, 766, 633, 598, 759, 773, 235, 440, 673, 583, 962, 768, 781, 696, 811, 718, 687, 698, 768, 769, 1074, 703, 683, 652, 398, 452, 398, 600, 550, 600, 596, 653, 607, 653, 628, 426, 648, 633, 267, 309, 554, 235, 938, 633, 638, 623, 653, 400, 569, 408, 633, 588, 908, 550, 576, 568, 410, 264, 410, 634];   // 글자 32~126의 너비(전각의 1/1000), 나눔스퀘어 네오
  var GENW = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];   // 너비를 모르는 글꼴의 영문·숫자(일반적인 고딕 글꼴 값)
  var NARROW = { 0xB7: 270, 0x2022: 500, 0x2018: 210, 0x2019: 210, 0x201C: 360, 0x201D: 360, 0x2026: 780, 0x2013: 610, 0x2014: 730 };   // 좁은 문장부호(나눔스퀘어 네오)
  var EXT = { 1: 1, 2: 1, 3: 1, 11: 1, 12: 1, 14: 1, 15: 1, 16: 1, 17: 1, 18: 1, 21: 1, 22: 1, 23: 1 };   // 딸린 제어 기록(CTRL_HEADER)이 있는 제어 문자
  var NOSTART = '.,!?:;)]}%\u00B7\u2027\u2019\u201D\u3001\u3002\u300D\u300F\u3009\u300B\u3011\uFF09\uFF0C\uFF0E~', NOEND = '([{\u2018\u201C\u300C\u300E\u3008\u300A\u3010\uFF08';
  function i32(d, o) { return u32(d, o) | 0; }
  function i8(v) { return (v << 24) >> 24; }
  function s16(d, o) { var v = u16(d, o); return v > 32767 ? v - 65536 : v; }   // 개체 바깥 여백은 음수일 수 있다
  /* 글자 모양(글꼴·크기·장평·자간·굵기)과 문단 모양(여백·줄 간격·줄 나눔 기준).
     글자 모양은 한글용(h)과 영문·숫자용(l) 값을 따로 둔다. nsn: 나눔스퀘어 네오(글자 너비를 아는 글꼴) */
  function docShapes(doc) {
    var e = CFB.find(doc.cfb, '/DocInfo'), out = { cs: [], ps: [] }, counts = [], fonts = [[], [], [], [], [], [], []], fi = 0;
    if (!e) return out;
    var raw = bytes(e.content);
    parseRecords(doc.compressed ? pako.inflateRaw(raw) : raw).forEach(function (r) {
      var d = r.data, k;
      if (r.tag === 17) { for (k = 0; k < 8 && k * 4 + 4 <= d.length; k++) counts.push(u32(d, k * 4)); }
      else if (r.tag === 19 && d.length >= 3) {
        var lang = 0, acc = 0, nm = '', len = u16(d, 1);
        for (k = 1; k <= 7; k++) { acc += counts[k] || 0; if (fi < acc) { lang = k - 1; break; } }
        for (k = 0; k < len && 3 + k * 2 + 1 < d.length; k++) nm += String.fromCharCode(u16(d, 3 + k * 2));
        fonts[lang].push(nm); fi++;
      } else if (r.tag === 21 && d.length >= 50) {
        var at = u32(d, 46), base = Math.max(100, i32(d, 42)), NSN = /나눔스퀘어 ?네오|NanumSquare ?Neo/i;
        var one = function (slot) { var nm = fonts[slot][u16(d, slot * 2)] || ''; return { size: base * (d[28 + slot] || 100) / 100, k: (d[14 + slot] || 100) / 100 * (1 + i8(d[21 + slot]) / 100), nsn: NSN.test(nm), mono: /체$/.test(nm), heavy: /Bold|Heavy/i.test(nm) }; };
        out.cs.push({ h: one(0), l: one(1), bold: !!(at & 2), fontSpace: !!(at & 0x2000000) });
      } else if (r.tag === 25 && d.length >= 28) {
        var a = u32(d, 0);
        out.ps.push({ byChar: !!(a & 0x80), latinChar: ((a >> 5) & 3) === 2, head: (a >> 23) & 3, valign: (a >> 20) & 3, pb: !!(a & 0x80000), ml: i32(d, 4) / 2, mr: i32(d, 8) / 2, ind: i32(d, 12) / 2, sb: i32(d, 16) / 2, sa: i32(d, 20) / 2, lsType: a & 3, ls: d.length >= 54 ? u32(d, 50) : i32(d, 24) });
      }
    });
    return out;
  }
  /* 글자 너비(hwpunit). 한글이 줄을 나눌 때 쓰는 값과 맞춘다: 글꼴의 글자 너비 × 크기 × 장평 × (1 + 자간),
     빈칸은 반각(글꼴에 어울리는 빈칸을 쓰면 글꼴의 빈칸). 너비를 모르는 글꼴은 넉넉하게 잡는다(한글 전각, 영문·숫자는 나눔스퀘어 네오 값) */
  function glyphWidth(c, cs) {
    var f = c < 0x250 && c !== 32 ? cs.l : cs.h, bold = cs.bold || f.heavy, b;
    if (c === 32 || c === 30 || c === 31) b = cs.fontSpace && f.nsn ? 250 : 500;
    else if (c < 127) b = f.mono ? 500 : ((f.nsn ? ASCW : GENW)[c - 32] || 600) * (bold ? 1.05 : 1);
    else if (NARROW[c]) b = f.nsn ? NARROW[c] : Math.max(NARROW[c], 500);
    else if (c >= 0xAC00 && c <= 0xD7A3) b = f.nsn ? 948 * (cs.bold ? 1.01 : 1) : 1000;
    else b = c < 0x1100 && c < 0x2000 ? 750 : 1000;
    return b / 1000 * f.size * f.k;
  }
  function wide(c) { return c >= 0x1100; }
  /* 줄 아래 간격: 글자 크기 f 에 줄 간격 비율을 곱한 값(비율), 고정 값, 여백만 주는 값. 한글은 4 단위로 맞춰 적는다(540, 116, -992 …) */
  function lineGap(ps, f, h) {
    var v = ps.lsType === 0 ? f * (ps.ls - 100) / 100 : ps.lsType === 2 ? ps.ls / 2 : Math.max(0, ps.ls / 2 - h);
    return (v < 0 ? -1 : 1) * Math.round(Math.abs(v) / 4) * 4;
  }
  /* 문단 k 를 너비 avail 인 칸에 놓았을 때의 줄들. y 는 이 문단이 시작하는 세로 위치(칸 안쪽 위에서부터) */
  function layoutPara(R, k, sh, avail, y) {
    var L = R[k].level, e = end(R, k), d = hasText(R, k) ? R[k + 1].data : null, n = d ? d.length >> 1 : 0, shapes = [], ctrls = [], j, q;
    for (j = k + 1; j < e; j++) {
      if (R[j].level !== L + 1) continue;
      if (R[j].tag === T.PCS) for (q = 0; q + 8 <= R[j].data.length; q += 8) shapes.push([u32(R[j].data, q), u32(R[j].data, q + 4)]);
      else if (R[j].tag === T.CTRL) ctrls.push(j);
    }
    var ps = sh.ps[u16(R[k].data, 8)] || { ml: 0, mr: 0, ind: 0, sb: 0, sa: 0, lsType: 0, ls: 160, head: 0, valign: 0 }, ONE = { size: 1000, k: 1, nsn: false, mono: false, heavy: false }, DEF = { h: ONE, l: ONE, bold: false, fontSpace: false };
    function fsize(cs, c) { return (c != null && c < 0x250 && c !== 32 ? cs.l : cs.h).size; }
    function shapeAt(pos) { var id = shapes.length ? shapes[0][1] : 0; for (var x = 0; x < shapes.length && shapes[x][0] <= pos; x++) id = shapes[x][1]; return sh.cs[id] || DEF; }
    // 글자·개체를 하나씩 늘어놓는다: p 글자 위치, w 너비, h 높이(글자 크기 또는 개체 높이), f 글자 크기, sp 빈칸, br 강제 줄 바꿈
    var items = [], pos = 0, ci = 0, unk = false;
    while (pos < n) {
      var c = u16(d, pos * 2), cs = shapeAt(pos);
      if (c === 13) break;
      if (c === 10) { items.push({ p: pos, w: 0, h: fsize(cs), f: fsize(cs), br: true }); pos++; continue; }
      if (c === 9) { items.push({ p: pos, w: 0, h: fsize(cs), f: fsize(cs), tab: true, c: 9 }); pos += 8; continue; }
      if (CTRL8[c]) {
        var it = { p: pos, w: 0, h: 0, f: fsize(cs), c: 0 };
        if (EXT[c]) {
          var cj = ctrls[ci++], cd = cj != null ? R[cj].data : null, id = cd && cd.length >= 4 ? u32(cd, 0) : 0;
          if (c === 11 && cd && cd.length >= 36 && (id === TBL || id === 0x67736f20) && (u32(cd, 4) & 1)) { it.w = Math.max(0, u32(cd, 16) + s16(cd, 28) + s16(cd, 30)); it.h = Math.max(0, u32(cd, 20) + s16(cd, 32) + s16(cd, 34)); it.obj = true; }
        }
        items.push(it); pos += 8; continue;
      }
      if (c < 32 && c !== 24 && c !== 30 && c !== 31) { pos++; continue; }
      if (c === 24) c = 45;
      items.push({ p: pos, w: glyphWidth(c, cs), h: fsize(cs, c), f: fsize(cs, c), sp: c === 32, c: c }); pos++;
      if (c !== 32 && !(c < 0x250 ? cs.l : cs.h).nsn) unk = true;
    }
    var x0 = Math.max(0, ps.ml), segW = Math.max(200, avail - Math.max(0, ps.ml) - Math.max(0, ps.mr)), lines = [], li = 0, w = 0, bk = -1, first = true, hung = false, m;
    function room() { return Math.max(200, segW - (first ? Math.max(0, ps.ind) : Math.max(0, -ps.ind))); }
    function close(to) { lines.push([li, to]); li = to; first = false; hung = false; bk = -1; w = 0; for (var z = li; z < m; z++) w += items[z].w; }
    for (m = 0; m < items.length; m++) {
      var t = items[m], prev = m > li ? items[m - 1] : null;
      if (t.br) { m++; close(m); m--; continue; }
      if (t.tab) { t.w = (Math.floor(w / 4000) + 1) * 4000 - w; }
      if (t.sp) {
        if (w + t.w > room() + 0.5 && m > li) { if (hung) close(m); else hung = true; }
        w += t.w; continue;
      }
      if (prev) {   // 여기서 줄을 바꿔도 되는가
        var can = prev.sp || prev.tab || prev.obj || t.obj;
        if (!can && ps.byChar) can = (wide(t.c) || wide(prev.c) || ps.latinChar) && NOSTART.indexOf(String.fromCharCode(t.c)) < 0 && NOEND.indexOf(String.fromCharCode(prev.c)) < 0;
        if (can) bk = m;
      }
      while (w + t.w > room() + 0.5 && m > li) {   // 넘치면 줄을 바꾼다: 바꿀 수 있는 자리(bk)가 있으면 거기서, 없으면(긴 낱말) 이 글자 앞에서
        var at = bk > li ? bk : m;
        close(at);
      }
      w += t.w;
    }
    if (li < items.length || !lines.length || items[items.length - 1].br) lines.push([li, items.length]);
    var segs = [], txt = [], yy = y + Math.max(0, ps.sb), bottom = yy, defSize = fsize(shapeAt(0)), endSize = fsize(shapeAt(n ? pos : 0));   // endSize: 문단 끝 표시의 글자 크기(마지막 줄 높이에 들어간다)
    lines.forEach(function (ln) {
      var h = 0, f = 0, z, has = false;
      for (z = ln[0]; z < ln[1]; z++) { if (items[z].h > h) h = items[z].h; if (items[z].f > f) f = items[z].f; if (items[z].c > 32) has = true; }   // f: 줄 간격을 정하는 글자 크기(표·그림 자리 글자의 크기도 센다)
      if (ln === lines[lines.length - 1]) { if (endSize > f) f = endSize; if (endSize > h) h = endSize; }
      if (!f) f = ln[0] < items.length ? items[ln[0]].f : (items.length ? items[items.length - 1].f : defSize);
      if (!h) h = f;
      h = Math.round(h); f = Math.round(f);
      var sp = lineGap(ps, f, h);
      var start = ln[0] < items.length ? items[ln[0]].p : Math.max(0, n - 1);
      var fl = 0x60000;   // 줄의 첫·끝 조각. 들여쓰기가 걸리는 줄(첫 줄 들여쓰기의 첫 줄, 내어쓰기의 둘째 줄부터)과 문단 머리가 붙는 줄에 표시를 더한다
      if (ps.head) fl |= segs.length ? 0x100000 : 0x200000; else if (ps.ind > 0 ? !segs.length : (ps.ind < 0 && segs.length > 0)) fl |= 0x100000;
      segs.push([segs.length ? start : 0, yy, h, h, ps.valign === 2 ? Math.floor(h / 2) : Math.round(h * 0.85), sp, x0, segW, fl]); txt.push(has);
      bottom = yy + h; yy += h + sp;
    });
    return { segs: segs, y: yy + Math.max(0, ps.sa), bottom: bottom, unk: unk, txt: txt };
  }
  /* 세로쓰기 칸의 문단: 줄을 나누지 않고 한 줄로 둔다(줄 길이는 칸 높이 — 행 높이가 정해진 뒤 채운다) */
  function layoutVertical(R, k, sh, y) {
    var L = R[k].level, e = end(R, k), ps = sh.ps[u16(R[k].data, 8)] || { sb: 0, sa: 0, lsType: 0, ls: 160 }, f = 0, j, q;
    for (j = k + 1; j < e; j++) if (R[j].level === L + 1 && R[j].tag === T.PCS) for (q = 0; q + 8 <= R[j].data.length; q += 8) { var cs = sh.cs[u32(R[j].data, q + 4)]; if (cs && cs.h.size > f) f = cs.h.size; }
    f = Math.round(f || 1000);
    var sp = lineGap(ps, f, f), yy = y + Math.max(0, ps.sb);
    return { segs: [[0, yy, f, f, Math.round(f * 0.5), sp, 0, 0, 0x60000]], y: yy + f + sp + Math.max(0, ps.sa), bottom: yy + f };
  }
  function putSegs(R, k, segs) {
    var L = R[k].level, e = end(R, k), at = k + 1, j;
    for (j = e - 1; j > k; j--) if (R[j].level === L + 1 && R[j].tag === T.PLS) R.splice(j, 1);
    e = end(R, k);
    for (j = k + 1; j < e; j++) if (R[j].level === L + 1 && (R[j].tag === T.PT || R[j].tag === T.PCS)) at = j + 1;
    var data = new Uint8Array(segs.length * 36);
    segs.forEach(function (s, x) { for (var f = 0; f < 9; f++) w32(data, x * 36 + f * 4, s[f] >>> 0); });
    R.splice(at, 0, { tag: T.PLS, level: L + 1, data: data });
    w16(R[k].data, 16, segs.length);
  }
  /* 글상자와 머리말·꼬리말 안의 문단에도 줄 배치를 적는다(크기는 건드리지 않는다) */
  function layoutBoxes(R, sh) {
    for (var i = R.length - 1; i >= 0; i--) {
      if (R[i].tag !== T.LIST) continue;
      var L = R[i].level, d = R[i].data, j = i - 1, avail = 0, vert = (d.length >= 8 ? u32(d, 4) & 7 : 0) !== 0, vlen = 0;
      while (j >= 0 && R[j].level >= L) j--;
      if (j < 0) continue;
      if (R[j].tag === 76 && d.length >= 20) { avail = u32(d, 16) - u16(d, 8) - u16(d, 10); var g = j; while (g >= 0 && !(R[g].tag === T.CTRL && R[g].level < R[j].level)) g--; if (g >= 0 && R[g].data.length >= 24) vlen = u32(R[g].data, 20) - u16(d, 12) - u16(d, 14); }   // 글상자
      else if (R[j].tag === T.CTRL && R[j].data.length >= 4 && (u32(R[j].data, 0) === 0x68656164 || u32(R[j].data, 0) === 0x666f6f74) && d.length >= 12) avail = u32(d, 8);   // 머리말·꼬리말
      else continue;
      if (avail < 200 || avail > 1000000) continue;
      var y = 0, todo = [];
      for (var k = i + 1; k < R.length && R[k].level >= L; k++) {
        if (R[k].level !== L) continue;
        if (R[k].tag !== T.PH) break;
        var out = vert ? layoutVertical(R, k, sh, y) : layoutPara(R, k, sh, avail, y);
        if (vert) out.segs.forEach(function (sg) { sg[7] = Math.max(200, vlen); });
        y = out.y; todo.push([k, out.segs]);
      }
      todo.reverse().forEach(function (p) { putSegs(R, p[0], p[1]); });
    }
  }
  /* 모든 표(안쪽 표부터)의 칸에 줄 배치를 적고, 칸 높이·표 높이를 내용이 들어갈 만큼으로 맞춘다 */
  function layoutCells(R, sh) {
    layoutBoxes(R, sh);
    for (var i = R.length - 1; i >= 0; i--) {
      if (!isTable(R[i])) continue;
      var t = tableInfo(R, i);
      if (t.ti < 0 || !t.cells.length || R[t.ti].data.length < 18) continue;
      var td = R[t.ti].data, tm = [u16(td, 10), u16(td, 12), u16(td, 14), u16(td, 16)], need = [], todo = [], rh = [], a;
      t.cells.forEach(function (c, x) {
        var d = R[c.i].data, m = (u32(d, 4) & 0x10000) && d.length >= 32 ? [u16(d, 24), u16(d, 26), u16(d, 28), u16(d, 30)] : tm;
        var avail = Math.max(200, c.w - m[0] - m[1]), y = 0, bottom = 0, L = R[c.i].level, vert = (u32(d, 4) & 7) !== 0;
        for (var k = c.i + 1; k < c.e; k++) {
          if (R[k].tag !== T.PH || R[k].level !== L) continue;
          var out = vert ? layoutVertical(R, k, sh, y) : layoutPara(R, k, sh, avail, y);
          y = out.y; bottom = out.bottom; todo.push([k, out.segs, vert ? x : -1, m[2] + m[3]]);
        }
        need[x] = vert ? c.h : Math.max(c.h, m[2] + bottom + m[3]);   // 세로쓰기 칸은 행을 늘리지 않는다
        for (a = 0; a < c.rs; a++) if (rh[c.row + a] == null) rh[c.row + a] = 0;
      });
      // 행의 실제 높이 = max(칸에 적힌 최소 높이, 내용 높이 + 위아래 여백). 한글처럼 칸의 최소 높이는 그대로 두고 표 전체 높이만 실제 값으로 적는다
      t.cells.forEach(function (c, x) { if (c.rs === 1 && need[x] > rh[c.row]) rh[c.row] = need[x]; });
      t.cells.forEach(function (c, x) {   // 여러 행에 걸친 칸이 더 크면 모자란 만큼을 마지막 행에 더한다
        if (c.rs < 2) return;
        var sum = 0; for (a = 0; a < c.rs; a++) sum += rh[c.row + a];
        if (need[x] > sum) rh[c.row + c.rs - 1] += need[x] - sum;
      });
      var total = 0, protect = !!(u32(R[i].data, 4) & 0x100000);   // '크기 보호'가 걸린 표(라벨 용지 등)는 높이를 건드리지 않는다
      rh.forEach(function (h) { total += h || 0; });
      if (!protect && total > 0 && R[i].data.length >= 24) w32(R[i].data, 20, total);
      todo.forEach(function (p) {   // 세로쓰기 칸의 줄 길이 = 칸의 실제 높이 − 위아래 여백
        if (p[2] < 0) return;
        var c = t.cells[p[2]], h = 0; for (a = 0; a < c.rs; a++) h += rh[c.row + a] || 0;
        p[1].forEach(function (sg) { sg[7] = Math.max(200, (protect ? c.h : Math.max(c.h, h)) - p[3]); });
      });
      todo.sort(function (p, q) { return q[0] - p[0]; }).forEach(function (p) { putSegs(R, p[0], p[1]); });
    }
  }

  /* ---------------- 본문 조판: 칸 밖(최상위) 문단의 줄 배치 ----------------
     한글이 저장한 파일은 본문 문단에도 줄 배치를 적어 둔다. 세로 위치는 단(쪽)의 맨 위에서 잰 값이고, 단·쪽이 바뀌면 0 부터 다시 센다.
     줄 배치가 없는 문단을 제대로 그리지 못하는 프로그램이 있어(글자처럼 놓인 그림이 겹치거나 빠짐) 본문도 한글과 같은 값으로 적는다.
     규칙(원본 문서들과 맞춰 봄): 다음 줄 위치 = 앞 줄 위치 + 높이 + 줄 간격(+ 문단 아래·위 간격), 줄의 아래 끝이 본문 높이를 넘으면 다음 단·쪽으로,
     새 다단 구역은 앞 구역의 끝에서 새 구역 첫 줄 높이만큼 내려온 곳에서 시작, 다른 구역이 뒤따르는(또는 배분) 다단은 단 높이를 고르게 맞춤,
     '자리 차지'로 떠 있는 표·그림은 그 아래에서 다음 문단이 이어지고 겹치는 빈 줄은 너비 0.
     셈할 수 없는 구성(각주, 어울림 배치, 너비가 다른 단, 글꼴 너비를 모르는 여러 줄 문단 등)이 있으면 그 구역은 줄 배치를 적지 않고 한글이 나누게 둔다. */
  var COLD = 0x636f6c64, GSO = 0x67736f20;
  function floor4(v) { return Math.floor(v / 4) * 4; }
  function pageBox(R) {   // 본문 영역의 너비·높이(구역의 첫 쪽 정의)
    for (var i = 0; i < R.length; i++) if (R[i].tag === 73 && R[i].data.length >= 40) {
      var d = R[i].data, a = u32(d, 36), land = a & 1, W = land ? u32(d, 4) : u32(d, 0), Hh = land ? u32(d, 0) : u32(d, 4), top = ((a >> 1) & 3) === 2;
      return { w: W - u32(d, 8) - u32(d, 12) - (top ? 0 : u32(d, 32)), h: Hh - u32(d, 16) - u32(d, 20) - u32(d, 24) - u32(d, 28) - (top ? u32(d, 32) : 0) };
    }
    return null;
  }
  /* 본문 줄 배치를 셈한다. probe 가 참이면 적지 않고, 단이 넘치는 곳 앞에 채움 문단이 있으면 { trim: 그 문단의 기록 번호 } 를 돌려준다.
     돌려주는 값: null(셈할 수 없어 적지 않음) 또는 { ok: true, pages: 쪽 수 } */
  function layoutBody(R, sh, probe) {
    var box = pageBox(R), tops = [], i, j, k, t;
    for (i = 0; i < R.length; i++) if (R[i].tag === T.PH && R[i].level === 0) tops.push(i);
    if (!box || !tops.length || box.h < 2000 || box.w < 2000) return null;
    var H0 = box.h, zone = null, zones = [], paras = [], units = [];
    for (t = 0; t < tops.length; t++) {   // 1) 문단마다 줄 상자
      k = tops[t];
      var div = R[k].data.length > 11 ? R[k].data[11] : 0, e = end(R, k), def = null, band = null;
      for (j = k + 1; j < e; j++) {
        if (R[j].tag !== T.CTRL || R[j].level !== 1 || R[j].data.length < 4) continue;
        var cd = R[j].data, id = u32(cd, 0);
        if (id === COLD && cd.length >= 8) { var ca = u16(cd, 4); if (!((ca >> 12) & 1) && ((ca >> 2) & 255) > 1) return null; def = { type: ca & 3, n: Math.max(1, (ca >> 2) & 255), gap: u16(cd, 6) }; }
        else if (id === 0x666e2020 || id === 0x656e2020) return null;   // 각주·미주
        else if ((id === TBL || id === GSO) && cd.length >= 36 && !(u32(cd, 4) & 1)) {   // 떠 있는 개체
          var wrap = (u32(cd, 4) >> 21) & 7, vrel = (u32(cd, 4) >> 3) & 3;
          if (wrap === 2 || wrap === 3) continue;   // 글 뒤로·글 앞으로: 흐름에 영향 없음
          if (wrap !== 1 || vrel !== 2 || band) return null;
          band = { top: i32(cd, 8), bottom: i32(cd, 8) + u32(cd, 20) + s16(cd, 32) + s16(cd, 34) };
        }
      }
      if (t === 0 || (div & 2)) {
        if (!def) def = zone ? { type: zone.type, n: zone.n, gap: zone.gap } : { type: 0, n: 1, gap: 0 };
        if (def.type === 2) return null;   // 평행 다단
        def.w = floor4(Math.floor((box.w - def.gap * (def.n - 1)) / def.n));
        if (def.w < 1000) return null;
        zone = def; zones.push({ u0: units.length, p0: paras.length, def: def });
      }
      var out = layoutPara(R, k, sh, zone.w, 0), ps = sh.ps[u16(R[k].data, 8)] || {};
      if (out.unk && out.segs.length > 1) return null;   // 글자 너비를 모르는 글꼴의 여러 줄 문단: 줄 나눔을 믿을 수 없다
      for (j = 0; j < out.segs.length; j++) {
        var sg = out.segs[j];
        if (band && sg[1] < band.bottom && sg[1] + sg[2] > band.top) { if (out.txt[j]) return null; sg[7] = 0; }
        units.push({ p: paras.length, q: j, first: j === 0, last: j === out.segs.length - 1, pre: j === 0 ? sg[1] : 0, h: sg[2], sp: sg[5], post: j === out.segs.length - 1 ? Math.max(0, out.y - (sg[1] + sg[2] + sg[5])) : 0 });
      }
      paras.push({ k: k, segs: out.segs, div: div, band: band, pb: !!ps.pb, filler: !!R[k].filler });
    }
    /* 2) 줄을 단·쪽에 놓는다. from..to 의 줄을 st(구역 위치 zt, 단 수 n)에서부터 놓고 줄마다 세로 위치를 돌려준다.
       limit 가 있으면(단 높이 맞춤) 그 높이로 n 단 안에 다 들어가야 하고, 안 들어가면 null */
    function flow(from, to, st, limit) {
      var pos = [], zt = st.zt, n = st.n, col = 0, y = 0, cnt = 0, page = 0, maxCur = 0, pageFrom = from, lim = limit != null ? limit : H0 - zt, fillers = [], paraTop = 0, x;
      function nextPage(at) { page++; zt = 0; col = 0; y = 0; cnt = 0; maxCur = 0; pageFrom = at; lim = H0; fillers = []; }
      function nextCol(at) { if (y > maxCur) maxCur = y; if (col + 1 >= n) { if (limit != null) return false; nextPage(at); } else { col++; y = 0; cnt = 0; fillers = []; } return true; }
      for (x = from; x < to; x++) {
        var u = units[x], pa = paras[u.p];
        if (u.first && x > from) {   // 구역 첫 문단의 나눔은 부르는 쪽에서 처리했다
          if ((pa.div & 4) || (pa.pb && (cnt > 0 || col > 0))) { if (limit != null) return null; if (y > maxCur) maxCur = y; nextPage(x); }
          else if (pa.div & 8) { if (!nextCol(x)) return null; }
        }
        if (u.first) paraTop = y;
        var v = y + u.pre;
        if (v + u.h > lim + 0.5 && cnt > 0) {   // 이 줄이 단에 안 들어간다
          if (probe && limit == null) {   // 채움 문단을 빼서 이 줄이 들어갈 수 있으면(모자란 높이 ≤ 이 단의 채움 문단 높이 합) 아래 것부터 하나 뺀다
            if (pa.filler) return { trim: pa.k };
            var have = 0; fillers.forEach(function (fl) { have += fl.adv; });
            if (fillers.length && have >= v + u.h - lim) return { trim: fillers[fillers.length - 1].k };
          }
          if (!nextCol(x)) return null;
          v = y + u.pre; if (u.first) paraTop = y;
        }
        pos[x] = v; y = v + u.h + u.sp + u.post; cnt++;
        if (u.last) {
          if (pa.filler) fillers.push({ k: pa.k, adv: y - paraTop });
          if (pa.band) {
            var bb = paraTop + pa.band.bottom, nx = paras[u.p + 1];
            if (bb > lim + 0.5 && nx && !(nx.div & 5) && !nx.pb) return 'no';   // 떠 있는 표가 쪽을 넘어가 나뉘는 경우: 뒤 문단의 자리를 셈할 수 없다
            if (bb > y) y = bb;
          }
        }
      }
      if (y > maxCur) maxCur = y;
      return { pos: pos, zt: zt, page: page, pageFrom: pageFrom, bottom: zt + maxCur, avail: page ? H0 : H0 - st.zt };
    }
    var all = [], bottom = 0, pages = 1, z;
    for (z = 0; z < zones.length; z++) {
      var from = zones[z].u0, to = z + 1 < zones.length ? zones[z + 1].u0 : units.length, d2 = zones[z].def, first = paras[zones[z].p0], zt = 0;
      if (z > 0) {
        if ((first.div & 4) || first.pb) pages++;
        else { zt = bottom + units[from].h; if (zt + units[from].h > H0) { zt = 0; pages++; } }   // 새 구역은 앞 구역 끝에서 첫 줄 높이만큼 내려와 시작한다
      }
      var r = flow(from, to, { zt: zt, n: d2.n }, null);
      if (!r || r === 'no') return null;
      if (r.trim != null) return r;
      for (j = from; j < to; j++) all[j] = r.pos[j];
      bottom = r.bottom; pages += r.page;
      if (d2.n > 1 && (z + 1 < zones.length || d2.type === 1) && to > r.pageFrom) {   // 단 높이 맞춤: 마지막 쪽의 줄들이 n 단에 다 들어가는 가장 낮은 높이
        var lo = 1, hi = Math.ceil(r.avail), st2 = { zt: r.zt, n: d2.n }, best = null, mid, b, saved = probe;
        probe = false;
        b = flow(r.pageFrom, to, st2, hi);
        if (b && b !== 'no') { best = b; while (lo < hi) { mid = (lo + hi) >> 1; b = flow(r.pageFrom, to, st2, mid); if (b && b !== 'no') { best = b; hi = mid; } else lo = mid + 1; } }
        probe = saved;
        if (best) { for (j = r.pageFrom; j < to; j++) all[j] = best.pos[j]; bottom = best.bottom; }
      }
    }
    if (probe) return { ok: true, pages: pages };
    for (t = paras.length - 1; t >= 0; t--) {   // 3) 적는다(뒤 문단부터: 기록 번호가 밀리지 않게)
      var pa2 = paras[t], base = -1;
      for (j = 0; j < units.length; j++) if (units[j].p === t) { base = j; break; }
      pa2.segs.forEach(function (sg, q) { sg[1] = Math.round(all[base + q]); });
      putSegs(R, pa2.k, pa2.segs);
    }
    return { ok: true, pages: pages };
  }
  /* 구역 하나의 본문 조판: 단이 넘치는 곳 앞의 채움 문단({{~}})을 하나씩 빼 보고, 줄 배치를 적는다 */
  function layoutSection(R, sh) {
    try {
      for (var guard = 0; guard < 60; guard++) {
        var r = layoutBody(R, sh, true);
        if (!r || r.trim == null) break;
        R.splice(r.trim, end(R, r.trim) - r.trim);
      }
      return layoutBody(R, sh, false);
    } catch (e) {   // 셈하다가 걸리면 본문 줄 배치를 모두 비운다(일부만 적힌 상태로 두지 않는다)
      for (var i = R.length - 1; i >= 0; i--) {
        if (R[i].tag === T.PLS && R[i].level === 1) R.splice(i, 1);
        else if (R[i].tag === T.PH && R[i].level === 0 && R[i].data.length >= 18) w16(R[i].data, 16, 0);
      }
      return null;
    }
  }
  function fill(template, data, images) {
    var doc = open(template);
    doc.sections.forEach(function (s) { fillRecords(s.recs, data || {}); });
    Object.keys(images || {}).forEach(function (name) { if (images[name]) setBin(doc, name, images[name]); });
    var sh = docShapes(doc);
    doc.sections.forEach(function (s) { layoutCells(s.recs, sh); layoutSection(s.recs, sh); });
    return save(doc);
  }
  /* BinData/이름 의 그림을 바꾼다(원본과 같은 형식의 파일이어야 한다) */
  function setBin(doc, name, data, rawStore) {
    var path = '/BinData/' + name;
    if (!CFB.find(doc.cfb, path)) throw new Error('그림 자리 없음: ' + name);
    put(doc, path, doc.compressed && !rawStore ? pako.deflateRaw(bytes(data)) : bytes(data));
  }
  function paragraphs(R) {
    var out = [], cell = [], n = 0;
    for (var i = 0; i < R.length; i++) {
      var r = R[i];
      cell.length = Math.min(cell.length, r.level + 1);
      if (r.tag === T.LIST) { cell[r.level] = r.data.length >= 16 ? [u16(r.data, 10), u16(r.data, 8)] : null; continue; }
      if (r.tag === T.CTRL) { cell[r.level + 1] = undefined; continue; }
      if (r.tag !== T.PH) continue;
      var t = paraText(R, i);
      out.push({ n: n++, i: i, level: r.level, cell: cell[r.level] || null, last: !!(u32(r.data, 0) & 0x80000000), text: t.plain });
    }
    return out;
  }
  return { open: open, save: save, fill: fill, fillRecords: fillRecords, fillScope: fillScope, fixLists: fixLists, paragraphs: paragraphs, paraText: paraText, writePara: writePara, docShapes: docShapes, layoutCells: layoutCells, layoutPara: layoutPara, layoutBody: layoutBody, layoutSection: layoutSection, pageBox: pageBox, subPara: subPara, setPara: setPara, expandRow: expandRow, tableInfo: tableInfo, fixTable: fixTable, expandTables: expandTables, isTable: isTable, end: end, clone: clone, setBin: setBin, put: put, parseRecords: parseRecords, buildRecords: buildRecords, T: T, u16: u16, u32: u32, w16: w16, w32: w32 };
});
