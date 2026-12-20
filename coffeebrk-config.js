/**
 * @file coffeebrk-config.js
 * @description Shared CoffeeBrk 2.0 configuration + API normalizers.
 *
 * Loaded two ways, so this file must stay valid as both:
 *  - a classic script (<script src="coffeebrk-config.js"></script> before
 *    newtab.js / options.js / popup.js), and
 *  - an ES module side-effect import in the background service worker
 *    (import './coffeebrk-config.js').
 * It therefore uses no import/export syntax and publishes everything on
 * globalThis.CoffeeBrkConfig.
 *
 * The 2.0 content API is public (no auth): GET {API_BASE}/articles,
 * /stories, /social, /categories. Envelope: { data: [...], meta: {...} }.
 * Account login + synced profile live in coffeebrk-auth.js
 * ({API_BASE}/extension/*, read-only Bearer token from web pairing).
 *
 * @version 2.3.0
 * @license Proprietary — © CoffeeBrk.ai. All rights reserved.
 */

'use strict';

(function () {
    // ─── Environment switch ──────────────────────────────────────────────
    // 'production' → live site https://coffeebrk.ai (default, v2.3.0).
    // 'local'      → Coffeebrk 2.0 dev server on this machine.
    // For local development change this one value to 'local' and reload
    // the extension at chrome://extensions. Tokens are per-server, so
    // log out / log in again after switching.
    const ENVIRONMENT = 'production';

    const BASE_URLS = {
        local: 'http://localhost:8001',
        production: 'https://coffeebrk.ai'
    };

    const SITE_BASE = BASE_URLS[ENVIRONMENT] || BASE_URLS.production;
    const API_BASE = SITE_BASE + '/api/v1';

    // ─── Helpers ─────────────────────────────────────────────────────────

    /** Returns the URL only if it is a well-formed http(s) URL, else null. */
    function safeHttpUrl(url) {
        if (typeof url !== 'string' || !url.trim()) return null;
        try {
            const parsed = new URL(url.trim());
            return (parsed.protocol === 'http:' || parsed.protocol === 'https:')
                ? parsed.href
                : null;
        } catch (e) {
            return null;
        }
    }

    /**
     * Like safeHttpUrl, but also absolutises site-relative paths the API
     * returns (e.g. source_logo_url "/source-favicon?host=...") against
     * SITE_BASE. Protocol-relative URLs are upgraded to https. Anything
     * else unsafe/non-string becomes null.
     */
    function absoluteSiteUrl(url) {
        const absolute = safeHttpUrl(url);
        if (absolute) return absolute;
        if (typeof url !== 'string') return null;
        const trimmed = url.trim();
        if (trimmed.startsWith('//')) return safeHttpUrl('https:' + trimmed);
        if (trimmed.startsWith('/')) return SITE_BASE + trimmed;
        return null;
    }

    /**
     * Canonical on-site URL for an API item, built from its slug and the
     * configured base. The API's own `url` field is APP_URL-dependent, so
     * it is deliberately not trusted here.
     */
    function itemUrl(item) {
        const slug = item && typeof item.slug === 'string' ? item.slug.replace(/^\/+/, '') : '';
        return slug ? SITE_BASE + '/' + slug : SITE_BASE;
    }

    /**
     * Unwraps the 2.0 paginated envelope { data, meta } into the
     * { items, total_pages, total, current_page } shape the UI consumes.
     * Tolerates a missing meta block (and a bare array) without throwing.
     */
    function paginated(payload) {
        const data = Array.isArray(payload)
            ? payload
            : (payload && Array.isArray(payload.data) ? payload.data : []);
        const meta = (payload && !Array.isArray(payload) && payload.meta) || {};
        return {
            items: data,
            total_pages: meta.last_page || 1,
            total: typeof meta.total === 'number' ? meta.total : data.length,
            current_page: meta.current_page || 1
        };
    }

    // ─── Normalizers (2.0 item → fields the existing UI renders) ─────────

    function normalizeArticle(item) {
        item = item || {};
        const permalink = itemUrl(item);
        return {
            id: item.id,
            type: item.type || 'article',
            title: item.title || '',
            source: item.source_name || (item.category && item.category.name) || 'Coffeebrk',
            date: item.published_at || null,
            image: absoluteSiteUrl(item.external_image_url),
            source_logo_url: absoluteSiteUrl(item.source_logo_url),
            source_url: safeHttpUrl(item.source_url) || permalink,
            permalink: permalink,
            excerpt: item.excerpt || '',
            category: item.category
                ? { slug: item.category.slug || '', name: item.category.name || '' }
                : null
        };
    }

    function normalizeStory(item) {
        item = item || {};
        const story = (item.meta && item.meta.story) || {};
        const ytId = typeof story.yt_video_id === 'string' && story.yt_video_id.trim()
            ? story.yt_video_id.trim()
            : null;
        return {
            id: item.id,
            type: item.type || 'story',
            title: item.title || '',
            source: item.source_name || (item.category && item.category.name) || 'Coffeebrk',
            date: item.published_at || null,
            image: absoluteSiteUrl(item.external_image_url),
            source_logo_url: absoluteSiteUrl(item.source_logo_url),
            caption: item.excerpt || '',
            video_url: safeHttpUrl(story.video_url)
                || (ytId ? 'https://www.youtube.com/watch?v=' + encodeURIComponent(ytId) : null),
            permalink: itemUrl(item)
        };
    }

    function normalizeSocial(item) {
        item = item || {};
        const x = (item.meta && item.meta.x) || {};
        const permalink = itemUrl(item);
        return {
            id: item.id,
            type: item.type || 'x_post',
            profile: {
                display_name: x.author_display_name || item.source_name || 'Coffeebrk',
                username: x.author_username || '',
                verified: !!x.author_verified,
                avatar_url: absoluteSiteUrl(x.author_avatar_url)
            },
            // Importer stores the post text in excerpt (300 chars) and title
            // (250 chars); excerpt is the fuller copy.
            text: item.excerpt || item.title || '',
            posted_at: item.published_at || null,
            metrics: {
                likes: typeof x.like_count === 'number' ? x.like_count : 0,
                replies: typeof x.reply_count === 'number' ? x.reply_count : 0
            },
            url: safeHttpUrl(x.permalink) || safeHttpUrl(item.source_url) || permalink,
            image: absoluteSiteUrl(x.media_url) || absoluteSiteUrl(item.external_image_url),
            source_logo_url: absoluteSiteUrl(item.source_logo_url),
            permalink: permalink
        };
    }

    function normalizeCategory(category) {
        category = category || {};
        return {
            slug: category.slug || '',
            name: category.name || ''
        };
    }

    // ─── Resilient JSON fetch (transient 502/503 during deploys etc.) ───
    // Server blips must degrade gracefully, not surface as extension
    // Errors: retry transient failures with backoff, serve the last good
    // payload from chrome.storage.local when the network is down, and let
    // callers log one console.warn line instead of console.error.

    const TRANSIENT_STATUSES = [408, 429, 500, 502, 503, 504];

    function isTransientStatus(status) {
        return TRANSIENT_STATUSES.indexOf(status) !== -1;
    }

    /** True for failures worth retrying / serving stale cache for. */
    function isTransientError(error) {
        if (!error) return false;
        if (typeof error.status === 'number') return isTransientStatus(error.status);
        // Network failure (TypeError: Failed to fetch), timeout/abort
        // (DOMException AbortError) — no HTTP status was ever received.
        return error.name === 'AbortError' || error.name === 'TypeError'
            || error.transient === true;
    }

    function httpError(status) {
        const error = new Error('HTTP ' + status);
        error.status = status;
        error.transient = isTransientStatus(status);
        return error;
    }

    function defaultSleep(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    /**
     * fetch() + JSON with a per-attempt timeout and bounded retries.
     * Retries only transient statuses (408/429/5xx gateway family) and
     * network/timeout errors, with exponential backoff + jitter.
     * Options: timeoutMs (10000), retries (2), headers, fetchImpl, sleep,
     * random — the last three are injectable for tests.
     */
    async function fetchJson(url, options) {
        const opts = options || {};
        const fetchImpl = opts.fetchImpl || (typeof fetch === 'function' ? fetch : null);
        if (!fetchImpl) throw new Error('fetch unavailable');
        const timeoutMs = opts.timeoutMs || 10000;
        const retries = typeof opts.retries === 'number' ? opts.retries : 2;
        const sleep = opts.sleep || defaultSleep;
        const random = opts.random || Math.random;
        let lastError = null;
        for (let attempt = 0; attempt <= retries; attempt++) {
            if (attempt > 0) {
                const backoff = Math.min(4000, 500 * Math.pow(2, attempt - 1));
                await sleep(backoff + Math.floor(random() * 250));
            }
            const controller = typeof AbortController === 'function'
                ? new AbortController() : null;
            const timer = controller
                ? setTimeout(() => controller.abort(), timeoutMs) : null;
            try {
                const response = await fetchImpl(url, {
                    headers: opts.headers || { 'Accept': 'application/json' },
                    signal: controller ? controller.signal : undefined
                });
                if (!response.ok) throw httpError(response.status);
                return await response.json();
            } catch (error) {
                lastError = error;
                if (!isTransientError(error) || attempt === retries) throw error;
            } finally {
                if (timer) clearTimeout(timer);
            }
        }
        throw lastError;
    }

    // Last-good payloads, persisted so a server outage / deploy window
    // still renders yesterday's feed instead of an error state.
    const STALE_PREFIX = 'coffeebrk_stale_';

    function staleStorage(injected) {
        if (injected) return injected;
        if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
            return chrome.storage.local;
        }
        return null;
    }

    async function readStaleCache(key, injectedStorage) {
        const storage = staleStorage(injectedStorage);
        if (!storage) return null;
        try {
            const stored = await storage.get(STALE_PREFIX + key);
            const entry = stored && stored[STALE_PREFIX + key];
            return entry && 'data' in entry ? entry.data : null;
        } catch (e) {
            return null;
        }
    }

    async function writeStaleCache(key, data, injectedStorage) {
        const storage = staleStorage(injectedStorage);
        if (!storage) return;
        try {
            await storage.set({
                [STALE_PREFIX + key]: { data: data, savedAt: Date.now() }
            });
        } catch (e) { /* quota etc. — stale cache is best-effort */ }
    }

    /**
     * fetchJson + stale fallback. Resolves { data, stale } — stale:true
     * means the live fetch failed transiently and data is the last good
     * payload. Non-transient errors (real 4xx) still throw.
     */
    async function fetchJsonWithStaleCache(key, url, options) {
        const opts = options || {};
        try {
            const data = await fetchJson(url, opts);
            await writeStaleCache(key, data, opts.storage);
            return { data: data, stale: false };
        } catch (error) {
            if (isTransientError(error)) {
                const cached = await readStaleCache(key, opts.storage);
                if (cached !== null) return { data: cached, stale: true };
            }
            throw error;
        }
    }

    globalThis.CoffeeBrkConfig = {
        ENVIRONMENT: ENVIRONMENT,
        BASE_URLS: BASE_URLS,
        SITE_BASE: SITE_BASE,
        API_BASE: API_BASE,
        safeHttpUrl: safeHttpUrl,
        absoluteSiteUrl: absoluteSiteUrl,
        itemUrl: itemUrl,
        paginated: paginated,
        normalizeArticle: normalizeArticle,
        normalizeStory: normalizeStory,
        normalizeSocial: normalizeSocial,
        normalizeCategory: normalizeCategory,
        isTransientStatus: isTransientStatus,
        isTransientError: isTransientError,
        fetchJson: fetchJson,
        fetchJsonWithStaleCache: fetchJsonWithStaleCache,
        readStaleCache: readStaleCache,
        writeStaleCache: writeStaleCache
    };
})();
