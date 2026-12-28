/* Wanderboard — quadros visuais offline-first.
   Dados: um único documento guardado no IndexedDB (e, mais tarde, sincronizado com o Google Drive). */
'use strict';

/* ---------- armazenamento ---------- */
// O endereço de chegada é guardado já: o arranque limpa-o, e o login da Google (#access_token) e os convites (#abrir) são lidos depois.
window.WanderStartHash = location.hash;
const DB_NAME = 'wanderboard', STORE = 'kv';
let dbConn = null;            // ligação reutilizada, para a última gravação ser imediata quando a app fecha
function idb() {
  return dbConn ||= new Promise((res, rej) => {
    const r = (window.__idbFactory || indexedDB).open(DB_NAME, 2);
    r.onupgradeneeded = () => {
      if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE);
      if (!r.result.objectStoreNames.contains('img')) r.result.createObjectStore('img');
    };
    r.onsuccess = () => { const db = r.result; db.onclose = () => { dbConn = null; }; db.onversionchange = () => { db.close(); dbConn = null; }; res(db); };
    r.onerror = () => { dbConn = null; rej(r.error); };
  });
}
// o iPhone pode cortar a ligação com a app em segundo plano: nesse caso abre outra
async function dbTx(store, mode) {
  try { return (await idb()).transaction(store, mode); }
  catch (e) { dbConn = null; return (await idb()).transaction(store, mode); }
}
async function dbGet(key, store = STORE) {
  const tx = await dbTx(store, 'readonly');
  return new Promise((res, rej) => {
    const t = tx.objectStore(store).get(key);
    t.onsuccess = () => res(t.result); t.onerror = () => rej(t.error);
  });
}
async function dbKeys(store) {
  const tx = await dbTx(store, 'readonly');
  return new Promise((res, rej) => {
    const t = tx.objectStore(store).getAllKeys();
    t.onsuccess = () => res(t.result); t.onerror = () => rej(t.error);
  });
}
/* imagens guardadas à parte (não pesam no documento principal nem na sincronização) */
// só as usadas há pouco ficam em memória (até ~40 MB): com milhares de imagens, guardá-las todas fechava a app no iPhone
const imgCache = {
  m: new Map(), size: 0, max: 40e6,
  has(id) { return this.m.has(id); },
  get(id) { const v = this.m.get(id); if (v !== undefined) { this.m.delete(id); this.m.set(id, v); } return v; },
  set(id, v) {
    if (this.m.has(id)) { this.size -= this.m.get(id).length; this.m.delete(id); }
    this.m.set(id, v); this.size += v.length;
    for (const [k, o] of this.m) { if (this.size <= this.max || k === id) break; this.m.delete(k); this.size -= o.length; }
    return this;
  }
};
/* telemóvel: por defeito o quadro aparece em lista; o quadro livre continua a um toque (escolha de cada aparelho) */
const phoneMQ = matchMedia('(max-width:640px), (pointer:coarse) and (max-height:500px)');
const isPhone = () => phoneMQ.matches;
const listMode = () => isPhone() && localStorage.getItem('wanderboard.mode') !== 'canvas';
let picking = false;       // a escolher vários cartões com o dedo
async function putImage(dataUrl) {
  const id = 'i' + uid(); imgCache.set(id, dataUrl); await dbSet(id, dataUrl, 'img'); return id;
}
async function getImage(id) {
  if (!imgCache.has(id)) { const v = await dbGet(id, 'img'); if (v) imgCache.set(id, v); }
  if (!imgCache.has(id) && window.CadernoSync?.fetchImage) {      // ainda não chegou: pedir já ao Drive
    const v = await window.CadernoSync.fetchImage(id); if (v) return v;
  }
  return imgCache.get(id);
}
async function dbSet(key, val, store = STORE, again = true) {
  const tx = await dbTx(store, 'readwrite');
  try {
    await new Promise((res, rej) => {
      tx.objectStore(store).put(val, key);
      // "abort" sem "error" é o que acontece quando falta espaço ou o iPhone corta a ligação: sem isto a gravação ficava à espera para sempre
      tx.oncomplete = () => res(); tx.onerror = tx.onabort = () => rej(tx.error || new DOMException('Gravação interrompida', 'UnknownError'));
    });
  } catch (e) {
    if (!again || e?.name === 'QuotaExceededError') throw e;
    dbConn = null; return dbSet(key, val, store, false);
  }
}

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const COLORS = ['#ffffff', '#fdf3d0', '#fde2dc', '#e2f1dc', '#dceff4', '#e9e3f6', '#eceeef'];
const BOARD_COLORS = ['#6c8ebf', '#e0896e', '#7fb08a', '#c99ad6', '#e5b85c', '#7a8794', '#d97c9a'];
/* ícones de linha (desenhados para o Wanderboard) */
const IC = {
  bolt: '<path d="M13 3L5 14h6l-1 7 8-11h-6z"/>',
  note: '<path d="M5 4h14v16H5z"/><path d="M8 8h8M8 12h8M8 16h5"/>',
  todo: '<path d="M4 6l2 2 3-3M4 13l2 2 3-3"/><path d="M12 7h8M12 14h8M12 20h8"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  image: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M21 16l-5-5-8 8"/>',
  column: '<rect x="6" y="3" width="12" height="18" rx="1.5"/><path d="M9 8h6M9 12h6"/>',
  board: '<rect x="3" y="3" width="8" height="8" rx="1.5"/><rect x="13" y="3" width="8" height="8" rx="1.5"/><rect x="3" y="13" width="8" height="8" rx="1.5"/><rect x="13" y="13" width="8" height="8" rx="1.5"/>',
  table: '<rect x="3" y="4" width="18" height="16" rx="1.5"/><path d="M3 9h18M3 14.5h18M9 4v16M15 4v16"/>',
  arrow: '<path d="M5 19L19 5"/><path d="M10 5h9v9"/>',
  file: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/>',
  color: '<path d="M12 3a9 9 0 1 0 0 18c1.2 0 1.8-.8 1.8-1.7 0-1.1-.9-1.4-.9-2.4 0-.9.7-1.6 1.6-1.6H17a4 4 0 0 0 4-4c0-4.6-4-8.3-9-8.3z"/><circle cx="7.5" cy="11" r="1"/><circle cx="10" cy="7" r="1"/><circle cx="14.5" cy="7" r="1"/>',
  audio: '<path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  search: '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/>',
  undo: '<path d="M9 7L4 12l5 5"/><path d="M4 12h11a5 5 0 0 1 0 10h-2"/>',
  redo: '<path d="M15 7l5 5-5 5"/><path d="M20 12H9a5 5 0 0 0 0 10h2"/>',
  more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  chev: '<path d="M9 6l6 6-6 6"/>',
  bold: '<path d="M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z"/>',
  italic: '<path d="M14 5h-4M14 19h-4M13 5l-2 14"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r=".8"/><circle cx="4.5" cy="12" r=".8"/><circle cx="4.5" cy="18" r=".8"/>',
  olist: '<path d="M10 6h10M10 12h10M10 18h10M4 5l1.5-1v5M4 14h3l-3 4h3"/>',
  hr: '<path d="M4 12h16"/>',
  paste: '<rect x="6" y="4" width="12" height="17" rx="2"/><path d="M9 4h6v3H9z"/>',
  map: '<path d="M12 21s-6-5.5-6-11a6 6 0 0 1 12 0c0 5.5-6 11-6 11z"/><circle cx="12" cy="10" r="2.2"/>',
  cal: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  trip: '<path d="M2 16l20-6-3-3-6 2-6-5-2 1 4 6-5 2-2-2-2 1z"/>',
  logo: '<path d="M3 18c3-6 6-9 9-9s5 3 9-3"/><circle cx="12" cy="9" r="2.2"/><path d="M5 21h14"/>'
};
const icon = (n, cls = 'i') => `<svg class="${cls}" viewBox="0 0 24 24">${IC[n] || ''}</svg>`;

let state = null;          // { version, updatedAt, boards:{}, items:{}, arrows:{} }
let current = null;        // id do quadro aberto
let view = { x: 120, y: 40, z: 1 };
let sel = new Set();       // cartões selecionados
let selArrow = null;       // seta selecionada
let tool = null;           // 'arrow'
let arrowFrom = null;

function emptyState() {
  const id = uid();
  return {
    version: 1, updatedAt: Date.now(),
    boards: { home: { id: 'home', title: 'Início', kind: 'home', parentId: null, color: '#3b3f45', created: 0 } },
    items: {}, arrows: {}
  };
}

let saveTimer = null;
const EMBED = window.parent !== window && /[?&]embed=1/.test(location.search);
function touch() {
  if (EMBED) return;                         // modo de importação embutido: nunca grava o estado
  state.updatedAt = Date.now();
  setStatus('A guardar…');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 400);
}
async function saveNow() {
  clearTimeout(saveTimer); saveTimer = null;
  stamp();
  const keys = [...unsaved];
  try { await dbSet('state', state); keys.forEach(k => unsaved.delete(k)); if (!unsaved.size) localStorage.removeItem(PENDING); }
  catch (e) { console.error(e); setStatus('Erro ao guardar neste aparelho'); return; }
  setStatus('Guardado');
  document.dispatchEvent(new CustomEvent('state-saved'));
}
/* ao fechar ou trocar de app, guardar já o que ainda estava à espera. O IndexedDB pode não ter tempo de acabar,
   por isso as últimas alterações ficam também no localStorage (imediato) e são repostas no arranque seguinte. */
const PENDING = 'wanderboard.pending', unsaved = new Set();
function saveOnExit() {
  if (!saveTimer) return;
  stamp();
  const list = [...unsaved].map(k => { const [c, id] = splitKey(k); return [c, id, state[c][id] || null, state.deleted[id] || 0]; });
  try { localStorage.setItem(PENDING, JSON.stringify(list)); } catch (e) { console.warn('pending', e); }
  saveNow();
}
function takePending() {
  let list = []; try { list = JSON.parse(localStorage.getItem(PENDING)) || []; } catch {}
  state.deleted ||= {};
  for (const [c, id, e, t] of list) {
    if (!COLLS.includes(c)) continue;
    const old = state[c][id];
    if (e) { if (!old || (e.u || 0) > (old.u || 0)) state[c][id] = e; }
    else if (t && (!old || t >= (old.u || 0))) { delete state[c][id]; state.deleted[id] = Math.max(t, state.deleted[id] || 0); }
  }
}
window.addEventListener('pagehide', saveOnExit);
document.addEventListener('visibilitychange', () => { if (document.hidden) saveOnExit(); });
/* marca cada entidade alterada com u (hora) e regista apagados — usado na fusão entre aparelhos */
let snap = null, snapU = new Map();
const COLLS = ['boards', 'items', 'arrows'];
function snapshot() {
  const m = new Map();
  for (const c of COLLS) for (const e of Object.values(state[c])) { const { u, ...rest } = e; m.set(c + ':' + e.id, JSON.stringify(rest)); }
  return m;
}
const splitKey = k => { const i = k.indexOf(':'); return [k.slice(0, i), k.slice(i + 1)]; };
function readU() { snapU = new Map(); for (const c of COLLS) for (const e of Object.values(state[c])) snapU.set(c + ':' + e.id, e.u || 0); }
function stamp() {
  const now = Date.now(), cur = snapshot(), diff = [];
  state.deleted ||= {};
  if (snap) {
    // a hora nova é sempre maior do que a anterior, mesmo que o relógio deste aparelho esteja atrasado
    for (const [k, v] of cur) if (snap.get(k) !== v) {
      const [c, id] = splitKey(k); diff.push([k, snap.get(k), v]);
      state[c][id].u = Math.max(now, (snapU.get(k) || 0) + 1, (state.deleted[id] || 0) + 1);
    }
    for (const [k, v] of snap) if (!cur.has(k)) { diff.push([k, v, undefined]); state.deleted[splitKey(k)[1]] = Math.max(now, (snapU.get(k) || 0) + 1); }
    diff.forEach(d => unsaved.add(d[0]));
    if (!restoring && !EMBED) { const gone = diff.filter(d => d[2] === undefined); if (gone.length) document.dispatchEvent(new CustomEvent('entities-removed', { detail: gone.map(d => [d[0], d[1]]) })); }
    if (diff.length && !restoring) { undoStack.push(diff); if (undoStack.length > 100) undoStack.shift(); redoStack.length = 0; }
  } else for (const c of COLLS) for (const e of Object.values(state[c])) e.u ||= now;
  snap = cur; readU();
}
function resetSnapshot() { snap = snapshot(); readU(); }
/* recebe o resultado da sincronização sem trocar os objetos que já estão no ecrã:
   assim, o que se está a escrever nesse momento continua a ir para os dados certos */
function adopt(next) {
  for (const c of COLLS) for (const [id, n] of Object.entries(next[c])) {
    const old = state[c][id]; if (!old || old === n) continue;
    if (old.tasks && n.tasks) { const byId = new Map(old.tasks.map(t => [t.id, t])); n.tasks = n.tasks.map(t => { const o = byId.get(t.id); return o ? Object.assign(o, t) : t; }); }
    for (const k of Object.keys(old)) if (!(k in n)) delete old[k];
    next[c][id] = Object.assign(old, n);
  }
  state = next; resetSnapshot();
}
const $ = s => document.querySelector(s);
// progresso das imagens: só um pormenor do estado, porque as notas já estão sincronizadas
function imageProgress(done, total) {
  const s = $('#status'); if (!s || !/^Sincronizado/.test(s.textContent)) return;
  s.textContent = s.textContent.replace(/ · imagens.*/, '') + (total ? ` · imagens ${done}/${total}` : ''); s.title = s.textContent;
}
// uma imagem acabou de chegar: pô-la no sítio sem redesenhar o quadro
function showImage(id, src) {
  document.querySelectorAll('[data-img="' + CSS.escape(id) + '"]').forEach(img => { if (!img.getAttribute('src')) { img.onload = drawArrows; img.src = src; } });
  document.querySelectorAll('[data-cover="' + CSS.escape(id) + '"]').forEach(ico => { if (!ico.style.backgroundImage) { ico.style.backgroundImage = `url("${src}")`; ico.textContent = ''; } });
}
function setStatus(t) {
  const s = $('#status'); if (!s) return;
  // não esconder o aviso de que é preciso voltar a ligar ao Drive só porque se gravou uma alteração neste aparelho
  if (s.classList.contains('need') && /^(Guardado|A guardar)/.test(t)) return;
  const need = /Toca para sincronizar/.test(t);
  s.textContent = need ? 'Sincronizar' : t;
  s.className = need ? 'need' : /Erro/.test(t) ? 'err' : /A sincronizar|A guardar/.test(t) ? 'busy' : /Offline|Rede fraca/.test(t) ? 'off' : 'ok';
  s.dataset.short = need ? 'Sincronizar' : /^Sincronizado/.test(t) ? 'Sincronizado' : /A sincronizar/.test(t) ? 'A sincronizar' : /A guardar/.test(t) ? 'A guardar' : /Offline/.test(t) ? 'Offline' : /Rede fraca/.test(t) ? 'Rede fraca' : /Erro|Sem acesso/.test(t) ? 'Erro' : 'Guardado';
  s.title = need ? 'A ligação ao Google Drive expirou: toca para voltar a sincronizar' : t;
}

