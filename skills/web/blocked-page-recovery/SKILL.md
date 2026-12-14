---
name: blocked-page-recovery
description: "Use when a fetch fails: 403/429, paywall, WAF, bot wall."
version: 1.1.0
author: Hermes Agent
license: MIT
platforms: [linux, macos, windows]
metadata:
  hermes:
    tags: [Research, Archives, Wayback, Paywall, WAF, Fallback]
    related_skills: [grounded-citations]
---

# Blocked-Page Recovery

When a page won't fetch — 403/429, Cloudflare "Just a moment...", a paywall,
or a bot-detection interstitial — don't give up and don't loop on the same
URL. Third-party services often hold a **copy** of the page. Work down this
ladder, cheapest first.

## The ladder

```
1. Wayback Machine  — archive.org "available" API  (snapshot + timestamp)
2. archive.today    — domain rotation: archive.ph → .md → .li → .is
3. Jina Reader      — only if JINA_API_KEY is set  (live server-side render)
4. API-first pivot  — look for /api/, /graphql, .json, or RSS on the same host
5. Real browser     — browser tool as the last, most expensive resort
```

Run it in one shot with the bundled script:

```bash
python3 scripts/recover_page.py "https://example.com/blocked-article" --json
```

The script tries each route in order, validates every body (see "Fake
successes" below), and prints the first genuine hit with its provenance.

## Provenance discipline (non-negotiable)

Every recovered copy carries a provenance you MUST preserve when citing:

| Route | Provenance | How to cite |
|-------|-----------|-------------|
| Wayback / archive.today | `snapshot` | Cite WITH the snapshot date: "as archived 2026-08-06". Never present a snapshot as the live page — it may be stale. |
| Jina Reader | `live` | Server-side re-render of the live page; cite normally. |
| Live fetch / browser | `live` | Cite normally. |

If the user needs *current* data (prices, availability, breaking news), a
snapshot is context, not an answer — say so explicitly and note its age.

## Manual routes

### 1. Wayback Machine (best provenance, try first)

```bash
# Discovery: returns closest snapshot URL + timestamp as JSON
curl -sL "https://archive.org/wayback/available?url={URL}"
# Then fetch archived_snapshots.closest.url
```

For enumerating many snapshots (or recovering deleted pages), the CDX index:

```bash
curl -sL "https://web.archive.org/cdx/search/cdx?url={URL}&output=json&limit=10"
```

CDX intermittently returns 503 under load — if it does, fall back to the
`available` API; don't retry-hammer it.

Works for: any publicly crawled URL. Fails for: robots-blocked sites,
never-crawled URLs, JS-only SPAs (snapshots don't render).

### 2. archive.today (paywalls, deleted content)

User-submitted archives — often has paywalled news articles Wayback lacks.
Rate-limits aggressively (429) and rotates domains, so iterate:

```bash
for d in archive.ph archive.md archive.li archive.is; do
  curl -sL --max-time 20 "https://$d/newest/{URL}" -o ~/.hermes/cache/scratch/page.html \
    -w "%{http_code}" && break
done
```

**Validate the body, not the status code** — a 429 still ships several KB of
rate-limit HTML that looks like a success to a size check alone.

### 3. Jina Reader (requires JINA_API_KEY)

`r.jina.ai` re-renders the live page in a real browser server-side and
returns markdown. Anonymous access is dead (401 → Turnstile); a key is
required:

```bash
curl -s -H "Authorization: Bearer $JINA_API_KEY" "https://r.jina.ai/{URL}"
```

Handles JS SPAs that archives can't. Skip this route entirely when the env
var is unset.

### 4. API-first pivot

WAFs protect the HTML surface far more aggressively than the data endpoints
behind it. After 2-3 blocked attempts on a site, stop fighting the HTML and
look for:

- `/api/...`, `/graphql`, or `.json` variants of the page URL
- An RSS/Atom feed (`/feed`, `/rss`, `<link rel="alternate">` in any copy
  you did recover)
- A sitemap (`/sitemap.xml`) revealing canonical URLs that may not be gated

### 5. Real browser (JS SPAs & embedded video previews)

When static fetches return a generic shell or app-download landing page (common on mobile-app share shortlinks like short-drama platforms), render in `browser_exec` before concluding the page has no playable content:

- Open each target in a fresh tab (`new_tab(url)`) rather than reusing one tab with `goto_url`, which can hit IPC navigate timeouts on heavy SPA redirectors.
- After `wait_for_load()` plus 2–3 seconds for client hydration, read `document.body.innerText` and inspect **all** `<video>` elements (`Array.from(document.querySelectorAll('video')).map(v => v.currentSrc || v.src)`) rather than only `document.querySelector('video')` — short-video platforms often mount a hidden codec-probe `<video>` first (e.g. `uuu_265.mp4`), so the real stream sits in a later element.
- Download the preview clip with the page origin as `Referer`. **Check whether the share link is a truncated preview** (`video.duration`, URL params like `start=0&end=30`, or seeking near the end to see if an app-wall modal fires). Never infer full-episode pacing or format from a 30-second preview alone — when truncated, search public video platforms (e.g. Bilibili `x/web-interface/view` + `x/player/playurl` HTML5 stream, trimmed with `ffmpeg -t 180`) to inspect the post-preview continuation.
- Prefer feeding the `.mp4` directly to `video_analyze` when enabled (captures motion, transitions, voice tone, BGM, and SFX beats); transcode clips over ~20 MB down to 480p (`ffmpeg -i clip.mp4 -vf "scale=-2:480" -r 12 -c:v libx264 -crf 30 -preset veryfast -c:a aac -b:a 64k clip_480p.mp4`) before sending so they stay fast and within size limits. If `video_analyze` rejects the video input and you fall back to timestamped contact sheets (`ffmpeg -i clip.mp4 -vf "fps=0.5,scale=480:-1,drawtext=text='%{pts\:hms}':x=10:y=10:fontsize=22:fontcolor=yellow:box=1:boxcolor=black@0.6,tile=4x3" grid.jpg`) with `vision_analyze` (plus `faster_whisper` if dialogue is needed), briefly tell the user why you fell back to keyframes rather than silently firing multiple screenshot passes.

## Fake successes — routes that LIE

These return HTTP 200 with a plausible body that is NOT the page. The script
rejects them automatically; reject them manually too:

- **Google Cache is dead** (since mid-2024). `webcache.googleusercontent.com`
  returns 200 + tens of KB, but it's a Google Search interstitial with a JS
  redirect, not a cache. Never use it.
- **AMP caches** (`*.cdn.ampproject.org`) mostly return a ~300-byte
  `<title>Redirecting</title>` meta-refresh stub pointing back at the
  original (blocked) URL. Treating that as success creates a fetch loop.
- **Rate-limit bodies**: archive.today 429 pages are multi-KB HTML. Check for
  the target's actual content (title words, expected strings), not just size.
- **App-share SPA shells**: mobile-app share shortlinks often return HTTP 200
  with tens of KB of HTML whose `<title>`/`<meta>` carry generic or fallback
  metadata for a different item, while the real synopsis and `<video>` preview
  hydrate only after JS executes. Never claim a link is an app-only shell based
  on `curl`/`urllib` alone — verify in a real browser first.

Detection heuristics the script applies: body under a per-route byte floor;
meta-refresh/JS-redirect stubs whose target is the original host; interstitial
titles ("Just a moment", "Redirecting", "Google Search", "Attention Required").

## Proxy relays: don't

Generic "web proxy" relays are man-in-the-middle by construction. Never send
cookies or Authorization headers through one, and don't use them for anything
the user will rely on — provenance is unverifiable. Prefer archives, which at
least timestamp their copies.
