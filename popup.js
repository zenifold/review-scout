const $ = (id) => document.getElementById(id);
const state = { result: null, progress: null, tab: 'history', tf: 'last12m', cmp: 'last12m', companies: {}, page: null, showStale: false, viewing: null };

// Build DOM nodes. Review text comes from the web, so it is only ever set as text.
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) if (kid !== false && kid != null) el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  return el;
}

const avg = (list) => {
  const r = list.map((x) => x.rating).filter((x) => x != null);
  return r.length ? r.reduce((a, b) => a + b, 0) / r.length : null;
};

function ageText(days) {
  if (days == null) return '';
  if (days < 1) return 'today';
  if (days < 14) return `${Math.round(days)} days ago`;
  if (days < 60) return `${Math.round(days / 7)} weeks ago`;
  if (days < 700) return `${Math.round(days / 30)} months ago`;
  return `${Math.round(days / 365)} years ago`;
}

// ---- rendering ----

const SVG_NS = 'http://www.w3.org/2000/svg';
function icon(d) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', d);
  svg.append(path);
  return svg;
}
const DOWNLOAD = 'M12 3v12m0 0-4-4m4 4 4-4M4 17v3h16v-3';
const GEAR = 'M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z';

const spinner = () => h('span', { class: 'spinner' });

function stars(n) {
  const full = Math.max(0, Math.min(5, Math.round(n || 0)));
  return h('span', { class: 'glyph', 'aria-label': `${n} stars` },
    h('span', { class: 'on' }, '★'.repeat(full)), h('span', { class: 'off' }, '★'.repeat(5 - full)));
}

const card = (title, desc, ...body) =>
  h('section', { class: 'card' },
    h('div', { class: 'card-head' }, h('h3', {}, title), desc && h('p', {}, desc)),
    h('div', { class: 'card-body' }, ...body));

const stat = (label, value, sub) =>
  h('div', { class: 'stat' },
    h('div', { class: 'stat-label' }, label),
    h('div', { class: 'stat-value' }, value),
    h('div', { class: 'stat-sub' }, sub || '\u00a0'));

const progress = (pct, kind) =>
  h('div', { class: 'progress' }, h('div', { class: 'progress-fill ' + (kind || ''), style: `width:${Math.max(0, Math.min(100, pct))}%` }));

function starRows(counts, total) {
  const max = Math.max(1, ...Object.values(counts));
  return h('div', { class: 'rows' }, [5, 4, 3, 2, 1].map((s) => {
    const c = counts[s] || 0;
    return h('div', { class: 'row' },
      h('span', { class: 'k' }, `${s} ★`),
      progress((c / max) * 100, s <= 2 ? 'neg' : ''),
      h('span', { class: 'v' }, c.toLocaleString()),
      h('span', { class: 'p' }, `${total ? Math.round((c / total) * 100) : 0}%`));
  }));
}

// ---- which page is open ----

const MAPS_URL = /^https:\/\/www\.google\.[a-z.]+\/maps/;
const placeId = (url) => (/!1s(0x[0-9a-f]+:0x[0-9a-f]+)/i.exec(url || '') || [])[1] || '';
const norm = (t) => String(t || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// Reads the business the active Maps tab is showing. null when the active tab is not Google Maps.
async function readPage() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !MAPS_URL.test(tab.url || '')) return (state.page = null);
  state.page = {
    id: placeId(tab.url),
    name: (tab.title || '').replace(/\s*-\s*Google Maps\s*$/i, '').trim(),
  };
  return state.page;
}

// Does the saved scrape belong to the business open in the active tab?
function resultMatchesPage(r) {
  if (!state.page) return true; // not on Maps (for example, exporting later): show what we have
  const rid = placeId(r.url);
  if (state.page.id && rid) return state.page.id === rid;
  const a = norm(state.page.name);
  const b = norm(r.business);
  return !a || !b || a.includes(b) || b.includes(a);
}