/* ---------- modelo ---------- */
// os lugares das viagens (type 'place') vivem no quadro da viagem, mas só aparecem na área Viagens
function itemsOf(boardId) { return Object.values(state.items).filter(i => i.boardId === boardId && i.type !== 'place'); }
function childBoards(boardId) { return Object.values(state.boards).filter(b => b.parentId === boardId); }
function topBoards() { return Object.values(state.boards).filter(b => !b.parentId); }
/* o quadro inicial ("Início"): tudo vive dentro dele, como no resto da app */
const LEGACY_HOME = 'mn1P7dTE1Dn2KKlq';
function homeId() {
  const homes = Object.values(state.boards).filter(b => b.kind === 'home');
  if (homes.length) return homes.sort((a, b) => itemsOf(b.id).length - itemsOf(a.id).length)[0].id;
  const lg = state.boards[LEGACY_HOME] && !state.boards[LEGACY_HOME].parentId ? state.boards[LEGACY_HOME] : null;
  if (lg) { lg.kind = 'home'; lg.title = 'Início'; return lg.id; }
  state.boards.home = { id: 'home', title: 'Início', kind: 'home', parentId: null, color: '#3b3f45', created: 0 };
  return 'home';
}
// põe dentro do Início os quadros soltos (sem quadro-pai), cada um com o seu cartão
function ensureHome() {
  let changed = false;
  const lg = state.boards[LEGACY_HOME];
  if (lg && !lg.parentId && lg.kind !== 'home') { lg.kind = 'home'; lg.title = 'Início'; changed = true; }   // conteúdo vindo do Milanote passa a ser o Início
  const hid = homeId();
  for (const it of Object.values(state.items)) if (it.type === 'board' && state.boards[it.ref]?.kind === 'home') { delete state.items[it.id]; changed = true; }
  const homes = Object.values(state.boards).filter(b => b.kind === 'home' && b.id !== hid);
  for (const h of homes) {                       // dois "Início" (ex.: aparelho novo antes de sincronizar)
    for (const it of itemsOf(h.id)) { it.boardId = hid; it.y += 2000; }
    for (const it of Object.values(state.items)) if (it.boardId === h.id) it.boardId = hid;
    for (const b of childBoards(h.id)) b.parentId = hid;
    delete state.boards[h.id]; changed = true;
  }
  const its = itemsOf(hid);
  const loose = topBoards().filter(b => b.id !== hid).sort((a, b) => (a.created || 0) - (b.created || 0));
  let maxY = its.length ? Math.max(...its.map(i => i.y + 120)) : 0, k = 0;
  for (const b of loose) {
    if (b.title === 'A minha primeira viagem' && !itemsOf(b.id).length && !childBoards(b.id).length) { delete state.boards[b.id]; changed = true; continue; }
    b.parentId = hid; changed = true;
    if (!its.some(i => i.type === 'board' && i.ref === b.id)) {
      const id = 'hc' + b.id;
      state.items[id] = { id, boardId: hid, type: 'board', ref: b.id, x: (k % 8) * 130, y: maxY + 60 + Math.floor(k / 8) * 150, w: 90, color: COLORS[0] };
      k++;
    }
  }
  return changed;
}

function addItem(type, x, y, extra = {}) {
  const it = { id: uid(), boardId: current, type, x: Math.round(x), y: Math.round(y), w: 240, color: COLORS[0], ...extra };
  if (type === 'note') it.html = '';
  if (type === 'todo') { it.title = ''; it.tasks = [{ id: uid(), text: '', done: false }]; }
  if (type === 'link') { it.url = extra.url || ''; it.title = extra.title || ''; it.note = ''; }
  if (type === 'image') { it.w = 280; it.caption = ''; }
  if (type === 'column') { it.title = ''; it.children = []; it.w = 300; it.color = 'transparent'; }
  if (type === 'table') { it.rows = extra.rows || [['', '', ''], ['', '', ''], ['', '', '']]; it.w = extra.w || 420; }
  if (type === 'map') { it.place = extra.place || ''; it.note = ''; it.w = 300; }
  if (type === 'color') { it.hex = extra.hex || '#c9a27e'; it.name = extra.name || ''; it.w = 150; it.color = '#ffffff'; }
  if (type === 'audio') { it.w = 280; it.name = extra.name || 'Nota de voz'; }
  if (type === 'board') {
    it.w = 90;
    const b = { id: uid(), title: extra.title || 'Novo quadro', parentId: current, color: BOARD_COLORS[Object.keys(state.boards).length % BOARD_COLORS.length], created: Date.now() };
    state.boards[b.id] = b; it.ref = b.id;
  }
  state.items[it.id] = it;
  touch();
  return it;
}

function deleteItem(id) {
  const it = state.items[id]; if (!it) return;
  if (it.type === 'column') it.children.forEach(c => { const ch = state.items[c]; if (ch) { ch.columnId = null; ch.x = it.x + 290; ch.y = it.y; } });
  if (it.columnId && state.items[it.columnId]) {
    const col = state.items[it.columnId]; col.children = col.children.filter(c => c !== id);
  }
  if (it.type === 'board' && it.ref && !it.alias) {
    if (!confirm('Apagar este sub-quadro e tudo o que está dentro?')) return;
    deleteBoardDeep(it.ref);
  }
  delete state.items[id];
  for (const a of Object.values(state.arrows)) if (a.from === id || a.to === id) delete state.arrows[a.id];
  touch();
}
function deleteBoardDeep(bid) {
  childBoards(bid).forEach(b => deleteBoardDeep(b.id));
  Object.values(state.items).filter(i => i.boardId === bid).forEach(i => delete state.items[i.id]);
  for (const a of Object.values(state.arrows)) if (a.boardId === bid) delete state.arrows[a.id];
  delete state.boards[bid];
}

/* ---------- vista / navegação ---------- */
const scrollPos = new Map();       // na lista, voltar atrás regressa ao mesmo sítio
function openBoard(id) {
  if (listMode() && current) scrollPos.set(current, $('#viewport').scrollTop);
  window.WanderMobile?.stopPicking();
  current = id; sel.clear(); selArrow = null; setTool(null);
  // a vista (zoom/posição) é de cada aparelho: o telemóvel não herda a do computador
  let saved = null; try { saved = JSON.parse(localStorage.getItem('wanderboard.view.' + id)); } catch {}
  const small = isPhone();
  view = saved ? { ...saved } : { x: 120, y: 40, z: 1 };
  if (!saved) {                                 // primeira vez: mostrar o canto do conteúdo
    const its = itemsOf(id).filter(i => !i.columnId);
    const z = small ? 0.6 : 1;
    if (its.length) { const mx = Math.min(...its.map(i => i.x)), my = Math.min(...its.map(i => i.y)); view = { x: (small ? 12 : 40) - mx * z, y: 60 - my * z, z }; }
    else view.z = z;
  }
  if (!listMode()) ensureVisible();
  $('#home').hidden = true; $('#board-title').hidden = false;
  location.hash = state.boards[id]?.kind === 'home' ? '' : id;
  pushRecent(id);
  render();
  if (listMode()) $('#viewport').scrollTop = scrollPos.get(id) || 0;
}
/* se a posição guardada mostra uma zona vazia, enquadrar os cartões */
function ensureVisible() {
  const its = itemsOf(current).filter(i => !i.columnId); if (!its.length) return;
  const vp = $('#viewport'), W = vp.clientWidth, H = vp.clientHeight, top = 60;
  const seen = its.some(i => { const x = i.x * view.z + view.x, y = i.y * view.z + view.y; return x < W - 30 && x + i.w * view.z > 30 && y < H - 30 && y + guessHeight(i) * view.z > top; });
  if (seen) return;
  const x0 = Math.min(...its.map(i => i.x)), x1 = Math.max(...its.map(i => i.x + i.w)), y0 = Math.min(...its.map(i => i.y));
  const z = Math.min(1, Math.max(0.35, (W - 24) / (x1 - x0)));
  // começar no cartão mais acima, para nunca abrir num canto vazio
  const first = its.reduce((a, b) => b.y < a.y || (b.y === a.y && b.x < a.x) ? b : a);
  const x = (first.x + first.w - x0) * z + 12 <= W ? x0 : first.x;
  view = { x: 12 - x * z, y: top - y0 * z, z };
}
function showHome() { openBoard(homeId()); }
function applyView() {
  $('#world').style.transform = listMode() ? 'none' : `translate(${view.x}px,${view.y}px) scale(${view.z})`;
  $('#btn-zoom-reset').textContent = Math.round(view.z * 100) + '%';
  $('#viewport').style.backgroundPosition = `${view.x}px ${view.y}px`;
  $('#viewport').style.backgroundSize = `${22 * view.z}px ${22 * view.z}px`;
  if (current && !listMode()) { clearTimeout(applyView.t); const id = current, v = { ...view }; applyView.t = setTimeout(() => localStorage.setItem('wanderboard.view.' + id, JSON.stringify(v)), 300); }
}
function toWorld(cx, cy) {
  const r = $('#viewport').getBoundingClientRect();
  return { x: (cx - r.left - view.x) / view.z, y: (cy - r.top - view.y) / view.z };
}
function zoomAt(f, cx, cy) {
  const r = $('#viewport').getBoundingClientRect();
  cx = cx ?? r.left + r.width / 2; cy = cy ?? r.top + r.height / 2;
  const p = toWorld(cx, cy);
  view.z = Math.min(2.5, Math.max(0.2, view.z * f));
  view.x = cx - r.left - p.x * view.z; view.y = cy - r.top - p.y * view.z;
  applyView(); drawArrows();
}

/* ---------- render ---------- */
function render() {
  if (ensureHome()) touch();
  if (!current || !state.boards[current]) { current = homeId(); }
  renderCrumbs(); applyView(); renderTrips(); window.WanderTrips?.refresh();
  const list = listMode(), vp = $('#viewport'), top = vp.scrollTop;
  document.body.classList.toggle('list', list);
  const host = $('#items'); host.innerHTML = '';
  if (list) {
    const its = readingOrder(itemsOf(current).filter(i => !i.columnId));
    its.forEach(it => host.appendChild(renderItem(it)));
    if (!its.length) host.innerHTML = '<p class="lempty">Este quadro está vazio. Usa os botões em baixo para acrescentar.</p>';
    drawArrows(); vp.scrollTop = top; return;
  }
  vp.scrollTop = 0;
  const its = itemsOf(current);
  its.filter(i => !i.columnId).sort((a, b) => (a.type === 'column' ? -1 : 0) - (b.type === 'column' ? -1 : 0))
     .forEach(it => host.appendChild(renderItem(it)));
  drawArrows();
}

/* ordem de leitura do quadro livre: faixas de cima para baixo e, em cada faixa, da esquerda para a direita */
function readingOrder(its) {
  const out = []; let band = [], y0 = null;
  for (const it of [...its].sort((a, b) => a.y - b.y || a.x - b.x)) {
    if (y0 === null || it.y > y0 + 90) { out.push(...band.sort((a, b) => a.x - b.x)); band = []; y0 = it.y; }
    band.push(it);
  }
  return out.concat(band.sort((a, b) => a.x - b.x));
}
/* altura aproximada de um cartão que não está desenhado no quadro livre */
function guessHeight(it) {
  const lines = t => Math.ceil(plain(t).length * 7 / Math.max(120, it.w - 28)) + (String(t || '').match(/<(p|br|li|h\d)/g) || []).length;
  if (it.type === 'column') return 80 + it.children.reduce((n, c) => n + (state.items[c] ? guessHeight(state.items[c]) + 10 : 0), 0);
  if (it.type === 'table') return it.rows.length * 40 + 20;
  if (it.type === 'todo') return 70 + it.tasks.length * 28;
  if (it.type === 'image') return it.w * 1.3;
  if (it.type === 'map') return 330;
  if (it.type === 'link' && (it.img || it.thumb)) return 290;
  if (it.type === 'note') return 40 + lines(it.html) * 21;
  return 150;
}
function renderTitle() {
  renderTripChip();
  const h = $('#board-title h1'); if (!h) return;
  if (!current) { h.textContent = ''; return; }
  if (document.activeElement !== h) h.textContent = state.boards[current].title || 'Sem título';
}
function renderCrumbs() {
  renderTitle();
  const c = $('#crumbs'); c.innerHTML = '';
  if (!current) { c.textContent = 'Wanderboard'; return; }
  const chain = []; let b = state.boards[current];
  while (b) { chain.unshift(b); b = b.parentId && state.boards[b.parentId]; }
  document.body.classList.toggle('at-home', chain.length === 1);
  const up = chain[chain.length - 2];
  if (up) { const a = document.createElement('a'); a.className = 'back'; a.textContent = '‹ ' + (up.title || 'Voltar'); a.onclick = () => openBoard(up.id); c.appendChild(a); }
  chain.forEach((bd, i) => {
    if (i) { const s = document.createElement('span'); s.className = 'sep'; s.textContent = '›'; c.appendChild(s); }
    const a = document.createElement('a'); a.textContent = bd.title || 'Sem título';
    a.onclick = () => openBoard(bd.id); c.appendChild(a);
  });
}

