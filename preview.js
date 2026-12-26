/* Pré-visualização de links: título e fotografia, pedidos diretamente ao site do próprio link (sem serviços pelo meio).
   A fotografia fica guardada como qualquer outra imagem da app: aparece sem internet e segue na sincronização. */
'use strict';
(function () {
  const tried = new Map();          // links que falharam nesta sessão: não insistir
  const oembed = base => async u => { const r = await getJSON(base + '?format=json&url=' + encodeURIComponent(u.href)); return { title: r.title, thumb: r.thumbnail_url, by: r.author_name }; };
  async function getJSON(url) {
    const ac = new AbortController(), t = setTimeout(() => ac.abort(), 8000);
    try { const r = await fetch(url, { signal: ac.signal, credentials: 'omit' }); if (!r.ok) throw Object.assign(new Error('HTTP ' + r.status), { gone: r.status >= 400 && r.status < 429 }); return await r.json(); } finally { clearTimeout(t); }
  }
  const ytId = u => u.hostname === 'youtu.be' ? u.pathname.slice(1, 12) : u.searchParams.get('v') || u.pathname.match(/^\/(?:shorts|embed|live)\/([\w-]{11})/)?.[1];
  const SOURCES = [
    [/^(www\.|m\.|music\.)?youtube\.com$|^youtu\.be$/, async u => {
      const id = ytId(u); if (!/^[\w-]{11}$/.test(id || '')) return null;
      const r = await getJSON('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + id));
      return { title: r.title, by: r.author_name, thumb: `https://i.ytimg.com/vi/${id}/hqdefault.jpg` };
    }],
    [/^(www\.)?vimeo\.com$/, oembed('https://vimeo.com/api/oembed.json')],
    [/^open\.spotify\.com$/, oembed('https://open.spotify.com/oembed')],
    [/^(www\.)?tiktok\.com$/, oembed('https://www.tiktok.com/oembed')],
    [/^[a-z-]+\.(m\.)?wikipedia\.org$/, async u => {
      const name = u.pathname.match(/^\/wiki\/([^/]+)/)?.[1]; if (!name) return null;
      const r = await getJSON(`https://${u.hostname.replace('.m.', '.')}/api/rest_v1/page/summary/${name}`);
      return { title: r.title, by: r.description, thumb: r.thumbnail?.source };
    }],
    [/^([a-z]{2}\.|www\.)?pinterest\.[a-z.]+$/, async u => {
      const id = u.pathname.match(/^\/pin\/(?:[^/]*--)?(\d+)/)?.[1]; if (!id) return null;
      const p = (await getJSON('https://widgets.pinterest.com/v3/pidgets/pins/info/?pin_ids=' + id)).data?.[0]; if (!p || p.error) return null;
      const im = p.images || {};
      return { title: (p.rich_metadata?.title || p.description || '').trim().slice(0, 140), thumb: (im['564x'] || im['474x'] || im['237x'])?.url?.replace(/\/237x\//, '/564x/') };
    }],
    [/^(www\.|maps\.)?google\.[a-z.]+$/, async u => {                       // o nome do lugar já vem no próprio endereço
      const n = u.pathname.match(/^\/maps\/(?:place|search)\/([^/@]+)/)?.[1] || (/^\/maps/.test(u.pathname) && u.searchParams.get('query')); if (!n) return null;
      let t = n; try { t = decodeURIComponent(n); } catch {} return { title: t.replace(/\+/g, ' '), by: 'Google Maps' };
    }]
  ];
  const parse = url => { try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u : null; } catch { return null; } };
  const sourceOf = u => u && SOURCES.find(s => s[0].test(u.hostname))?.[1];
  const hostOf = u => u.hostname.replace(/^www\./, '');

  async function keepPhoto(url) {
    try {
      const r = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' }); if (!r.ok) return null;
      const b = await r.blob(); if (!/^image\//.test(b.type)) return null;
      return await putImage(await readImage(b));
    } catch { return null; }
  }
  async function enrich(it) {
    const u = parse(it.url), src = sourceOf(u); if (!src) return;
    const url = it.url; let d;
    try { d = await src(u); }
    catch (e) { if (!e.gone) { tried.set(it.id + url, Date.now()); return; } d = null; }      // sem rede: tenta mais tarde
    const thumb = d?.thumb && safeUrl(d.thumb), img = thumb && !it.img ? await keepPhoto(thumb) : null;
    const now = state.items[it.id]; if (!now || now.url !== url) return;                       // apagado ou mudado entretanto
    quietly([it.id], () => {
      now.pv = 1;
      if (!d) return;
      const t = (now.title || '').trim();
      if (d.title && (!t || t === hostOf(u) || t === u.hostname)) now.title = d.title;
      if (d.by && !now.note) now.note = d.by;
      if (img) now.img = img; else if (thumb && !now.img) now.thumb = thumb;
    });
    const el = document.querySelector(`.item[data-id="${CSS.escape(it.id)}"]`);
    if (el && !el.contains(document.activeElement)) { el.replaceWith(renderItem(now)); drawArrows(); }
  }
  let running = false;
  async function run() {
    if (running || !state || !current || !navigator.onLine || document.hidden) return; running = true;
    try {
      const bids = new Set([current]); for (const b of Object.values(state.boards)) if (b.kind === 'inbox') bids.add(b.id);
      const list = Object.values(state.items).filter(i => i.type === 'link' && !i.pv && bids.has(i.boardId) && sourceOf(parse(i.url)) && Date.now() - (tried.get(i.id + i.url) || 0) > 6e5);
      for (const it of list.slice(0, 12)) { if (picking || document.querySelector('.item.lifted')) break; await enrich(it); }
    } catch (e) { console.warn('links', e); } finally { running = false; }
  }
  let t = null; const soon = () => { clearTimeout(t); t = setTimeout(run, 600); };
  document.addEventListener('state-saved', soon); addEventListener('hashchange', soon); addEventListener('online', soon); addEventListener('load', () => setTimeout(run, 1500));
  window.WanderPreview = { run, sourceOf: x => !!sourceOf(parse(x)) };
})();
