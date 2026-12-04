# News index

> Status: **Sketch, not done.** After 1.0 · 2026-11-09 · Related: `plugins/glyx.rss/` ([main.js](../plugins/glyx.rss/main.js), [catalog.js](../plugins/glyx.rss/catalog.js)), [PRIVACY.md](../PRIVACY.md), [DESIGN.en.md](DESIGN.en.md) §1 ("No server").

A Glyx worker reads the feeds of the papers in the catalog, finds the items about the same event and the topic of each item, and publishes **one index file shared by everyone**. The file holds only the *grouping structure*: which link goes with which, and what topic it belongs to. No titles, summaries, images, not even URLs as text. The RSS widget still downloads feeds from the papers itself as it does today, and uses the index to group and classify the items it already has.

The legal boundary of this design is in section 2. Every choice below must keep it.

## 1. The problem

- The widget merges duplicate items by comparing titles with diacritics removed (`prepare`, `main.js`, key `fold(it.title)`). When two papers give one event two different titles, they still end up as two lines. That is the common case: "Giá vàng hôm nay 9/11 tăng mạnh" ("Gold price rises sharply today, 9/11") and "Vàng miếng SJC lập đỉnh mới" ("SJC gold bars hit a new high").
- A topic exists only when the user picks `source: category` or `topic`, and it comes from the paper's section. With `source: all` (the front pages of six papers), items have no topic, so they cannot be filtered or grouped by topic.
- Doing this on the computer itself (section 10, stage 3) sees only the feeds that widget downloads. The worker sees the whole catalog, so it groups better: an item posted on the VnExpress front page and in Tuổi Trẻ's Business section is still recognised as one.

## 2. The legal boundary

This is not legal advice. **A Vietnamese lawyer must review it before it is turned on for users** (section 11).

Under Decree 147/2024, a site or app that *provides aggregated information* to the public must have a licence and a written agreement with each source press agency, and may only quote verbatim. An individual cannot obtain this licence. This design avoids **providing information**: Glyx's server distributes no press content to anyone.

Hard rules. Changing any of them means reviewing this whole section again:

1. **The index holds no press content**: no titles, summaries, images, author names, publication times. Links are hashed (section 5.2), so the file does not even hold URLs.
2. **No machine-written text**: no summaries, no AI-generated group titles. Topic labels come from a fixed list in the catalog (`thoi-su`, `kinh-doanh`, …). The widget translates the labels with its own i18n strings.
3. **Users read from the papers**: every title, summary and image on screen is still downloaded by the user's computer directly from the paper, as today. Clicking an item still opens the original article.
4. **The server does not keep press content**: item text stays only in memory during one run. What is kept between runs is only fingerprints (MinHash) and link hashes, for at most 48 hours (section 6.3).
5. **Respect the papers**: read each paper's `robots.txt` and RSS terms before putting it in the index. A paper that forbids automated reading or use in third-party apps is not in the index (it stays in the catalog if only that part is forbidden). A paper that asks to be removed is removed within 48 hours (section 9).
6. **No tracking of users**: the same file for everyone, served through a CDN. The server does not know who reads which feed or which item.

## 3. Overview

```
           every 10 min                             every 10 min (cacheTtl)
 ┌───────────────────────────┐   vi.json   ┌──────────────┐    ┌──────────────────────┐
 │ Worker (Cloudflare cron)  │ ──────────▶ │ R2 + CDN     │ ─▶ │ RSS widget (user PC) │
 │  reads ~70 catalog feeds  │             │ news.glyx.org│    │  matches hashed links│
 │  fingerprint, group, topic│             └──────────────┘    └──────────┬───────────┘
 └─────────────┬─────────────┘                                            │ as today
               │ 48 h state (hashes and fingerprints only)                ▼
               ▼                                                   the papers' feeds
          R2: state.json
```

## 4. Scope

- Only feeds in the catalog (`PAPERS`, `CATEGORIES`, `TOPICS` of `catalog.js`), about 70 URLs after removing duplicates. Feeds the user enters themselves are **never** sent to the server. They are grouped on the computer itself (stage 3).
- One index for Vietnamese items (`vi.json`) and one for the catalog's English items (`en.json`, only `vnexpress-intl` and `tuoitrenews`). The two languages are not grouped together.

## 5. Index format

### 5.1 File

`https://news.glyx.org/v1/vi.json`, gzip, `Cache-Control: public, max-age=300`.

