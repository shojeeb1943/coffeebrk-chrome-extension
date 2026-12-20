# CoffeeBrk Chrome Extension (2.0)

A Manifest V3 Chrome extension that replaces your new tab page with a
CoffeeBrk dashboard: Google search, quick shortcuts, the latest articles and
video stories, and curated X posts in the sidebar.

Version 2.3.0 talks to the **Coffeebrk 2.0** app (Laravel) instead of the old
WordPress site. Content comes from the public, no-auth 2.0 API. Your account
data (name, avatar, streak, points, notifications, bookmarks) syncs after
you log in — see [Login & synced data](#login--synced-data). There is no
hardcoded or fake identity: logged out, the new tab prompts you to log in.

## Changelog

### 2.3.0 (2026-12-20)
- Living time-of-day sky, new-tab redesign, two-way account bookmark sync
  (previously shipped unversioned as 2.2.1).
- Resilient API fetching: 10s timeout, retries with backoff on transient
  429/502/503/504 and network errors, and a persistent last-good cache
  (`chrome.storage.local`) so a server deploy/outage renders the previous
  feed instead of an error. Transient failures log as warnings, not
  extension errors.
- TikTok story thumbnails: added `https://www.tiktok.com/*` to
  `host_permissions` so the oEmbed thumbnail fetch is exempt from CORS
  (TikTok sends no `Access-Control-Allow-Origin`). Store justification:
  "Fetch public TikTok oEmbed thumbnails for video story cards that have
  no image of their own." No other TikTok data is read.

## Which server does it talk to?

One switch, in [`coffeebrk-config.js`](coffeebrk-config.js):

```js
const ENVIRONMENT = 'production';   // 'production' (default) | 'local'
```

| `ENVIRONMENT` | Site / API base |
| --- | --- |
| `production` (default) | `https://coffeebrk.ai` (live site) |
| `local` | `http://localhost:8001` (dev server on this machine) |

Version 2.3.0 defaults to the live site, **https://coffeebrk.ai** (the apex
domain — there is no `app.` subdomain). For local development, change
`ENVIRONMENT` to `'local'`, then reload the extension at
`chrome://extensions`. Nothing else to edit — every page (new tab, popup,
options) and the background service worker read the same config file.
Tokens are per-server: log out and log in again after switching.

> **Login status (2026-12-16):** the pairing login backend
> (`/extension/connect`, `/api/v1/extension/*`) is deployed on the live
> server. If those endpoints ever return 404, the extension shows a generic
> “login service is unavailable right now” message and the feed, stories
> and X sidebar keep working logged out.

## Install (load unpacked)

1. Default (production) mode needs no local server — it talks to
   https://coffeebrk.ai. Sanity check:
   `https://coffeebrk.ai/api/v1/articles?per_page=2` returns JSON.
   (Local mode only: start the dev server first —
   `cd ~/dev/coffeebrk-lv-vj/coffeebrk-2.0 && php artisan serve --port=8001`
   — and set `ENVIRONMENT = 'local'`.)
2. Open Chrome and go to `chrome://extensions/`.
3. Enable **Developer mode** (top right).
4. Click **Load unpacked** and select this `coffeebrk-chrome-extension` folder.
   (If it is already loaded, click its **Reload** button instead.)
5. Open a new tab — articles, stories and the X sidebar should render.
6. Click **Log in** (greeting area or profile icon), approve in the tab that
   opens on coffeebrk.ai, and the new tab greets you by your real name with
   your synced streak/points/notifications/bookmarks.

## API endpoints used

All endpoints are on `https://coffeebrk.ai` in production mode
(`http://localhost:8001` in local mode). Content endpoints are public, no auth header, envelope
`{ data: [...], meta: {...} }`. Account endpoints (`/extension/*`) are the
pairing login + synced profile described below.

| Endpoint | Used for |
| --- | --- |
| `GET /api/v1/articles?page=&per_page=&category=` | News feed (new tab + background cache) |
| `GET /api/v1/stories?per_page=20` | Video story / reel cards woven into the feed |
| `GET /api/v1/social?page=&per_page=` | X posts sidebar (via background worker) |
| `GET /api/v1/categories` | Options → default category dropdown (via background worker) |
| `GET /api/coffeebrk/v1/public/video-embed?url=` | Video modal: returns JSON `{ url, embed_url }` (YouTube only; other platforms show an "Open original" fallback) |
| `GET https://www.tiktok.com/oembed?url=` | Real thumbnail for TikTok stories with no image of their own |
| `POST /api/v1/extension/pair/start` | Start login pairing → `{ pairing_id, user_code, device_secret, expires_at, verification_url, poll_interval_seconds }` |
| `POST /api/v1/extension/pair/poll` | Poll pairing → `pending`, or `approved` + read-only Bearer token (returned exactly once); 410 expired/claimed, 401 wrong secret |
| `GET /api/v1/extension/me` | Synced profile (Bearer): user, gamification (streak/level/points), bookmarks, notifications, interests; 401 = token revoked |
| `POST /api/v1/extension/logout` | Revoke this extension's token (Bearer) |

