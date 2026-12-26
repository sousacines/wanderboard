/* Partilha de quadros específicos com outra pessoa, pelo Google Drive.
   Cada quadro partilhado tem uma pasta no Drive de quem partilha, visível só para as pessoas escolhidas:
     quadro.json        o quadro e os sub-quadros (cartões, colunas, setas), com as mesmas marcas de hora da sincronização
     imagens-1..8.json  as imagens desse quadro, repartidas em 8 pacotes
   A app só tem a permissão drive.file: quem recebe abre os ficheiros uma vez pelo seletor da Google,
   e a partir daí os dois lados sincronizam esses ficheiros (e só esses). */
'use strict';
(function () {
  const C = window.Caderno;
  const PICKER_KEY = 'AIzaSyAXgsbcW3QgMuN7Aq7RX65HXhIVQtJHTlk';   // chave restrita ao Google Picker e a sousacines.github.io
  const APP_ID = '403941305595';
  const NPACK = 8;
  const APP_URL = 'https://sousacines.github.io/wanderboard/';
  const D = () => window.CadernoSync.drive;
  const $ = s => document.querySelector(s);
  const COLLS = ['boards', 'items', 'arrows'];

  /* ---------- o que pertence a um quadro partilhado ---------- */
  function subtree(rootId) {
    const st = C.state, set = new Set([rootId]); let grew = true;
    while (grew) { grew = false; for (const b of Object.values(st.boards)) if (b.parentId && set.has(b.parentId) && !set.has(b.id)) { set.add(b.id); grew = true; } }
    return set;
  }
  function imageRefs(set) {
    const st = C.state, r = new Set();
    for (const it of Object.values(st.items)) if (set.has(it.boardId)) { if (it.img) r.add(it.img); if (it.fileId) r.add(it.fileId); }
    for (const id of set) if (st.boards[id]?.cover) r.add(st.boards[id].cover);
    return r;
  }
  const bucket = id => { let h = 0; for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0; return Math.abs(h) % NPACK; };
  function slice(rootId, remote) {
    const st = C.state, set = subtree(rootId), out = { version: 1, root: rootId, boards: {}, items: {}, arrows: {}, deleted: {} };
    for (const id of set) { const b = { ...st.boards[id] }; if (id === rootId) { b.parentId = null; delete b.share; } out.boards[id] = b; }
    for (const it of Object.values(st.items)) if (set.has(it.boardId)) out.items[it.id] = it;
    for (const a of Object.values(st.arrows)) if (set.has(a.boardId) || out.items[a.from]) out.arrows[a.id] = a;
    // apagados: só os que dizem respeito a este quadro (o que já esteve no ficheiro partilhado)
    const known = id => remote && COLLS.some(c => remote[c]?.[id]);
    for (const [id, t] of Object.entries(st.deleted || {})) if (known(id)) out.deleted[id] = t;
    return out;
  }
  const strip = s => JSON.stringify({ ...s, updatedAt: 0, deleted: s.deleted || {} });
  // o ficheiro partilhado vem de outra pessoa: só pode mexer em coisas dentro deste quadro
  function confine(rootId, obj) {
    const out = { version: 1, root: rootId, boards: {}, items: {}, arrows: {}, deleted: {} };
    const B = obj.boards || {}, inside = new Set([rootId]); let grew = true;
    while (grew) { grew = false; for (const b of Object.values(B)) if (b && b.parentId && inside.has(b.parentId) && !inside.has(b.id) && b.id !== C.homeId()) { inside.add(b.id); grew = true; } }
    const local = subtree(rootId), st = C.state;
    const mine = id => !st.boards[id] || local.has(id);                       // um id que já existe noutro sítio meu não pode ser tocado
    for (const id of inside) if (B[id]?.id === id && mine(id)) { const b = { ...B[id] }; delete b.share; if (b.kind === 'home') delete b.kind; out.boards[id] = b; }
    for (const it of Object.values(obj.items || {})) if (it?.id && out.boards[it.boardId] && (!st.items[it.id] || local.has(st.items[it.id].boardId))) out.items[it.id] = it;
    for (const a of Object.values(obj.arrows || {})) if (a?.id && out.items[a.from] && out.items[a.to] && (!st.arrows[a.id] || out.items[st.arrows[a.id].from])) out.arrows[a.id] = a;
    for (const [id, t] of Object.entries(obj.deleted || {})) {
      const loc = st.boards[id] ? local.has(id) : st.items[id] ? local.has(st.items[id].boardId) : st.arrows[id] ? !!out.items[st.arrows[id].from] || local.has(st.arrows[id].boardId) : true;
      if (loc && typeof t === 'number') out.deleted[id] = t;
    }
    return out;
  }
  // junta o resultado ao estado local, sem mexer no sítio onde o quadro está em cada conta
  function apply(rootId, merged) {
    const st = C.state, root = st.boards[rootId], keep = root ? { parentId: root.parentId, share: root.share } : null;
    for (const c of COLLS) for (const [id, e] of Object.entries(merged[c] || {})) st[c][id] = e;
    st.deleted ||= {};
    for (const [id, t] of Object.entries(merged.deleted || {})) {
      if (id === rootId) continue;
      st.deleted[id] = Math.max(st.deleted[id] || 0, t);
      for (const c of COLLS) if (st[c][id] && (st[c][id].u || 0) <= t) delete st[c][id];
    }
    if (keep) st.boards[rootId] = { ...st.boards[rootId], parentId: keep.parentId, share: keep.share };
    const clean = window.CadernoSync.merge(st, { boards: {}, items: {}, arrows: {}, deleted: {} });
    if (keep) clean.boards[rootId] = { ...clean.boards[rootId], parentId: keep.parentId, share: keep.share };
    C.adopt(clean);
  }

  /* ---------- Drive ---------- */
  async function uploadFile(name, parent, obj) {
    const d = D(), meta = new Blob([JSON.stringify({ name, parents: [parent] })], { type: 'application/json' });
    const fd = new FormData(); fd.append('metadata', meta); fd.append('file', new Blob([JSON.stringify(obj)], { type: 'application/json' }));
    return (await d.api(`${d.UP}/files?uploadType=multipart&fields=id,modifiedTime`, { method: 'POST', body: fd })).json();
  }
  async function patchFile(id, obj) {
    const d = D();
    return (await d.api(`${d.UP}/files/${id}?uploadType=media&fields=id,modifiedTime`, { method: 'PATCH', body: new Blob([JSON.stringify(obj)], { type: 'application/json' }) })).json();
  }
  const getJSON = async id => (await D().api(`${D().API}/files/${id}?alt=media`)).json();
  async function ensureToken(interactive) {
    const d = D(); if (d.haveToken()) return;
    try { await d.getToken(false); } catch (e) { if (!interactive) throw e; await d.getToken(true); }
  }

  /* ---------- pacotes de imagens ---------- */
  const packKey = sh => 'wanderboard.pack.' + sh.data;
  async function syncPacks(rootId, sh) {
    const d = D(), refs = imageRefs(subtree(rootId)), have = new Set(await C.dbKeys('img'));
    let meta = {}; try { meta = JSON.parse(localStorage.getItem(packKey(sh))) || {}; } catch {}
    const info = await Promise.all(sh.packs.map(id => d.api(`${d.API}/files/${id}?fields=modifiedTime`).then(r => r.json())));
    let got = 0;
    for (let k = 0; k < NPACK; k++) {
      const m = meta[k] || { ids: [] };
      let pack = null;
      const missing = [...refs].some(id => bucket(id) === k && !have.has(id));
      if (info[k].modifiedTime !== m.mt && (missing || !m.mt)) {
        pack = await getJSON(sh.packs[k]);
        for (const [id, dataUrl] of Object.entries(pack)) {
          if (have.has(id) || typeof dataUrl !== 'string' || !/^data:/.test(dataUrl)) continue;
          C.imgCache.set(id, dataUrl); await C.dbSet(id, dataUrl, 'img'); have.add(id); got++;
        }
        meta[k] = { mt: info[k].modifiedTime, ids: Object.keys(pack) };
      }
      const ids = new Set(meta[k]?.ids || []);
      const add = [...refs].filter(id => bucket(id) === k && have.has(id) && !ids.has(id));
      if (add.length) {
        pack ||= await getJSON(sh.packs[k]);
        for (const id of add) { const v = await C.getImage(id); if (v) pack[id] = v; }
        const r = await patchFile(sh.packs[k], pack);
        meta[k] = { mt: r.modifiedTime, ids: Object.keys(pack) };
      }
    }
    localStorage.setItem(packKey(sh), JSON.stringify(meta));
    return got;
  }

  /* ---------- sincronizar um quadro partilhado ---------- */
  async function syncOne(b) {
    const sh = b.share; if (!sh?.data || !sh.packs?.length) return;
    let remote = null;
    try { remote = await getJSON(sh.data); } catch (e) { if (e.message === 'auth') throw e; if (/ 40[34]/.test(e.message)) { C.setStatus('Sem acesso ao quadro partilhado "' + b.title + '"'); return; } throw e; }
    if (!remote || remote.root !== b.id) return;
    remote = confine(b.id, remote);
    C.stamp();
    const local = slice(b.id, remote);
    const merged = window.CadernoSync.merge(local, remote);
    merged.root = b.id; if (merged.boards[b.id]) merged.boards[b.id].parentId = null;
    if (strip(merged) !== strip(local)) { apply(b.id, merged); await C.dbSet('state', C.state); render(); }
    if (strip(merged) !== strip(remote)) await patchFile(sh.data, merged);
    if (await syncPacks(b.id, sh)) render();
  }
  function render() { if (!document.activeElement?.isContentEditable) C.render(); }
  let running = false;
  async function syncAll() {
    if (running) return; running = true;
    try {
      for (const b of Object.values(C.state.boards).filter(x => x.share?.data)) {
        try { await syncOne(C.state.boards[b.id]); } catch (e) { if (e.message === 'auth') throw e; console.warn('share', b.title, e); }
      }
    } finally { running = false; }
  }

  /* ---------- partilhar (quem é dono) ---------- */
  async function createShare(bid) {
    const d = D(), b = C.state.boards[bid];
    await d.ensureFolders();
    const r = await d.api(`${d.API}/files?fields=id`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Partilha · ' + b.title, mimeType: 'application/vnd.google-apps.folder', parents: [d.rootFolder] }) });
    const folder = (await r.json()).id;
    C.stamp();
    const data = await uploadFile('quadro.json', folder, slice(bid));
    const refs = imageRefs(subtree(bid)), packs = [], meta = {};
    for (let k = 0; k < NPACK; k++) {
      setMsg(`A preparar as imagens (${k + 1} de ${NPACK})…`);
      const pack = {};
      for (const id of refs) if (bucket(id) === k) { const v = await C.getImage(id); if (v) pack[id] = v; }
      const f = await uploadFile(`imagens-${k + 1}.json`, folder, pack);
      packs.push(f.id); meta[k] = { mt: f.modifiedTime, ids: Object.keys(pack) };
    }
    b.share = { folder, data: data.id, packs, role: 'owner', with: [] };
    localStorage.setItem(packKey(b.share), JSON.stringify(meta));
    C.touch();
    return b.share;
  }
  async function addPerson(bid, email) {
    const d = D(), b = C.state.boards[bid];
    const sh = b.share || await createShare(bid);
    setMsg('A dar acesso a ' + email + '…');
    const msg = `Partilhei contigo o quadro "${b.title}" no Wanderboard. Abre este link para o veres e editares: ${APP_URL}#abrir=${sh.folder}`;
    await d.api(`${d.API}/files/${sh.folder}/permissions?sendNotificationEmail=true&emailMessage=${encodeURIComponent(msg)}&fields=id`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ role: 'writer', type: 'user', emailAddress: email }) });
    sh.with = [...new Set([...(sh.with || []), email.toLowerCase()])];
    C.touch();
  }
  async function removePerson(bid, email) {
    const d = D(), sh = C.state.boards[bid].share;
    const r = await (await d.api(`${d.API}/files/${sh.folder}/permissions?fields=permissions(id,emailAddress,role)`)).json();
    for (const p of r.permissions || []) if (p.emailAddress?.toLowerCase() === email && p.role !== 'owner')
      await d.api(`${d.API}/files/${sh.folder}/permissions/${p.id}`, { method: 'DELETE' });
    sh.with = (sh.with || []).filter(x => x !== email); C.touch();
  }

  /* ---------- abrir um quadro partilhado (quem recebe) ---------- */
  function loadPicker() {
    if (window.google?.picker) return Promise.resolve();
    return new Promise((res, rej) => {
      const go = () => window.gapi.load('picker', { callback: res, onerror: () => rej(new Error('picker')) });
      if (window.gapi) return go();
      const s = document.createElement('script'); s.src = 'https://apis.google.com/js/api.js';
      s.onload = go; s.onerror = () => rej(new Error('Sem ligação à Google')); document.head.appendChild(s);
    });
  }
  async function pickShared(folderId) {
    await ensureToken(true);
    await loadPicker();
    const P = google.picker;
    const view = new P.DocsView(P.ViewId.DOCS).setMode(P.DocsViewMode.LIST).setIncludeFolders(true);
    if (folderId) view.setParent(folderId); else view.setOwnedByMe(false);
    return new Promise(res => {
      new P.PickerBuilder().addView(view).enableFeature(P.Feature.MULTISELECT_ENABLED)
        .setOAuthToken(D().token).setDeveloperKey(PICKER_KEY).setAppId(APP_ID).setLocale('pt-PT')
        .setTitle('Seleciona todos os ficheiros da pasta partilhada (são 9)')
        .setCallback(d => { if (d.action === P.Action.PICKED) res(d.docs); if (d.action === P.Action.CANCEL) res(null); })
        .build().setVisible(true);
    });
  }
  async function openShared(folderId) {
    const docs = await (window.WanderShare._pick || pickShared)(folderId); if (!docs) return;
    const data = docs.find(x => x.name === 'quadro.json');
    const packs = docs.filter(x => /^imagens-\d+\.json$/.test(x.name)).sort((a, b) => parseInt(a.name.slice(8)) - parseInt(b.name.slice(8)));
    if (!data || packs.length !== NPACK) { C.toast?.('Faltam ficheiros: seleciona os 9 ficheiros da pasta (quadro.json e imagens-1 a 8)'); return; }
    setMsg('A abrir o quadro partilhado…', true);
    const remote = await getJSON(data.id);
    const rootId = remote?.root; if (!rootId || !remote.boards?.[rootId]) { setMsg('Este ficheiro não é um quadro partilhado do Wanderboard.'); return; }
    const st = C.state, existed = !!st.boards[rootId];
    if (existed && !st.boards[rootId].share) { setMsg('Este quadro já existe na tua app.'); return; }
    apply(rootId, confine(rootId, remote));
    const hid = C.homeId();
    const root = C.state.boards[rootId];
    if (!existed) root.parentId = hid;
    root.share = { folder: data.parentId || folderId || '', data: data.id, packs: packs.map(x => x.id), role: root.share?.role === 'owner' ? 'owner' : 'guest' };
    if (!Object.values(C.state.items).some(i => i.type === 'board' && i.ref === rootId)) {
      const its = Object.values(C.state.items).filter(i => i.boardId === hid);
      const y = its.length ? Math.max(...its.map(i => i.y + 120)) + 40 : 0;
      C.state.items['hc' + rootId] = { id: 'hc' + rootId, boardId: hid, type: 'board', ref: rootId, x: 0, y, w: 90, color: '#ffffff' };
    }
    localStorage.setItem('wanderboard.sync', 'on');      // quem recebe também guarda uma cópia no seu Drive
    C.touch(); await C.dbSet('state', C.state);
    setMsg('A receber as imagens…', true);
    await syncPacks(rootId, root.share);
    $('#share-dlg').close();
    C.openBoard(rootId); C.toast?.('Quadro partilhado aberto: as alterações dos dois sincronizam sozinhas');
  }

  /* ---------- janela ---------- */
  function setMsg(t, busy) { const m = $('#share-msg'); if (m) { m.textContent = t || ''; m.classList.toggle('busy', !!busy); } }
  function openDialog(bid) {
    const dlg = $('#share-dlg'), b = bid && C.state.boards[bid];
    const own = b && b.kind !== 'home' && b.share?.role !== 'guest';
    dlg.querySelector('h2').textContent = b && b.kind !== 'home' ? `Partilhar "${b.title}"` : 'Quadros partilhados';
    dlg.querySelector('.sh-own').hidden = !own;
    dlg.querySelector('.sh-guest').hidden = !(b?.share?.role === 'guest');
    const list = dlg.querySelector('.sh-people'); list.innerHTML = '';
    for (const e of (own && b.share?.with) || []) {
      const row = document.createElement('div'); row.className = 'sh-person';
      const s = document.createElement('span'); s.textContent = e;
      const x = document.createElement('button'); x.textContent = 'Remover'; x.className = 'ghost';
      x.onclick = async ev => { ev.preventDefault(); try { await ensureToken(true); await removePerson(bid, e); openDialog(bid); } catch (er) { setMsg('Não foi possível remover: ' + er.message); } };
      row.append(s, x); list.appendChild(row);
    }
    dlg.querySelector('#share-email').value = '';
    setMsg(''); dlg.dataset.bid = bid || ''; dlg.dataset.folder = '';
    if (!dlg.open) dlg.showModal();
  }
  function setupDialog() {
    const dlg = $('#share-dlg'); if (!dlg) return;
    dlg.querySelector('#share-go').onclick = async e => {
      e.preventDefault();
      const bid = dlg.dataset.bid, email = dlg.querySelector('#share-email').value.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return setMsg('Escreve um email válido.');
      if (!D().enabled()) return setMsg('Liga primeiro a sincronização com o Google Drive (menu ⋯ › Google Drive).');
      try { await ensureToken(true); setMsg('A preparar a partilha…', true); await addPerson(bid, email); openDialog(bid); setMsg('Feito. ' + email + ' recebe um email com o link.'); }
      catch (er) { setMsg('Não foi possível partilhar: ' + er.message); }
    };
    dlg.querySelector('#share-open').onclick = async e => {
      e.preventDefault();
      try { await openShared(dlg.dataset.folder || ''); } catch (er) { setMsg('Não foi possível abrir: ' + er.message); }
    };
    dlg.querySelector('#share-close').onclick = e => { e.preventDefault(); dlg.close(); };
  }
  setupDialog();
  // link recebido por email: #abrir=<pasta>
  function fromLink() {
    const m = (window.WanderStartHash || location.hash).match(/^#abrir=([\w-]{10,80})$/); if (!m) return;
    window.WanderStartHash = '';
    history.replaceState(null, '', location.pathname + location.search);
    const dlg = $('#share-dlg');
    openDialog(null); dlg.dataset.folder = m[1];
    dlg.querySelector('h2').textContent = 'Partilharam um quadro contigo';
    dlg.querySelector('.sh-guest').hidden = false;
  }
  setTimeout(fromLink, 300);

  window.WanderShare = { syncAll, open: openDialog, openShared, subtree, slice };
})();
