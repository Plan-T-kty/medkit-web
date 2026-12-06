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
  function clone(r) { return { tag: r.tag, level: r.level, data: r.data.slice() }; }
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
  function fillScope(R, scope, from, to) {
    for (var i = (to == null ? R.length : to) - 1; i >= (from || 0); i--) {
      if (R[i].tag !== T.PH) continue;
      var nl = false;
      subPara(R, i, TOKEN, function (all, name) {
        name = name.trim();
        var c = name.charAt(0);
        if (c === '*' || c === '@' || c === '?' || c === '|') return deferred(scope, name.slice(1).split('|')[0].trim()) ? null : '';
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
  function fill(template, data, images) {
    var doc = open(template);
    doc.sections.forEach(function (s) { fillRecords(s.recs, data || {}); });
    Object.keys(images || {}).forEach(function (name) { if (images[name]) setBin(doc, name, images[name]); });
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
  return { open: open, save: save, fill: fill, fillRecords: fillRecords, fillScope: fillScope, fixLists: fixLists, paragraphs: paragraphs, paraText: paraText, writePara: writePara, subPara: subPara, setPara: setPara, expandRow: expandRow, tableInfo: tableInfo, fixTable: fixTable, expandTables: expandTables, isTable: isTable, end: end, clone: clone, setBin: setBin, put: put, parseRecords: parseRecords, buildRecords: buildRecords, T: T, u16: u16, u32: u32, w16: w16, w32: w32 };
});
