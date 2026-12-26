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
  let remoteImgs = null, listedAt = 0, listGap = 120000;                                                // Set de nomes já no Drive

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
          token = r.access_token; tokenExp = Date.now() + (r.expires_in - 60) * 1000; keepToken(); res(token);
        },
        error_callback: e => rej(new Error(e.type || 'popup'))
      });
      tokenClient.requestAccessToken({ prompt: interactive ? 'consent' : '', login_hint: localStorage.getItem(LS('hint')) || undefined });
    });
  }
  const haveToken = () => token && Date.now() < tokenExp;
  // o acesso dura 1 hora: fica guardado neste aparelho para não pedir login sempre que o iPhone fecha a app
  const keepToken = () => localStorage.setItem(LS('token'), JSON.stringify({ t: token, exp: tokenExp }));
  const readLS = k => { try { return JSON.parse(localStorage.getItem(LS(k)) || 'null'); } catch { return null; } };
  const dropToken = () => { token = null; tokenExp = 0; localStorage.removeItem(LS('token')); };
  try { const k = JSON.parse(localStorage.getItem(LS('token'))); if (k?.t && k.exp > Date.now() && enabled()) { token = k.t; tokenExp = k.exp; } } catch {}

  /* Alternativa sem janela pop-up: ir à página da Google e voltar (útil na app instalada no telemóvel) */
  /* No iPhone, a app instalada no ecrã principal não consegue abrir a janela da Google: usa sempre o redirecionamento.
     O estado do pedido fica em localStorage porque o sessionStorage pode perder-se ao voltar da Google na app instalada. */
  const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const REDIRECT = location.origin + location.pathname;
  function redirectLogin(silent = false) {
    localStorage.setItem(LS('returnHash'), location.hash);
    const st = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
    localStorage.setItem(LS('oauthState'), JSON.stringify({ st, at: Date.now(), silent }));
    const u = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    u.search = new URLSearchParams({ client_id: clientId(), redirect_uri: REDIRECT, response_type: 'token', scope: SCOPE,
      include_granted_scopes: 'true', state: st, login_hint: localStorage.getItem(LS('hint')) || '', ...(silent ? { prompt: 'none' } : {}) });
    location.href = u.href;
  }
  (function takeRedirectToken() {
    const start = window.WanderStartHash || location.hash;      // o arranque da app pode já ter limpado o endereço
    const asked = readLS('oauthState'), h = new URLSearchParams(start.slice(1));
    const answered = h.has('access_token') || (h.has('error') && h.has('state'));
    if (!answered) {
      // foi à Google sem perguntar nada e não voltou: não insistir até a pessoa tocar em "Sincronizar"
      if (asked?.silent) { localStorage.removeItem(LS('oauthState')); localStorage.setItem(LS('silentOff'), '1'); }
      return;
    }
    window.WanderStartHash = '';
    localStorage.removeItem(LS('oauthState'));
    // só aceita um token pedido por esta app há pouco (evita que um link malicioso ligue a app a outra conta)
    if (!asked || Date.now() - asked.at > 15 * 60000 || h.get('state') !== asked.st) { history.replaceState(null, '', location.pathname + location.search); return; }
    if (h.has('access_token')) {
      token = h.get('access_token'); tokenExp = Date.now() + ((+h.get('expires_in') || 3600) - 60) * 1000; keepToken();
      localStorage.setItem(LS('sync'), 'on'); localStorage.removeItem(LS('silentOff'));
    } else if (asked.silent) localStorage.setItem(LS('silentOff'), '1');       // a Google precisa mesmo de um toque
    const back = localStorage.getItem(LS('returnHash')) || ''; localStorage.removeItem(LS('returnHash'));
    history.replaceState(null, '', location.pathname + location.search + back);
    if (back) window.dispatchEvent(new HashChangeEvent('hashchange'));
  })();

  /* Acesso expirado ao abrir a app instalada: tenta renová-lo sozinho, indo à Google e voltando sem perguntar nada.
     Só ao abrir, com a Google acessível e sem nada a meio, para nunca interromper nem deixar a app numa página sem rede. */
  let opening = true, hiddenAt = 0;
  const midTask = () => document.activeElement?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '') ||
    !!document.querySelector('dialog[open], #guide:not([hidden])');
  async function trySilentLogin() {
    if (!opening) return false; opening = false;
    if (!standalone() || document.hidden || midTask() || !localStorage.getItem(LS('hint')) || localStorage.getItem(LS('silentOff'))) return false;
    if (Date.now() - (+localStorage.getItem(LS('silentAt')) || 0) < 10 * 60000) return false;
    const ac = new AbortController(), limit = setTimeout(() => ac.abort(), 4000);
    try { await fetch('https://www.googleapis.com/generate_204', { mode: 'no-cors', cache: 'no-store', signal: ac.signal }); } catch { return false; } finally { clearTimeout(limit); }
    if (document.hidden || midTask()) return false;
    localStorage.setItem(LS('silentAt'), Date.now()); redirectLogin(true); return true;
  }
  // guardar a conta usada neste aparelho evita que a Google volte a perguntar qual é
  async function rememberAccount() {
    if (localStorage.getItem(LS('hint'))) return;
    try { const m = (await (await api(`${API}/about?fields=user(emailAddress)`)).json()).user?.emailAddress; if (m) localStorage.setItem(LS('hint'), m); } catch (e) { console.warn('conta', e); }
  }

  const running = new Set();
  async function api(url, opt = {}) {
    // Sem limite, um pedido perdido quando o telemóvel adormece prendia a sincronização para sempre.
    // O limite conta o tempo sem receber nada (e não o total), para uma rede lenta conseguir acabar; a enviar, depende do tamanho.
    const ac = new AbortController(), size = opt.body?.size || 0;
    let timer; const wait = ms => { clearTimeout(timer); timer = setTimeout(() => ac.abort(), ms); };
    let r; running.add(ac); wait(60000 + size / 8);
    try {
      r = await fetch(url, { ...opt, signal: ac.signal, headers: { Authorization: 'Bearer ' + token, ...(opt.headers || {}) } });
      if (r.ok) {
        const parts = [], type = r.headers.get('Content-Type') || '', rd = r.body?.getReader();
        for (let x; rd && !(wait(30000), x = await rd.read()).done;) parts.push(x.value);
        r = new Response(new Blob(parts, { type }), { status: 200, headers: { 'Content-Type': type } });
      }
    } finally { clearTimeout(timer); running.delete(ac); }
    if (r.status === 401) { dropToken(); throw new Error('auth'); }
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
      catch (e) { if (e !== 0 && !/^Drive 404/.test(e.message)) throw e; ids = {}; }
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
  const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
  // junta duas listas com a mesma forma, posição a posição (linhas e células de uma tabela)
  function mergeGrid(o, x, y, newer) {
    if (same(x, y) || same(o, y)) return x;
    if (same(o, x)) return y;
    if (![o, x, y].every(Array.isArray) || x.length !== y.length || o.length !== x.length) return newer;
    return x.map((_, i) => mergeGrid(o[i], x[i], y[i], newer[i]));
  }
  function mergeTasks(o, x, y, newer) {
    const by = l => new Map((l || []).map(t => [t.id, t])), O = by(o), X = by(x), Y = by(y), other = newer === x ? y : x, W = by(newer), out = [];
    const pick = id => {
      const a = X.get(id), b = Y.get(id), c = O.get(id);
      if (a && b) return c ? mergeFields(c, a, b, W.get(id)) : W.get(id);
      const only = a || b; return c && same(c, only) ? null : only;            // apagada num lado e intacta no outro: fica apagada
    };
    for (const l of [newer, other]) for (const t of l || []) if (!out.some(z => z.id === t.id)) { const p = pick(t.id); if (p) out.push(p); }
    return out;
  }
  function mergeFields(o, x, y, newer) {
    const out = {};
    for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) {
      if (k === 'u') continue;
      let v;
      if (same(x[k], y[k]) || same(o[k], y[k])) v = x[k];
      else if (same(o[k], x[k])) v = y[k];
      else if (k === 'rows') v = mergeGrid(o[k], x[k], y[k], newer[k]);
      else if (k === 'tasks') v = mergeTasks(o[k], x[k], y[k], newer[k]);
      else v = newer[k];
      if (v !== undefined) out[k] = v;
    }
    return out;
  }
  // o mesmo cartão mudou nos dois lados desde a última sincronização (o): junta campo a campo
  function mergeEntity(o, x, y) {
    const newer = (y.u || 0) > (x.u || 0) ? y : x, bare = ({ u, ...e }) => e;
    if (!o || (x.u || 0) === (y.u || 0) || (x.u || 0) <= (o.u || 0) || (y.u || 0) <= (o.u || 0)) return newer;
    const m = mergeFields(o, x, y, newer), eq = e => Object.keys(m).length === Object.keys(bare(e)).length && Object.keys(m).every(k => same(m[k], e[k]));
    if (eq(newer)) return newer;
    return { ...m, u: Math.max(x.u, y.u) + 1 };
  }
  function merge(a, b, base) {
    const out = { version: 1, updatedAt: Math.max(a.updatedAt || 0, b.updatedAt || 0), deleted: {} };
    for (const d of [a.deleted || {}, b.deleted || {}]) for (const [k, t] of Object.entries(d)) out.deleted[k] = Math.max(out.deleted[k] || 0, t);
    for (const c of ['boards', 'items', 'arrows']) {
      out[c] = {};
      const all = new Set([...Object.keys(a[c] || {}), ...Object.keys(b[c] || {})]);
      for (const id of all) {
        const x = a[c]?.[id], y = b[c]?.[id];
        const win = !x ? y : !y ? x : mergeEntity(base?.[c]?.[id], x, y);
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
  // texto sempre pela mesma ordem, para dois aparelhos com o mesmo conteúdo não ficarem a reenviar o ficheiro um ao outro
  const sorted1 = o => sorted(o);
  const sorted = (o, f) => Object.fromEntries(Object.keys(o || {}).sort().map(k => [k, f ? f(o[k]) : o[k]]));
  const strip = s => JSON.stringify({ version: 1, updatedAt: 0, deleted: sorted(s.deleted), boards: sorted(s.boards, sorted1), items: sorted(s.items, sorted1), arrows: sorted(s.arrows, sorted1) });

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
  const inflight = new Map(), wanted = new Set();          // wanted: imagens no ecrã que ainda não chegaram, passam à frente
  async function download(id, keep = true) {
    if (inflight.has(id)) return inflight.get(id);
    const p = (async () => {
      const b = await (await api(`${API}/files/${remoteImgs.get(id)}?alt=media`)).blob();
      const d = await blobToDataUrl(b); if (keep) C.imgCache.set(id, d); await C.dbSet(id, d, 'img'); return d;
    })();
    inflight.set(id, p); try { return await p; } finally { inflight.delete(id); }
  }
  // pedido imediato de uma imagem que está a ser mostrada e ainda não chegou
  async function fetchImage(id) {
    if (!haveToken() || !remoteImgs?.has(id)) { wanted.add(id); return null; }
    try { return await download(id); } catch { return null; }
  }
  // trazer já as imagens e ficheiros de um quadro ("Guardar offline"); devolve quantas ficaram a faltar
  async function downloadImages(list, progress) {
    if (!haveToken()) throw new Error('auth');
    if (!ids.imgFolder) await ensureFolders();
    if (list.some(id => !remoteImgs?.has(id))) { remoteImgs = await listRemoteImgs(); listedAt = Date.now(); }
    let done = 0, missing = 0;
    await pool(list, 6, async id => {
      try { if (remoteImgs.has(id)) await download(id); else missing++; } catch (e) { if (e.message === 'auth') throw e; missing++; }
      progress?.(++done);
    });
    return missing;
  }
  /* primeiro as capas, depois as viagens a decorrer ou próximas, os quadros recentes e por fim o resto */
  function byPriority(list, state) {
    const rank = new Map(), put = (id, n) => { if (id && !(rank.get(id) <= n)) rank.set(id, n); };
    for (const b of Object.values(state.boards)) put(b.cover, 0);
    const near = new Set(), W = window.WanderGuide, now = Date.now();
    for (const b of Object.values(state.boards)) {
      let t = null; try { t = W?.tripRange(b.id); } catch {}
      if (t && t.end >= now - 864e5 && t.start <= now + 60 * 864e5) window.WanderShare?.subtree(b.id).forEach(x => near.add(x));
    }
    let rec = []; try { rec = JSON.parse(localStorage.getItem('wanderboard.recent')) || []; } catch {}
    for (const i of Object.values(state.items)) { const n = near.has(i.boardId) ? 1 : rec.includes(i.boardId) ? 2 : 3; put(i.img, n); put(i.fileId, n); }
    return list.sort((a, b) => (rank.get(a) ?? 3) - (rank.get(b) ?? 3));
  }
  /* imagens em segundo plano: nunca atrasam as notas nem redesenham o quadro */
  let imgBusy = false;
  async function syncImages() {
    if (imgBusy || !haveToken()) return; imgBusy = true;
    try {
      const state = C.state, used = imageRefs(state), local = new Set(await C.dbKeys('img'));
      // voltar a listar o Drive se faltam imagens que outro aparelho pode já ter enviado
      const missing = remoteImgs && [...used].some(id => !local.has(id) && !remoteImgs.has(id));
      if (!remoteImgs || (missing && Date.now() - listedAt > listGap)) {
        const before = remoteImgs?.size; remoteImgs = await listRemoteImgs(); listedAt = Date.now();
        listGap = remoteImgs.size === before ? Math.min(listGap * 2, 36e5) : 120000;      // imagens que não existem em lado nenhum: perguntar cada vez menos
      }
      const up = [...used].filter(id => local.has(id) && !remoteImgs.has(id));
      const down = byPriority([...used].filter(id => !local.has(id) && remoteImgs.has(id)), state), left = new Set(down);
      const total = up.length + down.length; let done = 0, fails = 0;
      const each = fn => async id => {
        if (fails > 8 || !haveToken() || document.hidden || !navigator.onLine) return;       // continua na próxima ronda
        try { await fn(id); fails = 0; } catch (e) {
          if (e.message === 'auth') return;
          if (e.name === 'QuotaExceededError') { if (fails < 99) C.toast('Sem espaço neste aparelho para guardar mais imagens. As notas continuam a sincronizar.'); fails = 99; return; }
          fails++; console.warn('imagem', id, e); await new Promise(r => setTimeout(r, 1000 * fails)); return;
        }
        done++; if (total > 20 && done % 10 === 0) C.imageProgress(done, total);
      };
      await pool(up, 3, each(async id => {
        const d = await C.getImage(id); if (!d) return;
        const blob = dataUrlToBlob(d);
        remoteImgs.set(id, await uploadNew(id + '.' + extOf(blob.type), ids.imgFolder, blob));
      }));
      await pool(down, 4, each(async next => {
        let id = next; for (const w of wanted) { wanted.delete(w); if (left.has(w)) { id = w; break; } }
        if (id !== next) down.push(next);                       // a que ficou para trás vai para o fim da fila
        if (!left.has(id)) return;
        left.delete(id);
        try { C.showImage(id, await download(id, false)); } catch (e) { left.add(id); throw e; }
      }));
      C.imageProgress(0, 0);
    } catch (e) { console.warn('imagens', e); if (e.message === 'auth') C.setStatus('Toca para sincronizar'); }
    finally { imgBusy = false; }
  }

  /* ---------- ciclo de sincronização ---------- */
  let retry = 0, retryT = null;
  const weakNet = e => e.name === 'AbortError' || e.name === 'TypeError' || /^Drive (429|5\d\d)|^Drive 403.*(rateLimit|RateLimit)|Sem ligação/.test(e.message);
  async function syncNow(interactive = false) {
    if (!enabled() || window.parent !== window || !C.state) return;
    if (busy) { again = true; return; }
    if (!navigator.onLine) return C.setStatus('Offline · guardado neste aparelho');
    busy = true; clearTimeout(retryT);
    try {
      if (!haveToken()) {
        if (!interactive && await trySilentLogin()) return;
        if (!interactive) { C.setStatus('Toca para sincronizar'); armGesture(); return; }
        if (standalone()) { busy = false; return redirectLogin(); }   // app instalada: a janela pop-up não abre
        try { await getToken(false); }
        catch (e) { if (/popup/.test(e.message)) { busy = false; return redirectLogin(); } throw e; }
      }
      C.setStatus('A sincronizar…');
      await ensureFolders();
      let remote = null, rev = null;
      const base = await C.dbGet('syncBase');   // como estava da última vez que este aparelho e o Drive ficaram iguais
      if (ids.data) {
        try {
          // se ninguém mexeu no ficheiro desde então, a cópia que já cá está serve: evita descarregar tudo a cada minuto
          rev = (await (await api(`${API}/files/${ids.data}?fields=headRevisionId`)).json()).headRevisionId || null;
          if (base && rev && rev === await C.dbGet('syncRev')) remote = structuredClone(base);
          else remote = await (await api(`${API}/files/${ids.data}?alt=media`)).json();
        }
        catch (e) { if (!/^Drive 404/.test(e.message)) throw e; ids.data = null; saveIds(); }   // só se o ficheiro já não existir: uma falha de rede não pode criar outro
      }
      C.stamp();                                    // marcar edições locais pendentes
      const local = C.state;
      const localStr = strip(local), remoteStr = remote && strip(remote);
      const merged = remote ? merge(local, remote, base) : local;
      const mergedStr = strip(merged), changedLocal = mergedStr !== localStr;
      if (changedLocal) {
        C.adopt(merged); await C.dbSet('state', merged);
        const ae = document.activeElement;
        if (!ae?.isContentEditable) C.render(); else pendingRender = true;
      }
      if (mergedStr !== remoteStr) {
        const blob = new Blob([mergedStr], { type: 'application/json' });
        if (ids.data) rev = (await (await api(`${UP}/files/${ids.data}?uploadType=media&fields=headRevisionId`, { method: 'PATCH', body: blob })).json()).headRevisionId || null;
        else { ids.data = await uploadNew('wanderboard.json', ids.folder, blob); rev = null; saveIds(); }
      }
      if (!base || strip(base) !== mergedStr) await C.dbSet('syncBase', JSON.parse(mergedStr));
      if (await C.dbGet('syncRev') !== rev) await C.dbSet('syncRev', rev);      // sempre depois da cópia: se a app fechar a meio, volta a descarregar
      rememberAccount();
      try { await window.WanderShare?.syncAll(); } catch (e) { if (e.message === 'auth') throw e; console.warn('share', e); }
      localStorage.setItem(LS('lastSync'), Date.now()); retry = 0;
      C.setStatus('Sincronizado ' + new Date().toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' }));
      syncImages();
    } catch (e) {
      console.warn('sync', e);
      if (e.message === 'auth' || /popup|access_denied|interaction|consent|login_required/.test(e.message)) { C.setStatus('Toca para sincronizar'); armGesture(); }
      else if (weakNet(e)) {
        C.setStatus('Rede fraca · guardado neste aparelho, a tentar de novo');
        retryT = setTimeout(syncNow, Math.min(5000 * 3 ** retry++, 60000));
      } else C.setStatus('Erro na sincronização · guardado neste aparelho');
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
  const soon = ms => { clearTimeout(t); t = setTimeout(() => { t = null; syncNow(); }, ms); };
  document.addEventListener('state-saved', () => soon(document.hidden ? 0 : 2500));
  window.addEventListener('online', () => syncNow());
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { hiddenAt = Date.now(); if (t) { clearTimeout(t); t = null; syncNow(); } return; }     // a sair: enviar já, sem esperar
    const away = Date.now() - hiddenAt;
    if (away > 20000) running.forEach(ac => ac.abort());       // pedidos que ficaram congelados enquanto a app dormia
    if (away > 5 * 60000) opening = true;
    syncNow();
  });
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
    if (standalone()) { localStorage.setItem(LS('sync'), 'on'); return redirectLogin(); }   // app instalada: sem pop-ups
    try {
      await getToken(true);
      localStorage.setItem(LS('sync'), 'on'); dlg.close(); syncNow(true);
    } catch (err) {
      if (/popup/.test(err.message)) return redirectLogin();
      alert('Não foi possível ligar ao Google Drive: ' + err.message);
    }
  };
  document.getElementById('sync-off').onclick = e => {
    e.preventDefault(); localStorage.setItem(LS('sync'), 'off'); localStorage.removeItem(LS('hint')); dropToken();
    document.getElementById('sync-dlg').close(); C.setStatus('Guardado');
  };
  document.getElementById('sync-close').onclick = e => { e.preventDefault(); document.getElementById('sync-dlg').close(); };
  window.CadernoSync = { open: openSettings, syncNow, merge, fetchImage, downloadImages, redirectLogin,
    // para a partilha de quadros (share.js)
    drive: { api, uploadNew, createFolder, getToken, haveToken, get token() { return token; }, API, UP, dataUrlToBlob, blobToDataUrl, pool, get rootFolder() { return ids.folder; }, ensureFolders, enabled } };

  if (enabled() && window.parent === window) setTimeout(syncNow, 800);
})();