const isStale = () => !!(state.result && !state.showStale && !resultMatchesPage(state.result));

function renderStatus() {
  const p = state.progress;
  const el = $('status');
  const live = !!(p && p.running && Date.now() - p.at < 90000);
  el.replaceChildren();
  const hideOld = isStale() && !live && !(p && p.error);
  if (p && p.text && !hideOld) el.append(...(live ? [spinner()] : []), h('span', {}, p.text));
  el.className = 'alert' + (hideOld ? '' : p && p.error ? ' error' : p && !p.running && /^Done/.test(p.text) ? ' ok' : '');
  const run = $('run');
  run.disabled = live;
  run.replaceChildren(...(live ? [spinner(), 'Working...'] : ['Scrape this page']));
}

function renderSet(reviews) {
  const a = avg(reviews);
  const withText = reviews.filter((r) => r.text).length;
  const ages = reviews.map((r) => r.ageDays).filter((x) => x != null);
  const counts = {};
  [1, 2, 3, 4, 5].forEach((s) => (counts[s] = reviews.filter((r) => Math.round(r.rating) === s).length));
  return h('div', { class: 'reviews', style: 'gap:14px' },
    h('div', { class: 'stats' },
      stat('Reviews', reviews.length, `${withText} with text`),
      stat('Average rating', a == null ? '-' : `${a.toFixed(1)} ★`),
      stat('Newest', ages.length ? ageText(Math.min(...ages)) : '-'),
      stat('Oldest', ages.length ? ageText(Math.max(...ages)) : '-')),
    card('Rating spread', 'Stars in this group of reviews', starRows(counts, reviews.length)),
    h('div', { class: 'section-label' }, 'Reviews'),
    reviews.length
      ? h('div', { class: 'reviews' }, reviews.map((x) =>
          h('article', { class: 'review' },
            h('div', { class: 'review-head' },
              h('div', { class: 'who' }, stars(x.rating), h('span', { class: 'author' }, x.author || 'Anonymous')),
              h('span', { class: 'when' }, x.ownerReply && h('span', { class: 'tag', title: x.ownerReply.text }, 'Owner replied'), x.date)),
            h('p', { class: x.text ? '' : 'muted' }, x.text || 'No text'))))
      : h('div', { class: 'empty' }, 'No reviews found.'));
}

function renderListing(r) {
  const l = r.listing || {};
  const parts = [];
  const none = h('div', { class: 'empty' }, 'Not found on this page.');

  const ov = l.overview;
  if (ov) {
    const row = (k, v) => (v == null || v === '' || (Array.isArray(v) && !v.length) ? null : [h('dt', {}, k), h('dd', {}, v)]);
    const hoursNode = ov.hours
      ? h('div', {}, ov.hoursSummary && h('div', {}, ov.hoursSummary), ov.hours.map((d) => h('div', { class: 'sub' }, `${d.day}: ${d.hours}`)))
      : ov.hoursSummary;
    const site = ov.website && /^https?:/i.test(ov.website.url || '')
      ? h('a', { href: ov.website.url, target: '_blank', rel: 'noreferrer' }, ov.website.text || ov.website.url)
      : null;
    parts.push(card('Business details', 'From the Overview tab',
      h('dl', { class: 'kv' },
        row('Category', ov.category), row('Address', ov.address), row('Phone', ov.phone), row('Website', site),
        row('Hours', hoursNode), row('Price', ov.price), row('Plus code', ov.plusCode),
        row('Features', ov.attributes && ov.attributes.join(', ')),
        row('Location', ov.coordinates && `${ov.coordinates.lat}, ${ov.coordinates.lng}`))));

    parts.push(card('People also search for', 'Other places Google links to from this listing',
      ov.peopleAlsoSearch.length
        ? h('div', { class: 'tbl-wrap' }, h('table', { class: 'dtable' },
            h('thead', {}, h('tr', {}, h('th', {}, 'Place'), h('th', {}, 'Type'), h('th', { class: 'r' }, 'Rating'), h('th', { class: 'r' }, 'Reviews'))),
            h('tbody', {}, ov.peopleAlsoSearch.map((p) =>
              h('tr', {}, h('td', {}, p.name), h('td', {}, p.category || '-'),
                h('td', { class: 'r' }, p.rating == null ? '-' : `${p.rating} ★`), h('td', { class: 'r' }, fmtN(p.reviews)))))))
        : h('div', { class: 'empty' }, 'Not found on this page.')));

  }

  const sb = l.starBreakdown;
  parts.push(card('Star breakdown',
    sb ? `${sb.totalReviews.toLocaleString()} reviews in total, rated ${sb.displayedRating ?? sb.computedRating ?? '-'} ★` : 'All reviews for this business',
    sb ? starRows(sb.stars, sb.totalReviews) : none));

  parts.push(card('Topics', "Google's review topic chips, with the number of reviews that mention each",
    l.topics && l.topics.length
      ? h('div', { class: 'badges' }, l.topics.map((t) => h('span', { class: 'badge' }, t.topic, h('b', {}, t.mentions))))
      : none));

  return h('div', { class: 'reviews', style: 'gap:14px' }, parts);
}

