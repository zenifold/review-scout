# Review Scout

Chrome extension that collects the Google Maps reviews of one business, with star ratings, and exports them as JSON or CSV.

## Install

1. Open `chrome://extensions`.
2. Turn on Developer mode.
3. Click "Load unpacked" and pick this folder.

## Use

1. Open a business on Google Maps (the page with its name, rating and tabs, not a list of search results).
2. Click the extension icon, then "Scrape this page".
3. Keep the Maps tab in front until it says Done. A business with thousands of reviews can take several minutes because it reads every review back 24 months by default. It stops at 2,500 reviews.
4. Click JSON (everything) or CSV (reviews only) to download the file.

When you open the popup on a different business than your last scrape, it shows "Not scraped yet" for that page instead of the old data. Click "View last scrape" to see the old one again. Every scrape is saved on your computer. Open the Compare tab to see all of them. Each row has Open (view it again), JSON (download its file) and Remove. "All JSONs" downloads one file per saved company. Scrapes made before this version show "summary only" and need to be scraped again to get their files.

## What it collects

- **All reviews** (always): every review in Google's "Newest" sort, back to the "All reviews from the last" setting (12 months to 5 years, default 24). This feeds the Trends and Compare tabs, and every number in the report comes from it. It stops at 2,500 reviews.
- **Extra top reviews** (off by default, set a number to turn on): the first N reviews under Google's "Most relevant" sort. These skew older and longer. They add quotes only and are not used for any statistics.
- **Extra negatives** (off by default): the N most recent reviews rated 1 or 2 stars. In "Most recent" mode they come out of the all-reviews scan, which then keeps reading past the window until it finds N. "Lowest rated" mode makes a separate pull.
- For each review: author, star rating, date as Google shows it, approximate age in days, and the full text. The business owner's reply is kept in its own `ownerReply` field and is never mixed into the review text.
- **Listing** details for the whole business:
  - Business details from the Overview tab: category, address, phone, website, hours, price, plus code, features and map coordinates.
  - People also search for: the related places Google links to, with their rating, review count and type.
  - Star breakdown: how many 5, 4, 3, 2 and 1 star reviews it has in total.
  - Google's topic chips, like "surgery (23)", which count mentions across all reviews.

## Settings

The gear icon at the top right opens the reset menu. You can clear the current scrape, clear the saved companies on the Compare tab, or reset everything. Each one asks you to confirm first.

## Trends and Compare

- **Trends** shows review count, average rating and sentiment for a timeframe: last 30 days, last 90 days, last 12 months, year to date, last year, quarterly, or year over year.
- **Compare** puts every company you have scraped in one table for the same period. They are saved automatically. Scrape the client and competitors close together so the dates line up.
- Sentiment comes from star ratings: 4 and 5 are positive, 3 is neutral, 1 and 2 are negative. Net is % positive minus % negative.
- **All reviews** and **Rating** use Google's own star counts for every review, so they are exact.
- Timeframe counts come from the reviews we read, so they are rough. Google only shows relative dates:
  - Up to 12 months old: "3 months ago", good to about a month.
  - Older than 12 months: "a year ago", "2 years ago", good to the year only. Quarters and calendar years that far back are tagged **approx.**
  - A period tagged **partial** means the scan stopped before reaching it. Raise "Scan back" and scrape again.

## Export: which file to use

| File | Contains | Use it for |
| --- | --- | --- |
| **JSON** | Listing details (star breakdown, topic chips), timeframe analysis, every review in the window, plus any extra top and negative reviews | Everything in one file. Use this one for a competitive review. |
| **CSV** | Reviews only (top, negative and history), one row each | Opening reviews in Excel or Sheets |
| **Comparison CSV** (Compare tab) | One row per company and period: review count, rating, sentiment | A quick side-by-side of all companies in a spreadsheet |

Habits that keep the data accurate:
- Export each company's JSON right after scraping it. The popup keeps the full reviews for the latest scrape only. The Compare tab keeps summary numbers for earlier companies, not their review text.
- Scrape the client and all competitors on the same day. Google's dates are relative ("3 months ago"), so scrapes done days apart do not line up as well.
- Put all the JSON files for one client in one folder.

## Limits

- Google Maps must be in English. The extension looks for the English labels "Reviews", "Sort", "Most relevant", "Newest".
- Google changes its markup often. When scraping breaks, update the selectors at the top of `content.js`.
- Google's terms do not allow automated scraping. This tool reads the page you have open at human-like speed, but use it lightly.
- The latest scrape is kept in the extension's local storage and replaced by the next one. Export before you scrape another business.

## Files

- `manifest.json`: extension settings.
- `content.js`: runs on the Maps page and collects reviews.
- `periods.js`: timeframe and sentiment math.
- `popup.html`, `popup.js`: the window you see.
- `icons/`: the toolbar and store icons. Run `python tools/make_icons.py` (needs Pillow) to redraw them.
