/* Viagens: ler ficheiros com pins ou nomes de lugares (PDF, página guardada, cópia dos dados do Pinterest).
   Tudo é lido no próprio aparelho. Só se aproveitam os números dos pins e o texto; nada do ficheiro é executado. */
'use strict';
(function () {
  const X = window.TripCore, MAX = 300e6;
  let lib = null;
  async function pdfjs() {
    if (lib) return lib;
    const base = new URL('lib/pdf/', document.baseURI), m = await import(new URL('pdf.min.js', base).href);
    m.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.js', base).href; return lib = m;
  }
  /* captura de ecrã de um quadro: cada fotografia em separado. As colunas são as faixas entre margens claras;
     em cada coluna, cada mancha alta é uma fotografia (o que é baixo é título). `rest` é onde começa o que ficou cortado pelo fim da página. */
  function cut(c, last) {
    const W = c.width, H = c.height, d = c.getContext('2d').getImageData(0, 0, W, H).data, ink = (x, y) => { const i = (y * W + x) * 4; return d[i] < 246 || d[i + 1] < 246 || d[i + 2] < 246; };
    const cols = [], shots = []; for (let x = 0, a = -1; x <= W; x++) { let n = 0, k = 0; if (x < W) for (let y = 0; y < H; y += 4, k++) n += ink(x, y); const on = x < W && n / k > .06; if (on && a < 0) a = x; if (!on && a >= 0) { if (x - a > W * .06) cols.push([a, x]); a = -1; } }
    if (cols.length < 2) return null; let rest = H; const gap = Math.max(3, Math.round(W / 380));
    for (const [a, b] of cols) { const w = b - a, m = Math.round(w * .06); let s = -1, end = -1;
      const close = () => { if (s >= 0 && end - s > w * .45) { let n = 0, k = 0; for (let y = s; y < end; y += 9) for (let x = a; x < b; x += 9, k++) n += ink(x, y); if (n > k * .45) shots.push({ x: a, y: s, w, h: end - s }); } s = -1; };
      for (let y = 0; y < H; y++) { let n = 0; for (let x = a + m; x < b - m; x += 2) n += ink(x, y); if (n > w * .003) { if (s < 0) s = y; end = y + 1; } else if (s >= 0 && y - end >= gap) close(); }
      if (s >= 0) { if (last || end - s > H * .8) close(); else rest = Math.min(rest, s); } }
    return { shots: shots.filter(o => o.y < rest).sort((p, q) => p.y - q.y || p.x - q.x), rest };
  }
  // assinatura da fotografia, para não guardar duas vezes a mesma
  function sign(c, o) { const t = document.createElement('canvas'); t.width = 17; t.height = 16; const g = t.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; g.drawImage(c, o.x + o.w * .05, o.y + o.h * .06, o.w * .9, o.h * .88, 0, 0, 17, 16); const d = g.getImageData(0, 0, 17, 16).data, l = i => d[i * 4] * 3 + d[i * 4 + 1] * 6 + d[i * 4 + 2], r = []; for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) r.push(l(y * 17 + x + 1) > l(y * 17 + x)); return r; }
  // onde está a captura na página, sem as margens do papel: só assim as páginas encaixam umas nas outras
  async function frame(p, v0) {
    const all = { x: 0, y: 0, w: v0.width, h: v0.height }, l = await p.getOperatorList(), at = l.fnArray.map((f, i) => f === lib.OPS.paintImageXObject ? i : -1).filter(i => i > 0); if (at.length !== 1) return all;
    let i = at[0] - 1; while (i > 0 && l.fnArray[i] === lib.OPS.dependency) i--; const m = l.fnArray[i] === lib.OPS.transform && Array.from(l.argsArray[i].length === 6 ? l.argsArray[i] : l.argsArray[i][0]); if (!m || m.length !== 6 || m[1] || m[2] || m[0] < v0.width * .5 || m[3] <= 0) return all;
    return { x: m[4], y: v0.height - m[5] - m[3], w: m[0], h: m[3] };
  }
  async function photosOf(doc, tell) {
    const out = [], seen = [], t = document.createElement('canvas'); let carry = null;
    for (let n = 1; n <= Math.min(doc.numPages, 60); n++) {
      tell?.(`A separar as fotografias: página ${n} de ${doc.numPages}, ${out.length} até agora…`);
      const p = await doc.getPage(n), v0 = p.getViewport({ scale: 1 }), top = carry?.height || 0, a = await frame(p, v0), k = Math.min(6, 3024 / a.w, Math.sqrt(13e6 / (a.w * a.h))), v = p.getViewport({ scale: k, offsetX: -a.x * k, offsetY: -a.y * k }), pg = document.createElement('canvas');
      pg.width = carry?.width || Math.round(a.w * k); pg.height = Math.round(a.h * k); await p.render({ canvas: pg, canvasContext: pg.getContext('2d'), viewport: v }).promise;
      const c = document.createElement('canvas'); c.width = pg.width; c.height = pg.height + top; const g = c.getContext('2d', { willReadFrequently: true }); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); if (carry) { g.drawImage(carry, 0, 0); carry.width = 0; carry = null; } g.drawImage(pg, 0, top); pg.width = 0;
      const r = cut(c, n === doc.numPages); if (!r) { if (n === 1) return []; c.width = 0; continue; }
      for (const o of r.shots) { const h = sign(c, o); if (seen.some(q => q.reduce((m, b, i) => m + (b !== h[i]), 0) < 30)) continue; seen.push(h); t.width = o.w - 2; t.height = o.h - 2; t.getContext('2d').drawImage(c, o.x + 1, o.y + 1, o.w - 2, o.h - 2, 0, 0, o.w - 2, o.h - 2); out.push(t.toDataURL('image/jpeg', .8)); }
      if (r.rest < c.height) { carry = document.createElement('canvas'); carry.width = c.width; carry.height = c.height - r.rest; const q = carry.getContext('2d'); q.drawImage(c, 0, -r.rest); q.fillStyle = '#fff'; for (const o of r.shots) q.fillRect(o.x, o.y - r.rest, o.w, o.h); } c.width = 0;
      await new Promise(r => setTimeout(r));
    }
    return out;
  }
  async function readPdf(file, tell) {
    let m; try { m = await pdfjs(); } catch { throw new Error('Para ler o primeiro PDF é preciso internet. Tenta outra vez quando tiveres rede.'); }
    const task = m.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false });
    let doc; try { doc = await task.promise; } catch (e) { throw new Error(e?.name === 'PasswordException' ? 'Este PDF tem palavra-passe. Guarda uma cópia sem ela.' : 'Não consegui abrir este PDF.'); }
    const ids = new Set(), pages = [];
    try {
      for (let n = 1; n <= doc.numPages; n++) {
        tell?.(`A ler a página ${n} de ${doc.numPages}…`);
        const p = await doc.getPage(n), links = await p.getAnnotations().catch(() => []), tc = await p.getTextContent().catch(() => ({ items: [] }));
        const text = tc.items.map(i => (i.str || '') + (i.hasEOL ? '\n' : '')).join('').trim();
        for (const id of X.pinIds(links.map(a => a.unsafeUrl || a.url || '').join(' ') + ' ' + text)) ids.add(id);
        pages.push({ n, text });
      }
      // sem links para pins: cada página vale pelo texto e pela imagem
      if (!ids.size && pages.every(p => p.text.length < 40)) { const l = await photosOf(doc, tell); if (l.length > 3) return { ids: [], pages: l.map((img, i) => ({ n: 'f' + i, text: '', img, photo: true })) }; }
      if (!ids.size) for (const pg of pages.slice(0, 60)) {
        tell?.(`A guardar a imagem da página ${pg.n}…`);
        const p = await doc.getPage(pg.n), v0 = p.getViewport({ scale: 1 }), v = p.getViewport({ scale: Math.min(3, 900 / v0.width) }), c = document.createElement('canvas');
        c.width = Math.round(v.width); c.height = Math.min(2400, Math.round(v.height));
        try { await p.render({ canvas: c, canvasContext: c.getContext('2d'), viewport: v }).promise; pg.img = c.toDataURL('image/jpeg', .8); } catch {}
        c.width = 0;
      }
    } finally { task.destroy(); }
    return { ids: [...ids], pages: ids.size ? [] : pages };
  }
  // ZIP: só o índice e os ficheiros de texto que lá estão
  async function readZip(file) {
    const b = new Uint8Array(await file.arrayBuffer()), v = new DataView(b.buffer), out = []; let e = b.length - 22, total = 0;
    while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--; if (e < 0) throw new Error('Não consegui abrir este ZIP.');
    for (let at = v.getUint32(e + 16, true), k = v.getUint16(e + 10, true); k-- && at + 46 <= b.length && v.getUint32(at, true) === 0x02014b50;) {
      const how = v.getUint16(at + 10, true), size = v.getUint32(at + 20, true), nl = v.getUint16(at + 28, true), off = v.getUint32(at + 42, true), name = new TextDecoder().decode(b.subarray(at + 46, at + 46 + nl));
      at += 46 + nl + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
      if (!/\.(json|html?|txt|csv|js)$/i.test(name) || (how && how !== 8)) continue;
      const start = off + 30 + v.getUint16(off + 26, true) + v.getUint16(off + 28, true), raw = new Blob([b.subarray(start, start + size)]);
      const txt = how ? await new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).text() : await raw.text();
      if ((total += txt.length) > MAX) break; out.push(txt);
    }
    return out.join('\n');
  }
  // devolve { ids: números de pins, pages: [{ n, text, img }] quando não há pins }
  async function read(file, tell) {
    if (file.size > MAX) throw new Error('Este ficheiro é demasiado grande.');
    const head = new Uint8Array(await file.slice(0, 5).arrayBuffer()), sig = String.fromCharCode(...head);
    if (sig === '%PDF-') return readPdf(file, tell);
    if (/^image\//.test(file.type)) throw new Error('Isto é uma imagem. Preciso de um PDF, de uma página guardada ou da cópia dos dados.');
    let t = sig.startsWith('PK') ? await readZip(file) : await file.text();
    if (/^\s*\{/.test(t) && t.slice(0, 200).includes('"wanderboard"')) { let j = null; try { j = JSON.parse(t); } catch {} if (j?.wanderboard === 'lugares') return { ids: [], pages: [], places: j }; }
    const ids = X.pinIds(t.replace(/=\r?\n/g, ''));                       // .mhtml parte as linhas com "="
    if (ids.length) return { ids, pages: [] };
    if (/<\w+[^>]*>/.test(t.slice(0, 5000))) t = new DOMParser().parseFromString(t, 'text/html').body.textContent;
    return { ids, pages: t.trim() ? [{ n: 1, text: t.trim() }] : [] };
  }
  window.WanderTripFile = { read };
})();