const fmtN = (n) => (n == null ? '-' : Number(n).toLocaleString());
const fmtPct = (n) => (n == null ? '-' : `${n}%`);
const fmtSigned = (n, unit = '') => (n == null ? '-' : `${n > 0 ? '+' : ''}${n}${unit}`);

function sentimentBar(p) {
  if (!p || !p.count) return h('div', { class: 'stack' });
  return h('div', { class: 'stack', title: `${p.pctPositive}% positive, ${p.pctNeutral}% neutral, ${p.pctNegative}% negative` },
    h('i', { class: 'p', style: `width:${p.pctPositive}%` }),
    h('i', { class: 'n', style: `width:${p.pctNeutral}%` }),
    h('i', { class: 'x', style: `width:${p.pctNegative}%` }));
}

function periodTags(p) {
  return [
    p.precision === 'approximate' && h('span', { class: 'tag', title: "Google's relative dates are too coarse to place every review exactly in this period." }, 'approx.'),
    !p.complete && h('span', { class: 'tag warn', title: 'The scan stopped before it reached the start of this period, so the count is too low.' }, 'partial'),
  ];
}

const FOOTNOTE = h('p', { class: 'foot' },
  h('b', {}, 'How to read this. '),
  'Sentiment comes from star ratings: 4 and 5 stars are positive, 3 is neutral, 1 and 2 are negative. Net is % positive minus % negative. ',
  'Google shows only relative dates like "3 months ago", so counts are rough. "approx." means many reviews sit on the edge of the period. ',
  'Anything older than 12 months is only dated to the year.');