```json
{
  "v": 1,
  "at": 1762675200000,
  "papers": ["vnexpress", "tuoitre", "thanhnien"],
  "groups": [
    { "t": "kinh-doanh", "p": 5, "l": ["k7f3q9x2m1abc", "c0d9e8f7a6b5d", "…"] },
    { "t": "the-thao",   "p": 1, "l": ["z9y8x7w6v5u4t"] }
  ]
}
```

| Field | Meaning |
|---|---|
| `v` | Format version. The widget ignores a file with an unknown `v`. |
| `at` | When the worker finished (ms). The widget does not use a file older than 3 hours. |
| `papers` | The papers in the index this time (section 2 rule 5). For a paper not named here, the widget does not wait for the index for that paper's items. |
| `groups[].t` | The topic, a key of `CATEGORIES` or `TOPICS`, or absent when unknown. |
| `groups[].p` | The number of distinct papers in the group, so the widget can rank "items many papers ran" without counting. |
| `groups[].l` | Link hashes (section 5.2) of every item in the group. A one-item group is still written, to carry the topic. |

There is no stable group id: groups are recomputed on every run. The widget keeps nothing per group, only per link as today (`keyOf`).

Estimated size: about 2,500 links in 48 hours, 13 bytes per hash plus quotes and commas, plus the group parts, about 40 KB, about 25 KB gzipped (hashes compress poorly). Hard limit 512 KB: the widget does not read a larger file.

### 5.2 The link key

The server and the widget must produce **the same key** for the same article, so both use one module, `plugins/glyx.rss/linkkey.js`:

1. Normalise the URL: `https`, lowercase host, drop `www.`, drop `#…`, drop the parameters `utm_*`, `fbclid`, `gclid`, `rss`, `from`, drop a trailing `/`.
2. Hash: the first 64 bits of SHA-256 over the normalised string, written as unpadded base32 (13 characters). The widget uses `crypto.subtle.digest`, the worker uses Web Crypto, the same thing.

Hash collisions at 64 bits with a few thousand links are negligible. A collision would only group two items wrongly, and reveals nothing.

### 5.3 Why the index cannot inject content

The widget uses the index only to **sort and group the items it has downloaded itself**. A hash that matches none of the widget's items is ignored. So a wrong, stale or replaced index (glyx.org taken over) can only group wrongly or tag a wrong topic. It cannot add items, change titles or change links. That is why v1 does not sign the file (unlike the gallery catalog, DESIGN.md §6). To sign it, reuse the catalog's `minisign` key, `vi.json.sig`.

## 6. Worker

### 6.1 Where it runs

**Cloudflare Workers, a Cron Trigger every 10 minutes**, writing to an R2 bucket bound to the domain `news.glyx.org`. Reasons:

- The free plan is enough. Users download the file from R2 through the CDN, not by calling the Worker, so Worker requests do not grow with the number of users.
- No server to manage.

Alternative: GitHub Actions `schedule` plus `actions/deploy-pages`. Costs nothing and sits in the same place as glyx.org. But Actions cron is often 10–30 minutes late, and each run is a Pages deploy. Open question Q1.

The code lives in `services/news-index/` in this repo, to share `catalog` and `linkkey.js` with the widget. Tested with `node --test` like the rest (`test/news-index/`).

### 6.2 One run

1. **Feed list.** Every catalog URL, duplicates removed, except papers on the exclusion list (`services/news-index/excluded.json`, section 9). Each feed remembers which section of the paper it belongs to (`CATEGORIES`/`TOPICS`), or that it is the front page.
2. **Download.** At most 6 feeds at a time, 15 s timeout. Uses `If-None-Match`/`If-Modified-Since` with the previous ETag, so an unchanged feed costs only a 304 response. User agent `GlyxNewsIndex/1 (+https://glyx.org/news-index)`. Each host's `robots.txt` is read again every day. A URL that is `Disallow`ed for this user agent or for `*` is skipped.
3. **Parse.** Reuses the widget's `parseFeed` and `leftoverEntities` (split into a shared module, section 10). For each item: link, title, summary, publication time. In memory only.
4. **Fingerprint.** From the title plus the first 300 characters of the summary, `fold`ed (diacritics removed, lowercase): take the pairs of adjacent syllables ("gia vang", "vang hom"…). Vietnamese is written syllable by syllable, so syllable pairs are closer to words than single syllables. Drop pairs that are too common (stop list, section 6.4). Hash into a 64-value MinHash signature.
5. **Group.** LSH with 16 bands × 4 rows to find candidates, then two items are in the same group when the estimated Jaccard similarity is ≥ 0.35 **and** their publication times are less than 36 hours apart. Groups are joined transitively with union-find, but a group has no more than 30 items (beyond that it is split at a 0.5 threshold), so a week-long "gold price" chain does not become one group.
6. **Topic** of each group, in order:
   1. The paper's section: an item from the `kinh-doanh` section feed carries `kinh-doanh`. A group with several sections takes the section with the most votes; on a tie, the section of the oldest item.
   2. A group with only front-page items: the classifier (section 6.4). Tagged only when confidence is ≥ 0.7, otherwise left empty.