/* página inicial: viagens a decorrer ou próximas, com acesso direto ao guia (também offline) */
function renderTrips() {
  const box = $('#trips'); if (!box) return;
  box.innerHTML = ''; box.hidden = true;
  if (!current || state.boards[current]?.kind !== 'home') return;
  const W = window.WanderGuide; if (!W) return;
  const today = new Date(); today.setHours(12, 0, 0, 0);
  const trips = Object.values(state.boards).map(b => ({ b, r: W.tripRange(b.id) }))
    .filter(x => x.r && x.r.end >= today).sort((x, y) => x.r.start - y.r.start).slice(0, 6);
  if (!trips.length) return;
  box.hidden = false;
  box.innerHTML = '<div class="trip-row"></div>';
  const row = box.querySelector('.trip-row');
  trips.forEach(({ b, r }) => {
    const days = Math.round((r.start - today) / 864e5), dayN = Math.round((today - r.start) / 864e5) + 1;
    const now = days <= 0;
    const c = document.createElement('div'); c.className = 'trip-card' + (now ? ' now' : '');
    c.append(boardIcon(b));
    const tx = document.createElement('div'); tx.className = 'tx';
    tx.innerHTML = '<b></b><small></small>';
    tx.querySelector('b').textContent = b.title;
    tx.querySelector('small').textContent = now ? `Em viagem · hoje é o dia ${dayN}` : days === 1 ? 'É amanhã!' : `Faltam ${days} dias`;
    const g = document.createElement('button'); g.className = 'primary'; g.textContent = now ? 'Guia de hoje' : 'Guia';
    g.onclick = e => { e.stopPropagation(); if (window.WanderTrips?.isPlanned(b.id)) return window.WanderTrips.open(b.id); openBoard(b.id); W.open(); };
    c.append(tx, g); c.onclick = () => openBoard(b.id);
    row.appendChild(c);
  });
}
function renderHome() {
  renderTrips();
  const list = $('#board-list'); list.innerHTML = '';
  topBoards().sort((a, b) => (b.kind === 'inbox') - (a.kind === 'inbox') || b.created - a.created).forEach(b => {
    const d = document.createElement('div'); d.className = 'board-card';
    const tx = document.createElement('div'); tx.innerHTML = '<b></b><small></small>';
    tx.querySelector('b').textContent = b.title; tx.querySelector('small').textContent = [tripText(b, true), boardCount(b.id)].filter(Boolean).join(' · ');
    d.append(boardIcon(b), tx);
    d.onclick = () => openBoard(b.id);
    list.appendChild(d);
  });
}

