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
    const ids = X.pinIds(t.replace(/=\r?\n/g, ''));                       // .mhtml parte as linhas com "="
    if (ids.length) return { ids, pages: [] };
    if (/<\w+[^>]*>/.test(t.slice(0, 5000))) t = new DOMParser().parseFromString(t, 'text/html').body.textContent;
    return { ids, pages: t.trim() ? [{ n: 1, text: t.trim() }] : [] };
  }
  window.WanderTripFile = { read };
})();