function renderTrends(r) {
  const an = Periods.analyze(r);
  const tfs = Periods.timeframes(new Date(r.scrapedAt));
  if (!tfs[state.tf]) state.tf = 'last12m';
  const cov = an.coverage;
  const all = an.allTime;
  const parts = [];

  parts.push(h('div', { class: 'stats' },
    stat('All reviews', fmtN(all && all.count), "Google's total"),
    stat('Rating', all ? `${all.displayedRating ?? all.avgRating} ★` : '-', 'all time'),
    stat('Positive', fmtPct(all && all.pctPositive), '4 and 5 stars'),
    stat('Negative', fmtPct(all && all.pctNegative), '1 and 2 stars')));

  if (!r.history || !r.history.length) {
    parts.push(h('div', { class: 'alert warn' }, 'No review history was collected, so timeframes are unavailable. See the notes above.'));
    return h('div', { class: 'reviews', style: 'gap:14px' }, parts);
  }

  parts.push(h('div', { class: 'foot' },
    `Read ${fmtN(cov.scanned)}${cov.totalReviews ? ` of ${fmtN(cov.totalReviews)}` : ''} reviews, back about ${cov.oldestReadMonths} months` +
    (cov.reachedEnd ? ' (the whole list).' : '.')));

  if (an.ownerReplies) {
    const o = an.ownerReplies;
    parts.push(h('div', { class: 'foot' },
      h('b', {}, 'Owner replies. '),
      `${o.all.pct}% of the ${fmtN(o.all.reviews)} reviews read have a reply` +
      (o.negative.reviews ? `, and ${o.negative.pct}% of the ${fmtN(o.negative.reviews)} reviews rated 1 or 2 stars.` : '.')));
  }

  const periods = tfs[state.tf].periods.map((d) => an.periods[d.key]).filter(Boolean);
  const rows = periods.map((p) =>
    h('tr', {},
      h('td', {}, p.label, periodTags(p), h('span', { class: 'sub' }, `${p.from} to ${p.to}`)),
      h('td', { class: 'r' }, fmtN(p.count)),
      h('td', { class: 'r' }, p.avgRating == null ? '-' : `${p.avgRating} ★`),
      h('td', {}, sentimentBar(p)),
      h('td', { class: 'r pos' }, fmtPct(p.pctPositive)),
      h('td', { class: 'r neg' }, fmtPct(p.pctNegative)),
      h('td', { class: 'r' }, fmtSigned(p.net))));
  if (state.tf === 'yoy' && an.yoy) {
    rows.push(h('tr', { class: 'delta' },
      h('td', {}, 'Change vs previous 12 months'),
      h('td', { class: 'r' }, fmtSigned(an.yoy.countChangePct, '%')),
      h('td', { class: 'r' }, fmtSigned(an.yoy.ratingChange)),
      h('td', {}),
      h('td', { class: 'r' }),
      h('td', { class: 'r' }),
      h('td', { class: 'r' }, fmtSigned(an.yoy.netChange))));
  }

  parts.push(
    h('div', { class: 'tf' },
      h('div', { class: 'tabs-list', role: 'tablist' }, Object.entries(tfs).map(([key, t]) =>
        h('button', { class: 'tab', role: 'tab', 'aria-selected': String(state.tf === key), onclick: () => { state.tf = key; render(); } }, t.label)))),
    h('section', { class: 'card' }, h('div', { class: 'tbl-wrap' },
      h('table', { class: 'dtable' },
        h('thead', {}, h('tr', {},
          h('th', {}, 'Period'), h('th', { class: 'r' }, 'Reviews'), h('th', { class: 'r' }, 'Avg'),
          h('th', {}, 'Sentiment'), h('th', { class: 'r' }, 'Positive'), h('th', { class: 'r' }, 'Negative'), h('th', { class: 'r' }, 'Net'))),
        h('tbody', {}, rows)))),
    FOOTNOTE);
  return h('div', { class: 'reviews', style: 'gap:14px' }, parts);
}

function companyKey(r) {
  const id = (/!1s(0x[0-9a-f]+:0x[0-9a-f]+)/i.exec(r.url || '') || [])[1] || '';
  return `${r.business.toLowerCase()}|${id}`;
}

const scrapeKey = (key) => `scrape:${key}`;

// Keep every scrape: a small summary for the Compare table, and the full reviews under their own key
// so any company can be reopened or exported later.
async function ensureSaved(r) {
  if (!r) return;
  const key = companyKey(r);
  const have = state.companies[key];
  if (have && have.scrapedAt === r.scrapedAt && have.full) return;
  state.companies[key] = { key, business: r.business, url: r.url, scrapedAt: r.scrapedAt, analysis: Periods.analyze(r), full: true };
  await chrome.storage.local.set({ companies: state.companies, [scrapeKey(key)]: r });
}

async function loadSaved(key) {
  const got = await chrome.storage.local.get(scrapeKey(key));
  return got[scrapeKey(key)] || null;
}

async function openSaved(key) {
  const r = await loadSaved(key);
  if (!r) return;
  state.result = r;
  state.viewing = key;
  state.showStale = true;
  state.tab = 'history';
  renderStatus();
  render();
}

