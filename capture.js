/* Captura rápida: escrever, colar ou fotografar em poucos toques e guardar na Caixa de entrada, neste quadro ou na próxima viagem. */
'use strict';
(function () {
  const dlg = $('#cap-dlg'), txt = $('#cap-text'), to = $('#cap-to'), pics = $('#cap-pics'), file = $('#cap-file');
  const DRAFT = 'wanderboard.capture', DEST = 'wanderboard.captureTo';
  let files = [], busy = false;

  function nextTrip() {
    const now = Date.now() - 864e5;
    return Object.values(state.boards).map(b => ({ b, r: window.WanderGuide?.tripRange(b.id) })).filter(t => t.r && +t.r.end >= now).sort((a, b) => a.r.start - b.r.start)[0]?.b;
  }
  function fillTargets() {
    const here = state.boards[current], trip = nextTrip(), opts = [['inbox', 'Caixa de entrada']];
    if (here && here.kind !== 'inbox') opts.push(['here', 'Este quadro: ' + (here.title || 'Sem título')]);
    if (trip && trip.id !== current) opts.push(['trip:' + trip.id, 'Próxima viagem: ' + trip.title]);
    to.innerHTML = ''; for (const [v, t] of opts) to.add(new Option(t, v));
    const last = localStorage.getItem(DEST) || 'inbox', pick = opts.find(o => o[0].split(':')[0] === last); to.value = pick ? pick[0] : 'inbox';
  }
  function paintPics() {
    pics.innerHTML = '';
    files.forEach((f, i) => {
      const b = document.createElement('button'), im = document.createElement('img'); b.type = 'button'; b.title = 'Tirar esta fotografia'; b.setAttribute('aria-label', b.title);
      im.alt = ''; im.src = URL.createObjectURL(f); im.onload = () => URL.revokeObjectURL(im.src); b.append(im, '✕');
      b.onclick = () => { files.splice(i, 1); paintPics(); }; pics.appendChild(b);
    });
  }
  function open() {
    if (!state || dlg.open) return;
    document.activeElement?.blur?.(); files = []; paintPics(); fillTargets();
    txt.value = localStorage.getItem(DRAFT) || ''; dlg.showModal(); txt.focus();
  }
  /* cada captura fica no cartão que lhe convém: link, lista de tarefas ou nota */
  function parse(raw) {
    const t = raw.trim(), lines = t.split('\n').map(l => l.trim()).filter(Boolean), bullet = /^([-*•]|\[[ x]?\])\s+/i;
    if (!t) return null;
    if (lines.length && lines.every(l => bullet.test(l))) return ['todo', { title: '', tasks: lines.map(l => ({ id: uid(), text: l.replace(bullet, ''), done: /^\[x\]/i.test(l) })) }];
    const url = t.match(/https?:\/\/\S+/)?.[0];
    if (url && t.match(/https?:\/\/\S+/g).length === 1 && t.length - url.length < 200) {
      let host = url; try { host = new URL(url).hostname.replace(/^www\./, ''); } catch {}
      return ['link', { url, title: host, note: t.replace(url, '').trim() }];
    }
    return ['note', { html: esc(t).replace(/\n/g, '<br>') }];
  }
  async function save() {
    if (busy) return; const card = parse(txt.value); if (!card && !files.length) return txt.focus();
    busy = true;
    try {
      const imgs = []; for (const f of files) imgs.push(await putImage(await readImage(f)));
      const kind = to.value.split(':')[0], bid = kind === 'inbox' ? inboxId() : kind === 'trip' ? to.value.slice(5) : current, title = state.boards[bid].title;
      // no fim do quadro, para não tapar nada; no quadro aberto, no centro da vista
      const place = () => {
        if (bid === current && !listMode()) return centerSpot();
        const its = itemsOf(bid).filter(i => !i.columnId);
        if (kind === 'inbox') return { x: (its.length % 4) * 270, y: Math.floor(its.length / 4) * 300 };
        return { x: its.length ? Math.min(...its.map(i => i.x)) : 0, y: its.length ? Math.max(...its.map(i => i.y + guessHeight(i))) + 30 : 0 };
      };
      const prev = current;
      const put = (type, data) => { const p = place(); current = bid; try { Object.assign(addItem(type, p.x, p.y, {}), data); } finally { current = prev; } };
      if (card) put(card[0], card[1]);
      for (const img of imgs) put('image', { img });
      localStorage.setItem(DEST, kind); localStorage.removeItem(DRAFT); txt.value = ''; dlg.close(); touch(); render(); toast('Guardado em ' + title);
    } catch (e) { console.warn('captura', e); toast('Não consegui guardar. O texto continua aqui, tenta outra vez.'); }
    finally { busy = false; }
  }
  txt.addEventListener('input', () => localStorage.setItem(DRAFT, txt.value));
  txt.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); } });
  txt.addEventListener('paste', e => { const im = [...e.clipboardData.files].filter(f => f.type.startsWith('image/')); if (im.length) { e.preventDefault(); files.push(...im); paintPics(); } });
  $('#cap-save').onclick = save;
  $('#cap-cancel').onclick = () => { localStorage.removeItem(DRAFT); dlg.close(); };
  $('#cap-photo').onclick = () => file.click();
  file.onchange = () => { files.push(...file.files); file.value = ''; paintPics(); };
  $('#cap-paste').onclick = async () => {
    try { const t = await navigator.clipboard.readText(); if (!t) return toast('Não há texto copiado.'); txt.value += (txt.value ? '\n' : '') + t; localStorage.setItem(DRAFT, txt.value); txt.focus(); }
    catch { toast('Não consegui ler o que copiaste. Toca na caixa e escolhe Colar.'); }
  };
  $('#tb-capture').onclick = open;
  document.addEventListener('keydown', e => {
    if (e.key.toLowerCase() !== 'c' || e.metaKey || e.ctrlKey || e.altKey || e.target.isContentEditable || inField(e.target)) return;
    if (document.querySelector('dialog[open], #guide:not([hidden]), #tripapp:not([hidden]), #bmap:not([hidden])')) return;
    e.preventDefault(); open();
  });

  /* entradas deste menu */
  const menu = $('#menu'), themeBtn = menu.querySelector('[data-act=m-theme]'); themeBtn.textContent = WanderTheme.label();
  menu.addEventListener('click', e => {
    const a = e.target.dataset.act;
    if (a === 'm-capture') open();
    if (a === 'm-theme') { themeBtn.textContent = WanderTheme.next(); menu.hidden = false; }       // fica aberto para experimentar as três opções
    if (a === 'm-trash') window.WanderTrash.open();
  });
  window.WanderCapture = { open, parse };
})();
