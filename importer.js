/* Importador do Milanote.
   Recebe, por postMessage a partir de uma janela aberta em app.milanote.com, a estrutura dos quadros
   (formato interno do Milanote) e depois as imagens, e converte tudo para o modelo do Wanderboard. */
'use strict';
(function () {
  const C = window.Caderno;
  const GU = 10;                         // 1 unidade de grelha do Milanote ≈ 10 px
  const MN_ORIGINS = ['https://app.milanote.com', 'https://media.milanote.com'];
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  /* ---------- texto rico (ProseMirror) → HTML ---------- */
  function marksWrap(text, marks = []) {
    let h = esc(text);
    for (const m of marks) {
      if (m.type === 'bold') h = `<b>${h}</b>`;
      else if (m.type === 'italic') h = `<i>${h}</i>`;
      else if (m.type === 'underline') h = `<u>${h}</u>`;
      else if (m.type === 'highlight') h = `<mark>${h}</mark>`;
      else if (m.type === 'link' && m.attrs?.href) h = `<a href="${esc(m.attrs.href)}" target="_blank" rel="noopener">${h}</a>`;
      else if (m.type === 'textStyle' && m.attrs?.color) h = `<span style="color:${esc(m.attrs.color)}">${h}</span>`;
    }
    return h;
  }
  function pm(n) {
    if (!n) return '';
    const kids = () => (n.content || []).map(pm).join('');
    const al = n.attrs?.textAlign && n.attrs.textAlign !== 'left' ? ` style="text-align:${esc(n.attrs.textAlign)}"` : '';
    switch (n.type) {
      case 'doc': return kids();
      case 'text': return marksWrap(n.text, n.marks);
      case 'paragraph': return `<p${al}>${kids() || '<br>'}</p>`;
      case 'heading': { const l = Math.min(3, n.attrs?.level || 1); return `<h${l}${al}>${kids()}</h${l}>`; }
      case 'bulletList': return `<ul>${kids()}</ul>`;
      case 'orderedList': return `<ol${n.attrs?.start > 1 ? ` start="${+n.attrs.start}"` : ''}>${kids()}</ol>`;
      case 'listItem': return `<li>${kids().replace(/^<p>(.*)<\/p>$/s, '$1')}</li>`;
      case 'hardBreak': return '<br>';
      case 'horizontalRule': return '<hr>';
      case 'blockquote': return `<blockquote>${kids()}</blockquote>`;
      case 'taskList': return kids();
      case 'taskItem': return `<p>${n.attrs?.checked ? '☑' : '☐'} ${(n.content || []).map(pm).join('').replace(/<\/?p>/g, '')}</p>`;
      default: return kids();
    }
  }
  const pmText = n => !n ? '' : n.type === 'text' ? n.text : (n.content || []).map(pmText).join(n.type === 'doc' ? '\n' : '');

  /* células das tabelas vêm em formato draft-js */
  function draftCell(v) {
    if (!v) return '';
    const iso = /^(\d{4})-(\d{2})-(\d{2})T00:00:00(\.000)?Z?$/.exec(v);
    if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
    if (!String(v).startsWith('@@mn-draft-js:')) return esc(v);
    let d; try { d = JSON.parse(v.slice(14)); } catch { return esc(v); }
    return (d.blocks || []).map(b => {
      const t = b.text || '', marks = Array.from({ length: t.length }, () => new Set());
      for (const r of b.inlineStyleRanges || []) for (let i = r.offset; i < r.offset + r.length && i < t.length; i++) marks[i].add(r.style);
      const links = {};
      for (const r of b.entityRanges || []) { const e = d.entityMap?.[r.key]; if (e?.type === 'LINK') links[r.offset] = { end: r.offset + r.length, url: e.data?.url || e.data?.href }; }
      let h = '', i = 0;
      while (i < t.length) {
        if (links[i]) { const L = links[i]; h += `<a href="${esc(L.url)}" target="_blank" rel="noopener">${seg(i, L.end)}</a>`; i = L.end; continue; }
        let j = i + 1; while (j < t.length && !links[j] && same(marks[j], marks[i])) j++;
        h += seg(i, j); i = j;
      }
      return h;
      function same(a, b) { return a.size === b.size && [...a].every(x => b.has(x)); }
      function seg(a, z) {
        let out = '', k = a;
        while (k < z) { let m = k + 1; while (m < z && same(marks[m], marks[k])) m++; let s = esc(t.slice(k, m)); if (marks[k].has('BOLD')) s = `<b>${s}</b>`; if (marks[k].has('ITALIC')) s = `<i>${s}</i>`; if (marks[k].has('UNDERLINE')) s = `<u>${s}</u>`; out += s; k = m; }
        return out;
      }
    }).join('<br>');
  }

  /* ---------- conversão ---------- */
  function convert(elements, rootId) {
    const E = elements, ids = Object.keys(E);
    const I = id => 'mi' + id;
    const kids = {}; for (const id of ids) (kids[E[id].p] ||= []).push(id);
    const sortKids = list => list.sort((a, b) => ((E[a].pos?.score ?? E[a].pos?.index ?? 0) - (E[b].pos?.score ?? E[b].pos?.index ?? 0)));
    const boards = {}, items = {}, images = [];   // images: [{id, url, kind}]
    const B = id => 'mn' + id;
    const now = Date.now();

    // a que quadro pertence um elemento (subindo por colunas)
    const boardOf = id => { let p = E[id]?.p, guard = 0; while (p && E[p] && E[p].t !== 'BOARD' && guard++ < 20) p = E[p].p; return p; };

    // quadros
    for (const id of ids) if (E[id].t === 'BOARD') {
      const c = E[id].c, parent = id === rootId ? null : boardOf(id);
      const b = { id: B(id), title: c.title || 'Sem título', parentId: parent && E[parent] ? B(parent) : null, color: c.color || '#8a94a0', created: E[id].ct || now, mn: id };
      if (c.image?.regular) { b.cover = 'c' + id; images.push({ id: b.cover, url: c.image.regular, kind: 'cover' }); }
      else if (c.icon?.svg) b.iconSvg = 'data:image/svg+xml;base64,' + c.icon.svg;
      boards[b.id] = b;
    }
    if (boards[B(rootId)]) { boards[B(rootId)].title = 'Milanote'; }

    const width = (c, def) => Math.round((c.width ? c.width * GU : def));
    function mkItem(id, boardId) {
      const e = E[id], c = e.c || {}, it = { id: I(id), boardId, type: null, x: 0, y: 0, w: 280, color: '#ffffff', mn: id };
      switch (e.t) {
        case 'CARD': Object.assign(it, { type: 'note', html: pm(c.textContent), w: width(c, 280) }); break;
        case 'TASK_LIST': {
          const tasks = [];
          (function walk(n) { if (!n) return; if (n.type === 'taskItem') tasks.push({ id: C.uid(), text: pmText(n), done: !!n.attrs?.checked }); (n.content || []).forEach(walk); })(c.textContent);
          Object.assign(it, { type: 'todo', title: c.title || '', tasks: tasks.length ? tasks : [{ id: C.uid(), text: '', done: false }], w: width(c, 280) }); break;
        }
        case 'IMAGE': {
          const url = c.image?.large || c.image?.regular || c.image?.original;
          Object.assign(it, { type: 'image', img: 'm' + id, caption: pmText(c.caption) || '', w: width(c, 280) });
          if (url) images.push({ id: it.img, url, kind: 'image' });
          break;
        }
        case 'LINK': Object.assign(it, { type: 'link', url: c.link?.url || c.url || '', title: c.link?.title || c.provider?.name || '', note: pmText(c.caption), w: width(c, 280) }); break;
        case 'FILE': {
          const f = c.file || {};
          Object.assign(it, { type: 'file', name: f.filename || 'Ficheiro', ext: f.ext || '', size: f.size || 0, url: f.url || '', w: 280 });
          if (f.url) { it.fileId = 'f' + id; images.push({ id: it.fileId, url: f.url, kind: 'file' }); }
          break;
        }
        case 'TABLE': {
          const tc = c.tableContent || {}, data = tc.data || [];
          const rows = data.map(r => r.map(cell => draftCell(cell?.value)));
          const hdr = data.map(r => r.map(cell => !!cell?.background && /HEADER/.test(cell.background)));
          const colW = (tc.colWidthsGU || []).map(g => Math.round(g * GU));
          Object.assign(it, { type: 'table', rows, hdr, colW, w: Math.min(colW.reduce((a, b) => a + b, 0) || 600, 4000) }); break;
        }
        case 'BOARD': {
          Object.assign(it, { type: 'board', ref: B(id), w: 280 }); break;
        }
        case 'ALIAS': {
          if (!E[c.linkTo]) return null;
          Object.assign(it, { type: 'board', ref: B(c.linkTo), alias: true, w: 280 }); break;
        }
        case 'COLUMN': Object.assign(it, { type: 'column', title: c.title || '', children: [], w: width(c, 300), color: 'transparent' }); break;
        default: return null;
      }
      return it;
    }

    // percorrer cada quadro
    for (const bid of ids) if (E[bid].t === 'BOARD') {
      const wb = B(bid);
      let maxX = -Infinity, minY = Infinity;
      const placeLater = [];
      for (const id of sortKids(kids[bid] || [])) {
        const e = E[id];
        if (e.t === 'TASK') continue;
        const it = mkItem(id, wb); if (!it) continue;
        if (e.s === 'CANVAS' && e.pos?.x != null) {
          it.x = Math.round(e.pos.x * GU); it.y = Math.round(e.pos.y * GU);
          if (it.type === 'board') it.w = 90;
          maxX = Math.max(maxX, it.x + it.w); minY = Math.min(minY, it.y);
        }
        else placeLater.push(it);       // "por organizar" no Milanote
        items[it.id] = it;
        if (it.type === 'column') {
          for (const cid of sortKids(kids[id] || [])) {
            const ch = mkItem(cid, wb); if (!ch) continue;
            ch.columnId = it.id; items[ch.id] = ch; it.children.push(ch.id);
          }
        }
      }
      if (placeLater.length) {
        const col = { id: 'miu' + bid, boardId: wb, type: 'column', title: 'Por organizar', children: [], x: isFinite(maxX) ? maxX + 60 : 60, y: isFinite(minY) ? minY : 30, w: 300, color: 'transparent' };
        items[col.id] = col;
        for (const it of placeLater) { it.columnId = col.id; col.children.push(it.id); }
      }
    }
    // quadros que não aparecem em lado nenhum (sem cartão a apontar) ficam no topo
    return { boards, items, images };
  }

  /* ---------- receber dados ---------- */
  let pending = null, imgQueue = 0, imgDone = 0;
  const progress = t => { C.setStatus(t); const p = document.getElementById('import-progress'); if (p) p.textContent = t; };

  window.addEventListener('message', async ev => {
    if (!MN_ORIGINS.includes(ev.origin)) return;
    const d = ev.data || {};
    if (d.type === 'mn-structure') {
      const { boards, items, images } = convert(d.elements, d.root);
      const st = C.state;
      // substitui importações anteriores dos mesmos elementos, mantém o resto
      for (const [k, v] of Object.entries(boards)) { const old = st.boards[k]; if (old?.view) v.view = old.view; st.boards[k] = v; }
      for (const [k, v] of Object.entries(items)) st.items[k] = v;
      C.touch(); C.resetUndo?.();
      pending = images; imgQueue = images.length; imgDone = 0;
      const have = new Set(await C.dbKeys('img'));
      const need = images.filter(i => !have.has(i.id));
      progress(`Importados ${Object.keys(boards).length} quadros. A receber ${need.length} imagens…`);
      ev.source.postMessage({ type: 'wb-need-images', images: need }, ev.origin);
      const root = boards['mn' + d.root]; if (root) C.openBoard(root.id); else C.render();
    }
    if (d.type === 'mn-image' && d.id && d.dataUrl) {
      C.imgCache.set(d.id, d.dataUrl); await C.dbSet(d.id, d.dataUrl, 'img');
      imgDone++;
      if (imgDone % 25 === 0 || d.last) { progress(`Imagens: ${imgDone} de ${d.total || imgQueue}`); C.render(); }
      if (d.last) { progress('Importação concluída'); C.render(); document.dispatchEvent(new CustomEvent('state-saved')); }
    }
  });
  /* modo embutido: a página do Milanote incorpora o Wanderboard e envia as imagens diretamente.
     Pede acesso ao armazenamento "principal" do Wanderboard (Storage Access API). */
  if (window.parent !== window && /[?&]embed=1/.test(location.search)) {
    const ov = document.createElement('div');
    ov.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#fff;display:grid;place-items:center;font:15px system-ui';
    ov.innerHTML = '<div style="text-align:center"><p>Importação do Milanote</p><button id="sa-btn" style="padding:12px 20px;font-size:15px;border-radius:8px;background:#24292e;color:#fff;border:0;cursor:pointer">Permitir importação</button><p id="sa-msg" style="color:#888"></p></div>';
    document.body.appendChild(ov);
    let ok = false;
    ov.querySelector('#sa-btn').onclick = async () => {
      try {
        const h = await document.requestStorageAccess({ indexedDB: true });
        window.__idbFactory = h.indexedDB; ok = true;
        const n = (await C.dbKeys('img')).length, st = await C.dbGet('state');
        ov.querySelector('#sa-msg').textContent = 'Ligado. Quadros: ' + Object.keys(st?.boards || {}).length + ' · imagens: ' + n;
        window.parent.postMessage({ type: 'wb-embed-ready', boards: Object.keys(st?.boards || {}).length, imgs: n }, '*');
      } catch (e) { ov.querySelector('#sa-msg').textContent = 'Sem acesso: ' + e; window.parent.postMessage({ type: 'wb-embed-error', error: String(e) }, '*'); }
    };
    window.addEventListener('message', async ev => {
      if (!MN_ORIGINS.includes(ev.origin) || !ok) return;
      const d = ev.data || {};
      if (d.type === 'mn-images') {
        for (const im of d.items) await C.dbSet(im.id, im.dataUrl, 'img');
        const n = (await C.dbKeys('img')).length;
        ov.querySelector('#sa-msg').textContent = 'Imagens guardadas: ' + n;
        ev.source.postMessage({ type: 'wb-images-ack', seq: d.seq, have: n }, ev.origin);
      }
      if (d.type === 'mn-have') ev.source.postMessage({ type: 'wb-have', ids: await C.dbKeys('img') }, ev.origin);
    });
  }
  if (window.opener && location.hash.includes('importar')) {
    for (const o of MN_ORIGINS) try { window.opener.postMessage({ type: 'wb-ready' }, o); } catch {}
  }
  window.WanderImport = { convert, pm, draftCell };
})();