async function backToLatest() {
  const got = await chrome.storage.local.get('result');
  state.result = got.result || null;
  state.viewing = null;
  state.showStale = false;
  state.tab = 'history';
  renderStatus();
  render();
}

async function exportSaved(key) {
  const r = await loadSaved(key);
  if (r) exportJson(r);
}

async function exportAllSaved() {
  for (const c of Object.values(state.companies).filter((x) => x.full)) {
    await exportSaved(c.key);
    await new Promise((res) => setTimeout(res, 250)); // space the downloads out
  }
}

async function removeSaved(key) {
  delete state.companies[key];
  await chrome.storage.local.set({ companies: state.companies });
  await chrome.storage.local.remove(scrapeKey(key));
}

function renderCompare() {
  const list = Object.values(state.companies).sort((a, b) => a.business.localeCompare(b.business));
  const defs = Periods.allPeriods(new Date());
  if (!defs.some((d) => d.key === state.cmp)) state.cmp = 'last12m';
  if (!list.length) return h('div', { class: 'card dashed' }, h('strong', {}, 'Nothing to compare yet'), 'Scrape each company in turn. They are saved here automatically.');

  const days = list.map((c) => new Date(c.scrapedAt).getTime());
  const spread = (Math.max(...days) - Math.min(...days)) / 86400000;
  const rows = list.map((c) => {
    const a = c.analysis;
    const p = a.periods[state.cmp];
    return h('tr', {},
      h('td', { style: 'min-width:130px' }, c.business,
        h('span', { class: 'sub' }, `scraped ${new Date(c.scrapedAt).toLocaleDateString()}`),
        h('span', { class: 'row-actions' },
          c.full
            ? [h('button', { class: 'linkbtn', onclick: () => openSaved(c.key) }, 'Open'),
               h('button', { class: 'linkbtn', onclick: () => exportSaved(c.key) }, 'JSON')]
            : [h('span', { class: 'tag', title: 'Scraped before full scrapes were saved. Scrape it again to keep its reviews.' }, 'summary only'),
               /^https:\/\/www\.google\.[a-z.]+\/maps\//.test(c.url || '') && h('a', { class: 'linkbtn', href: c.url, target: '_blank', rel: 'noreferrer', title: 'Open this business on Google Maps, then scrape it again' }, 'Open in Maps')],
          h('button', { class: 'linkbtn', onclick: async () => { await removeSaved(c.key); render(); } }, 'Remove'))),
      h('td', { class: 'r' }, fmtN(a.allTime && a.allTime.count)),
      h('td', { class: 'r' }, a.allTime ? `${a.allTime.displayedRating ?? a.allTime.avgRating} ★` : '-'),
      h('td', { class: 'r' }, p ? fmtN(p.count) : '-', p ? periodTags(p) : null),
      h('td', { class: 'r' }, p && p.avgRating != null ? `${p.avgRating} ★` : '-'),
      h('td', {}, sentimentBar(p)),
      h('td', { class: 'r pos' }, fmtPct(p && p.pctPositive)),
      h('td', { class: 'r neg' }, fmtPct(p && p.pctNegative)),
      h('td', { class: 'r' }, fmtSigned(p && p.net)));
  });

  return h('div', { class: 'reviews', style: 'gap:14px' },
    spread > 7 && h('div', { class: 'alert warn' }, `These were scraped ${Math.round(spread)} days apart. Relative dates shift over time, so scrape them close together for a fair comparison.`),
    h('div', { class: 'tf' },
      h('label', { style: 'display:flex;flex-direction:row;align-items:center;gap:8px' }, 'Period',
        h('select', { onchange: (e) => { state.cmp = e.target.value; render(); } },
          defs.map((d) => h('option', { value: d.key, ...(d.key === state.cmp ? { selected: '' } : {}) }, d.label)))),
      h('div', { class: 'actions' },
        h('button', { class: 'btn sm', title: 'Download the JSON file for every saved company', onclick: exportAllSaved }, icon(DOWNLOAD), 'All JSONs'),
        h('button', { class: 'btn sm', title: 'One summary row per company and period. Opens in Excel.', onclick: exportCompareCsv }, icon(DOWNLOAD), 'Comparison CSV'))),
    h('section', { class: 'card' }, h('div', { class: 'tbl-wrap' },
      h('table', { class: 'dtable' },
        h('thead', {}, h('tr', {},
          h('th', {}, 'Company'), h('th', { class: 'r' }, 'All reviews'), h('th', { class: 'r' }, 'Rating'),
          h('th', { class: 'r' }, 'In period'), h('th', { class: 'r' }, 'Avg'), h('th', {}, 'Sentiment'),
          h('th', { class: 'r' }, 'Positive'), h('th', { class: 'r' }, 'Negative'), h('th', { class: 'r' }, 'Net'))),
        h('tbody', {}, rows)))),
    FOOTNOTE);
}

function render() {
  const r = state.result;
  const tabs = $('tabs');
  const out = $('out');
  const meta = $('meta');
  tabs.replaceChildren();
  meta.replaceChildren();
  out.replaceChildren();
  if (!r || isStale()) {
    const name = state.page && state.page.name;
    out.append(h('div', { class: 'card dashed' },
      h('strong', {}, r && name ? `Not scraped yet: ${name}` : 'No reviews yet'),
      r && name
        ? 'This page is a different business from your last scrape. Click "Scrape this page" to collect it.'
        : 'Open a business on Google Maps, then click "Scrape this page". Keep the Maps tab in front while it runs.',
      r && h('div', { style: 'margin-top:12px' },
        h('button', { class: 'btn sm', onclick: () => { state.showStale = true; renderStatus(); render(); } }, `View last scrape: ${r.business}`))));
    if (Object.keys(state.companies).length) {
      out.append(h('div', { class: 'section-label', style: 'margin:16px 0 8px' }, 'Companies already scraped'), renderCompare());
    }
    return;
  }
  meta.append(
    h('div', { class: 'biz' },
      h('h2', {}, r.business),
      h('p', {}, `Scraped ${new Date(r.scrapedAt).toLocaleString()}`)),
    ...r.notes.map((n) => h('div', { class: 'alert warn' }, n)));
  if (state.viewing) {
    meta.prepend(h('div', { class: 'alert' },
      h('span', {}, 'You are viewing a saved scrape, not the latest one.'),
      h('button', { class: 'btn sm', style: 'margin-left:auto', onclick: backToLatest }, 'Back to latest')));
  }

  const hist = r.history || [];
  const defs = [
    ['history', `All ${hist.length}`],
    ...(r.top.length ? [['top', `Top ${r.top.length}`]] : []),
    ...(r.negative.length ? [['neg', `Negative ${r.negative.length}`]] : []),
    ['trends', 'Trends'],
    ['compare', `Compare (${Object.keys(state.companies).length})`],
    ['listing', 'Listing'],
  ];
  tabs.append(
    h('div', { class: 'tabs-list', role: 'tablist' }, defs.map(([key, label]) =>
      h('button', { class: 'tab', role: 'tab', 'aria-selected': String(state.tab === key), onclick: () => { state.tab = key; render(); } }, label))),
    h('div', { class: 'actions' },
      h('button', { class: 'btn sm', title: 'Everything: reviews, listing details and timeframe numbers.', onclick: () => exportJson() }, icon(DOWNLOAD), 'JSON'),
      h('button', { class: 'btn sm', title: 'Reviews only, one row each. Opens in Excel.', onclick: () => exportCsv() }, icon(DOWNLOAD), 'CSV')));

  out.append(
    h('p', { class: 'foot', style: 'margin-bottom:12px' },
      h('b', {}, 'Which export? '),
      'JSON has everything: reviews, listing details and timeframe numbers. ',
      'CSV has the reviews only, for Excel. ',
      'The Comparison CSV on the Compare tab has one summary row per company. ',
      'Every scrape is saved, so you can reopen any company from the Compare tab.'));
  out.append(
    state.tab === 'listing' ? renderListing(r)
    : state.tab === 'trends' ? renderTrends(r)
    : state.tab === 'compare' ? renderCompare()
    : renderSet(state.tab === 'top' ? r.top : state.tab === 'neg' ? r.negative : hist));
}

// ---- actions ----

function download(name, text, type) {
  const blob = new Blob([text], { type });
  const a = h('a', { href: URL.createObjectURL(blob), download: name });
  a.click();
  URL.revokeObjectURL(a.href);
}

function fileBase(r) {
  const day = r.scrapedAt.slice(0, 10);
  return `${r.business.replace(/[^\w]+/g, '-').replace(/^-|-$/g, '')}-reviews-${day}`;
}

// Full export: business info, listing details, timeframe numbers, and every review with its stars.
function exportJson(r = state.result) {
  if (!r) return;
  const out = {
    business: r.business,
    url: r.url,
    scrapedAt: r.scrapedAt,
    notes: r.notes,
    listing: r.listing || null,
    analysis: Periods.analyze(r),
    topReviews: {
      description: "Google's 'Most relevant' sort, in the order shown.",
      count: r.top.length,
      avgRating: avg(r.top),
      reviews: r.top,
    },
    negativeReviews: {
      description: r.negMode === 'newest'
        ? 'Reviews rated 1 or 2 stars, most recent first.'
        : 'Reviews rated 1 or 2 stars, from the lowest-rated sort, most recent first.',
      count: r.negative.length,
      avgRating: avg(r.negative),
      reviews: r.negative,
    },
    history: {
      description: 'Every review read while scanning the Newest sort, newest first. ageDays is a lower bound and ageSpanDays is how wide Google\'s date label is.',
      count: (r.history || []).length,
      meta: r.historyMeta || null,
      reviews: r.history || [],
    },
  };
  download(`${fileBase(r)}.json`, JSON.stringify(out, null, 2), 'application/json');
}

function exportCsv(r = state.result) {
  if (!r) return;
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['set', 'rank', 'author', 'rating', 'date', 'age_days', 'text', 'owner_reply', 'owner_reply_date']];
  [['top', r.top], ['negative', r.negative], ['history', r.history || []]].forEach(([set, items]) =>
    items.forEach((x, i) => rows.push([set, i + 1, x.author, x.rating, x.date, x.ageDays, x.text, x.ownerReply && x.ownerReply.text, x.ownerReply && x.ownerReply.date])));
  download(`${fileBase(r)}.csv`, '﻿' + rows.map((row) => row.map(esc).join(',')).join('\r\n'), 'text/csv');
}

