/**
 * @file coffeebrk-auth.js
 * @description Coffeebrk account login + synced profile for the extension.
 *
 * Login is a device-pairing flow — the extension never sees a password:
 *   1. startPairing()  POST {API_BASE}/extension/pair/start, stores the
 *      pairing (id + device_secret + user_code + expiry) and opens the
 *      verification_url ({SITE_BASE}/extension/connect?code=XXXX-XXXX)
 *      in a new tab, where the user logs in on the web and approves.
 *   2. waitForApproval() polls POST {API_BASE}/extension/pair/poll every
 *      poll_interval_seconds until approved (token returned exactly once),
 *      expired/claimed (410) or rejected (401).
 *   3. The Bearer token (read-only ability) is kept ONLY in
 *      chrome.storage.local — never in sync storage, never hardcoded.
 *   4. fetchMe() GET {API_BASE}/extension/me caches a normalized snapshot
 *      (user, gamification, bookmarks, notifications, interests) in
 *      chrome.storage.local so pages render instantly, then refresh.
 *      A 401 means the token was revoked/expired: local state is cleared.
 *   5. logout() POST {API_BASE}/extension/logout (best effort, revokes the
 *      token server-side) and always clears local state.
 *
 * Loaded two ways, like coffeebrk-config.js (which must load first):
 *  - a classic script (<script src="coffeebrk-auth.js"></script> after
 *    coffeebrk-config.js, before newtab.js / options.js / popup.js), and
 *  - an ES module side-effect import in the background service worker
 *    (import './coffeebrk-auth.js' after the config import).
 * It therefore uses no import/export syntax and publishes everything on
 * globalThis.CoffeeBrkAuth. No DOM access — service-worker safe.
 *
 * @version 2.2.1
 * @license Proprietary — © CoffeeBrk.ai. All rights reserved.
 */

'use strict';

