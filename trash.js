/* Lixo: tudo o que se apaga neste aparelho fica 30 dias e pode ser reposto, mesmo depois de fechar a app. */
'use strict';
(function () {
  const KEY = 'trash', DAYS = 30, MAX = 4000, dlg = $('#trash-dlg'), box = $('#trash-list');
  let chain = Promise.resolve();
  const load = async () => (await dbGet(KEY) || []).filter(g => g.at > Date.now() - DAYS * 864e5);
  const update = fn => chain = chain.then(async () => { const l = fn(await load()); let n = 0; await dbSet(KEY, l.filter(g => (n += g.list.length) <= MAX || g === l[0])); }).catch(e => console.warn('lixo', e));
  document.addEventListener('entities-removed', e => {
    const list = e.detail.filter(([k, v]) => { const x = JSON.parse(v); return !k.startsWith('items:') || x.type === 'board' || x.type === 'column' || x.img || x.fileId || itemText(x).trim(); });
    if (list.some(([k]) => !k.startsWith('arrows:'))) update(l => [{ id: uid(), at: Date.now(), list }, ...l]);
  });
  const TYPES = { note: 'Nota', todo: 'Tarefas', link: 'Link', image: 'Imagem', table: 'Tabela', map: 'Mapa', column: 'Coluna', file: 'Ficheiro', audio: 'Áudio', color: 'Cor', place: 'Lugar' };
  function describe(g) {
    const ents = g.list.map(([k, v]) => [k.split(':')[0], JSON.parse(v)]), boards = ents.filter(e => e[0] === 'boards').map(e => e[1]), items = ents.filter(e => e[0] === 'items').map(e => e[1]);
    if (boards.length) {
      const ids = new Set(boards.map(b => b.id)), top = boards.filter(b => !ids.has(b.parentId)), n = items.filter(i => ids.has(i.boardId)).length;
      return ['Quadro ' + top.map(b => b.title || 'Sem título').join(', '), n === 1 ? '1 cartão' : n + ' cartões'];
    }
    const i = items[0]; if (!i) return ['Seta', ''];
    const t = itemText(i).replace(/\s+/g, ' ').trim().slice(0, 80);
    return [(TYPES[i.type] || 'Cartão') + (t ? ': ' + t : ''), items.length > 1 ? `e mais ${items.length - 1}` : ''];
  }
  function restore(g) {
    let n = 0, bid = null;
    const by = c => g.list.filter(([k]) => k.startsWith(c + ':')).map(([, v]) => JSON.parse(v));
    for (const b of by('boards')) if (!state.boards[b.id]) { state.boards[b.id] = b; n++; }
    for (const b of by('boards')) if (b.parentId && !state.boards[b.parentId]) state.boards[b.id].parentId = homeId();
    for (const i of by('items')) {
      if (state.items[i.id] || (i.type === 'board' && !state.boards[i.ref])) continue;
      if (!state.boards[i.boardId]) i.boardId = homeId();                    // o quadro onde estava também já não existe
      state.items[i.id] = i; n++; if (!state.boards[bid]) bid = i.boardId;
    }
    for (const i of by('items')) {
      const it = state.items[i.id]; if (!it) continue;
      if (it.type === 'column') it.children = (it.children || []).filter(c => state.items[c]?.columnId === it.id);
      const col = it.columnId && state.items[it.columnId];
      if (it.columnId && (!col || col.boardId !== it.boardId)) it.columnId = null; else if (col && !col.children.includes(it.id)) col.children.push(it.id);
    }
    for (const a of by('arrows')) if (!state.arrows[a.id] && state.items[a.from] && state.items[a.to]) state.arrows[a.id] = a;
    touch(); update(l => l.filter(x => x.id !== g.id));
    dlg.close(); if (bid && bid !== current && state.boards[bid]) openBoard(bid); else render();
    toast(n ? 'Reposto' : 'Isto já estava no sítio');
  }
  async function open() {
    await chain; let l; try { l = await load(); } catch { l = []; }
    l = l.filter(g => g.list.some(([k]) => { const [c, id] = splitKey(k); return c !== 'arrows' && !state[c][id]; }));      // o que já voltou com "Desfazer" não aparece
    box.innerHTML = l.length ? '' : '<p class="t-none">Não há nada no lixo.</p>';
    for (const g of l) {
      const [t, more] = describe(g), row = document.createElement('div'), tx = document.createElement('span'), s = document.createElement('small'), b = document.createElement('button');
      tx.textContent = t; s.textContent = [more, new Date(g.at).toLocaleString('pt-PT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })].filter(Boolean).join(' · ');
      b.type = 'button'; b.textContent = 'Repor'; b.onclick = () => restore(g); tx.appendChild(s); row.append(tx, b); box.appendChild(row);
    }
    if (!dlg.open) dlg.showModal();
  }
  window.WanderTrash = { open, load };
})();
