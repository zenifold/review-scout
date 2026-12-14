// Timeframe and sentiment math. No DOM or extension APIs, so it also runs in Node for testing.
//
// Google only shows relative dates ("3 months ago", "a year ago"). Each review therefore has an
// age range, not an exact date: ageDays is the lower bound and ageSpanDays is how wide the label is.
// A review is counted for certain when its whole range sits inside a period. When the range crosses
// a period edge it is placed by its midpoint and counted as "uncertain" for that period.
//
// Sentiment here comes from star ratings only: 4-5 positive, 3 neutral, 1-2 negative.
var Periods = (() => {
  const DAY = 86400000;
  const r1 = (x) => Math.round(x * 10) / 10;
  const r2 = (x) => Math.round(x * 100) / 100;
  const ageOf = (now, d) => (now - d) / DAY;

  function definitions(now) {
    const y = now.getFullYear();
    const jan1 = new Date(y, 0, 1);
    const jan1Prev = new Date(y - 1, 0, 1);
    const ytdEnd = ageOf(now, jan1);
    const D = {};
    const add = (key, label, startAge, endAge) => (D[key] = { key, label, startAge, endAge });
    add('last30', 'Last 30 days', 0, 30);
    add('last90', 'Last 90 days', 0, 90);
    add('last12m', 'Last 12 months', 0, 365);
    add('prior12m', 'Previous 12 months', 365, 730);
    add('ytd', `${y} year to date`, 0, ytdEnd);
    add('lastYear', `${y - 1} full year`, ytdEnd, ageOf(now, jan1Prev));

    // Calendar quarters: the current one to date, then the four before it.
    const q0 = new Date(y, Math.floor(now.getMonth() / 3) * 3, 1);
    const quarters = [];
    for (let k = 0; k < 5; k++) {
      const start = new Date(q0.getFullYear(), q0.getMonth() - 3 * k, 1);
      const next = new Date(start.getFullYear(), start.getMonth() + 3, 1);
      const label = `Q${Math.floor(start.getMonth() / 3) + 1} ${start.getFullYear()}` + (k === 0 ? ' (to date)' : '');
      quarters.push(add(`q${k}`, label, Math.max(0, ageOf(now, next)), ageOf(now, start)));
    }
    return { D, quarters };
  }

  // What the user can pick in the popup. Each timeframe is a list of periods to show.
  function timeframes(now) {
    const { D, quarters } = definitions(now);
    return {
      last30: { label: 'Last 30 days', periods: [D.last30] },
      last90: { label: 'Last 90 days', periods: [D.last90] },
      last12m: { label: 'Last 12 months', periods: [D.last12m] },
      ytd: { label: 'Year to date', periods: [D.ytd] },
      lastYear: { label: 'Last year', periods: [D.lastYear] },
      quarterly: { label: 'Quarterly', periods: quarters },
      yoy: { label: 'Year over year', periods: [D.last12m, D.prior12m] },
    };
  }

  function allPeriods(now) {
    const { D, quarters } = definitions(now);
    return [D.last30, D.last90, D.last12m, D.prior12m, D.ytd, D.lastYear, ...quarters];
  }

  function emptyStats() {
    return { n: 0, sum: 0, pos: 0, neu: 0, neg: 0, uncertain: 0, stars: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } };
  }

  function addRating(s, rating) {
    s.n++;
    s.sum += rating;
    const star = Math.min(5, Math.max(1, Math.round(rating)));
    s.stars[star]++;
    if (star >= 4) s.pos++;
    else if (star === 3) s.neu++;
    else s.neg++;
  }

  function finish(s) {
    const pct = (x) => (s.n ? r1((x / s.n) * 100) : null);
    return {
      count: s.n,
      avgRating: s.n ? r2(s.sum / s.n) : null,
      pctPositive: pct(s.pos),
      pctNeutral: pct(s.neu),
      pctNegative: pct(s.neg),
      net: s.n ? r1(((s.pos - s.neg) / s.n) * 100) : null, // % positive minus % negative
      stars: s.stars,
      uncertain: s.uncertain,
    };
  }

  function summarizePeriod(reviews, def) {
    const s = emptyStats();
    for (const r of reviews) {
      if (r.ageDays == null || r.rating == null) continue;
      const lo = r.ageDays;
      const hi = lo + (r.ageSpanDays || 1);
      if (hi <= def.startAge || lo >= def.endAge) continue; // no overlap
      const inside = lo >= def.startAge && hi <= def.endAge;
      if (!inside) {
        s.uncertain++;
        const mid = (lo + hi) / 2;
        if (mid < def.startAge || mid >= def.endAge) continue;
      }
      addRating(s, r.rating);
    }
    return finish(s);
  }

  // Overall numbers from Google's star breakdown, which covers every review.
  function fromBreakdown(sb) {
    if (!sb || !sb.stars) return null;
    const s = emptyStats();
    for (const [star, count] of Object.entries(sb.stars)) {
      const k = Number(star);
      s.n += count;
      s.sum += k * count;
      s.stars[k] = count;
      if (k >= 4) s.pos += count;
      else if (k === 3) s.neu += count;
      else s.neg += count;
    }
    const out = finish(s);
    out.displayedRating = sb.displayedRating ?? null;
    return out;
  }

  // Everything the popup and the export need, from one scrape result.
  function analyze(result) {
    const now = new Date(result.scrapedAt);
    const history = result.history || [];
    const meta = result.historyMeta || {};
    const sb = result.listing && result.listing.starBreakdown;
    const allTime = fromBreakdown(sb);

    const dated = history.filter((r) => r.ageDays != null);
    const oldestRead = dated.reduce((m, r) => Math.max(m, r.ageDays), 0);
    const coverage = {
      totalReviews: sb ? sb.totalReviews : null,
      scanned: history.length,
      undated: history.length - dated.length,
      scannedShare: sb && sb.totalReviews ? r1((history.length / sb.totalReviews) * 100) : null,
      oldestReadMonths: Math.round(oldestRead / 30.4),
      reachedEnd: !!meta.reachedEnd,
      capped: !!meta.capped,
      scanBackMonths: meta.scanBackMonths ?? null,
    };

    const periods = {};
    if (history.length) {
      for (const def of allPeriods(now)) {
        periods[def.key] = {
          key: def.key,
          label: def.label,
          startAgeDays: Math.round(def.startAge),
          endAgeDays: Math.round(def.endAge),
          from: new Date(now - def.endAge * DAY).toISOString().slice(0, 10),
          to: new Date(now - def.startAge * DAY).toISOString().slice(0, 10),
          ...(() => {
            const sum = summarizePeriod(history, def);
            // Many reviews straddling an edge means Google's date labels are too coarse for this period.
            sum.precision = sum.uncertain > 0.25 * Math.max(sum.count, 1) ? 'approximate' : 'good';
            return sum;
          })(),
          // Complete when the scan read past the start of the period, or hit the end of the list.
          complete: coverage.reachedEnd || oldestRead >= def.endAge,
        };
      }
    }

    let yoy = null;
    const cur = periods.last12m;
    const prev = periods.prior12m;
    if (cur && prev && prev.count) {
      yoy = {
        countChangePct: r1(((cur.count - prev.count) / prev.count) * 100),
        ratingChange: cur.avgRating != null && prev.avgRating != null ? r2(cur.avgRating - prev.avgRating) : null,
        netChange: cur.net != null && prev.net != null ? r1(cur.net - prev.net) : null,
      };
    }
    // How often the owner answers, from the reviews we read. Replies are only known for those.
    const rate = (list) => ({
      reviews: list.length,
      replied: list.filter((r) => r.ownerReply).length,
      pct: list.length ? r1((list.filter((r) => r.ownerReply).length / list.length) * 100) : null,
    });
    const ownerReplies = history.length
      ? { all: rate(history), negative: rate(history.filter((r) => r.rating != null && r.rating <= 2)) }
      : null;

    return { scrapedAt: result.scrapedAt, allTime, coverage, periods, yoy, ownerReplies };
  }

  return { timeframes, allPeriods, summarizePeriod, fromBreakdown, analyze };
})();

if (typeof module !== 'undefined') module.exports = Periods;