7. **Write.** `v1/vi.json` and `v1/en.json`, then `state.json` (section 6.3). Write the new file first and then rename, so nobody downloads a half-written file.

Estimated load on the papers: about 70 feeds × 144 times/day ≈ 10,000 requests/day, spread over 21 papers, mostly 304s. If that is too much, fetch front-page feeds every 10 minutes and section feeds every 30 minutes.

### 6.3 State between runs

`state.json` in R2 (not public):

```json
{
  "etag": { "<url feed>": "\"abc\"" },
  "robots": { "vnexpress.net": { "at": 1762600000000, "disallow": ["/admin"] } },
  "items": { "<link hash>": { "at": 1762670000000, "f": "<url feed>", "sig": "<64 × u32, base64>" } }
}
```

- `items` has no titles or summaries (section 2 rule 4), only the publication time, source feed and MinHash signature, enough to group new items with items from earlier runs.
- An item whose `at` is over 48 hours old is dropped. The index also holds only items from the last 48 hours. The widget keeps at most 60 items per feed (`trim`), so older items are rare.
- Size: 2,500 items × about 380 bytes ≈ 1 MB. R2 is read and written once per run.

### 6.4 The topic classifier

- **Multinomial Naive Bayes over syllable pairs**, trained on the section feeds' own items. Those are labels the papers set themselves, so nobody has to label by hand.
- Retrained every day, from the items of 7 days in `items`. To train, `items` must also keep each item's list of syllable-pair hashes (u32), still with no text. The model is a weight table `pair hash → topic`, kept in R2, not public.
- Stop list: pairs present in more than 5 % of items over 7 days, recomputed at the same time.
- This is text mining for training, an area where Vietnamese law has no specific provision yet. Without the classifier, only the topics of front-page items are lost (section 6.2, step 6, point 2). So **stage 1 is done without it**, and the lawyer is asked about it together with the rest (Q4).

### 6.5 Errors

- One feed fails: keep its items in `items` as last time, and write to the Worker's log. A paper that fails for more than 6 hours in a row is no longer in `papers`, so the widget does not wait.
- A whole run fails: nothing is written, and the old file stays. The widget drops it by itself after 3 hours (section 5.1).
- Alerting: a Worker checks the `at` of `vi.json` every hour and sends an email when it is over 1 hour old.

## 7. Widget

### 7.1 Fetching the index

The index is one more part of the source (`source.each`), next to the feeds:

```js
each: (cfg) => [
  ...feedsOf(cfg).map((f) => ({ key: f.url })),
  ...(usesIndex(cfg) ? [{ key: INDEX_URL[lang(cfg)], index: true }] : []),
],
```

- `usesIndex`: `source` other than `feeds` (only papers in the catalog) and `group` other than `off` (section 7.3).
- `cacheTtl: "10m"`, `keep: "1d"`. A failure to fetch the index does not make the widget fail: that part returns `null`, and no "feed failed" line is shown (`showFailed` skips the `index` part).
- Every RSS widget of the same language shares one cached copy (same key), like feeds today.
- `manifest.json`: add `news.glyx.org` to `permissions.net`.

### 7.2 Grouping

`prepare` today groups by `fold`ed title. Replace it with:

1. Compute the link key (section 5.2) for every item. Hashing is asynchronous, so do it in each feed's `source.load` and store it on the item (`it.lk`), so `prepare` stays synchronous.
2. If the index exists and is fresh (`at` under 3 hours): build a `Map<link hash, group>`. Items of the same group become one line. The line shows the **newest** item of the group, as today, and `more` = the number of other items in the group *that the widget has*. If the user picked only two papers, "+1" does not count papers they did not pick.
3. Items not in the index, or no index: group by title as before.
4. Topic: `it.topic` = the group's `t`, or the feed's section (`resolveFeeds` already knows it; add it to `{ url, name, topic }`).