Item URLs are built from the item slug + the configured base
(`coffeebrk-config.js`), not from the API's `url` field, which depends on the
server's `APP_URL`.

## Login & synced data

Login is a **device-pairing flow** — the extension never sees or asks for
your password:

1. Click **Log in** on the new tab (or in the popup / Options → Account).
   The extension calls `POST /api/v1/extension/pair/start` and opens
   `{SITE_BASE}/extension/connect?code=XXXX-XXXX` in a new tab.
2. Log in on the website (email locally, Google in production) and approve
   the code shown. The extension polls every few seconds; the new tab,
   popup and options page show “Waiting for approval… code XXXX-XXXX” with
   a Cancel button, and resume polling if you reopen them before the code
   expires.
3. On approval the server mints a **read-only** token (`abilities: ['read']`),
   returned to the extension exactly once. It is stored only in
   `chrome.storage.local` on this browser — never synced, never hardcoded.
   The one-time `device_secret` is discarded as soon as the token is claimed
   (or the code expires).
4. The extension then syncs `GET /api/v1/extension/me` and caches the
   snapshot locally, so the new tab renders instantly and refreshes in the
   background (on new-tab open, browser start, and the 15-minute alarm).

Synced fields shown (only values the server actually sends — nothing is
invented; unread notifications show only when > 0):

| Where | What |
| --- | --- |
| New tab greeting | “Welcome back, {first name}”, real avatar (initials fallback), pills: streak days, points, level, unread notifications, bookmarks — each linking to the matching site page |
| Popup → Account | Avatar, name, @username/email, same stat pills, Open Coffeebrk, Log out; bookmarks stat uses the synced count when logged in |
| Options → Account | Connection status, same identity + pills, Connect/Disconnect |

**Log out / disconnect** (popup or Options → Account) calls
`POST /api/v1/extension/logout` to revoke the token server-side and always
clears the local token + cached profile. You can also revoke the token from
your Coffeebrk security settings; the extension then gets a 401 on its next
sync and returns to the logged-out login prompt automatically.

The old WordPress cookie profile call and the old hardcoded X-posts bearer
token are **removed**. That token was committed in the old code, so it should
be **revoked/rotated server-side on the old WordPress site** — treat it as
compromised. The legacy `userName` display-name setting is likewise removed
and stripped from stored settings on update; the optional custom greeting
text only replaces the “Welcome back” line when you are logged in.

Note: locally saved article bookmarks (in `chrome.storage.sync`) still exist
alongside the synced account bookmark count; merging the two lists is a
later phase.

## Troubleshooting

- **"Couldn't load stories" / empty X sidebar** — check
  `https://coffeebrk.ai/api/v1/articles?per_page=2` in a tab, then hit
  **Retry** on the new tab page. In local mode the 2.0 server is probably
  off: start it (`php artisan serve --port=8001`).
- **Nothing changed after editing files** — reload the extension at
  `chrome://extensions` (service worker + pages cache the old code), then
  open a fresh new tab.
- **Errors in the background worker** — `chrome://extensions` → CoffeeBrk →
  **Errors** / "Inspect views: service worker" shows console errors from
  `background.js`.
- **Wrong server** — check `ENVIRONMENT` in `coffeebrk-config.js` and reload.
  A token issued by the local server will not work against production (and
  vice versa): after switching, log out and log in again.
- **“The login service is unavailable right now…”** — the pairing
  endpoints returned 404 on the configured server. Nothing to fix in the
  extension; try logging in again in a little while. The feed works
  logged out meanwhile.
- **“Couldn't reach Coffeebrk at localhost:8001” when logging in** — you are
  in local mode and the 2.0 server is off. Start it
  (`php artisan serve --port=8001`), or switch `ENVIRONMENT` back to
  `'production'` for the live site, reload, and click
  **Try logging in again**.
- **“That login code expired…”** — pairing codes are short-lived and
  single-use (the poll returns 410 once expired or claimed). Just click
  **Log in** again to get a fresh code and approve it promptly.
- **Logged out unexpectedly** — the token was revoked (website security
  settings, disconnect in another browser, or server reset). Log in again;
  no data is lost server-side.

## Development

- `coffeebrk-config.js` — environment switch + API normalizers, shared by the
  module service worker (`import`) and the classic pages (`<script src>`).
- `coffeebrk-auth.js` — pairing login + synced profile (same dual loading,
  after the config): start/poll/cancel pairing, `/extension/me` snapshot,
  logout/revoke, state + pill summarizers. Token/snapshot/pairing live only
  in `chrome.storage.local`.
- `background.js` — MV3 module service worker: settings, cache, alarms,
  message API (`GET_ARTICLES`, `GET_CATEGORIES`, `GET_SOCIAL_FEED`, …),
  profile-snapshot refresh on install/startup/alarm.
- `newtab.js` / `options.js` / `popup.js` — classic page scripts.
- `tests/` — `node --test tests/config.test.mjs tests/auth.test.mjs`
  (config normalizers + auth state/pairing with mocked fetch/storage; the
  folder is inert when loaded unpacked).

## License

MIT License - feel free to use and modify for your own projects.
