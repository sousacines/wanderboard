/* Sincronização com o Google Drive da própria utilizadora.
   Guarda tudo numa pasta "Wanderboard" no Drive: wanderboard.json + imagens/.
   Usa só a permissão drive.file (a app vê apenas os ficheiros que ela própria criou). */
'use strict';
(function () {
  const C = window.Caderno;
  const SCOPE = 'https://www.googleapis.com/auth/drive.file';
  const API = 'https://www.googleapis.com/drive/v3';
  const UP = 'https://www.googleapis.com/upload/drive/v3';
  const LS = k => 'wanderboard.' + k;
  let token = null, tokenExp = 0, tokenClient = null, busy = false, again = false;
  let ids = JSON.parse(localStorage.getItem(LS('driveIds')) || '{}');   // folder, imgFolder, data
  let remoteImgs = null, listedAt = 0;                                                // Set de nomes já no Drive

  const clientId = () => localStorage.getItem(LS('clientId')) || window.CADERNO_CLIENT_ID || '';
  const enabled = () => localStorage.getItem(LS('sync')) === 'on' && !!clientId();
  const saveIds = () => localStorage.setItem(LS('driveIds'), JSON.stringify(ids));

  /* ---------- autenticação (Google Identity Services) ---------- */
  function loadGis() {
    if (window.google?.accounts?.oauth2) return Promise.resolve();
    return new Promise((res, rej) => {
      const s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client';
      s.onload = res; s.onerror = () => rej(new Error('Sem ligação à Google')); document.head.appendChild(s);
    });
  }
  function getToken(interactive) {
    return new Promise(async (res, rej) => {
      try { await loadGis(); } catch (e) { return rej(e); }
      tokenClient = google.accounts.oauth2.initTokenClient({
        client_id: clientId(), scope: SCOPE,
        callback: r => {
          if (r.error) return rej(new Error(r.error));
          token = r.access_token; tokenExp = Date.now() + (r.expires_in - 60) * 1000; res(token);
        },
        error_callback: e => rej(new Error(e.type || 'popup'))
      });
      tokenClient.requestAccessToken({ prompt: interactive ? 'consent' : '', login_hint: localStorage.getItem(LS('hint')) || undefined });
    });
  }
  const haveToken = () => token && Date.now() < tokenExp;

  /* Alternativa sem janela pop-up: ir à página da Google e voltar (útil na app instalada no telemóvel) */
  /* No iPhone, a app instalada no ecrã principal não consegue abrir a janela da Google: usa sempre o redirecionamento.
     O estado do pedido fica em localStorage porque o sessionStorage pode perder-se ao voltar da Google na app instalada. */
  const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const REDIRECT = location.origin + location.pathname;
  function redirectLogin() {
    localStorage.setItem(LS('returnHash'), location.hash);
    const st = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
    localStorage.setItem(LS('oauthState'), JSON.stringify({ st, at: Date.now() }));
    const u = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    u.search = new URLSearchParams({ client_id: clientId(), redirect_uri: REDIRECT, response_type: 'token', scope: SCOPE,
      include_granted_scopes: 'true', state: st, login_hint: localStorage.getItem(LS('hint')) || '' });
    location.href = u.href;
  }
  (function takeRedirectToken() {
    if (!/access_token=/.test(location.hash)) return;
    const h = new URLSearchParams(location.hash.slice(1));
    let expected = null;
    try { const o = JSON.parse(localStorage.getItem(LS('oauthState')) || 'null'); if (o && Date.now() - o.at < 15 * 60000) expected = o.st; } catch {}
    localStorage.removeItem(LS('oauthState'));
    // só aceita um token pedido por esta app há pouco (evita que um link malicioso ligue a app a outra conta)
    if (!expected || h.get('state') !== expected) { history.replaceState(null, '', location.pathname + location.search); return; }
    token = h.get('access_token'); tokenExp = Date.now() + ((+h.get('expires_in') || 3600) - 60) * 1000;
    localStorage.setItem(LS('sync'), 'on');
    const back = localStorage.getItem(LS('returnHash')) || ''; localStorage.removeItem(LS('returnHash'));
    history.replaceState(null, '', location.pathname + location.search + back);
    if (back) window.dispatchEvent(new HashChangeEvent('hashchange'));
  })();

  async function api(url, opt = {}) {
    const r = await fetch(url, { ...opt, headers: { Authorization: 'Bearer ' + token, ...(opt.headers || {}) } });
    if (r.status === 401) { token = null; throw new Error('auth'); }
    if (!r.ok) throw new Error('Drive ' + r.status + ' ' + (await r.text()).slice(0, 200));
    return r;
  }
  const q = s => encodeURIComponent(s);
  async function findOne(query) {
    const r = await (await api(`${API}/files?q=${q(query + ' and trashed=false')}&fields=files(id,name,modifiedTime)&spaces=drive`)).json();
    return r.files[0];
  }
  async function createFolder(name, parent) {
    const r = await api(`${API}/files?fields=id`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder', parents: parent ? [parent] : undefined })
    });
    return (await r.json()).id;
  }
  async function uploadNew(name, parent, blob) {
    const meta = new Blob([JSON.stringify({ name, parents: [parent] })], { type: 'application/json' });
    const fd = new FormData(); fd.append('metadata', meta); fd.append('file', blob);
    const r = await api(`${UP}/files?uploadType=multipart&fields=id`, { method: 'POST', body: fd });
    return (await r.json()).id;
  }
  async function ensureFolders() {
    if (ids.folder) {
      try { await api(`${API}/files/${ids.folder}?fields=id,trashed`).then(r => r.json()).then(f => { if (f.trashed) throw 0; }); }
      catch (e) { if (e.message === 'auth') throw e; ids = {}; }
    }
    if (!ids.folder) {
      const f = await findOne(`name='Wanderboard' and mimeType='application/vnd.google-apps.folder'`);
      ids.folder = f ? f.id : await createFolder('Wanderboard');
    }
    if (!ids.imgFolder) {
      const f = await findOne(`name='imagens' and '${ids.folder}' in parents and mimeType='application/vnd.google-apps.folder'`);
      ids.imgFolder = f ? f.id : await createFolder('imagens', ids.folder);
    }
    if (!ids.data) {
      const f = await findOne(`name='wanderboard.json' and '${ids.folder}' in parents`);
      if (f) ids.data = f.id;
    }
    saveIds();
  }

  /* ---------- fusão entre aparelhos ---------- */
  function merge(a, b) {
    const out = { version: 1, updatedAt: Math.max(a.updatedAt || 0, b.updatedAt || 0), deleted: {} };
    for (const d of [a.deleted || {}, b.deleted || {}]) for (const [k, t] of Object.entries(d)) out.deleted[k] = Math.max(out.deleted[k] || 0, t);
    for (const c of ['boards', 'items', 'arrows']) {
      out[c] = {};
      const all = new Set([...Object.keys(a[c] || {}), ...Object.keys(b[c] || {})]);
      for (const id of all) {
        const x = a[c]?.[id], y = b[c]?.[id];
        const win = !x ? y : !y ? x : ((y.u || 0) > (x.u || 0) ? y : x);
        if ((out.deleted[id] || 0) >= (win.u || 0)) continue;
        out[c][id] = win;
      }
    }
    // limpeza de referências
    for (const it of Object.values(out.items)) {
      if (!out.boards[it.boardId] || (it.type === 'board' && !out.boards[it.ref])) delete out.items[it.id];
    }
    for (const it of Object.values(out.items)) if (it.type === 'column')
      it.children = [...new Set(it.children || [])].filter(id => out.items[id]?.columnId === it.id);
    for (const it of Object.values(out.items)) if (it.columnId) {
      const col = out.items[it.columnId];
      if (!col) it.columnId = null; else if (!col.children.includes(it.id)) col.children.push(it.id);
    }
    for (const ar of Object.values(out.arrows)) if (!out.items[ar.from] || !out.items[ar.to]) delete out.arrows[ar.id];
    for (const bd of Object.values(out.boards)) if (bd.parentId && !out.boards[bd.parentId]) bd.parentId = null;
    // apagar tombstones com mais de 90 dias
    const lim = Date.now() - 90 * 864e5;
    for (const [k, t] of Object.entries(out.deleted)) if (t < lim) delete out.deleted[k];
    return out;
  }
  const strip = s => JSON.stringify({ ...s, updatedAt: 0 });

  /* ---------- imagens ---------- */
  function dataUrlToBlob(d) {
    const [h, b64] = d.split(','); const mime = h.match(/:(.*?);/)[1];
    const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return new Blob([u], { type: mime });
  }
  const blobToDataUrl = b => new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b); });
  async function listRemoteImgs() {
    const m = new Map(); let page = '';
    do {
      const r = await (await api(`${API}/files?q=${q(`'${ids.imgFolder}' in parents and trashed=false`)}&fields=nextPageToken,files(id,name)&pageSize=1000${page ? '&pageToken=' + page : ''}`)).json();
      r.files.forEach(f => m.set(f.name.replace(/\.\w+$/, ''), f.id)); page = r.nextPageToken;
    } while (page);
    return m;
  }
  const extOf = t => ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg', 'application/pdf': 'pdf' })[t] || 'bin';
  const imageRefs = state => {
    const s = new Set();
    for (const i of Object.values(state.items)) { if (i.img) s.add(i.img); if (i.fileId) s.add(i.fileId); }
    for (const b of Object.values(state.boards)) if (b.cover) s.add(b.cover);
    return s;
  };
  async function pool(list, n, fn) {                       // n pedidos ao mesmo tempo
    let k = 0; const run = async () => { while (k < list.length) { const x = list[k++]; await fn(x); } };
    await Promise.all(Array.from({ length: Math.min(n, list.length) }, run));
  }
  const inflight = new Map();
  async function download(id) {
    if (inflight.has(id)) return inflight.get(id);
    const p = (async () => {
      const b = await (await api(`${API}/files/${remoteImgs.get(id)}?alt=media`)).blob();
      const d = await blobToDataUrl(b); C.imgCache.set(id, d); await C.dbSet(id, d, 'img'); return d;
    })();
    inflight.set(id, p); try { return await p; } finally { inflight.delete(id); }
  }
  // pedido imediato de uma imagem que está a ser mostrada e ainda não chegou
  async function fetchImage(id) {
    if (!haveToken() || !remoteImgs?.has(id)) return null;
    try { return await download(id); } catch { return null; }
  }
  async function syncImages(state) { // devolve quantas imagens foram recebidas
    const used = imageRefs(state);
    const local = new Set(await C.dbKeys('img'));
    // voltar a listar o Drive se faltam imagens que outro aparelho pode já ter enviado
    const missing = remoteImgs && [...used].some(id => !local.has(id) && !remoteImgs.has(id));
    if (!remoteImgs || (missing && Date.now() - listedAt > 120000)) { remoteImgs = await listRemoteImgs(); listedAt = Date.now(); }
    const up = [...used].filter(id => local.has(id) && !remoteImgs.has(id));
    const down = [...used].filter(id => !local.has(id) && remoteImgs.has(id));
    let done = 0, got = 0, lastRender = Date.now();
    const total = up.length + down.length;
    const tick = () => { done++; if (total > 20 && done % 10 === 0) C.setStatus(`A sincronizar imagens ${done}/${total}…`); };
    await pool(up, 6, async id => {
      const d = await C.getImage(id); if (!d) return tick();
      const blob = dataUrlToBlob(d);
      remoteImgs.set(id, await uploadNew(id + '.' + extOf(blob.type), ids.imgFolder, blob)); tick();
    });
    await pool(down, 6, async id => {
      await download(id); got++; tick();
      if (Date.now() - lastRender > 4000 && !document.activeElement?.isContentEditable) { lastRender = Date.now(); C.render(); }
    });
    return got;
  }

  /* ---------- ciclo de sincronização ---------- */
  async function syncNow(interactive = false) {
    if (!enabled() || window.parent !== window) return;
    if (busy) { again = true; return; }
    if (!navigator.onLine) return C.setStatus('Offline · guardado neste aparelho');
    busy = true;
    try {
      if (!haveToken()) {
        if (!interactive) { C.setStatus('Toca para sincronizar'); armGesture(); return; }
        if (standalone()) { busy = false; return redirectLogin(); }   // app instalada: a janela pop-up não abre
        try { await getToken(false); }
        catch (e) { if (/popup/.test(e.message)) { busy = false; return redirectLogin(); } throw e; }
      }
      C.setStatus('A sincronizar…');
      await ensureFolders();
      let remote = null;
      if (ids.data) {
        try { remote = await (await api(`${API}/files/${ids.data}?alt=media`)).json(); }
        catch (e) { if (e.message === 'auth') throw e; ids.data = null; saveIds(); }
      }
      C.stamp();                                    // marcar edições locais pendentes
      const local = C.state;
      const merged = remote ? merge(local, remote) : local;
      const changedLocal = strip(merged) !== strip(local);
      if (changedLocal) {
        C.state = merged; C.resetSnapshot(); await C.dbSet('state', merged);
        const ae = document.activeElement;
        if (!ae?.isContentEditable) C.render(); else pendingRender = true;
      }
      if (!remote || strip(merged) !== strip(remote)) {
        const blob = new Blob([JSON.stringify(merged)], { type: 'application/json' });
        if (ids.data) await api(`${UP}/files/${ids.data}?uploadType=media`, { method: 'PATCH', body: blob });
        else { ids.data = await uploadNew('wanderboard.json', ids.folder, blob); saveIds(); }
      }
      if (changedLocal && !document.activeElement?.isContentEditable) C.render();
      if (await syncImages(merged) && !document.activeElement?.isContentEditable) C.render();
      try { await window.WanderShare?.syncAll(); } catch (e) { if (e.message === 'auth') throw e; console.warn('share', e); }
      localStorage.setItem(LS('lastSync'), Date.now());
      C.setStatus('Sincronizado ' + new Date().toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' }));
    } catch (e) {
      console.warn('sync', e);
      if (e.message === 'auth' || /popup|access_denied|interaction|consent|login_required/.test(e.message)) { C.setStatus('Toca para sincronizar'); armGesture(); }
      else C.setStatus('Erro na sincronização · guardado neste aparelho');
    } finally {
      busy = false;
      if (again) { again = false; setTimeout(syncNow, 500); }
    }
  }
  let pendingRender = false;
  document.addEventListener('focusout', () => setTimeout(() => {
    if (pendingRender && !document.activeElement?.isContentEditable) { pendingRender = false; C.render(); }
  }, 50));

  // os browsers só deixam abrir a janela da Google depois de um toque: aproveitamos o próximo.
  // Na app instalada isso levaria a uma página da Google a meio de outra coisa, por isso aí só o botão "Sincronizar" o faz.
  // "click" (e não "pointerdown") porque o Safari só deixa abrir janelas a partir de um clique.
  let armed = false;
  function armGesture() {
    if (armed || standalone()) return; armed = true;
    const h = e => {
      armed = false; document.removeEventListener('click', h, true);
      if (e.target.closest?.('#status')) return;           // o próprio botão já trata disto
      syncNow(true);
    };
    document.addEventListener('click', h, true);
  }

  let t = null;
  document.addEventListener('state-saved', () => { clearTimeout(t); t = setTimeout(syncNow, 2500); });
  window.addEventListener('online', () => syncNow());
  document.addEventListener('visibilitychange', () => { if (!document.hidden) syncNow(); });
  setInterval(() => { if (!document.hidden) syncNow(); }, 60000);

  /* ---------- painel de configuração ---------- */
  function openSettings() {
    const dlg = document.getElementById('sync-dlg');
    dlg.querySelector('#cid').value = clientId();
    dlg.querySelector('#origin').textContent = location.origin;
    const last = +localStorage.getItem(LS('lastSync')) || 0;
    dlg.querySelector('#sync-info').textContent = enabled()
      ? 'Ligado.' + (last ? ' Última sincronização: ' + new Date(last).toLocaleString('pt-PT') : '')
      : 'Desligado: os dados estão só neste aparelho.';
    dlg.showModal();
  }
  document.getElementById('sync-connect').onclick = async e => {
    e.preventDefault();
    const dlg = document.getElementById('sync-dlg'), v = dlg.querySelector('#cid').value.trim();
    if (!/\.apps\.googleusercontent\.com$/.test(v)) return alert('Esse não parece um ID de cliente OAuth (termina em .apps.googleusercontent.com).');
    localStorage.setItem(LS('clientId'), v);
    if (standalone()) { localStorage.setItem(LS('sync'), 'on'); return redirectLogin(); }   // app instalada: sem pop-ups   // app instalada: sem pop-ups
    try {
      await getToken(true);
      localStorage.setItem(LS('sync'), 'on'); dlg.close(); syncNow(true);
    } catch (err) {
      if (/popup/.test(err.message)) return redirectLogin();
      alert('Não foi possível ligar ao Google Drive: ' + err.message);
    }
  };
  document.getElementById('sync-off').onclick = e => {
    e.preventDefault(); localStorage.setItem(LS('sync'), 'off'); token = null;
    document.getElementById('sync-dlg').close(); C.setStatus('Guardado');
  };
  document.getElementById('sync-close').onclick = e => { e.preventDefault(); document.getElementById('sync-dlg').close(); };
  window.CadernoSync = { open: openSettings, syncNow, merge, fetchImage, redirectLogin,
    // para a partilha de quadros (share.js)
    drive: { api, uploadNew, createFolder, getToken, haveToken, get token() { return token; }, API, UP, dataUrlToBlob, blobToDataUrl, pool, get rootFolder() { return ids.folder; }, ensureFolders, enabled } };

  if (enabled() && window.parent === window) setTimeout(syncNow, 800);
})();
