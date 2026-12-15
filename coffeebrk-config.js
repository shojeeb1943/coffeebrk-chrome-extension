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
 * @version 2.2.1
 * @license Proprietary — © CoffeeBrk.ai. All rights reserved.
 */

'use strict';

(function () {
    // ─── Environment switch ──────────────────────────────────────────────
    // 'production' → live site https://coffeebrk.ai (default, v2.2.1).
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
        normalizeCategory: normalizeCategory
    };
})();