function exportCompareCsv() {
  const list = Object.values(state.companies);
  if (!list.length) return;
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['company', 'scraped_at', 'all_reviews', 'all_rating', 'period', 'from', 'to', 'reviews', 'avg_rating', 'pct_positive', 'pct_neutral', 'pct_negative', 'net', 'precision', 'complete']];
  for (const c of list) {
    const a = c.analysis;
    for (const p of Object.values(a.periods)) {
      rows.push([c.business, c.scrapedAt, a.allTime && a.allTime.count, a.allTime && (a.allTime.displayedRating ?? a.allTime.avgRating),
        p.label, p.from, p.to, p.count, p.avgRating, p.pctPositive, p.pctNeutral, p.pctNegative, p.net, p.precision, p.complete]);
    }
  }
  download(`review-scout-comparison-${new Date().toISOString().slice(0, 10)}.csv`, '\ufeff' + rows.map((row) => row.map(esc).join(',')).join('\r\n'), 'text/csv');
}

async function setError(text) {
  await chrome.storage.local.set({ progress: { text, running: false, error: true, at: Date.now() } });
}

async function start() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !/^https:\/\/www\.google\.[a-z.]+\/maps/.test(tab.url || '')) {
    return setError('Open a business listing on Google Maps in this window first.');
  }
  try {
    await chrome.storage.local.set({ progress: { text: 'Starting...', running: true, at: Date.now() } });
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
    const res = await chrome.tabs.sendMessage(tab.id, {
      type: 'run',
      options: { topN: $('topN').value, negN: $('negN').value, negMode: $('negMode').value, scanBackMonths: $('scanBack').value },
    });
    if (!res || !res.ok) await setError((res && res.error) || 'The page did not respond.');
  } catch (e) {
    await setError(`Could not start: ${e.message}`);
  }
}