function editable(tag, value, ph, onInput, cls = '') {
  const el = document.createElement(tag);
  el.contentEditable = 'false'; el.dataset.ed = '1'; el.dataset.ph = ph; if (cls) el.className = cls;
  el.innerHTML = safeHTML(value);
  el.addEventListener('input', () => { onInput(el); touch(); });
  el.addEventListener('pointerdown', e => { if (el.isContentEditable) e.stopPropagation(); });   // a editar: selecionar texto
  el.addEventListener('blur', () => { el.contentEditable = 'false'; });
  el.addEventListener('paste', e => {          // colar só texto
    e.preventDefault();
    document.execCommand('insertText', false, e.clipboardData.getData('text/plain'));
  });
  return el;
}
/* entrar em edição de um campo, com o cursor no ponto clicado (ou no fim) */
function enterEdit(field, x, y) {
  if (!field) return;
  field.contentEditable = 'true'; field.focus();
  const s = getSelection(); let r = null;
  if (x != null && document.caretRangeFromPoint) { r = document.caretRangeFromPoint(x, y); if (r && !field.contains(r.startContainer)) r = null; }
  if (!r) { r = document.createRange(); r.selectNodeContents(field); r.collapse(false); }
  s.removeAllRanges(); s.addRange(r);
}
function cleanHTML(h) {               // limpa HTML colado: só formatação simples
  const d = new DOMParser().parseFromString(h, 'text/html'), ok = /^(B|STRONG|I|EM|U|A|P|BR|UL|OL|LI|H1|H2|H3|HR|BLOCKQUOTE|MARK)$/;
  (function walk(n) {
    for (const c of [...n.childNodes]) {
      if (c.nodeType === 1) {
        walk(c);
        if (!ok.test(c.tagName)) { c.replaceWith(...c.childNodes); continue; }
        for (const a of [...c.attributes]) if (!(c.tagName === 'A' && a.name === 'href')) c.removeAttribute(a.name);
        if (c.tagName === 'A') { c.target = '_blank'; c.rel = 'noopener'; }
      } else if (c.nodeType !== 3) c.remove();
    }
  })(d.body);
  return d.body.innerHTML;
}
/* ---------- segurança: tudo o que vem de fora (Drive, cópias, partilhas, Milanote) passa por aqui ---------- */
function safeUrl(u, allowData) {
  const t = String(u || '').trim(); if (!t) return '';
  if (/^(https?:|mailto:|tel:)/i.test(t)) return t;
  if (allowData && /^(data:image\/(png|jpe?g|gif|webp|avif);|blob:)/i.test(t)) return t;
  if (/^[a-z][a-z0-9+.-]*:/i.test(t)) return '';          // javascript:, data:, vbscript:, etc.
  return 'https://' + t.replace(/^\/+/, '');
}
const SAFE_TAGS = /^(B|STRONG|I|EM|U|S|STRIKE|DEL|A|P|BR|UL|OL|LI|H1|H2|H3|H4|HR|BLOCKQUOTE|MARK|SPAN|DIV|CODE|PRE|SUB|SUP|SMALL|FONT)$/;
const DROP_TAGS = /^(SCRIPT|STYLE|IFRAME|FRAME|OBJECT|EMBED|SVG|MATH|TEMPLATE|NOSCRIPT|LINK|META|BASE|FORM|INPUT|TEXTAREA|SELECT|BUTTON|IMG|VIDEO|AUDIO|SOURCE|PICTURE|CANVAS|TITLE|HEAD)$/;
const SAFE_CSS = /^(color|background-color|text-align|font-weight|font-style|text-decoration)$/;
function safeHTML(h) {
  if (h == null || h === '') return '';
  h = String(h); if (!/[<&]/.test(h)) return h;
  const tpl = document.createElement('template'); tpl.innerHTML = h;      // conteúdo de <template> é inerte
  const d = { body: tpl.content };
  (function walk(n) {
    for (const c of [...n.childNodes]) {
      if (c.nodeType === 1) {
        if (DROP_TAGS.test(c.tagName)) { c.remove(); continue; }
        walk(c);
        if (!SAFE_TAGS.test(c.tagName)) { c.replaceWith(...c.childNodes); continue; }
        for (const a of [...c.attributes]) {
          const n2 = a.name.toLowerCase();
          if (n2 === 'href' && c.tagName === 'A') { const v = safeUrl(a.value); v ? c.setAttribute('href', v) : c.removeAttribute('href'); }
          else if (n2 === 'style') {
            const ok = a.value.split(';').map(x => x.trim()).filter(x => { const [k, ...v] = x.split(':'); return k && SAFE_CSS.test(k.trim().toLowerCase()) && !/url\(|expression|[<>\\]/i.test(v.join(':')); });
            ok.length ? c.setAttribute('style', ok.join(';')) : c.removeAttribute('style');
          } else if (!(n2 === 'class' && /^[\w\s-]*$/.test(a.value)) && !(c.tagName === 'FONT' && n2 === 'color' && /^#?\w+$/.test(a.value))) c.removeAttribute(a.name);
        }
        if (c.tagName === 'A') { c.target = '_blank'; c.rel = 'noopener noreferrer'; }
      } else if (c.nodeType !== 3) c.remove();
    }
  })(d.body);
  const out = document.createElement('div'); out.append(d.body); return out.innerHTML;
}
const esc = s => (s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/* as imagens só são lidas quando estão perto do ecrã */
const imgRatio = new Map();
const imgWatch = new IntersectionObserver(es => es.forEach(e => {
  if (!e.isIntersecting) return;
  const img = e.target, id = img.dataset.img; imgWatch.unobserve(img);
  getImage(id).then(src => {
    img.classList.remove('wait');
    if (!src) { img.alt = 'Imagem ainda a sincronizar…'; return; }
    img.onload = () => { imgRatio.set(id, img.naturalWidth / img.naturalHeight); drawArrows(); };
    img.src = src;
  });
}), { rootMargin: '600px' });
function lazyImage(img, id) {
  img.dataset.img = id; img.classList.add('wait');
  if (imgRatio.has(id)) img.style.aspectRatio = imgRatio.get(id);
  imgWatch.observe(img);
}
// cartões brancos seguem o aspeto da app (claro ou escuro); os de cor ficam sempre claros, com texto escuro
function paintColor(el, c) {
  const plainCard = !c || /^#fff(fff)?$/i.test(c);
  el.style.background = plainCard ? '' : c; el.classList.toggle('tinted', !plainCard && c !== 'transparent');
}
function renderItem(it) {
  const el = document.createElement('div');
  el.className = `item ${it.type}` + (sel.has(it.id) ? ' sel' : '') + (it.type === 'board' && (!it.columnId || listMode()) ? ' tile' : '');
  el.dataset.id = it.id;
  el.style.left = it.x + 'px'; el.style.top = it.y + 'px'; el.style.width = it.w + 'px';
  if (it.type !== 'column' && it.type !== 'board') paintColor(el, it.color);

  // (sem pega: o cartão arrasta-se de qualquer ponto, como no Milanote)
  const body = document.createElement('div'); body.className = 'body'; el.appendChild(body);

  if (it.type === 'note') {
    const ed = editable('div', it.html, 'Escreve aqui…', e => it.html = e.innerHTML, 'rt');
    ed.addEventListener('paste', e => {          // colar mantendo formatação básica
      const h = e.clipboardData.getData('text/html'); if (!h) return;
      e.stopImmediatePropagation(); e.preventDefault();
      document.execCommand('insertHTML', false, cleanHTML(h));
    }, true);
    body.appendChild(ed);
  }
  if (it.type === 'todo') {
    const tt = editable('div', esc(it.title), 'Lista de tarefas', e => it.title = e.textContent, 'title');
    tt.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); enterEdit(body.querySelector('li [data-ed]')); } });
    body.appendChild(tt);
    const ul = document.createElement('ul');
    it.tasks.forEach((t, idx) => {
      const li = document.createElement('li'); if (t.done) li.className = 'done';
      const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = t.done;
      cb.onchange = () => { t.done = cb.checked; li.classList.toggle('done', t.done); touch(); };
      cb.addEventListener('pointerdown', e => e.stopPropagation());
      const tx = editable('div', esc(t.text), 'Tarefa', e => t.text = e.textContent);
      tx.style.flex = '1';
      tx.addEventListener('keydown', e => {
        if (e.key === 'Enter') { e.preventDefault(); it.tasks.splice(idx + 1, 0, { id: uid(), text: '', done: false }); touch(); rerender(it, idx + 1); }
        if (e.key === 'Backspace' && !tx.textContent && it.tasks.length > 1) { e.preventDefault(); it.tasks.splice(idx, 1); touch(); rerender(it, Math.max(0, idx - 1)); }
      });
      li.append(cb, tx); ul.appendChild(li);
    });
    body.appendChild(ul);
    const add = document.createElement('button'); add.className = 'add-task'; add.textContent = '+ tarefa';
    add.onclick = () => { it.tasks.push({ id: uid(), text: '', done: false }); touch(); rerender(it, it.tasks.length - 1); };
    body.appendChild(add);
  }
  if (it.type === 'link') {
    if (it.img || it.thumb) {                  // fotografia da página, trazida por preview.js
      const img = document.createElement('img'); img.className = 'lkimg'; img.alt = ''; img.referrerPolicy = 'no-referrer';
      if (it.img) lazyImage(img, it.img); else { img.src = safeUrl(it.thumb) || ''; img.onerror = () => img.remove(); }
      body.appendChild(img);
    }
    body.appendChild(editable('div', esc(it.title), 'Título', e => it.title = e.textContent, 'title'));
    const lk = document.createElement('div'); lk.className = 'lk'; lk.innerHTML = icon('link');
    const a = document.createElement('a'); a.href = safeUrl(it.url) || '#'; a.target = '_blank'; a.rel = 'noopener noreferrer';
    try { a.textContent = new URL(it.url).hostname.replace(/^www\./, ''); } catch { a.textContent = it.url; }
    a.addEventListener('pointerdown', e => e.stopPropagation());
    lk.appendChild(a); body.appendChild(lk);
    body.appendChild(editable('div', esc(it.note), 'Nota', e => it.note = e.textContent, 'lnote'));
  }
  if (it.type === 'map') {
    const head = document.createElement('div'); head.className = 'mhead'; head.innerHTML = icon('map');
    const place = editable('div', esc(it.place), 'Nome do local ou morada', e => it.place = e.textContent, 'title');
    head.appendChild(place); body.appendChild(head);
    const frame = document.createElement('div'); frame.className = 'mframe';
    const draw = () => {
      frame.innerHTML = '';
      if (!it.place?.trim()) { frame.innerHTML = '<div class="mempty">Escreve um local para ver o mapa</div>'; return; }
      if (!navigator.onLine) { frame.innerHTML = '<div class="mempty">Mapa disponível quando houver internet</div>'; return; }
      const f = document.createElement('iframe'); f.loading = 'lazy'; f.referrerPolicy = 'no-referrer-when-downgrade';
      f.src = 'https://maps.google.com/maps?q=' + encodeURIComponent(it.place) + '&z=13&output=embed'; frame.appendChild(f);
    };
    draw(); place.addEventListener('blur', draw);
    body.appendChild(frame);
    const go = document.createElement('a'); go.className = 'mgo'; go.target = '_blank'; go.rel = 'noopener';
    go.textContent = 'Abrir no Google Maps';
    go.addEventListener('pointerdown', e => { e.stopPropagation(); go.href = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(it.place || ''); });
    body.appendChild(go);
    body.appendChild(editable('div', esc(it.note), 'Nota (horário, reserva…)', e => it.note = e.textContent, 'lnote'));
  }
  if (it.type === 'image') {
    const img = document.createElement('img'); img.alt = it.caption || '';
    if (it.src) img.src = it.src;
    else if (it.img) lazyImage(img, it.img);
    body.appendChild(img);
    body.appendChild(editable('div', esc(it.caption), 'Legenda', e => it.caption = e.textContent, 'cap'));
  }
  if (it.type === 'color') {
    const hex = /^#[0-9a-f]{6}$/i.test(it.hex || '') ? it.hex : '#cccccc';
    const sw = document.createElement('div'); sw.className = 'swatch'; sw.style.background = hex;
    const pick = document.createElement('input'); pick.type = 'color'; pick.value = hex; pick.title = 'Mudar a cor';
    pick.addEventListener('pointerdown', e => e.stopPropagation());
    pick.oninput = () => { it.hex = pick.value; sw.style.background = pick.value; code.textContent = pick.value.toUpperCase(); touch(); };
    sw.appendChild(pick);
    const code = document.createElement('button'); code.className = 'hex'; code.textContent = hex.toUpperCase(); code.title = 'Copiar o código da cor';
    code.addEventListener('pointerdown', e => e.stopPropagation());
    code.onclick = () => { navigator.clipboard?.writeText(code.textContent); toast('Copiado: ' + code.textContent); };
    body.append(sw, editable('div', esc(it.name), 'Nome da cor', e => it.name = e.textContent, 'cname'), code);
  }
  if (it.type === 'audio') {
    const top = document.createElement('div'); top.className = 'ahead'; top.innerHTML = icon('audio');
    top.appendChild(editable('div', esc(it.name), 'Nome', e => it.name = e.textContent, 'title'));
    const au = document.createElement('audio'); au.controls = true; au.preload = 'none';
    au.addEventListener('pointerdown', e => e.stopPropagation());
    if (it.fileId) getImage(it.fileId).then(d => { if (d && /^data:audio\//.test(d)) au.src = d; });
    body.append(top, au);
  }
  if (it.type === 'image' && (it.img || it.src)) {
    const pb = document.createElement('button'); pb.className = 'palette-btn'; pb.innerHTML = icon('color') + 'Cores'; pb.title = 'Tirar a paleta de cores desta imagem';
    pb.addEventListener('pointerdown', e => e.stopPropagation());
    pb.onclick = () => paletteFrom(it);
    el.appendChild(pb);
  }
  if (it.type === 'column') {
    body.style.padding = '4px 12px 8px';
    body.appendChild(editable('div', esc(it.title), 'Título da coluna', e => it.title = e.textContent, 'title'));
    const cc = document.createElement('div'); cc.className = 'ccount'; cc.textContent = countText(it.children.map(c => state.items[c]).filter(Boolean)); body.appendChild(cc);
    const ci = document.createElement('div'); ci.className = 'colitems';
    it.children.forEach(cid => { const ch = state.items[cid]; if (ch) ci.appendChild(renderItem(ch)); });
    el.appendChild(ci);
  }
  if (it.type === 'table') {
    const tb = document.createElement('table');
    it.rows.forEach((row, r) => {
      const tr = document.createElement('tr');
      row.forEach((cell, c) => {
        const td = editable('td', cell, '', e => { it.rows[r][c] = e.innerHTML; });
        if (it.hdr?.[r]?.[c] || (r === 0 && !it.hdr)) td.className = 'hd';
        if (r === 0 && it.colW?.[c]) td.style.width = it.colW[c] + 'px';
        tr.appendChild(td);
      });
      tb.appendChild(tr);
    });
    const sums = tableSums(it);
    if (sums) {
      const tr = document.createElement('tr'); tr.className = 'tsum';
      sums.forEach((v, c) => { const td = document.createElement('td'); td.textContent = v == null ? (c === 0 ? 'Total' : '') : fmtNum(v); tr.appendChild(td); });
      tb.appendChild(tr);
    }
    body.appendChild(tb);
    const bar = document.createElement('div'); bar.className = 'tbar';
    const btn = (t, f) => { const b = document.createElement('button'); b.textContent = t; b.addEventListener('pointerdown', e => e.stopPropagation()); b.onclick = () => { f(); touch(); rerender(it); }; bar.appendChild(b); };
    btn('+ linha', () => { it.rows.push(it.rows[0].map(() => '')); it.hdr?.push(it.rows[0].map(() => false)); });
    btn('+ coluna', () => { it.rows.forEach(r => r.push('')); it.hdr?.forEach(r => r.push(false)); it.colW?.push(120); });
    btn('− linha', () => { if (it.rows.length > 1) { it.rows.pop(); it.hdr?.pop(); } });
    btn('− coluna', () => { if (it.rows[0].length > 1) { it.rows.forEach(r => r.pop()); it.hdr?.forEach(r => r.pop()); it.colW?.pop(); } });
    el.appendChild(bar);
  }
  if (it.type === 'file') {
    const fi = document.createElement('div'); fi.className = 'fic'; fi.textContent = (it.ext || 'fich').slice(0, 4);
    const tx = document.createElement('div');
    const a = document.createElement('a'); a.textContent = it.name; a.href = safeUrl(it.url) || '#'; a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.addEventListener('pointerdown', e => e.stopPropagation());
    if (it.fileId) a.onclick = async e => { e.preventDefault(); const d = await getImage(it.fileId); if (d) openFileData(d, it.name); else if (safeUrl(it.url)) window.open(safeUrl(it.url), '_blank', 'noopener'); };
    const sm = document.createElement('small'); sm.textContent = it.size ? (it.size / 1048576).toFixed(1) + ' MB' : '';
    tx.append(a, sm); body.append(fi, tx);
  }
  if (it.type === 'board') {
    el.removeChild(body);
    const b = state.boards[it.ref] || { title: '?', color: '#999' };
    const ico = boardIcon(b);
    const txt = document.createElement('div'); txt.style.minWidth = 0;
    const title = editable('div', esc(b.title), 'Nome do quadro', e => { b.title = e.textContent; }, 'title');
    delete title.dataset.ed;                      // nos quadros, clicar abre; o nome muda-se no título, dentro do quadro
    const cnt = document.createElement('div'); cnt.className = 'count';
    cnt.textContent = boardCount(it.ref);
    txt.append(title, cnt);
    const open = document.createElement('button'); open.className = 'open'; open.innerHTML = icon('chev'); open.title = 'Abrir';
    open.addEventListener('pointerdown', e => e.stopPropagation());
    open.onclick = e => { e.stopPropagation(); openFromCard(it.ref, e); };
    el.append(ico, txt, open);
    el.addEventListener('click', e => { if (!justDragged && !e.shiftKey && !e.metaKey && !e.ctrlKey && !title.isContentEditable && !e.target.closest('.del,.resize')) openFromCard(it.ref, e); });
    el.style.cursor = 'pointer';
  }

  if (!it.columnId) {
    const rz = document.createElement('div'); rz.className = 'resize'; el.appendChild(rz);
  }
  const del = document.createElement('button'); del.className = 'del'; del.innerHTML = icon('x'); del.title = 'Apagar';
  del.addEventListener('pointerdown', e => e.stopPropagation());
  del.onclick = () => { deleteItem(it.id); sel.delete(it.id); render(); };
  el.appendChild(del);
  if (it.type !== 'column' && it.type !== 'board') {
    const sw = document.createElement('div'); sw.className = 'swatches';
    COLORS.forEach(c => {
      const i = document.createElement('i'); i.style.background = c;
      i.addEventListener('pointerdown', e => e.stopPropagation());
      i.onclick = () => { it.color = c; paintColor(el, c); touch(); };
      sw.appendChild(i);
    });
    el.appendChild(sw);
  }
  return el;
}

function countText(list) {
  const nb = list.filter(i => i.type === 'board').length, nc = list.length - nb, parts = [];
  if (nb) parts.push(`${nb} ${nb === 1 ? 'quadro' : 'quadros'}`);
  if (nc || !nb) parts.push(`${nc} ${nc === 1 ? 'cartão' : 'cartões'}`);
  return parts.join(', ');
}
/* ---------- números em tabelas (orçamentos) ---------- */
function parseNum(html) {
  const t = String(html || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').trim();
  if (!t) return undefined;
  const m = t.match(/^(?:[€$£]|R\$|US\$)?\s?([-+]?\d[\d.,\s]*)\s?(?:[€$£]|eur|euros?|usd|ars|clp|\$)?$/i); if (!m) return null;
  let n = m[1].replace(/\s/g, '');
  const lc = n.lastIndexOf(','), ld = n.lastIndexOf('.');
  if (lc > -1 && ld > -1) n = lc > ld ? n.replace(/\./g, '').replace(',', '.') : n.replace(/,/g, '');
  else if (lc > -1) n = /,\d{3}$/.test(n) && n.split(',').length > 2 ? n.replace(/,/g, '') : n.replace(',', '.');
  else if (ld > -1 && /^\d{1,3}(\.\d{3})+$/.test(n)) n = n.replace(/\./g, '');
  const v = parseFloat(n); return isFinite(v) ? v : null;
}
function tableSums(it) {
  const rows = it.rows.slice(1); if (rows.length < 2) return null;
  let any = false;
  const sums = it.rows[0].map((_, c) => {
    let num = 0, bad = 0, s = 0;
    rows.forEach(r => { const v = parseNum(r[c]); if (v === undefined) return; if (v === null) bad++; else { num++; s += v; } });
    if (num >= 2 && num >= bad * 2) { any = true; return s; }
    return null;
  });
  return any ? sums : null;
}
const fmtNum = v => v.toLocaleString('pt-PT', { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 });

/* ---------- datas da viagem ---------- */
const MES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
function tripText(b, short) {
  let d0, d1 = null;
  if (b?.tripStart) { d0 = new Date(b.tripStart + 'T12:00'); d1 = b.tripEnd ? new Date(b.tripEnd + 'T12:00') : null; }
  else { const r = b && window.WanderGuide?.tripRange(b.id); if (!r) return ''; d0 = r.start; d1 = r.end; }
  const f = d => d.getDate() + ' ' + MES[d.getMonth()];
  const range = f(d0) + (d1 ? ' – ' + f(d1) : '') + ' ' + (d1 || d0).getFullYear();
  const today = new Date(); today.setHours(12, 0, 0, 0);
  const days = Math.round((d0 - today) / 864e5), end = d1 ? Math.round((d1 - today) / 864e5) : days;
  const rel = days > 1 ? `faltam ${days} dias` : days === 1 ? 'é amanhã!' : days === 0 ? 'é hoje!' : end >= 0 ? 'em viagem ✈︎' : '';
  return short ? rel : range + (rel ? ' · ' + rel : '');
}
/* um quadro é "de viagem" se veio do modelo, tem datas ou tem uma tabela de itinerário (DIA/DATA) */
function isTrip(bid) {
  const b = state.boards[bid]; if (!b) return false;
  if (b.kind === 'trip' || b.tripStart) return true;
  if (b.kind) return false;
  return !!window.WanderGuide?.findItinerary(bid, true);
}
function renderTripChip() {
  const chip = $('#trip-chip'); if (!chip) return;
  const b = current && state.boards[current];
  const trip = !!b && isTrip(current);
  chip.hidden = !trip; $('#guide-btn').hidden = !trip || !!window.WanderTrips?.isPlanned(current); $('#trip-btn').hidden = !trip;
  $('#map-btn').hidden = !(trip || itemsOf(current).some(i => i.type === 'map'));
  if (!trip) return;
  chip.innerHTML = icon('cal') + '<span></span>';
  const tt = innerWidth < 640 ? (tripText(b, true) || tripText(b).replace(/ \d{4}.*/, '')) : tripText(b);
  chip.querySelector('span').textContent = tt || 'Definir datas';
  chip.classList.toggle('empty', !tt);
}
/* com as datas definidas, o itinerário do modelo ganha uma linha por dia, já com a data */
function fillItineraryDates(b) {
  if (!b.tripStart || !b.tripEnd) return;
  const t = window.WanderGuide?.findItinerary(b.id, true); if (!t) return;
  const strip = h => String(h || '').replace(/<[^>]*>/g, '').trim();
  const body = t.rows.slice(1);
  if (!body.every(r => !strip(r[0]) || /^dia\s*\d+$/i.test(strip(r[0])))) return;   // já tem datas escritas: não mexer
  const n = Math.round((new Date(b.tripEnd + 'T12:00') - new Date(b.tripStart + 'T12:00')) / 864e5) + 1;
  if (n < 1 || n > 120) return;
  const width = t.rows[0].length, rows = [];
  for (let i = 0; i < n; i++) {
    const d = new Date(new Date(b.tripStart + 'T12:00').getTime() + i * 864e5);
    const old = body[i] || Array(width).fill('');
    rows.push([String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0') + '/' + d.getFullYear(), ...old.slice(1)]);
  }
  // linhas a mais que já tenham conteúdo ficam no fim
  body.slice(n).forEach(r => { if (r.slice(1).some(c => strip(c))) rows.push(['', ...r.slice(1)]); });
  t.rows = [t.rows[0], ...rows]; if (t.hdr) t.hdr = t.rows.map((r, i) => r.map(() => i === 0));
}
function openTripDates() {
  const b = state.boards[current]; if (!b) return;
  const dlg = $('#trip-dlg');
  dlg.querySelector('#trip-start').value = b.tripStart || '';
  dlg.querySelector('#trip-end').value = b.tripEnd || '';
  dlg.showModal();
}

/* ---------- modelo de viagem ---------- */
function tripTemplate(title, place) {
  const id = uid();
  state.boards[id] = { id, title, kind: 'trip', parentId: null, color: BOARD_COLORS[topBoards().length % BOARD_COLORS.length], created: Date.now() };
  const prev = current; current = id;
  const col = (x, t) => { const c = addItem('column', x, 0); c.title = t; return c; };
  const into = (colIt, type, extra, fill) => { const it = addItem(type, 0, 0, extra); fill && fill(it); it.columnId = colIt.id; colIt.children.push(it.id); return it; };
  const c1 = col(0, 'Antes de partir');
  into(c1, 'todo', {}, it => { it.title = 'Documentos'; it.tasks = ['Passaporte / cartão de cidadão válido', 'Visto ou autorização de entrada', 'Seguro de viagem', 'Cartões e moeda local', 'Cópias digitais dos documentos'].map(t => ({ id: uid(), text: t, done: false })); });
  into(c1, 'todo', {}, it => { it.title = 'Mala'; it.tasks = ['Roupa para os dias', 'Carregadores e adaptador de tomada', 'Medicamentos', 'Produtos de higiene', 'Calçado confortável'].map(t => ({ id: uid(), text: t, done: false })); });
  const c2 = col(320, 'Alojamento');
  into(c2, 'note', {}, it => it.html = '<h2>Hotel</h2><p><b>Morada:</b> </p><p><b>Check-in:</b> </p><p><b>Check-out:</b> </p><p><b>Reserva n.º:</b> </p>');
  const c3 = col(640, 'Transportes');
  into(c3, 'note', {}, it => it.html = '<h2>Voo de ida</h2><p><b>Companhia / n.º:</b> </p><p><b>Partida:</b> </p><p><b>Chegada:</b> </p>');
  into(c3, 'note', {}, it => it.html = '<h2>Voo de regresso</h2><p><b>Companhia / n.º:</b> </p><p><b>Partida:</b> </p><p><b>Chegada:</b> </p>');
  const c4 = col(960, 'Locais a visitar');
  into(c4, 'map', { place: place || title });
  addItem('table', 1290, 0, { w: 560, rows: [['DIA', 'LOCAL', 'PLANO', 'DORMIR'], ['Dia 1', '', '', ''], ['Dia 2', '', '', ''], ['Dia 3', '', '', ''], ['Dia 4', '', '', '']] });
  addItem('table', 1290, 330, { w: 360, rows: [['ITEM', 'PREVISTO (€)', 'GASTO (€)'], ['Voos', '', ''], ['Alojamento', '', ''], ['Transportes', '', ''], ['Atividades', '', ''], ['Comida', '', '']] });
  current = prev;
  touch();
  return id;
}

// abre um ficheiro guardado sem nunca o executar com a origem da app (HTML/SVG são descarregados)
function openFileData(d, name) {
  const m = /^data:([^;,]*)(;base64)?,(.*)$/s.exec(d); if (!m) return;
  const bin = m[2] ? atob(m[3]) : decodeURIComponent(m[3]), u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  const viewable = /^(application\/pdf|image\/(png|jpe?g|gif|webp|avif)|text\/plain|audio\/|video\/)/i.test(m[1]);
  const url = URL.createObjectURL(new Blob([u8], { type: viewable ? m[1] : 'application/octet-stream' }));
  if (viewable) window.open(url, '_blank', 'noopener');
  else { const a = document.createElement('a'); a.href = url; a.download = name || 'ficheiro'; a.click(); }
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
function boardCount(bid) { return countText(itemsOf(bid).filter(i => !i.columnId || state.items[i.columnId]?.type === 'column').filter(i => i.type !== 'column')); }
function boardIcon(b) {
  const ico = document.createElement('div'); ico.className = 'ico'; ico.style.backgroundColor = b.color;
  if (b.cover) ico.dataset.cover = b.cover;
  if (b.cover) getImage(b.cover).then(src => { if (src) { ico.style.backgroundImage = `url("${src}")`; ico.textContent = ''; } });
  if (b.iconSvg && /^(https:|data:image\/)/.test(b.iconSvg)) {
    const sp = document.createElement('span'), m = `url("${b.iconSvg.replace(/["\\\n]/g, encodeURIComponent)}") center/contain no-repeat`;
    sp.style.cssText = 'width:24px;height:24px;background:#fff;opacity:.9'; sp.style.webkitMask = m; sp.style.mask = m; ico.append(sp);
  }
  else if (!b.cover) ico.textContent = (b.title || '?').trim().charAt(0).toUpperCase();
  else ico.textContent = (b.title || '?').trim().charAt(0).toUpperCase();
  return ico;
}
function rerender(it, focusTask) {
  const old = document.querySelector(`.item[data-id="${it.id}"]`);
  if (!old) return render();
  const nu = renderItem(it); old.replaceWith(nu);
  if (focusTask != null) {
    enterEdit(nu.querySelectorAll('li [data-ed]')[focusTask]);
  }
  drawArrows();
}

/* ---------- setas ---------- */
function rectOf(id) {
  const el = document.querySelector(`.item[data-id="${id}"]`);
  if (!el) return null;
  const a = el.getBoundingClientRect(), p = toWorld(a.left, a.top);
  return { x: p.x, y: p.y, w: a.width / view.z, h: a.height / view.z };
}
function edgePoint(r, tx, ty) {
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2, dx = tx - cx, dy = ty - cy;
  if (!dx && !dy) return { x: cx, y: cy };
  const s = Math.min(Math.abs((r.w / 2 + 6) / (dx || 1e-9)), Math.abs((r.h / 2 + 6) / (dy || 1e-9)));
  return { x: cx + dx * s, y: cy + dy * s };
}
function drawArrows() {
  const svg = $('#arrows');
  svg.querySelectorAll('line').forEach(l => l.remove());
  if (!current || listMode()) return;
  Object.values(state.arrows).filter(a => a.boardId === current).forEach(a => {
    const r1 = rectOf(a.from), r2 = rectOf(a.to); if (!r1 || !r2) return;
    const p1 = edgePoint(r1, r2.x + r2.w / 2, r2.y + r2.h / 2), p2 = edgePoint(r2, r1.x + r1.w / 2, r1.y + r1.h / 2);
    const l = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    l.setAttribute('x1', p1.x); l.setAttribute('y1', p1.y); l.setAttribute('x2', p2.x); l.setAttribute('y2', p2.y);
    l.setAttribute('marker-end', 'url(#head)');
    if (selArrow === a.id) l.classList.add('sel');
    l.addEventListener('pointerdown', e => { e.stopPropagation(); select({ kind: 'arrow', id: a.id }); });
    svg.appendChild(l);
  });
}

/* ---------- seleção e ferramentas ---------- */
function select(s, add = false) {
  if (!add) { sel.clear(); selArrow = null; }
  if (s?.kind === 'item') { if (add && sel.has(s.id)) sel.delete(s.id); else sel.add(s.id); }
  if (s?.kind === 'arrow') { sel.clear(); selArrow = s.id; }
  paintSel();
}
function paintSel() {
  document.querySelectorAll('.item').forEach(e => e.classList.toggle('sel', sel.has(e.dataset.id)));
  document.body.classList.toggle('multi', sel.size > 1);
  drawArrows();
}
function setTool(t) {
  tool = t; arrowFrom = null;
  document.querySelectorAll('#toolbar [data-tool]').forEach(b => b.classList.toggle('on', b.dataset.tool === t));
  hint(t === 'arrow' ? 'Clica no cartão de origem' : '');
}
function hint(t) { const h = $('#hint'); h.textContent = t; h.classList.toggle('show', !!t); }

/* ---------- interação: arrastar, redimensionar, mover a vista ---------- */
let drag = null;
const pointers = new Map();
/* Abrir um quadro a partir do cartão. Quem faz duplo clique dá o segundo já dentro do quadro novo:
   esse segundo clique é ignorado, para não criar uma nota nem abrir o que lá estiver por baixo. */
let opened = null;
function openFromCard(id, e) { opened = { t: e.timeStamp, x: e.clientX, y: e.clientY }; openBoard(id); }
const isEchoClick = e => !!opened && e.timeStamp - opened.t < 800 && Math.hypot(e.clientX - opened.x, e.clientY - opened.y) < 10;
$('#viewport').addEventListener('click', e => { if (isEchoClick(e)) { e.preventDefault(); e.stopPropagation(); } }, true);

$('#viewport').addEventListener('pointerdown', e => {
  if (isEchoClick(e)) { e.preventDefault(); return; }
  if (listMode()) return;                      // na lista, o deslizar e os toques são os normais do telemóvel (mobile.js)
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 2) {
    if (drag?.t) clearTimeout(drag.t);
    if (drag?.kind === 'move' && drag.started) render();
    document.querySelectorAll('.lifted').forEach(x => x.classList.remove('lifted'));
    drag = { kind: 'pinch', d: pinchDist(), z: view.z }; return;
  }
  const itemEl = e.target.closest('.item');
  if (tool === 'arrow') {
    if (!itemEl) return setTool(null);
    const id = itemEl.dataset.id;
    if (!arrowFrom) { arrowFrom = id; hint('Agora clica no cartão de destino'); }
    else if (id !== arrowFrom) {
      const a = { id: uid(), boardId: current, from: arrowFrom, to: id };
      state.arrows[a.id] = a; touch(); setTool(null); drawArrows();
    }
    return;
  }
  if (!itemEl) {           // fundo: rato faz seleção em retângulo; toque, botão do meio ou espaço movem a vista
    document.activeElement?.blur?.();
    const panning = e.pointerType === 'touch' || e.button === 1 || spaceDown;
    if (!e.shiftKey) select(null);
    drag = panning ? { kind: 'pan', sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y }
                   : { kind: 'marquee', sx: e.clientX, sy: e.clientY, base: new Set(sel) };
    $('#viewport').setPointerCapture(e.pointerId);
    return;
  }
  const id = itemEl.dataset.id, it = state.items[id];
  if (e.pointerType === 'touch' && !e.target.closest('[contenteditable="true"],.resize,.del,.swatches,button,input,a')) {
    // no telemóvel: deslizar move a vista; tocar e manter (0,3 s) pega no cartão; tocar seleciona/edita
    drag = { kind: 'press', id, el: itemEl, sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y, field: e.target.closest('[data-ed]'), pid: e.pointerId,
             t: picking ? 0 : setTimeout(() => {
               if (drag?.kind !== 'press') return;
               if (!sel.has(id)) select({ kind: 'item', id });
               const p = toWorld(drag.sx, drag.sy), r = rectOf(id);
               drag = { kind: 'move', id, ox: p.x - r.x, oy: p.y - r.y, sx: -1e4, sy: -1e4, started: false, el: itemEl, group: [], x0: null, y0: null, field: null };
               itemEl.classList.add('lifted'); navigator.vibrate?.(15);
             }, 300) };
    $('#viewport').setPointerCapture(e.pointerId);
    return;
  }
  if (e.shiftKey || e.metaKey || e.ctrlKey) { select({ kind: 'item', id }, true); return; }
  if (!sel.has(id)) select({ kind: 'item', id });
  if (e.target.classList.contains('resize')) {
    drag = { kind: 'resize', id, sx: e.clientX, w: it.w };
  } else {
    const p = toWorld(e.clientX, e.clientY);
    const r = rectOf(id);
    const group = [...sel].filter(g => g !== id && state.items[g] && !state.items[g].columnId)
      .map(g => ({ id: g, x: state.items[g].x, y: state.items[g].y, el: document.querySelector(`.item[data-id="${g}"]`) }));
    drag = { kind: 'move', id, ox: p.x - r.x, oy: p.y - r.y, sx: e.clientX, sy: e.clientY, started: false, el: itemEl, group, x0: null, y0: null,
             field: e.target.closest('[data-ed]') };
    if (!e.target.closest('[contenteditable="true"]')) document.activeElement?.blur?.();
    return;   // a captura só começa quando o cartão se mexe: capturar já desviava o clique e o duplo clique para o fundo
  }
  $('#viewport').setPointerCapture(e.pointerId);
});

function pinchDist() { const [a, b] = [...pointers.values()]; return Math.hypot(a.x - b.x, a.y - b.y); }

$('#viewport').addEventListener('pointermove', e => {
  if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (!drag) return;
  if (drag.kind === 'pinch' && pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    zoomAt((drag.z * pinchDist() / drag.d) / view.z, (a.x + b.x) / 2, (a.y + b.y) / 2); return;
  }
  if (drag.kind === 'press') {
    if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 8) return;
    clearTimeout(drag.t); drag = { kind: 'pan', sx: drag.sx, sy: drag.sy, vx: drag.vx, vy: drag.vy };
  }
  if (drag.kind === 'pan') {
    view.x = drag.vx + e.clientX - drag.sx; view.y = drag.vy + e.clientY - drag.sy; applyView(); return;
  }
  if (drag.kind === 'marquee') {
    const m = $('#marquee'), vr = $('#viewport').getBoundingClientRect();
    const x1 = Math.min(drag.sx, e.clientX), y1 = Math.min(drag.sy, e.clientY), x2 = Math.max(drag.sx, e.clientX), y2 = Math.max(drag.sy, e.clientY);
    Object.assign(m.style, { display: 'block', left: x1 - vr.left + 'px', top: y1 - vr.top + 'px', width: x2 - x1 + 'px', height: y2 - y1 + 'px' });
    sel = new Set(drag.base);
    document.querySelectorAll('#items > .item').forEach(el => {
      const r = el.getBoundingClientRect();
      if (r.left < x2 && r.right > x1 && r.top < y2 && r.bottom > y1) sel.add(el.dataset.id);
    });
    paintSel(); return;
  }
  if (drag.kind === 'resize') {
    const it = state.items[drag.id]; it.w = Math.max(140, Math.round(drag.w + (e.clientX - drag.sx) / view.z));
    document.querySelector(`.item[data-id="${drag.id}"]`).style.width = it.w + 'px'; drawArrows(); return;
  }
  if (drag.kind === 'move') {
    if (!drag.started) {
      if (e.pointerType === 'mouse' && !e.buttons) { drag = null; return; }   // o botão foi largado fora do quadro
      if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 4) return;
      drag.started = true;
      $('#viewport').setPointerCapture(e.pointerId);
      const it = state.items[drag.id];
      if (it.columnId) {                       // tirar da coluna
        const col = state.items[it.columnId]; col.children = col.children.filter(c => c !== it.id);
        it.columnId = null;
        const p = toWorld(e.clientX, e.clientY); it.x = p.x - drag.ox; it.y = p.y - drag.oy;
        render(); drag.el = document.querySelector(`.item[data-id="${it.id}"]`); select({ kind: 'item', id: it.id });
      }
      drag.el.style.zIndex = 10;
    }
    const it = state.items[drag.id], p = toWorld(e.clientX, e.clientY);
    if (drag.x0 == null) { drag.x0 = it.x; drag.y0 = it.y; }
    it.x = Math.round(p.x - drag.ox); it.y = Math.round(p.y - drag.oy);
    drag.el.style.left = it.x + 'px'; drag.el.style.top = it.y + 'px';
    for (const g of drag.group) {
      const gi = state.items[g.id]; gi.x = g.x + it.x - drag.x0; gi.y = g.y + it.y - drag.y0;
      if (g.el) { g.el.style.left = gi.x + 'px'; g.el.style.top = gi.y + 'px'; }
    }
    if (drag.group.length) { drawArrows(); return; }
    if (it.type !== 'column') highlightColumn(e.clientX, e.clientY, it.id);
    drawArrows();
  }
});

function columnAt(cx, cy, exclude) {
  for (const el of document.querySelectorAll('#items > .item.column')) {
    if (el.dataset.id === exclude) continue;
    const r = el.getBoundingClientRect();
    if (cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom) return el;
  }
  return null;
}
function highlightColumn(cx, cy, id) {
  document.querySelectorAll('.item.column.drop').forEach(e => e.classList.remove('drop'));
  const c = columnAt(cx, cy, id); if (c) c.classList.add('drop');
}

let justDragged = false;
function endDrag(e) {
  pointers.delete(e.pointerId);
  if (!drag) return;
  if (drag.started || drag.kind === 'marquee' || drag.kind === 'resize') { justDragged = true; setTimeout(() => justDragged = false, 50); }
  if (drag.kind === 'pinch') { if (pointers.size < 2) drag = null; return; }
  document.querySelectorAll('.lifted').forEach(x => x.classList.remove('lifted'));
  if (drag.kind === 'press') {                 // toque simples num cartão
    clearTimeout(drag.t);
    const it = state.items[drag.id];
    if (picking) { if (e.type === 'pointerup') window.WanderMobile.toggle(drag.id); justDragged = true; setTimeout(() => justDragged = false, 400); drag = null; return; }
    if (it?.type === 'board' && !e.target.closest?.('.title[contenteditable="true"]')) { drag = null; return openFromCard(it.ref, e); }
    if (!sel.has(drag.id)) select({ kind: 'item', id: drag.id });
    if (drag.field) enterEdit(drag.field, e.clientX, e.clientY);
    justDragged = true; setTimeout(() => justDragged = false, 400);   // evitar o "click" que o browser envia a seguir
    drag = null; return;
  }
  if (drag.kind === 'marquee') { $('#marquee').style.display = 'none'; drag = null; return; }
  if (drag.kind === 'move' && !drag.started && drag.field && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
    enterEdit(drag.field, e.clientX, e.clientY);
  }
  if (drag.kind === 'move' && drag.started) {
    const it = state.items[drag.id];
    const colEl = it.type !== 'column' ? columnAt(e.clientX, e.clientY, it.id) : null;
    document.querySelectorAll('.item.column.drop').forEach(x => x.classList.remove('drop'));
    if (colEl) {
      const col = state.items[colEl.dataset.id];
      const kids = [...colEl.querySelectorAll(':scope > .colitems > .item')];
      let idx = kids.findIndex(k => { const r = k.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; });
      if (idx < 0) idx = kids.length;
      col.children.splice(idx, 0, it.id); it.columnId = col.id;
    }
    if (drag.group.length) { touch(); render(); paintSel(); } else { touch(); render(); select({ kind: 'item', id: it.id }); }
  } else if (drag.kind === 'resize' || drag.kind === 'pan') touch();
  drag = null;
}
$('#viewport').addEventListener('pointerup', endDrag);
$('#viewport').addEventListener('pointercancel', endDrag);

$('#viewport').addEventListener('wheel', e => {
  if (listMode()) return;
  e.preventDefault();
  if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY);
  else { view.x -= e.deltaX; view.y -= e.deltaY; applyView(); }
}, { passive: false });

$('#viewport').addEventListener('dblclick', e => {
  if (listMode() || isEchoClick(e) || e.target.closest('.item')) return;
  const p = toWorld(e.clientX, e.clientY);
  const it = addItem('note', p.x - 120, p.y - 20); render(); focusItem(it.id);
});

document.addEventListener('keydown', e => {
  if (e.target.isContentEditable || inField(e.target)) {
    if (e.key === 'Escape') e.target.blur();
    return;
  }
  const mod = e.metaKey || e.ctrlKey, k = e.key.toLowerCase();
  if (e.key === ' ') { spaceDown = true; document.body.classList.add('panning'); }
  if (mod && k === 'z') { e.preventDefault(); return e.shiftKey ? redo() : undo(); }
  if (mod && k === 'y') { e.preventDefault(); return redo(); }
  if (!current) return;
  if ((e.key === 'Delete' || e.key === 'Backspace') && (sel.size || selArrow)) {
    e.preventDefault();
    if (selArrow) { delete state.arrows[selArrow]; selArrow = null; touch(); }
    [...sel].forEach(deleteItem); sel.clear(); render();
  }
  if (mod && k === 'a') { e.preventDefault(); sel = new Set(itemsOf(current).filter(i => !i.columnId).map(i => i.id)); paintSel(); }
  if (mod && k === 'd') { e.preventDefault(); if (sel.size) pasteClip(copySel(), 30); }
  if (e.key === 'Escape') { setTool(null); select(null); }
  if (e.key.startsWith('Arrow') && sel.size) {
    e.preventDefault(); const st = e.shiftKey ? 20 : 2;
    const dx = { ArrowLeft: -st, ArrowRight: st }[e.key] || 0, dy = { ArrowUp: -st, ArrowDown: st }[e.key] || 0;
    sel.forEach(id => { const it = state.items[id]; if (it && !it.columnId) { it.x += dx; it.y += dy; } }); touch(); render(); paintSel();
  }
});
let spaceDown = false;
document.addEventListener('keyup', e => { if (e.key === ' ') { spaceDown = false; document.body.classList.remove('panning'); } });

/* ---------- copiar, colar, duplicar ---------- */
function copySel() {
  const ids = new Set();
  sel.forEach(id => { const it = state.items[id]; if (!it || it.type === 'board') return; ids.add(id); if (it.type === 'column') it.children.forEach(c => ids.add(c)); });
  const items = [...ids].map(id => JSON.parse(JSON.stringify(state.items[id])));
  const arrows = Object.values(state.arrows).filter(a => ids.has(a.from) && ids.has(a.to)).map(a => ({ ...a }));
  return { items, arrows };
}
function pasteClip(clip, offset, at) {
  if (!clip?.items?.length) return;
  const map = {}; clip.items.forEach(i => map[i.id] = uid());
  const free = clip.items.filter(i => !i.columnId || !map[i.columnId]);
  const minX = Math.min(...free.map(i => i.x)), minY = Math.min(...free.map(i => i.y));
  const dx = at ? at.x - minX : offset, dy = at ? at.y - minY : offset;
  sel.clear();
  for (const src of clip.items) {
    const it = { ...src, id: map[src.id], boardId: current }; delete it.u;
    if (it.columnId) it.columnId = map[it.columnId] || null;
    if (!it.columnId) { it.x = Math.round(src.x + dx); it.y = Math.round(src.y + dy); sel.add(it.id); }
    if (it.type === 'column') it.children = it.children.map(c => map[c]).filter(Boolean);
    if (it.tasks) it.tasks = it.tasks.map(t => ({ ...t, id: uid() }));
    state.items[it.id] = it;
  }
  for (const a of clip.arrows) { const n = { ...a, id: uid(), boardId: current, from: map[a.from], to: map[a.to] }; delete n.u; state.arrows[n.id] = n; }
  touch(); render(); paintSel();
}
const CLIP = 'wanderboard-clip:';
document.addEventListener('copy', e => {
  if (!current || e.target.isContentEditable || !sel.size) return;
  e.preventDefault(); e.clipboardData.setData('text/plain', CLIP + JSON.stringify(copySel()));
});
document.addEventListener('cut', e => {
  if (!current || e.target.isContentEditable || !sel.size) return;
  e.preventDefault(); e.clipboardData.setData('text/plain', CLIP + JSON.stringify(copySel()));
  [...sel].forEach(deleteItem); sel.clear(); render();
});

/* ---------- desfazer / refazer ---------- */
/* cada passo guarda só os cartões que mudaram: [chave, antes, depois].
   Desfazer nunca mexe no resto, nem no que entretanto chegou de outro aparelho. */
const undoStack = [], redoStack = [];
let restoring = false;
const inField = t => /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName || '');
/* alterações feitas pela própria app (ex.: pré-visualização de um link): gravam e sincronizam, mas não contam como um passo de "Desfazer" */
function quietly(ids, fn) {
  flushSave();
  const keys = ids.map(id => 'items:' + id), was = keys.map(k => snap.get(k)); fn();
  restoring = true; stamp(); restoring = false;
  keys.forEach((k, i) => { for (const d of [...undoStack, ...redoStack].flat()) if (d[0] === k) for (const n of [1, 2]) if (d[n] === was[i]) d[n] = snap.get(k); });
  touch();
}
function flushSave() { if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; } stamp(); }
function applyStep(diff, from, to) {
  let n = 0;
  for (const d of diff) {
    if (snap.get(d[0]) !== d[from]) continue;            // mudou noutro aparelho: fica como está
    const [c, id] = splitKey(d[0]); n++;
    if (d[to] === undefined) delete state[c][id]; else state[c][id] = JSON.parse(d[to]);
  }
  for (const it of Object.values(state.items)) if (it.type === 'column') it.children = (it.children || []).filter(x => state.items[x]?.columnId === it.id);
  for (const it of Object.values(state.items)) if (it.columnId) { const col = state.items[it.columnId]; if (!col) it.columnId = null; else if (!col.children.includes(it.id)) col.children.push(it.id); }
  restoring = true; stamp(); restoring = false;
  touch(); sel.clear();
  if (current && !state.boards[current]) showHome(); else render();
  return n;
}
function undo() { flushSave(); const d = undoStack.pop(); if (!d) return; redoStack.push(d); if (!applyStep(d, 2, 1)) toast('Isto já foi alterado noutro aparelho'); }
function redo() { flushSave(); const d = redoStack.pop(); if (!d) return; undoStack.push(d); if (!applyStep(d, 1, 2)) toast('Isto já foi alterado noutro aparelho'); }

function focusItem(id) {
  select({ kind: 'item', id });
  enterEdit(document.querySelector(`.item[data-id="${id}"] [data-ed]`));
}

/* ---------- adicionar a partir da barra ---------- */
let dropAt = null;                 // posição escolhida ao arrastar da barra
function centerSpot() {           // primeiro lugar livre perto do centro da vista
  if (dropAt) { const p = dropAt; dropAt = null; return p; }
  if (listMode()) {                            // na lista não há "centro": fica por baixo de tudo, no fim
    const its = itemsOf(current).filter(i => !i.columnId); if (!its.length) return { x: 0, y: 0 };
    return { x: Math.min(...its.map(i => i.x)), y: Math.max(...its.map(i => i.y + guessHeight(i))) + 40 };
  }
  const r = $('#viewport').getBoundingClientRect();
  const c = toWorld(r.left + r.width / 2, r.top + r.height / 3);
  const boxes = itemsOf(current).filter(i => !i.columnId).map(i => rectOf(i.id)).filter(Boolean);
  const free = (x, y) => !boxes.some(b => x < b.x + b.w + 20 && x + 260 > b.x && y < b.y + b.h + 20 && y + 140 > b.y);
  for (let ring = 0; ring < 12; ring++)
    for (let dx = -ring; dx <= ring; dx++) for (let dy = -ring; dy <= ring; dy++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
      const x = c.x - 130 + dx * 280, y = c.y - 60 + dy * 160;
      if (free(x, y)) return { x, y };
    }
  return { x: c.x - 120, y: c.y };
}
document.querySelectorAll('#toolbar [data-add]').forEach(b => b.onclick = async () => {
  if (!current || b.dataset.skipClick) return;
  const type = b.dataset.add, p = centerSpot();
  if (type === 'image') return $('#file-image').click();
  if (type === 'board') return openTemplates();
  if (type === 'audio') return openAudio();
  if (type === 'file') return $('#file-any').click();
  if (type === 'link') {
    const url = prompt('Cola o endereço (URL):'); if (!url) return;
    const full = /^https?:\/\//i.test(url) ? url : 'https://' + url;
    let title = ''; try { title = new URL(full).hostname.replace(/^www\./, ''); } catch {}
    addItem('link', p.x, p.y, { url: full, title });
  } else addItem(type, p.x, p.y);
  render();
  const last = Object.values(state.items).filter(i => i.boardId === current).pop();
  if (last) focusItem(last.id);
});
document.querySelectorAll('#toolbar [data-tool]').forEach(b => b.onclick = () => setTool(tool === b.dataset.tool ? null : b.dataset.tool));
/* arrastar um tipo de cartão da barra para o sítio certo do quadro (como no Milanote) */
document.querySelectorAll('#toolbar [data-add]').forEach(b => b.addEventListener('pointerdown', e => {
  if (!current || e.button) return;
  const sx = e.clientX, sy = e.clientY; let ghost = null;
  const move = ev => {
    if (!ghost && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return;
    if (!ghost) { ghost = document.createElement('div'); ghost.id = 'drag-ghost'; ghost.innerHTML = icon(b.dataset.ic) + '<span>' + b.textContent + '</span>'; document.body.appendChild(ghost); }
    ghost.style.transform = `translate(${ev.clientX - 20}px,${ev.clientY - 20}px)`;
  };
  const up = ev => {
    removeEventListener('pointermove', move); removeEventListener('pointerup', up);
    if (!ghost) return;
    ghost.remove();
    const vr = $('#viewport').getBoundingClientRect();
    b.dataset.skipClick = '1'; setTimeout(() => delete b.dataset.skipClick, 50);
    if (ev.clientX < vr.left || ev.clientY < vr.top) return;
    const p = toWorld(ev.clientX, ev.clientY); if (!listMode()) dropAt = { x: p.x - 20, y: p.y - 20 };
    delete b.dataset.skipClick; b.click(); delete b.dataset.skipClick;
  };
  addEventListener('pointermove', move); addEventListener('pointerup', up);
}));

/* imagens: reduzidas a 1600px e guardadas como JPEG/PNG embutido */
function readImage(file) {
  return new Promise(res => {
    const fr = new FileReader();
    fr.onload = () => {
      const img = new Image();
      img.onload = () => {
        const max = 1600, s = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas'); c.width = img.width * s; c.height = img.height * s;
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        res(c.toDataURL(file.type === 'image/png' ? 'image/png' : 'image/jpeg', 0.85));
      };
      img.onerror = () => res(fr.result);
      img.src = fr.result;
    };
    fr.readAsDataURL(file);
  });
}
async function addImages(files, at) {
  let p = at || centerSpot();
  for (const f of files) {
    if (f.type.startsWith('audio/')) { await addAudio(f, f.name.replace(/\.\w+$/, ''), p); p = { x: p.x + 300, y: p.y }; continue; }
    if (!f.type.startsWith('image/')) continue;
    addItem('image', p.x, p.y, { img: await putImage(await readImage(f)) });
    p = { x: p.x + 300, y: p.y };
  }
  render();
}
/* ---------- cores: paleta tirada de uma imagem ---------- */
async function paletteFrom(it) {
  const src = it.img ? await getImage(it.img) : it.src; if (!src) return;
  const im = new Image(); im.src = src; try { await im.decode(); } catch { return toast('Não foi possível ler a imagem'); }
  const c = document.createElement('canvas'), k = 64 / Math.max(im.width, im.height);
  c.width = Math.max(1, Math.round(im.width * k)); c.height = Math.max(1, Math.round(im.height * k));
  const g = c.getContext('2d'); g.drawImage(im, 0, 0, c.width, c.height);
  let px; try { px = g.getImageData(0, 0, c.width, c.height).data; } catch { return toast('Esta imagem não deixa tirar as cores'); }
  // agrupar cores parecidas e escolher as 5 mais presentes e distintas
  const bins = new Map();
  for (let i = 0; i < px.length; i += 4) { if (px[i + 3] < 128) continue;
    const key = (px[i] >> 4) << 8 | (px[i + 1] >> 4) << 4 | (px[i + 2] >> 4);
    const b = bins.get(key) || { n: 0, r: 0, g: 0, b: 0 }; b.n++; b.r += px[i]; b.g += px[i + 1]; b.b += px[i + 2]; bins.set(key, b); }
  const cand = [...bins.values()].map(b => [b.r / b.n, b.g / b.n, b.b / b.n, b.n]).sort((a, b) => b[3] - a[3]);
  const pick = [];
  const tot = cand.reduce((s2, c2) => s2 + c2[3], 0);
  for (const c2 of cand) { if (c2[3] < tot * 0.02) break; if (pick.every(p => Math.hypot(p[0] - c2[0], p[1] - c2[1], p[2] - c2[2]) > 48)) pick.push(c2); if (pick.length === 5) break; }
  const hex = v => '#' + v.slice(0, 3).map(x => Math.round(x).toString(16).padStart(2, '0')).join('');
  const col = it.columnId ? state.items[it.columnId] : null, base = col || it;
  pick.forEach((p, i) => addItem('color', base.x + (base.w || 240) + 30 + i * 165, base.y, { hex: hex(p) }));
  render(); toast(pick.length + ' cores adicionadas ao lado da imagem');
}
/* ---------- áudio: ficheiro ou nota de voz gravada ---------- */
async function addAudio(blob, name, at) {
  if (blob.size > 25 * 1048576) return alert('Áudio demasiado grande (máximo 25 MB).');
  const d = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(blob); });
  const id = 'f' + uid(); imgCache.set(id, d); await dbSet(id, d, 'img');
  const p = at || centerSpot(); addItem('audio', p.x, p.y, { name, fileId: id }); render();
}
let rec = null;
function openAudio() {
  const dlg = $('#audio-dlg'), btn = dlg.querySelector('#rec-btn'), st = dlg.querySelector('#rec-status');
  btn.textContent = 'Gravar'; btn.classList.remove('on'); st.textContent = navigator.mediaDevices?.getUserMedia ? '' : 'Este navegador não permite gravar: escolhe um ficheiro.';
  btn.disabled = !navigator.mediaDevices?.getUserMedia; dlg.showModal();
}
$('#rec-btn').onclick = async e => {
  e.preventDefault(); const btn = e.target, st = $('#rec-status');
  if (rec) { rec.stop(); return; }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const chunks = [], t0 = Date.now(); rec = new MediaRecorder(stream);
    rec.ondataavailable = ev => chunks.push(ev.data);
    const tick = setInterval(() => { st.textContent = 'A gravar… ' + Math.round((Date.now() - t0) / 1000) + ' s'; }, 500);
    rec.onstop = async () => {
      clearInterval(tick); stream.getTracks().forEach(t => t.stop()); rec = null;
      btn.textContent = 'Gravar'; btn.classList.remove('on'); $('#audio-dlg').close();
      const when = new Date().toLocaleString('pt-PT', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
      await addAudio(new Blob(chunks, { type: chunks[0]?.type || 'audio/webm' }), 'Nota de voz · ' + when);
    };
    rec.start(); btn.textContent = 'Parar e guardar'; btn.classList.add('on');
  } catch { st.textContent = 'Sem acesso ao microfone.'; }
};
$('#audio-file').onclick = e => { e.preventDefault(); $('#file-audio').click(); };
$('#audio-close').onclick = e => { e.preventDefault(); if (rec) { rec.onstop = null; rec.stop(); rec = null; } $('#audio-dlg').close(); };
$('#file-audio').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; $('#audio-dlg').close(); if (f) await addAudio(f, f.name.replace(/\.\w+$/, '')); };
$('#file-image').onchange = e => { addImages([...e.target.files]); e.target.value = ''; };
$('#file-any').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  if (f.size > 25 * 1048576) return alert('Ficheiro demasiado grande (máximo 25 MB).');
  const d = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(f); });
  const id = 'f' + uid(); imgCache.set(id, d); await dbSet(id, d, 'img');
  const p = centerSpot(); addItem('file', p.x, p.y, { name: f.name, ext: (f.name.split('.').pop() || '').toLowerCase(), size: f.size, fileId: id }); render();
};
$('#viewport').addEventListener('dragover', e => e.preventDefault());
$('#viewport').addEventListener('drop', e => {
  e.preventDefault(); if (!current) return;
  const p = toWorld(e.clientX, e.clientY);
  if (e.dataTransfer.files.length) return addImages([...e.dataTransfer.files], p);
  const url = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain');
  if (/^https?:\/\//.test(url)) { addItem('link', p.x, p.y, { url, title: new URL(url).hostname }); render(); }
});
document.addEventListener('paste', e => {
  if (!current || e.target.isContentEditable || inField(e.target)) return;
  const files = [...e.clipboardData.files];
  if (files.length) return addImages(files);
  const t = e.clipboardData.getData('text/plain').trim(); if (!t) return;
  if (t.startsWith(CLIP)) { try { pasteClip(JSON.parse(t.slice(CLIP.length)), 0, centerSpot()); } catch {} return; }
  const p = centerSpot();
  if (/^https?:\/\/\S+$/.test(t)) addItem('link', p.x, p.y, { url: t, title: new URL(t).hostname.replace(/^www\./, '') });
  else addItem('note', p.x, p.y, { html: esc(t).replace(/\n/g, '<br>') });
  render();
});

/* ---------- Caixa de entrada: o que se partilha ou cola de outras apps ---------- */
function inboxId() {
  let b = Object.values(state.boards).find(x => x.kind === 'inbox');
  if (!b) { const id = uid(); b = state.boards[id] = { id, title: 'Caixa de entrada', kind: 'inbox', parentId: null, color: '#5f6b76', created: 1 }; }
  return b.id;
}
// coloca cartões na caixa em grelha, do mais recente para o mais antigo
async function addToInbox(entries) {
  const bid = inboxId(), prev = current; current = bid;
  const its = itemsOf(bid).filter(i => !i.columnId);
  let n = its.length; const pos = () => { const k = n++; return { x: (k % 4) * 270, y: Math.floor(k / 4) * 260 }; };
  for (const en of entries) {
    for (const f of en.files || []) { const p = pos(); addItem('image', p.x, p.y, { img: await putImage(await readImage(f)), caption: en.title || '' }); }
    const url = en.url || (en.text.match(/https?:\/\/\S+/) || [])[0];
    const text = (en.text || '').replace(url || '\u0000', '').trim();
    if (url) { const p = pos(); let host = ''; try { host = new URL(url).hostname.replace(/^www\./, ''); } catch {}
      const it = addItem('link', p.x, p.y, { url, title: en.title || host }); if (text) it.note = text; }
    else if (text || en.title) { const p = pos(); addItem('note', p.x, p.y, { html: (en.title ? '<b>' + esc(en.title) + '</b><br>' : '') + esc(text).replace(/\n/g, '<br>') }); }
  }
  current = prev; touch();
  return bid;
}
async function drainShared() {
  if (EMBED || !('indexedDB' in window)) return;
  let db; try { db = await new Promise((res, rej) => { const r = indexedDB.open('wanderboard-share', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('q', { autoIncrement: true }); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); } catch { return; }
  const entries = await new Promise(res => { const tx = db.transaction('q', 'readwrite'), st = tx.objectStore('q'), out = [];
    st.openCursor().onsuccess = e => { const c = e.target.result; if (c) { out.push(c.value); c.delete(); c.continue(); } };
    tx.oncomplete = () => res(out); tx.onerror = () => res([]); });
  if (/[?&]shared=1/.test(location.search)) history.replaceState(null, '', location.pathname + location.hash);
  if (!entries.length) return;
  const bid = await addToInbox(entries);
  openBoard(bid); toast(`${entries.length === 1 ? 'Guardado' : entries.length + ' itens guardados'} na Caixa de entrada`);
}
// colar o que está copiado (útil no iPhone, onde não há "partilhar para" apps web)
async function pasteFromClipboard() {
  const en = { title: '', text: '', url: '', files: [] };
  try {
    if (navigator.clipboard?.read) {
      for (const ci of await navigator.clipboard.read()) {
        const img = ci.types.find(t => t.startsWith('image/'));
        if (img) en.files.push(await ci.getType(img));
        else if (ci.types.includes('text/plain')) en.text += (await (await ci.getType('text/plain')).text()) + '\n';
      }
    } else en.text = await navigator.clipboard.readText();
  } catch { return toast('Não consegui ler o que copiaste. Experimenta colar com o teclado (Ctrl/Cmd+V).'); }
  en.text = en.text.trim();
  if (!en.files.length && !en.text) return toast('Não há nada copiado.');
  if (current && state.boards[current]?.kind !== 'inbox') {      // num quadro: cola aqui
    const p = centerSpot();
    if (en.files.length) addImages(en.files);
    else if (/^https?:\/\/\S+$/.test(en.text)) addItem('link', p.x, p.y, { url: en.text, title: new URL(en.text).hostname.replace(/^www\./, '') });
    else addItem('note', p.x, p.y, { html: esc(en.text).replace(/\n/g, '<br>') });
    render(); return;
  }
  const bid = await addToInbox([en]); openBoard(bid); toast('Guardado na Caixa de entrada');
}
function toast(msg) {
  let t = $('#toast'); if (!t) { t = document.createElement('div'); t.id = 'toast'; document.body.appendChild(t); }
  t.textContent = msg; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2600);
}

/* ---------- topo e menu ---------- */
$('#logo').innerHTML = icon('logo') + '<span>Wanderboard</span>';
$('#logo').onclick = showHome;
document.querySelectorAll('[data-ic]').forEach(b => b.insertAdjacentHTML('afterbegin', icon(b.dataset.ic)));
$('#btn-undo').onclick = () => undo();
$('#btn-redo').onclick = () => redo();
$('#board-title h1').addEventListener('input', e => { if (current) { state.boards[current].title = e.target.textContent.trim(); touch(); renderCrumbs(); } });
$('#board-title h1').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } });

/* ---------- barra de formatação ---------- */
const fmt = $('#fmtbar');
function placeFmt() {
  const a = document.activeElement;
  if (!a?.classList?.contains('rt')) return fmt.classList.remove('show');
  const r = a.closest('.item').getBoundingClientRect();
  fmt.classList.add('show');
  if (isPhone()) {                             // encostada ao teclado, para não tapar o texto
    const vv = window.visualViewport; fmt.style.left = '0px';
    fmt.style.top = (vv ? vv.offsetTop + vv.height : innerHeight) - fmt.offsetHeight + 'px';
  }
  else { fmt.style.left = Math.max(80, r.left) + 'px'; fmt.style.top = Math.max(56, r.top - 44) + 'px'; }
}
document.addEventListener('focusin', placeFmt);
window.visualViewport?.addEventListener('resize', placeFmt);
window.visualViewport?.addEventListener('scroll', placeFmt);
// a escrever no telemóvel: a barra de baixo sai para dar espaço ao texto
const markTyping = () => document.body.classList.toggle('typing', isPhone() && !!document.activeElement?.isContentEditable);
document.addEventListener('focusin', markTyping); document.addEventListener('focusout', () => setTimeout(() => { markTyping(); if (isPhone() && !document.body.classList.contains('typing')) scrollTo(0, 0); }, 60));   // o iPhone deixa a página deslocada depois do teclado
// telemóvel: ao escrever, puxar o cartão para cima para não ficar escondido pelo teclado
document.addEventListener('focusin', e => {
  if (!isPhone() || !e.target.isContentEditable) return;
  const item = e.target.closest('.item'); if (!item || !current) return;
  setTimeout(() => {
    const r = e.target.getBoundingClientRect(), vh = window.visualViewport?.height || innerHeight;
    if (listMode()) { if (r.top < 110 || r.top > vh * 0.5) $('#viewport').scrollTop += r.top - 140; return; }
    if (r.top < 140 || r.top > vh * 0.45) { view.y += 140 - r.top; applyView(); }
    const ir = item.getBoundingClientRect();
    if (ir.left < 0 || ir.right > innerWidth) { view.x += Math.max(8 - ir.left, Math.min(0, innerWidth - 8 - ir.right)); applyView(); }
  }, 250);
});
document.addEventListener('focusout', () => setTimeout(placeFmt, 0));
fmt.addEventListener('pointerdown', e => e.preventDefault());   // não tirar o foco do texto
fmt.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  const c = b.dataset.cmd;
  if (c === 'bold' || c === 'italic') document.execCommand(c);
  if (c === 'h1' || c === 'h2' || c === 'p') document.execCommand('formatBlock', false, c);
  if (c === 'ul') document.execCommand('insertUnorderedList');
  if (c === 'ol') document.execCommand('insertOrderedList');
  if (c === 'hr') document.execCommand('insertHorizontalRule');
  if (c === 'link') { const u = prompt('Endereço da ligação:'); if (u) document.execCommand('createLink', false, /^https?:/.test(u) ? u : 'https://' + u); }
  document.activeElement?.dispatchEvent(new Event('input'));
});