Grouping runs on the computer, only with the items the widget has. Order, hidden, opened, saved and Read later all stay by link as today, with nothing changed in `state`.

### 7.3 Configuration and interface

```yaml
group: story     # off | story | topic
```

| Value | Shows |
|---|---|
| `off` | As today: group by title, no index fetched |
| `story` (default when using the catalog) | Groups items about the same event. The `+N` count becomes a button: clicking it opens the `others` panel listing the other papers with the same item, each paper's title read from the feeds the widget has downloaded |
| `topic` | Like `story`, plus group headings by topic (News, Business…), topics with more items first. Items without a topic go into an "Other" group at the end |

Add `topics: enum[]` ("Only these topics"), usable with `source: all`. That is what cannot be done today.

### 7.4 English items, Hacker News

`english` uses `en.json`. `glyx.hackernews` does not use the index (no need: one link per item).

## 8. Privacy

- The widget sends `news.glyx.org` exactly one request, for the shared file, with no configuration, feeds or items. The server (R2/CDN) sees only the IP and the user agent `Glyx/<version>`, like every other request of the widget. The bucket's access log is turned off.
- [PRIVACY.md](../PRIVACY.md) must be updated before turning it on:
  - The opening sentence "no server of its own" becomes: Glyx has no accounts and no telemetry. The only things Glyx itself serves are static files, the same for everyone: the gallery catalog and the news index.
  - Add a table row: `glyx.rss`, when grouping is on with papers in the catalog → `news.glyx.org` → "A request for the shared story index, the same file for everyone; nothing about your feeds or what you read".
- [DESIGN.en.md](DESIGN.en.md) §1 "No server" is updated to match.

## 9. Papers, terms and removal requests

- Before turning it on: read the RSS page and terms of use of the 21 papers in `PAPERS`, and record the results in `services/news-index/papers.md`: link to the terms, date read, allowed or not, notes. For an unclear paper, ask by email first.
- `services/news-index/excluded.json`: the papers not to be put in the index, one line each with a reason and a date.
- A page `glyx.org/news-index`, linked from the user agent: explains what the index does and does not do (section 2), and how to get in touch to have a paper removed. Commitment: removed within 48 hours.
- A paper removed from the index still shows normally in the widget, only grouped by title as before.

## 10. Order of work

| Stage | Work | Done when |
|---|---|---|
| **0. Legal** | Section 9 (terms of the 21 papers), a lawyer reviews section 2 | There is a list of usable papers and the lawyer's opinion |
| **1. Grouping** | Split `parseFeed`, `leftoverEntities`, `fold` and the data part of `catalog.js` into a shared module (`catalog.js` is loaded today with a `<script>` tag and uses globals). `linkkey.js` has tests. Worker without the classifier (topics only from the papers' sections). Widget: the index as part of the source, `group: off | story`, the `others` panel. PRIVACY.md, DESIGN.md | Two different titles of the same item become one "+1" line on the real dashboard, and with the network off the widget still works as before |
| **2. Topics** | `group: topic`, `topics`, the classifier (if Q4 is fine) | `source: all` can be filtered by topic |
| **3. Own feeds** | The same fingerprint and grouping algorithm running in the widget itself for `source: feeds` (no server). Compared with the index, it can only group within the widget's feeds | Feeds the user enters also get duplicate items grouped |

## 11. Open questions

| | Question | Proposal |
|---|---|---|
| Q1 | Cloudflare Worker + R2, or GitHub Actions + Pages? | Cloudflare (section 6.1). Needs a Cloudflare account for `glyxapp` and `news.glyx.org` pointed at it |
| Q2 | Is `group: story` on by default for existing widgets, or only for new ones? | Only new widgets. Existing widgets see a one-time hint in Settings, because turning it on adds a new request (section 8) |
| Q3 | Sign `vi.json`? | Not in v1 (section 5.3) |
| Q4 | Is a classifier trained on the papers' items legally fine? | Ask the lawyer in stage 0. If not, use only the papers' sections |
| Q5 | When is a legal entity (company) needed? | Not for this design. Needed as soon as the server starts distributing content (section 2), and then an aggregation licence must be obtained first |
