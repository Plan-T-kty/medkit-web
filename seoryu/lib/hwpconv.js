/* hwpconv.js — 채워진 한글 문서(HwpFill.open 결과)를 워드(docx)와 미리보기(HTML)로 바꾼다. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./hwpfill.js'), require('pako'), require('cfb'));
  else root.HwpConv = factory(root.HwpFill, root.pako, root.CFB);
})(typeof self !== 'undefined' ? self : this, function (H, pako, CFB) {
  'use strict';
  var u16 = H.u16, u32 = H.u32, T = H.T;
  function i32(d, o) { return u32(d, o) | 0; }
  function bytes(c) { return c instanceof Uint8Array ? c : new Uint8Array(c); }
  function wstr(d, o, n) { var s = ''; for (var k = 0; k < n; k++) s += String.fromCharCode(u16(d, o + k * 2)); return s; }
  function color(v) { if (v === 0xffffffff) return null; var h = function (x) { return ('0' + (x & 255).toString(16)).slice(-2); }; return (h(v) + h(v >>> 8) + h(v >>> 16)).toUpperCase(); }
  var LINE_MM = [0.1, 0.12, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 0.6, 0.7, 1, 1.5, 2, 3, 4, 5];

  function docInfo(doc) {
    var e = CFB.find(doc.cfb, '/DocInfo'), raw = bytes(e.content), R = H.parseRecords(doc.compressed ? pako.inflateRaw(raw) : raw);
    var info = { fonts: [[], [], [], [], [], [], []], cs: [], ps: [], bf: [], bins: {} }, counts = [], fi = 0;
    R.forEach(function (r) {
      var d = r.data, k;
      if (r.tag === 17) { for (k = 0; k < 8 && k * 4 + 4 <= d.length; k++) counts.push(u32(d, k * 4)); }
      else if (r.tag === 18) {
        var attr = u16(d, 0);
        if ((attr & 15) === 1) { var id = u16(d, 2), n = u16(d, 4); info.bins[id] = { name: 'BIN' + ('000' + id.toString(16).toUpperCase()).slice(-4) + '.' + wstr(d, 6, n), ext: wstr(d, 6, n).toLowerCase(), raw: ((attr >> 4) & 3) === 2 }; }
      } else if (r.tag === 19) {
        var lang = 0, acc = 0; for (k = 1; k <= 7; k++) { acc += counts[k] || 0; if (fi < acc) { lang = k - 1; break; } }
        info.fonts[lang].push(wstr(d, 3, u16(d, 1))); fi++;
      } else if (r.tag === 20) {
        var b = { fill: null }, names = ['l', 'r', 't', 'b'];
        for (k = 0; k < 4; k++) b[names[k]] = { type: d[2 + k * 6], w: LINE_MM[d[3 + k * 6]] || 0.1, color: color(u32(d, 4 + k * 6)) || '000000' };
        if (d.length >= 40 && (u32(d, 32) & 1)) b.fill = color(u32(d, 36));
        info.bf.push(b);
      } else if (r.tag === 21) {
        var a = u32(d, 46);
        info.cs.push({ ratio: (d[14] || 100) / 100, face: u16(d, 0), latin: u16(d, 2), size: i32(d, 42) / 100 * (d[28] || 100) / 100, i: !!(a & 1), b: !!(a & 2), u: ((a >> 2) & 3) === 1, strike: ((a >> 18) & 7) > 0, sup: !!(a & 0x8000), sub: !!(a & 0x10000), color: color(u32(d, 52)) || '000000' });
      } else if (r.tag === 25) {
        var a1 = u32(d, 0);
        info.ps.push({ al: (a1 >> 2) & 7, ml: i32(d, 4), mr: i32(d, 8), ind: i32(d, 12), sb: i32(d, 16), sa: i32(d, 20), lsType: a1 & 3, ls: d.length >= 54 ? u32(d, 50) : i32(d, 24) });
      }
    });
    return info;
  }

  function buildModel(doc) {
    var info = docInfo(doc), page = { w: 59528, h: 84188, ml: 8504, mr: 8504, mt: 5668, mb: 4252, cols: 1, gap: 0 }, blocks = [];
    doc.sections.forEach(function (s) { blocks = blocks.concat(parseList(s.recs, 0, s.recs.length, 0)); });
    function parseList(R, from, to, level) {
      var out = [];
      for (var i = from; i < to; i++) {
        if (R[i].tag !== T.PH || R[i].level !== level) continue;
        var e = H.end(R, i); if (e > to) e = to;
        para(R, i, e, out); i = e - 1;
      }
      return out;
    }
    function para(R, i, e, out) {
      var h = R[i].data, L = R[i].level, ps = info.ps[u16(h, 8)] || {}, div = h[11];
      var p = { k: 'p', al: ps.al, ml: ps.ml || 0, mr: ps.mr || 0, ind: ps.ind || 0, sb: ps.sb || 0, sa: ps.sa || 0, ls: ps.lsType === 0 ? ps.ls : 0, brk: (div & 4) ? 'page' : ((div & 8) ? 'col' : null), runs: [] };
      var shapes = [], ctrls = [], j;
      for (j = i + 1; j < e; j++) {
        if (R[j].level !== L + 1) continue;
        if (R[j].tag === T.PCS) for (var k = 0; k + 8 <= R[j].data.length; k += 8) shapes.push([u32(R[j].data, k), u32(R[j].data, k + 4)]);
        if (R[j].tag === T.CTRL) ctrls.push(j);
      }
      var si = 0, ci = 0, cur = '', curCs = shapes.length ? shapes[0][1] : 0;
      function flush() { if (cur) p.runs.push({ t: 'text', s: cur, cs: info.cs[curCs] || {} }); cur = ''; }
      if (H.paraText(R, i).plain !== '' || true) {
        var d = (R[i + 1] && R[i + 1].tag === T.PT && R[i + 1].level === L + 1) ? R[i + 1].data : new Uint8Array(0), n = d.length >> 1, pos = 0;
        while (pos < n) {
          while (si + 1 < shapes.length && shapes[si + 1][0] <= pos) si++;
          if (shapes.length && shapes[si][1] !== curCs && shapes[si][0] <= pos) { flush(); curCs = shapes[si][1]; }
          var c = u16(d, pos * 2);
          if (c === 13) { pos++; continue; }
          if (c === 10) { flush(); p.runs.push({ t: 'br' }); pos++; continue; }
          if (c === 9) { flush(); p.runs.push({ t: 'tab' }); pos += 8; continue; }
          if (c < 32 && (c === 1 || c === 2 || c === 3 || c === 11 || c === 12 || (c >= 14 && c <= 18) || (c >= 21 && c <= 23))) {
            var cj = ctrls[ci++]; pos += 8;
            if (cj == null) continue;
            var id = u32(R[cj].data, 0), ce = H.end(R, cj);
            if (id === 0x74626c20) { flush(); var tb = table(R, cj, ce); tb.float = !(u32(R[cj].data, 4) & 1) && i32(R[cj].data, 8) > 0; p.runs.push({ t: 'tbl', table: tb }); }
            else if (id === 0x67736f20) { var pic = picture(R, cj, ce); if (pic) { flush(); p.runs.push(pic); } }
            else if (id === 0x73656364) { for (var q = cj + 1; q < ce; q++) if (R[q].tag === 73) { var pd = R[q].data, land = u32(pd, 36) & 1; page.w = land ? u32(pd, 4) : u32(pd, 0); page.h = land ? u32(pd, 0) : u32(pd, 4); page.ml = u32(pd, 8); page.mr = u32(pd, 12); page.mt = u32(pd, 16) + u32(pd, 24); page.mb = u32(pd, 20) + u32(pd, 28); } }
            else if (id === 0x636f6c64) { var at = u16(R[cj].data, 4), cd = { cols: Math.max(1, (at >> 2) & 255), gap: u16(R[cj].data, 6), kind: at & 3 }; if (!page.set) { page.cols = cd.cols; page.gap = cd.gap; page.kind = cd.kind; page.set = true; } else if (L === 0) p.zone = cd; }
            continue;
          }
          if (c < 32) { pos += (c === 4 || c === 5 || c === 6 || c === 7 || c === 8 || c === 19 || c === 20) ? 8 : 1; continue; }
          cur += String.fromCharCode(c); pos++;
        }
      }
      flush();
      if (!p.runs.length) p.cs = info.cs[curCs] || {};
      // 글 아래에 놓인 표(글자처럼 취급 안 함)는 글 뒤로 보낸다
      if (p.runs.some(function (r) { return r.t === 'tbl' && r.table.float; }) && p.runs.some(function (r) { return r.t === 'text' && r.s.trim(); }))
        p.runs = p.runs.filter(function (r) { return r.t !== 'tbl'; }).concat(p.runs.filter(function (r) { return r.t === 'tbl'; }));
      p.size = 0; p.runs.forEach(function (r) { if (r.t === 'text' && r.cs && r.cs.size > p.size) p.size = r.cs.size; });
      if (!p.size) p.size = (info.cs[curCs] || {}).size || 10;
      out.push(p);
    }
    function picture(R, cj, ce) {
      for (var q = cj + 1; q < ce; q++) if (R[q].tag === 85 && R[q].data.length >= 73) {
        var bin = info.bins[u16(R[q].data, 71)];
        if (bin) return { t: 'pic', bin: bin.name, ext: bin.ext, raw: bin.raw, w: u32(R[cj].data, 16), h: u32(R[cj].data, 20) };
      }
      return null;
    }
    function table(R, cj, ce) {
      var t = H.tableInfo(R, cj), td = R[t.ti].data, nRows = u16(td, 4), nCols = u16(td, 6), cells = [];
      t.cells.forEach(function (c) {
        var d = R[c.i].data, bf = info.bf[u16(d, 32) - 1] || {};
        // 칸 안 여백: 칸에 '안 여백 지정'이 켜져 있을 때만 칸의 값, 아니면 표의 기본 안 여백
        var pad = (u32(d, 4) & 0x10000) || td.length < 18 ? [u16(d, 24), u16(d, 26), u16(d, 28), u16(d, 30)] : [u16(td, 10), u16(td, 12), u16(td, 14), u16(td, 16)];
        cells.push({ col: c.col, row: c.row, cs: c.cs, rs: c.rs, w: c.w, h: c.h, va: (u32(d, 4) >> 5) & 3, pad: pad, bf: bf, blocks: parseList(R, c.i + 1, c.e, R[c.i].level) });
      });
      var cols = [], k;
      cells.forEach(function (c) { if (c.cs === 1 && !cols[c.col]) cols[c.col] = c.w; });
      cells.forEach(function (c) { if (c.cs > 1) { var known = 0, miss = []; for (k = c.col; k < c.col + c.cs; k++) { if (cols[k]) known += cols[k]; else miss.push(k); } miss.forEach(function (x) { cols[x] = Math.max(200, Math.round((c.w - known) / miss.length)); }); } });
      for (k = 0; k < nCols; k++) if (!cols[k]) cols[k] = 1000;
      var rows = [];
      for (k = 0; k < nRows; k++) rows.push({ h: 0, cells: [] });
      cells.forEach(function (c) { if (rows[c.row]) { rows[c.row].cells.push(c); if (c.rs === 1 && c.h > rows[c.row].h) rows[c.row].h = c.h; } });
      cells.forEach(function (c) { for (k = 1; k < c.rs; k++) if (rows[c.row + k]) rows[c.row + k].cells.push({ col: c.col, cs: c.cs, cont: true, bf: c.bf, w: c.w }); });
      rows.forEach(function (r) { r.cells.sort(function (a, b) { return a.col - b.col; }); });
      return { w: u32(R[cj].data, 16), cols: cols.slice(0, nCols), rows: rows };
    }
    return { page: page, blocks: blocks, info: info };
  }
  function estWidth(p) {
    var w = 0;
    p.runs.forEach(function (r) {
      if (r.t === 'tab') w += 4000;
      if (r.t !== 'text') return;
      var em = ((r.cs && r.cs.size) || 10) * 100 * ((r.cs && r.cs.ratio) || 1);
      for (var k = 0; k < r.s.length; k++) { var c = r.s.charCodeAt(k); w += (c >= 0x1100 && c !== 0x2027 ? 1 : (c === 32 ? 0.45 : 0.6)) * em; }
    });
    return w;
  }
  /* 줄 간격(pt). 한글은 글자 아래에 간격을 두고 칸의 마지막 줄 아래에는 두지 않는다.
     그래서 한 줄짜리 문단은 '글자에 딱 맞는 줄 + 문단 뒤 간격'으로 옮기고, 칸의 마지막 문단은 뒤 간격을 뺀다. */
  function spacing(p, width, last) {
    var after = p.sa / 200;
    if (p.runs.some(function (r) { return r.t === 'pic'; }) || !p.ls) return { rule: 'auto', line: 0, after: after };
    var pitch = p.size * p.ls / 100, room = width - p.ml / 2 - p.mr / 2 - Math.max(0, p.ind / 2);
    var multi = p.runs.some(function (r) { return r.t === 'br' || r.t === 'tbl'; }) || estWidth(p) > room;
    if (multi || pitch <= p.size * 1.15) return { rule: p.ls >= 120 ? 'exact' : 'atLeast', line: pitch, after: after };
    var L = p.size * 1.15;
    return { rule: 'exact', line: L, after: after + (last ? 0 : pitch - L) };
  }
  /* 단 수가 바뀌는 곳에서 문단 묶음을 나눈다 */
  function zonesOf(blocks, pg, start) {
    var cur = start || { cols: pg.cols, gap: pg.gap, kind: pg.kind }, zs = [{ cols: cur.cols, gap: cur.gap, kind: cur.kind, blocks: [] }];
    blocks.forEach(function (b) {
      if (b.zone) { var z = zs[zs.length - 1]; if (z.blocks.length) zs.push({ cols: b.zone.cols, gap: b.zone.gap, kind: b.zone.kind, blocks: [] }); else { z.cols = b.zone.cols; z.gap = b.zone.gap; z.kind = b.zone.kind; } }
      zs[zs.length - 1].blocks.push(b);
    });
    return zs;
  }
  function zoneWidth(z, pg) { return (pg.w - pg.ml - pg.mr - (z.cols - 1) * (z.gap || 1134)) / z.cols; }
  function getBin(doc, pic) {
    var e = CFB.find(doc.cfb, '/BinData/' + pic.bin); if (!e) return null;
    var raw = bytes(e.content);
    if (doc.compressed && !pic.raw) { try { return pako.inflateRaw(raw); } catch (x) { return raw; } }
    return raw;
  }

  /* ---------------- 워드 ---------------- */
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  var tw = function (hu) { return Math.round(hu / 5); };
  var MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', bmp: 'image/bmp', gif: 'image/gif' };
  function toDocx(doc, JSZip) {
    var m = buildModel(doc), info = m.info, media = [], seq = 1;
    var maxW = (m.page.w - m.page.ml - m.page.mr - (m.page.cols - 1) * (m.page.gap || 1134)) / m.page.cols, maxH = (m.page.h - m.page.mt - m.page.mb) * 0.97;
    function rPr(cs) {
      if (!cs) return '';
      var f = info.fonts[0][cs.face] || '맑은 고딕', lf = info.fonts[1][cs.latin] || f, sz = Math.max(2, Math.round((cs.size || 10) * 2));
      return '<w:rPr><w:rFonts w:ascii="' + esc(lf) + '" w:hAnsi="' + esc(lf) + '" w:eastAsia="' + esc(f) + '" w:cs="' + esc(lf) + '"/>' + (cs.b ? '<w:b/><w:bCs/>' : '') + (cs.i ? '<w:i/>' : '') + (cs.strike ? '<w:strike/>' : '') + (cs.color && cs.color !== '000000' ? '<w:color w:val="' + cs.color + '"/>' : '') + '<w:sz w:val="' + sz + '"/><w:szCs w:val="' + sz + '"/>' + (cs.u ? '<w:u w:val="single"/>' : '') + (cs.sup ? '<w:vertAlign w:val="superscript"/>' : (cs.sub ? '<w:vertAlign w:val="subscript"/>' : '')) + '</w:rPr>';
    }
    function pPr(p, extra, sp) {
      var jc = ['both', 'left', 'right', 'center', 'distribute', 'distribute'][p.al] || 'both', ind = '';
      var l = Math.round(p.ml / 10), r = Math.round(p.mr / 10), fi = Math.round(p.ind / 10);
      if (l || r || fi) ind = '<w:ind w:left="' + (fi < 0 ? l - fi : l) + '" w:right="' + r + '"' + (fi > 0 ? ' w:firstLine="' + fi + '"' : (fi < 0 ? ' w:hanging="' + (-fi) + '"' : '')) + '/>';
      var line = sp.line ? ' w:line="' + Math.round(sp.line * 20) + '" w:lineRule="' + sp.rule + '"' : ' w:line="240" w:lineRule="auto"';
      return '<w:pPr>' + (p.brk === 'page' ? '<w:pageBreakBefore/>' : '') + '<w:spacing w:before="' + Math.round(p.sb / 10) + '" w:after="' + Math.round(sp.after * 20) + '"' + line + '/>' + ind + '<w:jc w:val="' + jc + '"/>' + (extra || '') + '</w:pPr>';
    }
    function runs(list) {
      var x = '';
      list.forEach(function (r) {
        if (r.t === 'text') x += '<w:r>' + rPr(r.cs) + '<w:t xml:space="preserve">' + esc(r.s) + '</w:t></w:r>';
        else if (r.t === 'br') x += '<w:r><w:br/></w:r>';
        else if (r.t === 'tab') x += '<w:r><w:tab/></w:r>';
        else if (r.t === 'pic') {
          var data = getBin(doc, r); if (!data) return;
          var id = seq++, name = 'image' + id + '.' + r.ext, sc = Math.min(1, maxW / r.w, maxH / r.h), cx = Math.round(r.w * sc * 127), cy = Math.round(r.h * sc * 127);
          media.push({ id: 'rId' + (id + 10), name: name, data: data, ext: r.ext });
          x += '<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="' + cx + '" cy="' + cy + '"/><wp:docPr id="' + id + '" name="Picture ' + id + '"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="' + id + '" name="' + name + '"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rId' + (id + 10) + '"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="' + cx + '" cy="' + cy + '"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>';
        }
      });
      return x;
    }
    function border(side, b) {
      if (!b || !b.type) return '<w:' + side + ' w:val="nil"/>';
      var val = b.type === 1 ? 'single' : (b.type === 2 || b.type === 6 ? 'dashed' : (b.type === 3 || b.type === 7 ? 'dotted' : (b.type >= 8 && b.type <= 11 ? 'double' : 'single')));
      return '<w:' + side + ' w:val="' + val + '" w:sz="' + Math.max(2, Math.round(b.w / 25.4 * 72 * 8)) + '" w:space="0" w:color="' + b.color + '"/>';
    }
    function blocksXml(blocks, inCell, width) {
      var x = '', lastTbl = false;
      blocks.forEach(function (p, bi) {
        var seg = [], had = false, sp = spacing(p, width, inCell && bi === blocks.length - 1);
        function emit() { if (seg.length || !had) { x += '<w:p>' + pPr(p, seg.length ? '' : (p.cs ? rPr(p.cs) : ''), sp) + (p.brk === 'col' && !had ? '<w:r><w:br w:type="column"/></w:r>' : '') + runs(seg) + '</w:p>'; lastTbl = false; } seg = []; }
        var onlyTbl = p.runs.length && p.runs.every(function (r) { return r.t === 'tbl' || (r.t === 'text' && !r.s.trim()); });
        p.runs.forEach(function (r) {
          if (r.t !== 'tbl') { if (!(onlyTbl && r.t === 'text')) seg.push(r); return; }
          if (seg.length) { emit(); had = true; }
          else if (p.brk === 'col' && !had) { x += '<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/></w:pPr><w:r><w:br w:type="column"/></w:r></w:p>'; }
          else if (lastTbl) x += '<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="120" w:lineRule="exact"/></w:pPr></w:p>';
          x += tableXml(r.table, p); lastTbl = true; had = true;
        });
        if (seg.length || !had) emit();
      });
      if (inCell && (lastTbl || !blocks.length)) x += '<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/></w:pPr></w:p>';
      return x;
    }
    function tableXml(t, host) {
      var jc = ['left', 'left', 'right', 'center'][host.al] || 'left';
      var x = '<w:tbl><w:tblPr><w:tblW w:w="' + tw(t.cols.reduce(function (a, b) { return a + b; }, 0)) + '" w:type="dxa"/><w:jc w:val="' + jc + '"/><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>' + t.cols.map(function (w) { return '<w:gridCol w:w="' + tw(w) + '"/>'; }).join('') + '</w:tblGrid>';
      t.rows.forEach(function (row) {
        // 한글처럼 줄 가운데에서 쪽·단이 나뉘지 않게 한다(표를 품은 큰 줄은 예외)
        var whole = !row.cells.some(function (c) { return (c.blocks || []).some(function (b) { return (b.runs || []).some(function (r) { return r.t === 'tbl'; }); }); });
        x += '<w:tr><w:trPr>' + (whole ? '<w:cantSplit/>' : '') + '<w:trHeight w:val="' + tw(row.h > 5669 ? row.h * 0.93 : row.h) + '" w:hRule="atLeast"/></w:trPr>';
        row.cells.forEach(function (c) {
          var w = 0; for (var k = c.col; k < c.col + c.cs; k++) w += t.cols[k] || 0;
          var bf = c.bf || {};
          x += '<w:tc><w:tcPr><w:tcW w:w="' + tw(w) + '" w:type="dxa"/>' + (c.cs > 1 ? '<w:gridSpan w:val="' + c.cs + '"/>' : '') + (c.cont ? '<w:vMerge/>' : (c.rs > 1 ? '<w:vMerge w:val="restart"/>' : '')) +
            '<w:tcBorders>' + border('top', bf.t) + border('left', bf.l) + border('bottom', bf.b) + border('right', bf.r) + '</w:tcBorders>' + (bf.fill ? '<w:shd w:val="clear" w:color="auto" w:fill="' + bf.fill + '"/>' : '') +
            (c.cont ? '' : '<w:tcMar><w:top w:w="' + tw(c.pad[2]) + '" w:type="dxa"/><w:left w:w="' + tw(c.pad[0]) + '" w:type="dxa"/><w:bottom w:w="' + tw(c.pad[3]) + '" w:type="dxa"/><w:right w:w="' + tw(c.pad[1]) + '" w:type="dxa"/></w:tcMar><w:vAlign w:val="' + (['top', 'center', 'bottom'][c.va] || 'top') + '"/>') + '</w:tcPr>' +
            (c.cont ? '<w:p/>' : blocksXml(c.blocks, true, w - c.pad[0] - c.pad[1])) + '</w:tc>';
        });
        x += '</w:tr>';
      });
      return x + '</w:tbl>';
    }
    var pg = m.page, zones = zonesOf(m.blocks, pg);
    function sectPr(z, cont) {
      return '<w:sectPr>' + (cont ? '<w:type w:val="continuous"/>' : '') + '<w:pgSz w:w="' + tw(pg.w) + '" w:h="' + tw(pg.h) + '"' + (pg.w > pg.h ? ' w:orient="landscape"' : '') + '/><w:pgMar w:top="' + tw(pg.mt) + '" w:right="' + tw(pg.mr) + '" w:bottom="' + tw(pg.mb) + '" w:left="' + tw(pg.ml) + '" w:header="0" w:footer="0" w:gutter="0"/>' + (z.cols > 1 ? '<w:cols w:num="' + z.cols + '" w:space="' + tw(z.gap || 1134) + '"/>' : '') + '</w:sectPr>';
    }
    var body = zones.map(function (z, n) {
      return blocksXml(z.blocks, false, zoneWidth(z, pg)) + (n < zones.length - 1 ? '<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/>' + sectPr(z, n > 0) + '</w:pPr></w:p>' : '');
    }).join('');
    var sect = sectPr(zones[zones.length - 1], zones.length > 1);
    var NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"';
    var zip = new JSZip(), HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
    var exts = {}; media.forEach(function (f) { exts[f.ext] = MIME[f.ext] || 'application/octet-stream'; });
    zip.file('[Content_Types].xml', HEAD + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' + Object.keys(exts).map(function (e) { return '<Default Extension="' + e + '" ContentType="' + exts[e] + '"/>'; }).join('') + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/></Types>');
    zip.file('_rels/.rels', HEAD + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
    zip.file('word/_rels/document.xml.rels', HEAD + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/>' + media.map(function (f) { return '<Relationship Id="' + f.id + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/' + f.name + '"/>'; }).join('') + '</Relationships>');
    zip.file('word/styles.xml', HEAD + '<w:styles ' + NS + '><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="맑은 고딕" w:hAnsi="맑은 고딕" w:eastAsia="맑은 고딕" w:cs="맑은 고딕"/><w:sz w:val="20"/><w:szCs w:val="20"/><w:lang w:val="en-US" w:eastAsia="ko-KR"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="a"><w:name w:val="Normal"/></w:style></w:styles>');
    zip.file('word/settings.xml', HEAD + '<w:settings ' + NS + '><w:compat><w:doNotExpandShiftReturn/><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>');
    zip.file('word/document.xml', HEAD + '<w:document ' + NS + '><w:body>' + body + sect + '</w:body></w:document>');
    media.forEach(function (f) { zip.file('word/media/' + f.name, f.data); });
    return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  }

  /* ---------------- 미리보기(HTML) ---------------- */
  function toHtml(doc, opts) {
    var m = buildModel(doc), info = m.info, urls = [], px = function (hu) { return (hu / 7200 * 96).toFixed(1) + 'px'; };
    function span(r) {
      var cs = r.cs || {}, f = info.fonts[0][cs.face] || '';
      return '<span style="font-family:\'' + esc(f) + '\',\'Malgun Gothic\',sans-serif;font-size:' + (cs.size || 10) + 'pt;' + (cs.b ? 'font-weight:700;' : '') + (cs.i ? 'font-style:italic;' : '') + (cs.u ? 'text-decoration:underline;' : '') + (cs.color && cs.color !== '000000' ? 'color:#' + cs.color + ';' : '') + '">' + esc(r.s).replace(/ {2}/g, ' &nbsp;') + '</span>';
    }
    function bcss(side, b) { return b && b.type ? 'border-' + side + ':' + Math.max(1, Math.round(b.w * 3.78)) + 'px ' + (b.type === 3 || b.type === 7 ? 'dotted' : (b.type === 2 ? 'dashed' : 'solid')) + ' #' + b.color + ';' : ''; }
    function blocks(list, width, inCell) {
      return list.map(function (p, bi) {
        var sp = spacing(p, width, inCell && bi === list.length - 1);
        var al = ['justify', 'left', 'right', 'center', 'justify', 'justify'][p.al] || 'left', inner = '';
        p.runs.forEach(function (r) {
          if (r.t === 'text') inner += span(r);
          else if (r.t === 'br') inner += '<br>';
          else if (r.t === 'tab') inner += '&emsp;';
          else if (r.t === 'pic') { var u = opts && opts.imageUrl ? opts.imageUrl(getBin(doc, r), r) : null; if (u) { urls.push(u); inner += '<img src="' + u + '" style="width:' + px(r.w) + ';height:' + px(r.h) + ';vertical-align:middle">'; } else inner += '<span style="display:inline-block;width:' + px(r.w) + ';height:' + px(r.h) + ';background:#eee;vertical-align:middle"></span>'; }
          else if (r.t === 'tbl') inner += tbl(r.table, al);
        });
        if (!inner) inner = '<span style="font-size:' + ((p.cs && p.cs.size) || 10) + 'pt">&nbsp;</span>';
        return '<div style="text-align:' + al + ';margin:' + px(p.sb / 2) + ' ' + px(p.mr / 2) + ' ' + px(sp.after * 100) + ' ' + px(p.ml / 2) + ';' + (p.ind ? 'text-indent:' + px(p.ind / 2) + ';' : '') + 'line-height:' + (sp.line ? (sp.line / p.size).toFixed(3) : '1.3') + ';' + (p.brk === 'col' ? 'break-before:column;' : '') + '">' + inner + '</div>';
      }).join('');
    }
    function tbl(t, al) {
      var tot = t.cols.reduce(function (a, b) { return a + b; }, 0);
      function cw(c) { var w = 0; for (var k = c.col; k < c.col + c.cs; k++) w += t.cols[k] || 0; return w; }
      var x = '<table style="border-collapse:collapse;table-layout:fixed;width:' + px(tot) + ';text-indent:0;display:inline-table;vertical-align:top"><colgroup>' + t.cols.map(function (w) { return '<col style="width:' + px(w) + '">'; }).join('') + '</colgroup>';
      t.rows.forEach(function (row) {
        x += '<tr style="height:' + px(row.h) + '">';
        row.cells.forEach(function (c) {
          if (c.cont) return;
          var bf = c.bf || {};
          x += '<td' + (c.cs > 1 ? ' colspan="' + c.cs + '"' : '') + (c.rs > 1 ? ' rowspan="' + c.rs + '"' : '') + ' style="' + bcss('left', bf.l) + bcss('right', bf.r) + bcss('top', bf.t) + bcss('bottom', bf.b) + (bf.fill ? 'background:#' + bf.fill + ';' : '') + 'padding:' + px(c.pad[2]) + ' ' + px(c.pad[1]) + ' ' + px(c.pad[3]) + ' ' + px(c.pad[0]) + ';vertical-align:' + (['top', 'middle', 'bottom'][c.va] || 'top') + ';overflow:hidden">' + blocks(c.blocks, cw(c) - c.pad[0] - c.pad[1], true) + '</td>';
        });
        x += '</tr>';
      });
      return x + '</table>';
    }
    var pg = m.page, pages = [[]], cur = { cols: pg.cols, gap: pg.gap, kind: pg.kind };
    m.blocks.forEach(function (b) { if (b.brk === 'page' && pages[pages.length - 1].length) pages.push([]); pages[pages.length - 1].push(b); });
    var html = '<div class="hwp-doc" style="width:' + px(pg.w) + '">' + pages.map(function (list) {
      var zs = zonesOf(list, pg, cur); cur = zs[zs.length - 1];
      return '<div class="hwp-page" style="box-sizing:border-box;background:#fff;color:#000;width:' + px(pg.w) + ';min-height:' + px(pg.h) + ';margin-bottom:14px;padding:' + px(pg.mt) + ' ' + px(pg.mr) + ' ' + px(pg.mb) + ' ' + px(pg.ml) + ';word-break:keep-all;overflow-wrap:anywhere">' +
        zs.map(function (z) { return '<div' + (z.cols > 1 && z.kind !== 1 ? ' data-fill="auto"' : '') + ' style="' + (z.cols > 1 ? 'column-count:' + z.cols + ';column-gap:' + px(z.gap || 1134) + ';column-fill:balance;' : '') + '">' + blocks(z.blocks, zoneWidth(z, pg), false) + '</div>'; }).join('') + '</div>';
    }).join('') + '</div>';
    return { html: html, width: pg.w / 7200 * 96, urls: urls };
  }
  return { buildModel: buildModel, toDocx: toDocx, toHtml: toHtml, docInfo: docInfo };
});