/* ---------- pesquisa ---------- */
const sdlg = $('#search-dlg'), sq = $('#search-q'), sres = $('#search-results');
const plain = h => (h || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
const norm = t => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function itemText(i) {
  return [i.hex, i.title, i.place, plain(i.html), i.note, i.caption, i.url, i.name, ...(i.tasks || []).map(t => t.text), ...(i.rows || []).flat().map(plain),
    i.type === 'board' ? state.boards[i.ref]?.title : ''].filter(Boolean).join(' ');
}
function pushRecent(id) {
  if (state.boards[id]?.kind === 'home') return;
  let r = []; try { r = JSON.parse(localStorage.getItem('wanderboard.recent')) || []; } catch {}
  r = [id, ...r.filter(x => x !== id)].slice(0, 12); localStorage.setItem('wanderboard.recent', JSON.stringify(r));
}
function boardPath(id) {
  const out = []; let b = state.boards[id]?.parentId && state.boards[state.boards[id].parentId];
  while (b && b.kind !== 'home') { out.unshift(b.title); b = b.parentId && state.boards[b.parentId]; }
  return out.join(' › ');
}
function showRecent() {
  let r = []; try { r = JSON.parse(localStorage.getItem('wanderboard.recent')) || []; } catch {}
  r = r.filter(id => state.boards[id] && id !== current).slice(0, 8);
  sres.innerHTML = r.length ? '<div class="sh">Abertos recentemente</div>' : '<div class="none">Escreve para procurar em todos os quadros, notas e tabelas.</div>';
  r.forEach(id => { const b = document.createElement('button'); b.innerHTML = '<span></span><small></small>';
    b.firstChild.textContent = state.boards[id].title; b.lastChild.textContent = boardPath(id) || 'Início';
    b.onclick = () => { sdlg.close(); openBoard(id); }; sres.appendChild(b); });
}
function openSearch() { sq.value = ''; showRecent(); sdlg.showModal(); sq.focus(); }
$('#btn-search').onclick = openSearch;
sq.addEventListener('input', () => {
  const q = norm(sq.value.trim()); sres.innerHTML = '';
  if (q.length < 2) return showRecent();
  const hits = [];
  for (const b of Object.values(state.boards)) if (norm(b.title || '').includes(q)) hits.push({ board: b.id, label: b.title, where: 'Quadro · ' + (boardPath(b.id) || 'Início') });
  for (const i of Object.values(state.items)) {
    if (hits.length > 60) break;
    const t = itemText(i); const k = norm(t).indexOf(q); if (k < 0 || i.type === 'board') continue;
    hits.push({ board: i.boardId, item: i.id, label: t.slice(Math.max(0, k - 30), k + 70).trim(), where: state.boards[i.boardId]?.title || '' });
  }
  if (!hits.length) sres.innerHTML = '<div class="none">Nada encontrado.</div>';
  hits.slice(0, 60).forEach(h => {
    const b = document.createElement('button'); b.innerHTML = '<span></span><small></small>';
    b.firstChild.textContent = h.label; b.lastChild.textContent = h.where;
    b.onclick = () => { sdlg.close(); goTo(h.board, h.item); };
    sres.appendChild(b);
  });
});
sq.addEventListener('keydown', e => { if (e.key === 'Enter') sres.querySelector('button')?.click(); });
function goTo(boardId, itemId) {
  openBoard(boardId);
  if (!itemId) return;
  if (state.items[itemId]?.type === 'place') return window.WanderTrips?.open(boardId, itemId);
  const it = state.items[itemId]; const target = it?.columnId ? state.items[it.columnId] : it; if (!target) return;
  if (!listMode()) { const vr = $('#viewport').getBoundingClientRect();
  view.z = 1; view.x = vr.width / 2 - target.x - target.w / 2; view.y = 120 - target.y; applyView(); drawArrows(); }
  const el = document.querySelector(`.item[data-id="${itemId}"]`);
  if (el) { el.classList.add('flash'); el.scrollIntoView?.({ block: 'center' }); setTimeout(() => el.classList.remove('flash'), 1700); }
  select({ kind: 'item', id: itemId });
}
document.addEventListener('keydown', e => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openSearch(); } });

