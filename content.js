// Runs inside a Google Maps tab. Injected by the popup when you click "Scrape this page".
// It opens the Reviews tab, sets the sort order, scrolls to load reviews, reads them,
// and saves the result to chrome.storage.local for the popup to show.
//
// Google changes its page markup often. If scraping stops working, the selectors in
// SEL below are the first place to look.
(() => {
  if (window.__reviewKeywordScout) return;
  const state = (window.__reviewKeywordScout = { running: false });

  // Class names are scrambled and change over time. Each field lists a primary
  // selector plus a fallback in the code that uses it.
  const SEL = {
    review: 'div[data-review-id]',
    reviewText: '.wiI7pd',
    ownerReply: '.CDe7pd',
    date: '.rsqaWe',
    author: '.d4r55',
    rating: '[role="img"][aria-label*="star" i]',
    sortButton: 'button[aria-label^="Sort" i], button[data-value="Sort"]',
    sortItem: '[role="menuitemradio"]',
  };

  const HISTORY_CAP = 2500;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const jitter = (ms) => ms + Math.random() * ms * 0.5;
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const clampInt = (v, def, min, max) => {
    const n = parseInt(v, 10);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
  };

  async function waitFor(fn, timeout = 8000, step = 250) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      const v = fn();
      if (v && (!Array.isArray(v) || v.length)) return v;
      await sleep(step);
    }
    return null;
  }

  const progress = (text, extra = {}) =>
    chrome.storage.local.set({ progress: { text, running: true, at: Date.now(), ...extra } });

  // ---- finding things on the page ----

  function reviewEls() {
    // Some inner elements carry the same data-review-id. Keep the outermost one per id.
    const byId = new Map();
    for (const el of document.querySelectorAll(SEL.review)) {
      const id = el.getAttribute('data-review-id');
      if (!id) continue;
      const prev = byId.get(id);
      if (!prev || el.contains(prev)) byId.set(id, el);
    }
    return [...byId.values()];
  }

  function findScroller() {
    const first = reviewEls()[0];
    let n = first && first.parentElement;
    while (n && n !== document.body) {
      const s = getComputedStyle(n);
      if (/(auto|scroll)/.test(s.overflowY) && n.scrollHeight > n.clientHeight) return n;
      n = n.parentElement;
    }
    return null;
  }

  const tabByName = (re) =>
    [...document.querySelectorAll('[role="tab"]')].find((t) =>
      re.test(clean(t.getAttribute('aria-label') || t.textContent))
    );

  async function openReviewsTab() {
    await backToPlacePage();
    let tab = tabByName(/review/i);
    if (!tab) {
      tab = [...document.querySelectorAll('button')].find((b) =>
        /^\(?[\d,.]+\)?\s*reviews?$/i.test(clean(b.textContent))
      );
    }
    if (tab && tab.getAttribute('aria-selected') !== 'true') tab.click();
    else if (!tab && reviewEls().length) return;
    const ok = await waitFor(reviewEls, 10000);
    if (!ok) {
      throw new Error(
        tab
          ? 'The Reviews tab opened but no reviews appeared. Wait for the page to finish loading and try again.'
          : 'This page has no Reviews tab. Open the business listing (not a search results list) in a normal, fully loaded Google Maps tab and try again.'
      );
    }
  }

  // Google's sort menu always lists these four options in this order.
  const SORT_ORDER = ['most relevant', 'newest', 'highest rating', 'lowest rating'];

  const menuItems = () => {
    const menu = [...document.querySelectorAll('[role="menu"]')].find((m) => m.querySelector(SEL.sortItem));
    return [...(menu || document).querySelectorAll(SEL.sortItem)];
  };

  async function setSort(label) {
    const idx = SORT_ORDER.indexOf(label.toLowerCase());
    let seen = [];
    for (let attempt = 0; attempt < 3; attempt++) {
      const btn = await waitFor(() => document.querySelector(SEL.sortButton), 6000);
      if (!btn) throw new Error('Could not find the "Sort" button on the reviews panel.');
      const firstBefore = (reviewEls()[0] || {}).dataset?.reviewId;
      btn.click();
      const items = await waitFor(menuItems, 3000);
      if (!items) {
        // The menu did not open (or closed again). Close anything open and retry.
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        await sleep(700);
        continue;
      }
      seen = items.map((i) => clean(i.textContent));
      let item = items.find((i) => clean(i.textContent).toLowerCase().includes(label.toLowerCase()));
      if (!item && items.length === SORT_ORDER.length && idx >= 0) item = items[idx];
      if (!item) break;
      const already = item.getAttribute('aria-checked') === 'true';
      item.click();
      if (!already) {
        await waitFor(() => {
          const f = (reviewEls()[0] || {}).dataset?.reviewId;
          return f && f !== firstBefore;
        }, 4000);
      }
      await sleep(1200);
      const sc = findScroller();
      if (sc) sc.scrollTop = 0;
      return;
    }
    throw new Error(
      seen.length
        ? `Could not find the sort option "${label}". Menu showed: ${seen.join(', ')}.`
        : `The sort menu did not open when clicking "Sort".`
    );
  }

  // Same as setSort, but reports failure instead of stopping the whole run.
  async function trySort(label, notes) {
    try {
      await setSort(label);
      return true;
    } catch (e) {
      notes.push(`Could not set the sort to "${label}": ${e.message}`);
      return false;
    }
  }

  // ---- reading reviews ----

  // Google only shows relative dates ("3 months ago"). Returns the age in days as a lower bound,
  // plus how many days wide that label is ("3 months ago" means 3 to 4 months).
  function ageInfo(rel) {
    const m = /(\d+|an?)\s+(minute|hour|day|week|month|year)s?\s+ago/i.exec(rel || '');
    if (!m) return null;
    const n = /^a/i.test(m[1]) ? 1 : Number(m[1]);
    const unit = m[2].toLowerCase();
    const per = { minute: 1 / 1440, hour: 1 / 24, day: 1, week: 7, month: 30, year: 365 }[unit];
    const span = { minute: 1, hour: 1, day: 1, week: 7, month: 30, year: 365 }[unit];
    return { days: Math.round(n * per * 10) / 10, span };
  }

  // Finds the owner's reply inside one review, using three independent signals so a change to
  // one of them does not leak the reply into the review text:
  //   1. the reply's class name,
  //   2. its "Response from the owner" label,
  //   3. its position: it always comes after the Like / Share row.
  function ownerInfo(el) {
    let block = el.querySelector(SEL.ownerReply);
    if (!block) {
      const label = [...el.querySelectorAll('span, div')].find(
        (n) => !n.children.length && /^response from the (owner|business)/i.test(clean(n.textContent))
      );
      if (label) {
        // Climb to the largest wrapper that still holds no star rating.
        block = label.parentElement;
        while (block.parentElement && block.parentElement !== el && !block.parentElement.querySelector(SEL.rating)) {
          block = block.parentElement;
        }
      }
    }
    const actions = el.querySelector('button[aria-pressed]'); // the Like button
    const isOwner = (n) =>
      !!(block && block.contains(n)) ||
      !!(actions && !actions.contains(n) && actions.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING);
    return { block, isOwner };
  }

  function ownerReply(own) {
    if (!own.block) return null;
    const textEl = own.block.querySelector(SEL.reviewText);
    const raw = clean(own.block.textContent);
    const date = ((/(\d+|an?)\s+(minute|hour|day|week|month|year)s?\s+ago/i.exec(raw) || [])[0]) || '';
    const text = textEl
      ? clean(textEl.textContent)
      : raw.replace(/^response from the (owner|business)\s*/i, '').replace(date, '').trim();
    if (!text) return null;
    const age = ageInfo(date);
    return { text, date, ageDays: age ? age.days : null };
  }

  function reviewText(el, own) {
    const named = [...el.querySelectorAll(SEL.reviewText)].find((n) => !own.isOwner(n));
    let text = named ? clean(named.textContent) : '';
    if (!text) {
      // The review text sits in an element tagged with a language. Skip anything the owner wrote.
      for (const n of el.querySelectorAll('[lang]')) {
        if (own.isOwner(n)) continue;
        const t = clean(n.textContent).replace(/\s*(See )?More$/i, '');
        if (t.length > text.length) text = t;
      }
    }
    if (!text) {
      // Last resort: the longest text-only element that is not a button or the owner's.
      for (const n of el.querySelectorAll('span, div')) {
        if (n.children.length || n.closest('button') || own.isOwner(n)) continue;
        const t = clean(n.textContent);
        if (t.length > text.length) text = t;
      }
      if (text.length < 15) text = '';
    }
    // Keep the English side when Google shows a translation.
    const m = /\(Translated by Google\)\s*([\s\S]*?)\s*\(Original\)/i.exec(text);
    return m ? clean(m[1]) : text;
  }

  function parseReview(el) {
    const id = el.getAttribute('data-review-id');
    const ratingEl = el.querySelector(SEL.rating);
    const ratingMatch = ratingEl && /(\d(?:\.\d)?)/.exec(ratingEl.getAttribute('aria-label') || '');
    const rating = ratingMatch ? parseFloat(ratingMatch[1]) : null;
    if (!id || rating === null) return null;
    const dateEl = el.querySelector(SEL.date);
    const dateText = dateEl
      ? clean(dateEl.textContent)
      : ((/(\d+|an?)\s+\w+\s+ago/i.exec(el.textContent) || [])[0] || '');
    const authorEl = el.querySelector(SEL.author);
    const photoBtn = el.querySelector('button[aria-label^="Photo of"]');
    const author = authorEl
      ? clean(authorEl.textContent)
      : photoBtn
      ? photoBtn.getAttribute('aria-label').replace(/^Photo of\s*/i, '')
      : '';
    const age = ageInfo(dateText);
    const own = ownerInfo(el);
    return {
      id, author, rating, date: dateText,
      ageDays: age ? age.days : null,
      ageSpanDays: age ? age.span : null,
      text: reviewText(el, own),
      ownerReply: ownerReply(own),
    };
  }

  function expandMore(el) {
    for (const b of el.querySelectorAll('button')) {
      const label = clean(b.getAttribute('aria-label') || '');
      if (/^(see )?more$/i.test(label) || /^more$/i.test(clean(b.textContent))) b.click();
    }
  }

  // Scrolls the review list and gathers reviews until `target` accepted reviews are found,
  // `maxScan` reviews were read, the list ends, or `giveUp` says stop.
  async function collect({ label, target, maxScan, accept, giveUp }) {
    const found = [];
    const seen = new Set();
    let rejected = 0;
    let stagnant = 0;
    let reason = 'target reached';
    let reachedEnd = false;

    while (true) {
      const els = reviewEls();
      for (const el of els) {
        if (el.dataset.rksExpanded !== '1') {
          expandMore(el);
          el.dataset.rksExpanded = '1';
        }
      }
      await sleep(350);
      for (const el of els) {
        const id = el.getAttribute('data-review-id');
        if (seen.has(id)) continue;
        const r = parseReview(el);
        if (!r) continue;
        seen.add(id);
        if (accept(r)) found.push(r);
        else rejected++;
      }
      const lastAge = found.length ? found[found.length - 1].ageDays : null;
      await progress(
        target === Infinity
          ? `${label}: read ${seen.size} reviews${lastAge != null ? `, back about ${Math.round(lastAge / 30)} months` : ''}`
          : `${label}: found ${found.length} of ${target} (read ${seen.size} reviews)`
      );

      if (found.length >= target) break;
      if (seen.size >= maxScan) { reason = `stopped after reading ${seen.size} reviews`; break; }
      const stop = giveUp && giveUp({ rejected, seen: seen.size, items: found });
      if (stop) { reason = typeof stop === 'string' ? stop : 'no more matching reviews expected'; break; }
      if (stagnant >= 4) { reason = 'reached the end of the review list'; reachedEnd = true; break; }

      const before = els.length;
      const sc = findScroller();
      if (sc) sc.scrollTop = sc.scrollHeight;
      else if (els.length) els[els.length - 1].scrollIntoView({ block: 'end' });
      await sleep(jitter(1100));
      stagnant = reviewEls().length === before ? stagnant + 1 : 0;
    }
    return { items: found.slice(0, target), scanned: seen.size, reason, reachedEnd };
  }

  // ---- listing details: star breakdown and topic chips ----

  const num = (s) => Number(String(s).replace(/,/g, ''));

  // The bar chart on the Reviews tab. Each row is labelled like "5 stars, 1,234 reviews".
  async function scrapeStarBreakdown() {
    const read = () => {
      const counts = {};
      for (const el of document.querySelectorAll('[aria-label]')) {
        const m = /^(\d)\s*stars?,\s*([\d,]+)\s*reviews?/i.exec(el.getAttribute('aria-label') || '');
        if (m) counts[m[1]] = num(m[2]);
      }
      return counts;
    };
    const counts = await waitFor(() => (Object.keys(read()).length >= 3 ? read() : null), 5000);
    if (!counts) return null;
    const stars = {};
    for (let s = 5; s >= 1; s--) stars[s] = counts[s] ?? 0;
    const total = Object.values(stars).reduce((a, b) => a + b, 0);
    const weighted = Object.entries(stars).reduce((a, [s, c]) => a + Number(s) * c, 0);
    const big = document.querySelector('.fontDisplayLarge');
    const shown = big ? parseFloat(clean(big.textContent)) : NaN;
    return {
      stars,
      totalReviews: total,
      displayedRating: Number.isFinite(shown) ? shown : null,
      computedRating: total ? Math.round((weighted / total) * 100) / 100 : null,
    };
  }

  // Google's topic chips above the review list, like "surgery, mentioned in 23 reviews".
  function scrapeTopics() {
    const topics = new Map();
    for (const b of document.querySelectorAll('button')) {
      const label = clean(b.getAttribute('aria-label') || '');
      let m = /^(.+?),\s*mentioned in\s*([\d,]+)\s*reviews?/i.exec(label);
      if (!m && b.getAttribute('role') === 'radio') m = /^(.+?)\s+([\d,]+)$/.exec(clean(b.textContent));
      if (!m) continue;
      const topic = clean(m[1]);
      if (!topic || /^all$/i.test(topic)) continue;
      topics.set(topic.toLowerCase(), { topic, mentions: num(m[2]) });
    }
    return [...topics.values()].sort((a, b) => b.mentions - a.mentions);
  }

  function mainScroller() {
    const cands = [...document.querySelectorAll('div[role="main"], div[role="main"] div')].filter((d) => {
      const s = getComputedStyle(d);
      return /(auto|scroll)/.test(s.overflowY) && d.scrollHeight > d.clientHeight + 50;
    });
    return cands.sort((a, b) => b.scrollHeight - a.scrollHeight)[0] || null;
  }

  // ---- business details from the Overview tab ----

  const h2s = () => [...document.querySelectorAll('h2')];
  const h2Named = (re) => h2s().find((h) => re.test(clean(h.textContent)));
  // Elements that sit after one heading and before the next heading.
  function between(startH, selector) {
    const all = h2s();
    const next = all[all.indexOf(startH) + 1];
    return [...document.querySelectorAll(selector)].filter(
      (n) =>
        startH.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING &&
        (!next || next.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_PRECEDING)
    );
  }

  async function ensureOverview() {
    await backToPlacePage();
    const t = tabByName(/^overview/i);
    if (t && t.getAttribute('aria-selected') !== 'true') {
      t.click();
      await sleep(1500);
    }
  }

  const itemLabel = (sel, prefix) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const t = clean(el.getAttribute('aria-label') || el.textContent);
    return clean(t.replace(prefix, '')) || null;
  };

  function coordsFromUrl() {
    const u = location.href;
    const m = /!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/.exec(u) || /@(-?\d+\.\d+),(-?\d+\.\d+)/.exec(u);
    return m ? { lat: Number(m[1]), lng: Number(m[2]) } : null;
  }

  // "Name · 3.8 stars · 954 reviews · Category" (rating and reviews are left out when absent).
  function parsePlaceLabel(label) {
    const parts = label.split(' · ').map(clean);
    let rating = null, reviews = null, category = null;
    for (const p of parts.slice(1)) {
      let m;
      if ((m = /^([\d.]+)\s+stars?$/i.exec(p))) rating = Number(m[1]) || null; // 0.0 means no rating yet
      else if ((m = /^([\d,]+)\s+reviews?$/i.exec(p))) reviews = num(m[1]);
      else category = p;
    }
    return { name: parts[0], rating, reviews, category };
  }

  // Opening the hours switches the whole panel to a separate "Hours" page (no tabs, with a Back
  // button). Always return to the business page afterwards so the next steps can find the tabs.
  async function backToPlacePage() {
    for (let i = 0; i < 3; i++) {
      if (document.querySelector('[role="tab"]')) return true;
      const back = document.querySelector('button[aria-label="Back"]');
      if (back) back.click();
      else document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await waitFor(() => document.querySelector('[role="tab"]'), 3000);
    }
    return !!document.querySelector('[role="tab"]');
  }

  async function readHours() {
    // Several hours tables can be on the page (the search results list has a one-day table per
    // result). The weekly one is the table with the most day rows.
    const read = () => {
      const tables = [...document.querySelectorAll('table')].map((t) =>
        [...t.querySelectorAll('tr')]
          .map((tr) => [...tr.children].map((c) => clean(c.textContent)))
          .filter((c) => c.length >= 2 && /^(sun|mon|tue|wed|thu|fri|sat)/i.test(c[0]))
          .map((c) => ({ day: c[0], hours: c[1] }))
      );
      return tables.sort((x, y) => y.length - x.length)[0] || [];
    };
    const full = (rows) => rows.length >= 5;
    let rows = read();
    if (!full(rows)) {
      const btn = document.querySelector('[data-item-id="oh"]');
      if (btn) {
        btn.click();
        rows = (await waitFor(() => (full(read()) ? read() : null), 3000)) || read();
        await backToPlacePage();
        await sleep(600);
      }
    }
    return full(rows) ? rows : null;
  }

  async function scrapeOverview() {
    await ensureOverview();
    const sc = mainScroller();
    // Scroll down so the lazy "People also search for" section gets rendered.
    for (let i = 0; i < 10 && sc; i++) {
      if (h2Named(/^people also search for$/i)) break;
      sc.scrollTop += sc.clientHeight * 0.8;
      await sleep(700);
    }
    const out = {};
    const cat = document.querySelector('button.DkEaL');
    out.category = cat ? clean(cat.textContent) : null;
    const rv = [...document.querySelectorAll('[role="img"][aria-label]')].find((e) => /^[\d,]+\s+reviews?$/i.test(clean(e.getAttribute('aria-label'))));
    out.reviewCount = rv ? num(/[\d,]+/.exec(rv.getAttribute('aria-label'))[0]) : null;
    out.address = itemLabel('[data-item-id="address"]', /^Address:\s*/i);
    out.phone = itemLabel('[data-item-id^="phone"]', /^Phone:\s*/i);
    out.plusCode = itemLabel('[data-item-id="oloc"]', /^Plus code:\s*/i);
    const site = document.querySelector('a[data-item-id="authority"]');
    out.website = site ? { url: site.getAttribute('href'), text: clean(site.textContent) } : null;
    const oh = document.querySelector('[data-item-id="oh"]');
    out.hoursSummary = oh ? clean(oh.textContent).replace(/\s*·?\s*See more hours.*$/i, '') : null;
    const price = [...document.querySelectorAll('[aria-label^="Price"]')][0];
    out.price = price ? clean(price.getAttribute('aria-label')).replace(/^Price:\s*/i, '') : null;
    out.attributes = [...document.querySelectorAll('[data-item-id^="place-info-links"]')].map((e) => clean(e.textContent)).filter(Boolean);
    out.coordinates = coordsFromUrl();

    const pas = h2Named(/^people also search for$/i);
    out.peopleAlsoSearch = pas
      ? between(pas, '[role="link"][aria-label]').map((e) => parsePlaceLabel(e.getAttribute('aria-label'))).filter((p) => p.name)
      : [];
    if (sc) sc.scrollTop = 0;
    out.hours = await readHours(); // last: it leaves the page and comes back
    return out;
  }

  // ---- main run ----

  async function run(opts) {
    state.running = true;
    try {
      // 0 means skip that extra set. The history scan below always runs.
      const topN = clampInt(opts.topN, 0, 0, 300);
      const negN = clampInt(opts.negN, 0, 0, 300);
      const negMode = opts.negMode === 'lowest' ? 'lowest' : 'newest';
      const notes = [];

      const h1 = [...document.querySelectorAll('h1')].map((h) => clean(h.textContent)).find((t) => t && t !== 'Results');
      const business = h1 || document.title.replace(/\s*-\s*Google Maps$/, '');

      const listing = { overview: null, starBreakdown: null, topics: [] };

      await progress('Reading business details...');
      try {
        listing.overview = await scrapeOverview();
      } catch (e) {
        notes.push(`Business details failed: ${e.message}`);
      }

      await progress('Opening the reviews tab...');
      await openReviewsTab();

      try {
        listing.starBreakdown = await scrapeStarBreakdown();
        if (!listing.starBreakdown) notes.push('Could not read the star breakdown.');
        listing.topics = scrapeTopics();
      } catch (e) {
        notes.push(`Listing details failed: ${e.message}`);
      }

      // Top reviews: Google's default order is "Most relevant", so a failed sort is not fatal.
      let top = { items: [] };
      if (topN > 0) {
        await progress('Sorting by most relevant...');
        if (!(await trySort('Most relevant', notes))) {
          notes.push("Top reviews are in Google's default order.");
        }
        top = await collect({
          label: 'Top reviews', target: topN, maxScan: topN + 40, accept: () => true,
        });
        if (top.items.length < topN) notes.push(`Only ${top.items.length} top reviews found (${top.reason}).`);
      }

      // History: every review, newest first, back to the chosen depth. This feeds the
      // timeframe analysis. With negatives set above 0 in Most recent mode, the scan
      // also keeps going until it has that many 1 and 2 star reviews, even past the depth.
      const scanBackMonths = clampInt(opts.scanBackMonths, 24, 3, 120);
      const scanBackDays = scanBackMonths * 30.4;
      await progress('Sorting by newest...');
      const historyOk = await trySort('Newest', notes);
      let hist = { items: [], scanned: 0, reason: 'not scanned', reachedEnd: false };
      if (historyOk) {
        hist = await collect({
          label: 'Review history',
          target: Infinity,
          maxScan: HISTORY_CAP,
          accept: () => true,
          giveUp: ({ items }) => {
            const last = items[items.length - 1];
            const pastDepth = last && last.ageDays != null && last.ageDays >= scanBackDays;
            const enoughNeg = negMode !== 'newest' || items.filter((r) => r.rating <= 2).length >= negN;
            return pastDepth && enoughNeg ? 'reached the scan depth' : false;
          },
        });
        if (hist.scanned >= HISTORY_CAP) notes.push(`Stopped after ${HISTORY_CAP} reviews to keep the scrape short. Older timeframes may be incomplete.`);
      } else {
        notes.push('Timeframe analysis needs the Newest sort, so it was skipped.');
      }

      let negItems = [];
      if (negN === 0) {
        // Skipped.
      } else if (negMode === 'newest' && historyOk) {
        negItems = hist.items.filter((r) => r.rating <= 2).slice(0, negN);
        if (negItems.length < negN) notes.push(`Only ${negItems.length} negative reviews found in ${hist.scanned} reviews read.`);
      } else {
        // Lowest-rating mode, or Newest could not be set: read the list and keep 1 and 2 star reviews.
        const lowestOk = negMode === 'lowest' ? await trySort('Lowest rating', notes) : false;
        await progress('Looking for negative reviews...');
        const neg = await collect({
          label: 'Negative reviews',
          target: negN,
          maxScan: lowestOk ? 300 : 600,
          accept: (r) => r.rating <= 2,
          giveUp: lowestOk ? ({ rejected }) => rejected >= 15 : null,
        });
        negItems = neg.items;
        if (negItems.length < negN) notes.push(`Only ${negItems.length} negative reviews found (${neg.reason}, ${neg.scanned} read).`);
      }
      // Most recent first.
      negItems.sort((a, b) => (a.ageDays ?? 1e9) - (b.ageDays ?? 1e9));

      const result = {
        business,
        url: location.href,
        scrapedAt: new Date().toISOString(),
        negMode,
        notes,
        listing,
        top: top.items,
        negative: negItems,
        history: hist.items,
        historyMeta: {
          scanned: hist.scanned,
          reachedEnd: hist.reachedEnd,
          capped: hist.scanned >= HISTORY_CAP,
          scanBackMonths,
          sorted: historyOk,
        },
      };
      await chrome.storage.local.set({
        result,
        progress: { text: `Done. ${top.items.length} top, ${negItems.length} negative, ${hist.items.length} in history.`, running: false, at: Date.now() },
      });
    } catch (e) {
      await chrome.storage.local.set({
        progress: { text: e.message || String(e), running: false, error: true, at: Date.now() },
      });
    } finally {
      state.running = false;
    }
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg && msg.type === 'run') {
      if (state.running) {
        sendResponse({ ok: false, error: 'A scrape is already running on this tab.' });
      } else {
        run(msg.options || {});
        sendResponse({ ok: true });
      }
    }
  });
})();