(function () {
    const config = globalThis.CoffeeBrkConfig || {};
    const SITE_BASE = config.SITE_BASE || 'https://coffeebrk.ai';
    const API_BASE = config.API_BASE || (SITE_BASE + '/api/v1');
    const safeHttpUrl = typeof config.safeHttpUrl === 'function'
        ? config.safeHttpUrl
        : function () { return null; };

    /** chrome.storage.local keys (token + snapshot + pairing live here only). */
    const KEYS = {
        token: 'coffeebrk_auth_token',
        snapshot: 'coffeebrk_auth_snapshot',
        pairing: 'coffeebrk_auth_pairing'
    };

    /** Site paths for synced-data links (verified against the 2.0 routes). */
    const SITE_PATHS = {
        dashboard: '/dashboard',
        streak: '/streak',
        wallet: '/wallet',
        level: '/dashboard/insights',
        notifications: '/dashboard/notifications',
        bookmarks: '/dashboard/saved',
        settings: '/dashboard/settings'
    };

    // ─── Errors ──────────────────────────────────────────────────────────

    /**
     * Auth failure with a machine-readable `code`:
     * 'network' | 'http' | 'unauthorized' | 'pairing_expired' |
     * 'pairing_rejected' | 'pairing_cancelled' | 'not_logged_in' |
     * 'bad_response' | 'backend_not_deployed' (pairing endpoints 404:
     * login service unavailable on the configured server)
     */
    const BACKEND_NOT_DEPLOYED_MESSAGE =
        'The login service is unavailable right now. The feed still '
        + 'works; please try logging in again in a little while.';

    function AuthError(code, message, status) {
        const err = new Error(message);
        err.name = 'AuthError';
        err.code = code;
        err.status = status || null;
        return err;
    }

    // ─── Pure helpers / normalizers ──────────────────────────────────────

    function num(value) {
        return typeof value === 'number' && Number.isFinite(value) ? value : null;
    }

    function str(value) {
        return typeof value === 'string' && value.trim() ? value.trim() : null;
    }

    function firstName(name) {
        const clean = str(name);
        return clean ? clean.split(/\s+/)[0] : null;
    }

    function initials(name, username) {
        const clean = str(name);
        if (clean) {
            const parts = clean.split(/\s+/);
            return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
        }
        const user = str(username);
        return user ? user[0].toUpperCase() : '?';
    }

    function normalizeUser(user) {
        user = user || {};
        const name = str(user.name);
        return {
            id: user.id != null ? user.id : null,
            name: name,
            firstName: firstName(name),
            username: str(user.username),
            email: str(user.email),
            avatarUrl: safeHttpUrl(user.avatar_url)
        };
    }

    /**
     * Normalizes a GET /extension/me payload ({ data: {...} } or bare data)
     * into the cached snapshot shape. Only real server values survive:
     * missing numbers become null (never invented), unsafe URLs become null.
     */
    function normalizeMe(payload, nowMs) {
        const data = (payload && payload.data) || payload || {};
        const g = data.gamification || {};
        const streak = g.streak || null;
        const level = g.level || null;
        const bookmarks = data.bookmarks || {};
        const notifications = data.notifications || {};

        return {
            user: normalizeUser(data.user),
            gamification: {
                enabled: g.enabled === true,
                streak: streak ? {
                    current: num(streak.current),
                    longest: num(streak.longest),
                    todayReads: num(streak.today_reads),
                    todaySaves: num(streak.today_saves)
                } : null,
                level: level ? {
                    level: num(level.level),
                    name: str(level.name),
                    xp: num(level.xp),
                    nextLevelXp: num(level.next_level_xp),
                    progressPct: num(level.progress_pct)
                } : null,
                points: num(g.points),
                xpToday: num(g.xp_today)
            },
            bookmarks: {
                count: num(bookmarks.count),
                recent: Array.isArray(bookmarks.recent) ? bookmarks.recent.slice(0, 5) : []
            },
            notifications: {
                unreadCount: num(notifications.unread_count),
                recent: Array.isArray(notifications.recent) ? notifications.recent.slice(0, 5) : []
            },
            interests: Array.isArray(data.interests)
                ? data.interests.filter(i => typeof i === 'string' && i.trim())
                : [],
            syncedAt: typeof nowMs === 'number' ? nowMs : Date.now()
        };
    }

    /**
     * Compact synced-data pills for a snapshot: only values the server
     * actually sent. Unread notifications show only when > 0 (badge style);
     * streak/points/level/bookmarks show whenever numeric, including 0.
     * Each pill: { key, label, value, path } — path is a site path.
     */
    function summarize(snapshot) {
        if (!snapshot) return [];
        const pills = [];
        const g = snapshot.gamification || {};

        if (g.enabled && g.streak && g.streak.current != null) {
            pills.push({
                key: 'streak',
                label: 'day streak',
                value: String(g.streak.current),
                path: SITE_PATHS.streak
            });
        }
        if (g.enabled && g.points != null) {
            pills.push({ key: 'points', label: 'points', value: String(g.points), path: SITE_PATHS.wallet });
        }
        if (g.enabled && g.level && g.level.level != null) {
            pills.push({
                key: 'level',
                label: g.level.name || 'level',
                value: 'Lv ' + g.level.level,
                path: SITE_PATHS.level
            });
        }
        const unread = snapshot.notifications && snapshot.notifications.unreadCount;
        if (unread != null && unread > 0) {
            pills.push({
                key: 'notifications',
                label: 'unread',
                value: String(unread),
                path: SITE_PATHS.notifications
            });
        }
        const bookmarkCount = snapshot.bookmarks && snapshot.bookmarks.count;
        if (bookmarkCount != null) {
            pills.push({
                key: 'bookmarks',
                label: bookmarkCount === 1 ? 'bookmark' : 'bookmarks',
                value: String(bookmarkCount),
                path: SITE_PATHS.bookmarks
            });
        }
        return pills;
    }

    function pairingExpired(pairing, nowMs) {
        if (!pairing || !pairing.expiresAt) return true;
        const expiry = Date.parse(pairing.expiresAt);
        return !Number.isFinite(expiry) || expiry <= (typeof nowMs === 'number' ? nowMs : Date.now());
    }

    /** Public view of a stored pairing — never exposes the device_secret. */
    function publicPairing(pairing) {
        if (!pairing) return null;
        return {
            userCode: pairing.userCode || null,
            verificationUrl: pairing.verificationUrl || null,
            expiresAt: pairing.expiresAt || null,
            pollIntervalSeconds: pairing.pollIntervalSeconds || 3
        };
    }

    /**
     * Derives UI state from stored values:
     * 'logged-in' (token present) | 'waiting' (unexpired pairing) | 'logged-out'.
     */
    function deriveState(stored, nowMs) {
        stored = stored || {};
        if (stored.token) {
            return { status: 'logged-in', snapshot: stored.snapshot || null, pairing: null };
        }
        if (stored.pairing && !pairingExpired(stored.pairing, nowMs)) {
            return { status: 'waiting', snapshot: null, pairing: publicPairing(stored.pairing) };
        }
        return { status: 'logged-out', snapshot: null, pairing: null };
    }

    // ─── Auth client (injectable deps for tests) ─────────────────────────

    /**
     * @param {Object} deps
     * @param {string} deps.apiBase
     * @param {string} deps.siteBase
     * @param {{get:Function,set:Function,remove:Function}} deps.storage
     *        Promise-based key/value store (chrome.storage.local adapter).
     * @param {Function} deps.fetchFn
     * @param {Function} [deps.openTab]  (url) => void; defaults to chrome.tabs/window.open.
     * @param {Function} [deps.now]      () => ms epoch.
     * @param {Function} [deps.sleep]    (ms) => Promise.
     */
    function createAuth(deps) {
        deps = deps || {};
        const apiBase = deps.apiBase || API_BASE;
        const siteBase = deps.siteBase || SITE_BASE;
        const storage = deps.storage;
        const fetchFn = deps.fetchFn || (typeof fetch === 'function' ? fetch : null);
        const now = deps.now || (() => Date.now());
        const sleep = deps.sleep || ((ms) => new Promise(resolve => setTimeout(resolve, ms)));
        const openTab = deps.openTab || defaultOpenTab;

        async function readAll() {
            const stored = await storage.get([KEYS.token, KEYS.snapshot, KEYS.pairing]);
            return {
                token: stored[KEYS.token] || null,
                snapshot: stored[KEYS.snapshot] || null,
                pairing: stored[KEYS.pairing] || null
            };
        }

        async function clearPairing() {
            await storage.remove([KEYS.pairing]);
        }

        async function clearSession() {
            await storage.remove([KEYS.token, KEYS.snapshot, KEYS.pairing]);
        }

        /** Current UI state; an expired stored pairing is discarded. */
        async function getState() {
            const stored = await readAll();
            if (!stored.token && stored.pairing && pairingExpired(stored.pairing, now())) {
                await clearPairing();
                stored.pairing = null;
            }
            return deriveState(stored, now());
        }

        async function postJson(path, body, token) {
            let response;
            try {
                response = await fetchFn(apiBase + path, {
                    method: 'POST',
                    headers: Object.assign(
                        { 'Accept': 'application/json', 'Content-Type': 'application/json' },
                        token ? { 'Authorization': 'Bearer ' + token } : {}
                    ),
                    body: JSON.stringify(body || {})
                });
            } catch (e) {
                throw AuthError('network', 'Could not reach Coffeebrk. Check your connection and try again.');
            }
            return response;
        }

        async function responseData(response) {
            try {
                const payload = await response.json();
                return (payload && payload.data) || payload || {};
            } catch (e) {
                return {};
            }
        }

        /**
         * Starts pairing: stores pairing state, opens the verification page
         * in a new tab (unless open === false) and returns the public
         * pairing ({ userCode, verificationUrl, expiresAt, ... }).
         */
        async function startPairing(options) {
            options = options || {};
            const response = await postJson('/extension/pair/start', {
                device_name: options.deviceName || 'Chrome extension'
            });
            if (response.status === 404) {
                throw AuthError('backend_not_deployed', BACKEND_NOT_DEPLOYED_MESSAGE, 404);
            }
            if (!response.ok) {
                throw AuthError('http', 'Could not start login (HTTP ' + response.status + '). Try again.', response.status);
            }
            const data = await responseData(response);
            if (!data.pairing_id || !data.device_secret || !data.user_code) {
                throw AuthError('bad_response', 'Unexpected response from Coffeebrk. Try again.');
            }
            const verificationUrl = safeHttpUrl(data.verification_url)
                || (siteBase + '/extension/connect?code=' + encodeURIComponent(data.user_code));
            const pairing = {
                pairingId: data.pairing_id,
                deviceSecret: data.device_secret,
                userCode: data.user_code,
                verificationUrl: verificationUrl,
                expiresAt: data.expires_at || null,
                pollIntervalSeconds: num(data.poll_interval_seconds) || 3
            };
            await storage.set({ [KEYS.pairing]: pairing });
            if (options.open !== false) openTab(verificationUrl);
            return publicPairing(pairing);
        }

        /**
         * One poll tick. Returns { status: 'pending' | 'approved' | 'none' }.
         * Throws AuthError 'pairing_expired' (410 / past expiry) or
         * 'pairing_rejected' (401) after discarding the pairing, and
         * 'network'/'http' for transient failures (pairing kept).
         */
        async function pollOnce() {
            const stored = await readAll();
            const pairing = stored.pairing;
            if (!pairing) return { status: 'none' };
            if (pairingExpired(pairing, now())) {
                await clearPairing();
                throw AuthError('pairing_expired', 'That login code expired. Start login again to get a new one.');
            }

            const response = await postJson('/extension/pair/poll', {
                pairing_id: pairing.pairingId,
                device_secret: pairing.deviceSecret
            });

            if (response.status === 404) {
                await clearPairing();
                throw AuthError('backend_not_deployed', BACKEND_NOT_DEPLOYED_MESSAGE, 404);
            }
            if (response.status === 410) {
                await clearPairing();
                throw AuthError('pairing_expired', 'That login code expired or was already used. Start login again.', 410);
            }
            if (response.status === 401) {
                await clearPairing();
                throw AuthError('pairing_rejected', 'Login was rejected. Start login again.', 401);
            }
            if (!response.ok) {
                throw AuthError('http', 'Login check failed (HTTP ' + response.status + ').', response.status);
            }

            const data = await responseData(response);
            if (data.status === 'approved' && data.token) {
                // Token is returned exactly once: store it, discard the
                // device_secret/pairing immediately, then sync the profile.
                await storage.set({ [KEYS.token]: data.token });
                await clearPairing();
                let snapshot = null;
                try {
                    snapshot = await fetchMe();
                } catch (e) {
                    // Logged in even if the first sync fails; cache what the
                    // approval response gave us so the UI shows the real user.
                    if (data.user) {
                        snapshot = normalizeMe({ data: { user: data.user } }, now());
                        await storage.set({ [KEYS.snapshot]: snapshot });
                    }
                }
                return { status: 'approved', snapshot: snapshot };
            }
            return { status: 'pending' };
        }

        /**
         * Polls until approval, expiry or cancellation. Transient network
         * errors keep polling until the pairing expires. `onUpdate` gets
         * { status: 'waiting' | 'pending', pairing, error? } ticks;
         * `isCancelled()` returning true stops with 'pairing_cancelled'
         * (the stored pairing is left for cancelPairing() to clear).
         * Resolves { status: 'approved', snapshot }.
         */
        async function waitForApproval(options) {
            options = options || {};
            const onUpdate = options.onUpdate || function () {};
            const isCancelled = options.isCancelled || function () { return false; };

            for (;;) {
                if (isCancelled()) {
                    throw AuthError('pairing_cancelled', 'Login cancelled.');
                }
                const stored = await readAll();
                if (!stored.pairing) {
                    // Claimed/cancelled elsewhere (another page) — if a token
                    // landed, that page already finished the login for us.
                    if (stored.token) return { status: 'approved', snapshot: stored.snapshot };
                    throw AuthError('pairing_cancelled', 'Login cancelled.');
                }
                if (pairingExpired(stored.pairing, now())) {
                    await clearPairing();
                    throw AuthError('pairing_expired', 'That login code expired. Start login again to get a new one.');
                }

                let result;
                try {
                    result = await pollOnce();
                } catch (e) {
                    if (e.code === 'network' || e.code === 'http') {
                        onUpdate({ status: 'pending', pairing: publicPairing(stored.pairing), error: e });
                        await sleep((stored.pairing.pollIntervalSeconds || 3) * 1000);
                        continue;
                    }
                    throw e;
                }
                if (result.status === 'approved') return result;
                if (result.status === 'none') {
                    throw AuthError('pairing_cancelled', 'Login cancelled.');
                }
                onUpdate({ status: 'pending', pairing: publicPairing(stored.pairing) });
                await sleep((stored.pairing.pollIntervalSeconds || 3) * 1000);
            }
        }

        /** Cancels a pending pairing locally (server code simply expires). */
        async function cancelPairing() {
            await clearPairing();
        }

        /**
         * GET /extension/me with the stored token; caches and returns the
         * normalized snapshot. 401 clears the session and throws
         * 'unauthorized'; network/other errors keep the cached snapshot.
         */
        async function fetchMe() {
            const stored = await readAll();
            if (!stored.token) {
                throw AuthError('not_logged_in', 'Not logged in.');
            }
            let response;
            try {
                response = await fetchFn(apiBase + '/extension/me', {
                    method: 'GET',
                    headers: {
                        'Accept': 'application/json',
                        'Authorization': 'Bearer ' + stored.token
                    }
                });
            } catch (e) {
                throw AuthError('network', 'Could not reach Coffeebrk to sync your profile.');
            }
            if (response.status === 404) {
                // Pairing backend not deployed yet; keep the cached
                // session/snapshot — this is not a revoked token.
                throw AuthError('backend_not_deployed', BACKEND_NOT_DEPLOYED_MESSAGE, 404);
            }
            if (response.status === 401) {
                await clearSession();
                throw AuthError('unauthorized', 'Your Coffeebrk session expired. Log in again.', 401);
            }
            if (!response.ok) {
                throw AuthError('http', 'Profile sync failed (HTTP ' + response.status + ').', response.status);
            }
            const snapshot = normalizeMe(await response.json(), now());
            await storage.set({ [KEYS.snapshot]: snapshot });
            return snapshot;
        }

        /**
         * Background-friendly refresh: returns the fresh snapshot, or the
         * cached one / null when logged out or unreachable. A 401 clears
         * the session inside fetchMe, so this then returns null.
         */
        async function refreshIfLoggedIn() {
            const stored = await readAll();
            if (!stored.token) return null;
            try {
                return await fetchMe();
            } catch (e) {
                if (e.code === 'unauthorized') return null;
                return stored.snapshot;
            }
        }

        /** Authenticated /me/bookmarks request with the stored token. */
        async function bookmarkRequest(method, path, body) {
            const stored = await readAll();
            if (!stored.token) throw AuthError('not_logged_in', 'Not logged in.');
            let response;
            try {
                response = await fetchFn(apiBase + '/me/bookmarks' + path, {
                    method: method,
                    headers: Object.assign(
                        { 'Accept': 'application/json', 'Authorization': 'Bearer ' + stored.token },
                        body ? { 'Content-Type': 'application/json' } : {}
                    ),
                    body: body ? JSON.stringify(body) : undefined
                });
            } catch (e) {
                throw AuthError('network', 'Could not reach Coffeebrk to sync bookmarks.');
            }
            if (response.status === 401) {
                await clearSession();
                throw AuthError('unauthorized', 'Your Coffeebrk session expired. Log in again.', 401);
            }
            return response;
        }

        async function serverBookmarks() {
            const items = [];
            for (let page = 1; page <= 20; page++) {
                const response = await bookmarkRequest('GET', '?per_page=50&page=' + page);
                if (!response.ok) {
                    throw AuthError('http', 'Bookmark sync failed (HTTP ' + response.status + ').', response.status);
                }
                const payload = await response.json();
                const data = Array.isArray(payload && payload.data) ? payload.data : [];
                items.push(...data);
                const last = payload && payload.meta && payload.meta.last_page;
                if (!last || page >= last) return items;
            }
            // Never merge against a partial list: it would look like removals.
            throw AuthError('http', 'Too many bookmarks to sync.');
        }

        /**
         * Three-way merge of local bookmark keys against the account.
         * `base` is what both sides agreed on at the last sync, so removals
         * (here or on the website) are not mistaken for new saves. Failed
         * writes stay out of agreement and are retried next time.
         * Returns { local, base, items, readOnly }; readOnly means the token
         * predates write access (403) and the user has to log in again.
         */
        async function syncBookmarks(local, base) {
            const items = await serverBookmarks();
            const server = new Set(items.map(i => String(i.id)));
            const mine = new Set(local);
            const agreed = new Set(base);
            const result = new Set(server);
            const nextBase = new Set(server);
            let readOnly = false;

            // Removed on the website since the last sync.
            for (const key of agreed) {
                if (!server.has(key)) mine.delete(key);
            }
            // Removed here since the last sync.
            for (const key of agreed) {
                if (mine.has(key) || !server.has(key)) continue;
                result.delete(key);
                const response = await bookmarkRequest('DELETE', '/' + encodeURIComponent(key));
                if (response.ok) nextBase.delete(key);
                else if (response.status === 403) readOnly = true;
            }
            // Saved here, not yet on the account.
            for (const key of mine) {
                if (server.has(key)) continue;
                if (!/^\d+$/.test(key)) { result.add(key); continue; }
                const response = await bookmarkRequest('POST', '', { content_item_id: Number(key) });
                if (response.status === 404) continue; // story no longer published
                result.add(key);
                if (response.ok) {
                    nextBase.add(key);
                    const saved = await responseData(response);
                    if (saved.id != null) items.unshift(saved);
                } else if (response.status === 403) {
                    readOnly = true;
                }
            }

            return {
                local: [...result],
                base: [...nextBase],
                items: items.filter(i => result.has(String(i.id))),
                readOnly: readOnly
            };
        }

        /** Revokes the token server-side (best effort) and clears local state. */
        async function logout() {
            const stored = await readAll();
            try {
                if (stored.token) {
                    await postJson('/extension/logout', {}, stored.token);
                }
            } catch (e) {
                // Best effort: local state is cleared regardless. The token
                // can also be revoked from the website's security settings.
            }
            await clearSession();
        }

        return {
            getState: getState,
            startPairing: startPairing,
            pollOnce: pollOnce,
            waitForApproval: waitForApproval,
            cancelPairing: cancelPairing,
            fetchMe: fetchMe,
            refreshIfLoggedIn: refreshIfLoggedIn,
            syncBookmarks: syncBookmarks,
            logout: logout
        };
    }

    // ─── Default instance (extension pages + service worker) ─────────────

    function defaultOpenTab(url) {
        if (typeof chrome !== 'undefined' && chrome.tabs && chrome.tabs.create) {
            chrome.tabs.create({ url: url });
        } else if (typeof window !== 'undefined' && window.open) {
            window.open(url, '_blank', 'noopener');
        }
    }

    function chromeLocalStorage() {
        return {
            get: (keys) => chrome.storage.local.get(keys),
            set: (items) => chrome.storage.local.set(items),
            remove: (keys) => chrome.storage.local.remove(keys)
        };
    }

    let defaultAuth = null;
    function auth() {
        if (!defaultAuth) {
            defaultAuth = createAuth({
                apiBase: API_BASE,
                siteBase: SITE_BASE,
                storage: chromeLocalStorage()
            });
        }
        return defaultAuth;
    }

    /**
     * Friendly, honest error text for the UI. In local mode a network
     * failure almost always means the dev server is off — say so, matching
     * the feed's error style.
     */
    function errorMessage(error) {
        if (error && error.code === 'network' && config.ENVIRONMENT === 'local') {
            return "Couldn't reach Coffeebrk at " + SITE_BASE.replace(/^https?:\/\//, '')
                + ' — is the local server running?';
        }
        return (error && error.message) || 'Something went wrong. Try again.';
    }

    globalThis.CoffeeBrkAuth = {
        KEYS: KEYS,
        SITE_PATHS: SITE_PATHS,
        AuthError: AuthError,
        createAuth: createAuth,
        auth: auth,
        normalizeMe: normalizeMe,
        normalizeUser: normalizeUser,
        summarize: summarize,
        deriveState: deriveState,
        pairingExpired: pairingExpired,
        publicPairing: publicPairing,
        firstName: firstName,
        initials: initials,
        errorMessage: errorMessage,
        siteUrl: function (path) { return SITE_BASE + (path || ''); }
    };
})();