$('#btn-zoom-in').onclick = () => zoomAt(1.2);
$('#btn-zoom-out').onclick = () => zoomAt(1 / 1.2);
$('#btn-zoom-reset').onclick = () => { view.z = 1; applyView(); drawArrows(); };
$('#btn-menu').onclick = e => {
  e.stopPropagation(); const m = $('#menu'), home = state.boards[current]?.kind === 'home';
  m.querySelectorAll('[data-act=rename],[data-act=dates],[data-act=guide],[data-act=duplicate],[data-act=share],[data-act=delete-board],.mh:first-child').forEach(x => x.hidden = home);
  m.hidden = !m.hidden;
};
document.addEventListener('click', e => { if (!e.target.closest('#menu')) $('#menu').hidden = true; });
$('#btn-new-board').onclick = () => newFromTemplate('blank');
function simpleTemplate(kind, title) {
  const id = uid();
  state.boards[id] = { id, title, kind, parentId: null, color: BOARD_COLORS[topBoards().length % BOARD_COLORS.length], created: Date.now() };
  const prev = current; current = id;
  const col = (x, t) => { const c = addItem('column', x, 0); c.title = t; return c; };
  const into = (c, type, fill) => { const it = addItem(type, 0, 0); fill && fill(it); it.columnId = c.id; c.children.push(it.id); return it; };
  if (kind === 'mood') {
    addItem('note', 0, 0).html = '<h1>' + title + '</h1><p>A ideia em poucas palavras…</p>';
    ['Inspiração', 'Cores', 'Tipografia', 'Referências e links'].forEach((t, i) => col(320 + i * 320, t));
  }
  if (kind === 'project') {
    const c0 = col(0, 'Ideias'); into(c0, 'note', it => it.html = '<p>Escreve ou cola aqui as ideias…</p>');
    const c1 = col(320, 'A fazer'); into(c1, 'todo', it => { it.title = 'Próximos passos'; it.tasks = [{ id: uid(), text: '', done: false }]; });
    col(640, 'Em curso'); col(960, 'Feito');
  }
  current = prev; touch(); return id;
}
function newFromTemplate(kind) {
  const ask = { trip: 'Para onde vais? (ex.: Japão, Roma)', mood: 'Nome do moodboard:', project: 'Nome do projeto:', blank: 'Nome do quadro:' }[kind];
  const name = prompt(ask, kind === 'blank' ? 'Novo quadro' : ''); if (!name?.trim()) return;
  let id;
  if (kind === 'trip') id = tripTemplate(name.trim().toUpperCase(), name.trim());
  else if (kind === 'blank') { id = uid(); state.boards[id] = { id, title: name.trim(), parentId: null, color: BOARD_COLORS[topBoards().length % BOARD_COLORS.length], created: Date.now() }; }
  else id = simpleTemplate(kind, name.trim());
  if (current && current !== id) {             // dentro de um quadro: fica também como sub-quadro aqui
    state.boards[id].parentId = current;
    const p = centerSpot(); const it = addItem('board', p.x, p.y, {});
    delete state.boards[it.ref]; it.ref = id;
  }
  touch();
  if (kind === 'blank' && state.boards[id].parentId === current) { render(); return; }
  openBoard(id); if (kind === 'trip') openTripDates();
}
/* duplicar um quadro (com sub-quadros), para reaproveitar a estrutura de uma viagem ou moodboard */
function duplicateBoard(bid) {
  const src = state.boards[bid]; if (!src || src.kind === 'home') return;
  const map = new Map();
  const copyBoard = (id, parentId) => {
    const b = state.boards[id], nid = uid(); map.set(id, nid);
    state.boards[nid] = { ...b, id: nid, parentId, created: Date.now(), u: undefined, kind: b.kind === 'inbox' ? undefined : b.kind };
    childBoards(id).forEach(c => copyBoard(c.id, nid));
  };
  copyBoard(bid, src.parentId);
  state.boards[map.get(bid)].title = src.title + ' (cópia)';
  const imap = new Map();
  for (const it of Object.values(state.items)) if (map.has(it.boardId)) imap.set(it.id, uid());
  for (const [oid, nid] of imap) {
    const it = JSON.parse(JSON.stringify(state.items[oid]));
    it.id = nid; it.boardId = map.get(it.boardId); delete it.u;
    if (it.columnId) it.columnId = imap.get(it.columnId) || null;
    if (it.children) it.children = it.children.map(c => imap.get(c)).filter(Boolean);
    if (it.type === 'board' && map.has(it.ref)) it.ref = map.get(it.ref);
    state.items[nid] = it;
  }
  for (const a of Object.values(state.arrows)) if (imap.has(a.from) && imap.has(a.to)) {
    const id = uid(); state.arrows[id] = { ...a, id, from: imap.get(a.from), to: imap.get(a.to), boardId: map.get(a.boardId), u: undefined };
  }
  // cartão no quadro-pai, ao lado do original
  const card = Object.values(state.items).find(i => i.type === 'board' && i.ref === bid && i.boardId === src.parentId);
  if (src.parentId) {
    const nid = uid(), base = card || { x: 0, y: 0, columnId: null };
    state.items[nid] = { id: nid, boardId: src.parentId, type: 'board', ref: map.get(bid), x: base.x + 120, y: base.y, w: 90, color: COLORS[0] };
    if (card?.columnId && state.items[card.columnId]) { const col = state.items[card.columnId]; state.items[nid].columnId = col.id; col.children.splice(col.children.indexOf(card.id) + 1, 0, nid); }
  }
  touch(); openBoard(map.get(bid)); toast('Quadro duplicado');
}
function openTemplates() { $('#tpl-dlg').showModal(); }
$('#tpl-dlg').addEventListener('click', e => {
  const k = e.target.closest('[data-tpl]')?.dataset.tpl;
  if (k) { $('#tpl-dlg').close(); newFromTemplate(k); }
  if (e.target.id === 'tpl-cancel' || e.target === $('#tpl-dlg')) { e.preventDefault(); $('#tpl-dlg').close(); }
});
$('#btn-new-trip').onclick = openTemplates;
$('#trip-chip').onclick = openTripDates;
$('#guide-btn').onclick = () => window.WanderGuide?.open();
$('#map-btn').onclick = () => window.WanderMap?.open();
$('#trip-save').onclick = e => {
  e.preventDefault(); const b = state.boards[current]; const dlg = $('#trip-dlg');
  b.tripStart = dlg.querySelector('#trip-start').value || undefined;
  b.tripEnd = dlg.querySelector('#trip-end').value || undefined;
  if (b.tripStart && b.tripEnd && b.tripEnd < b.tripStart) [b.tripStart, b.tripEnd] = [b.tripEnd, b.tripStart];
  fillItineraryDates(b);
  window.WanderTrips?.datesChanged(b.id);
  touch(); dlg.close(); render();
};
$('#trip-cancel').onclick = e => { e.preventDefault(); $('#trip-dlg').close(); };
$('#menu').addEventListener('click', async e => {
  const act = e.target.dataset.act; if (!act || act.startsWith('m-')) return;
  $('#menu').hidden = true;
  if (act === 'sync') return window.CadernoSync?.open();
  if (act === 'home') return showHome();
  if (act === 'duplicate' && current) return duplicateBoard(current);
  if (act === 'share' && current) return window.WanderShare?.open(current);
  if (act === 'open-shared') { window.WanderShare?.open(null); $('#share-dlg .sh-guest').hidden = false; return; }
  if (act === 'export') {
    const images = {};
    const refs = new Set();
    for (const it of Object.values(state.items)) { if (it.img) refs.add(it.img); if (it.fileId) refs.add(it.fileId); }
    for (const b of Object.values(state.boards)) if (b.cover) refs.add(b.cover);
    for (const r of refs) images[r] = await getImage(r);
    const blob = new Blob([JSON.stringify({ ...state, images })], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
    a.download = `wanderboard-${new Date().toISOString().slice(0, 10)}.json`; a.click();
  }
  if (act === 'import') $('#file-backup').click();
  if (act === 'trip') openTemplates();
  if (act === 'paste') pasteFromClipboard();
  if (act === 'dates' && current) openTripDates();
  if (act === 'guide' && current) window.WanderGuide?.open();
  if (act === 'map' && current) window.WanderMap?.open();
  if (act === 'rename' && current) {
    const b = state.boards[current], t = prompt('Nome do quadro:', b.title);
    if (t) { b.title = t; touch(); render(); }
  }
  if (act === 'delete-board' && current) {
    const b = state.boards[current];
    if (b.kind === 'home') return toast('O Início não pode ser apagado');
    if (!confirm(`Apagar "${b.title}" e tudo o que tem dentro?`)) return;
    const parent = b.parentId;
    for (const it of Object.values(state.items)) if (it.type === 'board' && it.ref === b.id) delete state.items[it.id];
    deleteBoardDeep(b.id);
    if (!Object.keys(state.boards).length) state = emptyState();
    touch(); parent && state.boards[parent] ? openBoard(parent) : showHome();
  }
});
$('#file-backup').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    if (!data.boards || !data.items) throw new Error('formato');
    if (!confirm('Substituir tudo o que está nesta app pelo conteúdo da cópia?')) return;
    const images = data.images || {}; delete data.images;
    for (const [id, d] of Object.entries(images)) if (d) { imgCache.set(id, d); await dbSet(id, d, 'img'); }
    state = data; state.arrows ||= {}; touch(); showHome();
  } catch { alert('Este ficheiro não é uma cópia de segurança válida.'); }
};
window.addEventListener('hashchange', () => {
  if (!state) return;                          // ainda a arrancar: o arranque lê o endereço
  const id = location.hash.slice(1);
  if (id && state.boards[id] && id !== current) openBoard(id);
  if (!id && state.boards[current]?.kind !== 'home') showHome();
});

