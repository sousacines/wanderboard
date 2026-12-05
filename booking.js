/* Ler o texto de uma reserva (email de voo, hotel, comboio, carro, atividade) colado pela utilizadora
   e transformá-lo num resumo arrumado, com a data certa. Tudo local, nada sai do aparelho. */
'use strict';
(function () {
  const MONTHS = {
    jan: 0, janeiro: 0, january: 0, enero: 0, fev: 1, fevereiro: 1, feb: 1, february: 1, febrero: 1, mar: 2, março: 2, marco: 2, march: 2, marzo: 2,
    abr: 3, abril: 3, apr: 3, april: 3, mai: 4, maio: 4, may: 4, mayo: 4, jun: 5, junho: 5, june: 5, junio: 5, jul: 6, julho: 6, july: 6, julio: 6,
    ago: 7, agosto: 7, aug: 7, august: 7, set: 8, setembro: 8, sep: 8, sept: 8, september: 8, septiembre: 8, out: 9, outubro: 9, oct: 9, october: 9, octubre: 9,
    nov: 10, novembro: 10, november: 10, noviembre: 10, dez: 11, dezembro: 11, dec: 11, december: 11, dic: 11, diciembre: 11
  };
  const norm = t => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

  // todas as datas no texto, pela ordem em que aparecem
  function findDates(text, yearHint) {
    const out = [], t = norm(text);
    const push = (i, d, m, y) => {
      y = y ? (+y < 100 ? 2000 + +y : +y) : yearHint || new Date().getFullYear();
      const dt = new Date(y, m, +d, 12); if (!isNaN(dt) && dt.getDate() === +d) out.push({ i, date: dt });
    };
    let m;
    const re1 = /\b(\d{4})-(\d{2})-(\d{2})\b/g; while ((m = re1.exec(t))) push(m.index, m[3], +m[2] - 1, m[1]);
    const re2 = /\b(\d{1,2})[\/.](\d{1,2})[\/.](\d{2,4})\b/g; while ((m = re2.exec(t))) push(m.index, m[1], +m[2] - 1, m[3]);
    const mn = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join('|');
    const re3 = new RegExp(`\\b(\\d{1,2})(?:º|o)?\\s*(?:de\\s+)?(${mn})\\.?,?\\s*(?:de\\s+)?(\\d{4})?`, 'g');
    while ((m = re3.exec(t))) push(m.index, m[1], MONTHS[m[2]], m[3]);
    const re4 = new RegExp(`\\b(${mn})\\.?\\s+(\\d{1,2}),?\\s*(\\d{4})?`, 'g');
    while ((m = re4.exec(t))) push(m.index, m[2], MONTHS[m[1]], m[3]);
    return out.sort((a, b) => a.i - b.i).filter((x, k, arr) => !k || x.date - arr[k - 1].date || x.i - arr[k - 1].i > 12);
  }
  const times = t => [...t.matchAll(/\b([01]?\d|2[0-3])[:h]([0-5]\d)\b/g)].map(m => m[1].padStart(2, '0') + ':' + m[2]);
  const field = (t, labels) => {
    const re = new RegExp(`(?:${labels})\\s*[:#]?\\s*([^\\n]{2,120})`, 'i'); const m = t.match(re); return m ? m[1].trim() : '';
  };

  function detectType(t) {
    const n = norm(t);
    const score = {
      Voo: /\b(voo|flight|vuelo|embarque|boarding|aeroporto|airport|gate|porta de embarque|terminal)\b/.test(n) * 2 + /\b[a-z]{2}\s?\d{3,4}\b/i.test(t) + /\([A-Z]{3}\)|\b[A-Z]{3}\s*(→|-|–|>|to)\s*[A-Z]{3}\b/.test(t) * 2,
      Alojamento: /\b(check-?in|check-?out|hotel|hostel|alojamento|estadia|noites?|nights?|quarto|room|airbnb|booking\.com|apartamento|pousada)\b/.test(n) * 2,
      Transporte: /\b(comboio|train|tren|autocarro|bus|ferry|ferri|transfer|cp\.pt|renfe|flixbus|alsa|aluguer|rent ?a ?car|levantamento|pick-?up)\b/.test(n) * 2,
      Atividade: /\b(bilhete|ticket|entrada|tour|visita|excursao|getyourguide|viator|museu|museum|reserva de mesa|restaurante)\b/.test(n) * 1.5
    };
    return Object.entries(score).sort((a, b) => b[1] - a[1])[0][1] ? Object.entries(score).sort((a, b) => b[1] - a[1])[0][0] : 'Nota';
  }

  function parse(text, yearHint) {
    const t = text.replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
    const type = detectType(t), dates = findDates(t, yearHint), hrs = times(t);
    let code = '';
    for (const m of t.matchAll(/(?:c[oó]digo de reserva|localizador|n\.?º? ?(?:de )?(?:reserva|confirma[cç][aã]o)|confirma[cç][aã]o|confirmation(?: number| code)?|booking (?:reference|number|id)|reserva n\.?º|pnr|refer[eê]ncia)\s*[:#]?\s*([A-Z0-9][A-Z0-9.\-]{3,})/gi)) {
      if (/\d/.test(m[1]) || m[1] === m[1].toUpperCase()) { code = m[1]; break; }
    }
    const lines = [];
    let title = '', start = dates[0]?.date || null, end = null, address = '';
    if (type === 'Voo') {
      const fl = (t.match(/\b([A-Z]{2}|[A-Z]\d|\d[A-Z])\s?(\d{2,4})\b(?![:h]\d)/) || []);
      const ap = [...t.matchAll(/\(([A-Z]{3})\)|\b([A-Z]{3})\s*(?=→|-|–|>|to\b)|(?:→|–|>|to)\s*([A-Z]{3})\b/g)].map(m => m[1] || m[2] || m[3]).filter(x => !/^(THE|AND|FOR|VOO|PDF|EUR|USD|TAP)$/.test(x));
      const route = [...new Set(ap)].slice(0, 2);
      title = [fl[0] ? fl[1] + ' ' + fl[2] : '', route.length === 2 ? route.join(' → ') : ''].filter(Boolean).join(' · ') || 'Voo';
      if (hrs[0]) lines.push(`<b>Partida:</b> ${hrs[0]}${route[0] ? ' (' + route[0] + ')' : ''}`);
      if (hrs[1]) lines.push(`<b>Chegada:</b> ${hrs[1]}${route[1] ? ' (' + route[1] + ')' : ''}`);
      const seat = field(t, 'lugar|seat|asiento'); if (seat) lines.push(`<b>Lugar:</b> ${seat.slice(0, 20)}`);
      const bag = field(t, 'bagagem|baggage|equipaje'); if (bag) lines.push(`<b>Bagagem:</b> ${bag.slice(0, 60)}`);
    } else if (type === 'Alojamento') {
      title = field(t, 'hotel|alojamento|propriedade|property|accommodation|hostel|apartamento') || (t.split('\n').find(l => /hotel|hostel|lodge|inn|apart|pousada|casa/i.test(l)) || '').trim() || 'Alojamento';
      address = field(t, 'morada|endere[cç]o|address|direcci[oó]n|localiza[cç][aã]o');
      const ci = field(t, 'check-?in|entrada|chegada|arrival'), co = field(t, 'check-?out|sa[ií]da|departure');
      const dci = findDates(ci, yearHint)[0]?.date, dco = findDates(co, yearHint)[0]?.date;
      start = dci || dates[0]?.date || null; end = dco || (dates[1]?.date > start ? dates[1].date : null);
      if (address) lines.push(`<b>Morada:</b> ${address}`);
      if (ci) lines.push(`<b>Check-in:</b> ${ci.slice(0, 60)}`);
      if (co) lines.push(`<b>Check-out:</b> ${co.slice(0, 60)}`);
      if (start && end) { const n = Math.round((end - start) / 864e5); if (n > 0) lines.push(`<b>Noites:</b> ${n}`); }
      const phone = field(t, 'telefone|phone|tel[eé]fono'); if (phone) lines.push(`<b>Telefone:</b> ${phone.slice(0, 30)}`);
    } else {
      title = t.split('\n').map(l => l.trim()).find(l => l.length > 3 && l.length < 90 && /\s/.test(l) && !/^(ol[aá]|hello|hi|caro|dear|obrigad|thank)|confirm|reserva est|booking is|your (booking|order)|^(date|data|fecha)\b/i.test(l)) || type;
      if (hrs[0]) lines.push(`<b>Hora:</b> ${hrs.slice(0, 2).join(' – ')}`);
      const place = field(t, 'local|ponto de encontro|meeting point|morada|address|partida|from|origem'); if (place) lines.push(`<b>Local:</b> ${place.slice(0, 90)}`);
    }
    if (code) lines.push(`<b>Reserva:</b> ${code}`);
    const price = (t.match(/(?:total|pre[cç]o|price|importe|valor)[^\n\d€$]{0,20}([€$£]?\s?\d[\d.,]*\s?(?:€|eur|usd|\$|£)?)/i) || [])[1];
    if (price) lines.push(`<b>Valor:</b> ${price.trim()}`);
    const url = (t.match(/https?:\/\/\S+/) || [])[0];
    const html = `<b>${title.replace(/</g, '&lt;')}</b>` + (lines.length ? '<br>' + lines.join('<br>') : '') + (url ? `<br><a href="${url.replace(/"/g, '%22')}">Ver reserva</a>` : '');
    return { type, title, start, end, html, address, raw: t };
  }
  window.WanderBooking = { parse, findDates };
})();