// ---- settings ----

let pendingReset = null;

async function savedScrapeKeys() {
  const all = await chrome.storage.local.get(null);
  return Object.keys(all).filter((k) => k.startsWith('scrape:'));
}

async function doReset(kind) {
  if (kind === 'scrape') {
    await chrome.storage.local.remove(['result', 'progress']);
    state.result = null;
    state.progress = null;
  } else if (kind === 'companies') {
    await chrome.storage.local.remove(['companies', ...(await savedScrapeKeys())]);
    state.companies = {};
  } else {
    await chrome.storage.local.remove(['result', 'progress', 'companies', ...(await savedScrapeKeys())]);
    state.result = null;
    state.progress = null;
    state.companies = {};
  }
  state.showStale = false;
  state.viewing = null;
  state.tab = 'history';
  pendingReset = null;
  $('settings').hidden = true;
  renderStatus();
  render();
}

async function renderSettings() {
  const panel = $('settings');
  const bytes = await chrome.storage.local.getBytesInUse(null);
  const size = bytes > 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
  const items = [
    ['scrape', 'Clear this scrape', 'Removes the current reviews and listing details. Saved companies stay in Compare.'],
    ['companies', 'Clear saved companies', 'Empties the Compare tab and deletes the saved reviews for each company. The current scrape stays.'],
    ['all', 'Reset everything', 'Removes the current scrape and all saved companies.'],
  ];
  panel.replaceChildren(
    h('div', { class: 'pop-title' }, 'Reset data'),
    ...items.map(([kind, title, desc]) =>
      h('div', { class: 'pop-item' },
        h('b', {}, title),
        h('p', {}, desc),
        pendingReset === kind
          ? h('div', { class: 'pop-actions' },
              h('button', { class: 'btn sm danger', onclick: () => doReset(kind) }, 'Yes, delete'),
              h('button', { class: 'btn sm', onclick: () => { pendingReset = null; renderSettings(); } }, 'Cancel'))
          : h('div', { class: 'pop-actions' },
              h('button', { class: 'btn sm', onclick: () => { pendingReset = kind; renderSettings(); } }, title)))),
    h('div', { class: 'pop-foot' }, `Stored on this computer: ${size}. Export anything you need first.`));
}

function initSettings() {
  const btn = $('settingsBtn');
  const panel = $('settings');
  btn.append(icon(GEAR));
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    panel.hidden = !panel.hidden;
    pendingReset = null;
    if (!panel.hidden) renderSettings();
  });
  document.addEventListener('click', (e) => {
    if (!panel.hidden && !panel.contains(e.target) && !btn.contains(e.target)) panel.hidden = true;
  });
}

async function load() {
  const s = await chrome.storage.local.get(['result', 'progress', 'companies']);
  state.result = s.result || null;
  state.progress = s.progress || null;
  state.companies = s.companies || {};
  await readPage();
  await ensureSaved(state.result);
  renderStatus();
  render();
}

chrome.storage.onChanged.addListener((changes) => {
  if (changes.progress) {
    state.progress = changes.progress.newValue;
    renderStatus();
  }
  if (changes.result) {
    state.result = changes.result.newValue;
    state.viewing = null;
    readPage().then(() => ensureSaved(state.result)).then(() => { renderStatus(); render(); });
  }
});
$('run').addEventListener('click', start);
initSettings();
load();