/* ---------- arranque ---------- */
(async function init() {
  // Se a leitura falhar, nunca arrancar vazio: isso gravaria um quadro em branco por cima dos dados.
  for (let n = 0; ; n++) {
    try { state = await dbGet('state'); break; }
    catch (e) {
      console.error(e); dbConn = null;
      if (n === 4) { setStatus('Erro ao abrir os dados'); toast('Não consegui ler os dados deste aparelho. Fecha a app por completo e volta a abrir: nada foi apagado.'); return; }
      await new Promise(r => setTimeout(r, 300 * (n + 1)));
    }
  }
  if (!state) { state = emptyState(); }
  if (!EMBED) takePending();
  stamp(); if (!EMBED) { await dbSet('state', state); localStorage.removeItem(PENDING); }
  if (ensureHome()) touch();
  const h = location.hash.slice(1);
  if (h && state.boards[h]) openBoard(h); else showHome();
  if ('serviceWorker' in navigator && !EMBED) {
    const had = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) toast('Versão nova pronta: aparece quando voltares a abrir a app'); });
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  if (!EMBED) navigator.storage?.persist?.().catch(() => {});   // pedir ao sistema para não apagar os dados com pouco espaço
  drainShared();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) drainShared(); });
  window.addEventListener('online', () => setStatus('Guardado'));
  window.addEventListener('offline', () => setStatus('Offline · guardado neste aparelho'));
})();

/* API mínima para módulos seguintes (importador, sincronização, viagens) */
window.Caderno = {
  get state() { return state; }, set state(s) { state = s; },
  touch, render: () => render(), homeId, safeHTML, safeUrl, openBoard, showHome, uid, addItem,
  setStatus, imageProgress, showImage, resetSnapshot, stamp, adopt, putImage, getImage, dbGet, dbSet, dbKeys, imgCache,
  get current() { return current; }, readImage, undo, redo, focusItem, centerSpot, addToInbox, inboxId, itemsOf, boardPath, guessHeight, quietly, toast,
  resetUndo() { undoStack.length = redoStack.length = 0; }
};
$('#btn-paste-home').onclick = () => pasteFromClipboard();
$('#tb-paste').onclick = () => pasteFromClipboard();
$('#tb-more').onclick = e => { e.stopPropagation(); $('#toolbar').classList.toggle('open'); };
document.addEventListener('pointerdown', e => { if (!e.target.closest('#toolbar')) $('#toolbar').classList.remove('open'); });
$('#toolbar').addEventListener('click', e => { if (e.target.closest('[data-add],[data-tool],#tb-paste')) $('#toolbar').classList.remove('open'); });
$('#status').onclick = () => { if ($('#status').classList.contains('need') || $('#status').matches('.err, [data-short="Rede fraca"]')) window.CadernoSync?.syncNow(true); else window.CadernoSync?.open(); };
