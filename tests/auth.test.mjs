// Auth tests for coffeebrk-auth.js — run: node --test tests/
// Mocked storage/fetch/sleep; no network, no Chrome APIs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Load config then auth the classic way, exactly like the extension pages.
vm.runInThisContext(readFileSync(new URL('../coffeebrk-config.js', import.meta.url), 'utf8'));
vm.runInThisContext(readFileSync(new URL('../coffeebrk-auth.js', import.meta.url), 'utf8'));
const A = globalThis.CoffeeBrkAuth;

const NOW = Date.parse('2026-12-16T00:00:00Z');
const FUTURE = new Date(NOW + 10 * 60 * 1000).toISOString();
const PAST = new Date(NOW - 1000).toISOString();

function mockStorage(initial = {}) {
    const data = { ...initial };
    return {
        data,
        get: async (keys) => Object.fromEntries(keys.filter(k => k in data).map(k => [k, data[k]])),
        set: async (items) => { Object.assign(data, items); },
        remove: async (keys) => { keys.forEach(k => delete data[k]); }
    };
}

function jsonResponse(status, body) {
    return { ok: status >= 200 && status < 300, status, json: async () => body };
}

/** routes: { '/extension/pair/start': [responseOrFn, ...] } consumed in order. */
function mockFetch(routes) {
    const calls = [];
    const queues = Object.fromEntries(Object.entries(routes).map(([k, v]) => [k, [...v]]));
    const fetchFn = async (url, options = {}) => {
        calls.push({ url, options });
        const path = Object.keys(queues).find(p => url.endsWith(p));
        if (!path || queues[path].length === 0) throw new Error('unexpected fetch ' + url);
        const next = queues[path].shift();
        if (next instanceof Error) throw next;
        return typeof next === 'function' ? next(url, options) : next;
    };
    return { fetchFn, calls };
}

function makeAuth(storage, fetchFn, opened = []) {
    return A.createAuth({
        apiBase: 'http://localhost:8001/api/v1',
        siteBase: 'http://localhost:8001',
        storage,
        fetchFn,
        openTab: (url) => opened.push(url),
        now: () => NOW,
        sleep: async () => { }
    });
}

const ME_PAYLOAD = {
    data: {
        user: {
            id: 5, name: 'Real Person', username: 'realp', email: 'real@example.com',
            avatar_url: 'https://cdn.example/avatar.jpg'
        },
        gamification: {
            enabled: true,
            streak: { current: 7, longest: 21, today_reads: 3, today_saves: 1 },
            level: { level: 4, name: 'Barista', xp: 900, next_level_xp: 1200, progress_pct: 75 },
            points: 1234, xp_today: 40
        },
        bookmarks: { count: 12, recent: [{ id: 1, saved_at: '2026-12-15T00:00:00Z' }] },
        notifications: { unread_count: 2, recent: [{ id: 9, title: 'Hi' }] },
        interests: ['AI', 'Tech']
    }
};

test('normalizeMe maps the /extension/me shape, keeps only real values', () => {
    const snap = A.normalizeMe(ME_PAYLOAD, NOW);
    assert.equal(snap.user.name, 'Real Person');
    assert.equal(snap.user.firstName, 'Real');
    assert.equal(snap.user.avatarUrl, 'https://cdn.example/avatar.jpg');
    assert.equal(snap.gamification.streak.current, 7);
    assert.equal(snap.gamification.level.name, 'Barista');
    assert.equal(snap.gamification.points, 1234);
    assert.equal(snap.bookmarks.count, 12);
    assert.equal(snap.notifications.unreadCount, 2);
    assert.deepEqual(snap.interests, ['AI', 'Tech']);
    assert.equal(snap.syncedAt, NOW);
});

test('normalizeMe fallbacks: unsafe avatar, missing blocks -> nulls, no invented data', () => {
    const snap = A.normalizeMe({ data: { user: { name: 'Solo', avatar_url: 'javascript:alert(1)' } } }, NOW);
    assert.equal(snap.user.avatarUrl, null);
    assert.equal(snap.user.email, null);
    assert.equal(snap.gamification.enabled, false);
    assert.equal(snap.gamification.streak, null);
    assert.equal(snap.gamification.points, null);
    assert.equal(snap.bookmarks.count, null);
    assert.equal(snap.notifications.unreadCount, null);
    assert.deepEqual(snap.interests, []);
    assert.equal(A.normalizeMe(null, NOW).user.name, null);
});

test('summarize shows only present values; unread 0 hidden; disabled gamification hidden', () => {
    const pills = A.summarize(A.normalizeMe(ME_PAYLOAD, NOW));
    assert.deepEqual(pills.map(p => [p.key, p.value, p.path]), [
        ['streak', '7', '/streak'],
        ['points', '1234', '/wallet'],
        ['level', 'Lv 4', '/dashboard/insights'],
        ['notifications', '2', '/dashboard/notifications'],
        ['bookmarks', '12', '/dashboard/saved']
    ]);

    const zeroUnread = A.normalizeMe({
        data: {
            user: { name: 'X' },
            gamification: { enabled: false, streak: { current: 3 }, points: 10, level: { level: 2 } },
            bookmarks: { count: 0 },
            notifications: { unread_count: 0 }
        }
    }, NOW);
    assert.deepEqual(A.summarize(zeroUnread).map(p => p.key), ['bookmarks']);
    assert.deepEqual(A.summarize(null), []);
});

test('deriveState: logged-in / waiting / logged-out / expired pairing', () => {
    assert.equal(A.deriveState({ token: 't', snapshot: { user: {} } }, NOW).status, 'logged-in');
    const waiting = A.deriveState({
        pairing: { userCode: 'ABCD-1234', deviceSecret: 's', expiresAt: FUTURE, verificationUrl: 'http://x' }
    }, NOW);
    assert.equal(waiting.status, 'waiting');
    assert.equal(waiting.pairing.userCode, 'ABCD-1234');
    assert.equal('deviceSecret' in waiting.pairing, false);
    assert.equal(A.deriveState({ pairing: { expiresAt: PAST } }, NOW).status, 'logged-out');
    assert.equal(A.deriveState({}, NOW).status, 'logged-out');
});

test('firstName / initials', () => {
    assert.equal(A.firstName('Real Person'), 'Real');
    assert.equal(A.firstName('  '), null);
    assert.equal(A.initials('Real Person'), 'RP');
    assert.equal(A.initials('Real'), 'R');
    assert.equal(A.initials(null, 'realp'), 'R');
    assert.equal(A.initials(null, null), '?');
});

test('startPairing stores pairing, opens verification_url, hides secret', async () => {
    const storage = mockStorage();
    const opened = [];
    const { fetchFn, calls } = mockFetch({
        '/extension/pair/start': [jsonResponse(201, {
            data: {
                pairing_id: 'pair-1', user_code: 'ABCD-1234', device_secret: 'sekret',
                expires_at: FUTURE,
                verification_url: 'http://localhost:8001/extension/connect?code=ABCD-1234',
                poll_interval_seconds: 3
            }
        })]
    });
    const auth = makeAuth(storage, fetchFn, opened);
    const pairing = await auth.startPairing();

    assert.equal(pairing.userCode, 'ABCD-1234');
    assert.equal('deviceSecret' in pairing, false);
    assert.deepEqual(opened, ['http://localhost:8001/extension/connect?code=ABCD-1234']);
    assert.equal(storage.data[A.KEYS.pairing].deviceSecret, 'sekret');
    assert.equal(calls[0].options.method, 'POST');
    assert.equal(JSON.parse(calls[0].options.body).device_name, 'Chrome extension');
    assert.equal((await auth.getState()).status, 'waiting');
});

test('poll pending -> approved stores token once, discards secret, caches snapshot', async () => {
    const storage = mockStorage({
        [A.KEYS.pairing]: {
            pairingId: 'pair-1', deviceSecret: 'sekret', userCode: 'ABCD-1234',
            verificationUrl: 'http://localhost:8001/extension/connect?code=ABCD-1234',
            expiresAt: FUTURE, pollIntervalSeconds: 3
        }
    });
    const { fetchFn, calls } = mockFetch({
        '/extension/pair/poll': [
            jsonResponse(200, { data: { status: 'pending' } }),
            jsonResponse(200, {
                data: {
                    status: 'approved', token: 'tok-123', token_type: 'Bearer',
                    abilities: ['read'], user: ME_PAYLOAD.data.user
                }
            })
        ],
        '/extension/me': [jsonResponse(200, ME_PAYLOAD)]
    });
    const auth = makeAuth(storage, fetchFn);

    assert.deepEqual(await auth.pollOnce(), { status: 'pending' });
    const result = await auth.waitForApproval();
    assert.equal(result.status, 'approved');
    assert.equal(result.snapshot.user.name, 'Real Person');
    assert.equal(storage.data[A.KEYS.token], 'tok-123');
    assert.equal(A.KEYS.pairing in storage.data, false);
    assert.equal(storage.data[A.KEYS.snapshot].gamification.points, 1234);

    const pollCall = calls.find(c => c.url.endsWith('/extension/pair/poll'));
    assert.deepEqual(JSON.parse(pollCall.options.body),
        { pairing_id: 'pair-1', device_secret: 'sekret' });
    const meCall = calls.find(c => c.url.endsWith('/extension/me'));
    assert.equal(meCall.options.headers.Authorization, 'Bearer tok-123');
    assert.equal((await auth.getState()).status, 'logged-in');
});

test('poll 410 / 401 discards pairing and throws; expired pairing never polls', async () => {
    const pairing = {
        pairingId: 'p', deviceSecret: 's', userCode: 'X', expiresAt: FUTURE, pollIntervalSeconds: 3
    };
    let storage = mockStorage({ [A.KEYS.pairing]: pairing });
    let auth = makeAuth(storage, mockFetch({
        '/extension/pair/poll': [jsonResponse(410, { message: 'gone' })]
    }).fetchFn);
    await assert.rejects(auth.pollOnce(), (e) => e.code === 'pairing_expired' && e.status === 410);
    assert.equal(A.KEYS.pairing in storage.data, false);

    storage = mockStorage({ [A.KEYS.pairing]: pairing });
    auth = makeAuth(storage, mockFetch({
        '/extension/pair/poll': [jsonResponse(401, { message: 'no' })]
    }).fetchFn);
    await assert.rejects(auth.pollOnce(), (e) => e.code === 'pairing_rejected');
    assert.equal(A.KEYS.pairing in storage.data, false);

    storage = mockStorage({ [A.KEYS.pairing]: { ...pairing, expiresAt: PAST } });
    auth = makeAuth(storage, mockFetch({}).fetchFn); // any fetch would throw
    await assert.rejects(auth.pollOnce(), (e) => e.code === 'pairing_expired');
    assert.equal((await auth.getState()).status, 'logged-out');
});

test('waitForApproval retries transient network errors until approval', async () => {
    const storage = mockStorage({
        [A.KEYS.pairing]: {
            pairingId: 'p', deviceSecret: 's', userCode: 'X',
            expiresAt: FUTURE, pollIntervalSeconds: 3
        }
    });
    const { fetchFn } = mockFetch({
        '/extension/pair/poll': [
            new Error('server off'),
            jsonResponse(200, { data: { status: 'approved', token: 'tok', user: ME_PAYLOAD.data.user } })
        ],
        '/extension/me': [jsonResponse(200, ME_PAYLOAD)]
    });
    const auth = makeAuth(storage, fetchFn);
    const updates = [];
    const result = await auth.waitForApproval({ onUpdate: (u) => updates.push(u) });
    assert.equal(result.status, 'approved');
    assert.equal(updates.length, 1);
    assert.equal(updates[0].error.code, 'network');
});

test('fetchMe 401 clears token + snapshot; network error keeps cache', async () => {
    let storage = mockStorage({
        [A.KEYS.token]: 'tok', [A.KEYS.snapshot]: A.normalizeMe(ME_PAYLOAD, NOW)
    });
    let auth = makeAuth(storage, mockFetch({
        '/extension/me': [jsonResponse(401, { message: 'revoked' })]
    }).fetchFn);
    await assert.rejects(auth.fetchMe(), (e) => e.code === 'unauthorized');
    assert.deepEqual(storage.data, {});
    assert.equal(await auth.refreshIfLoggedIn(), null);

    storage = mockStorage({
        [A.KEYS.token]: 'tok', [A.KEYS.snapshot]: A.normalizeMe(ME_PAYLOAD, NOW)
    });
    auth = makeAuth(storage, mockFetch({ '/extension/me': [new Error('off')] }).fetchFn);
    await assert.rejects(auth.fetchMe(), (e) => e.code === 'network');
    assert.equal(storage.data[A.KEYS.token], 'tok');
    const cached = await auth.refreshIfLoggedIn(); // fetch fails again -> cached snapshot
    assert.equal(cached.user.name, 'Real Person');
    assert.equal(storage.data[A.KEYS.snapshot].user.name, 'Real Person');
});

test('logout revokes with Bearer and always clears local state', async () => {
    let storage = mockStorage({
        [A.KEYS.token]: 'tok', [A.KEYS.snapshot]: { user: {} }, [A.KEYS.pairing]: { x: 1 }
    });
    const { fetchFn, calls } = mockFetch({
        '/extension/logout': [jsonResponse(200, { data: { ok: true } })]
    });
    await makeAuth(storage, fetchFn).logout();
    assert.equal(calls[0].options.headers.Authorization, 'Bearer tok');
    assert.deepEqual(storage.data, {});

    storage = mockStorage({ [A.KEYS.token]: 'tok', [A.KEYS.snapshot]: { user: {} } });
    const failing = mockFetch({ '/extension/logout': [new Error('off')] });
    await makeAuth(storage, failing.fetchFn).logout(); // must not throw
    assert.deepEqual(storage.data, {});
});

test('cancelPairing clears waiting state; getState discards expired pairing', async () => {
    const storage = mockStorage({
        [A.KEYS.pairing]: { pairingId: 'p', deviceSecret: 's', userCode: 'X', expiresAt: FUTURE }
    });
    const auth = makeAuth(storage, mockFetch({}).fetchFn);
    assert.equal((await auth.getState()).status, 'waiting');
    await auth.cancelPairing();
    assert.equal((await auth.getState()).status, 'logged-out');

    const expired = mockStorage({
        [A.KEYS.pairing]: { pairingId: 'p', deviceSecret: 's', userCode: 'X', expiresAt: PAST }
    });
    const auth2 = makeAuth(expired, mockFetch({}).fetchFn);
    assert.equal((await auth2.getState()).status, 'logged-out');
    assert.equal(A.KEYS.pairing in expired.data, false);
});

test('pairing backend 404 -> honest backend_not_deployed, no fake success', async () => {
    const storage = mockStorage();
    const opened = [];
    const auth = makeAuth(storage, mockFetch({
        '/extension/pair/start': [jsonResponse(404, { message: 'Not found' })]
    }).fetchFn, opened);
    await assert.rejects(auth.startPairing(), (e) =>
        e.code === 'backend_not_deployed' && e.status === 404
        && /login service is unavailable right now/.test(e.message)
        && /feed still works/.test(e.message));
    assert.deepEqual(opened, []);
    assert.equal((await auth.getState()).status, 'logged-out');
    assert.match(A.errorMessage({ code: 'backend_not_deployed', message: 'The login service is unavailable right now — x' }),
        /unavailable/);
});

test('/extension/me 404 -> backend_not_deployed, cached session kept', async () => {
    const storage = mockStorage({
        [A.KEYS.token]: 'tok', [A.KEYS.snapshot]: A.normalizeMe(ME_PAYLOAD, NOW)
    });
    const auth = makeAuth(storage, mockFetch({
        '/extension/me': [jsonResponse(404, { message: 'Not found' })]
    }).fetchFn);
    await assert.rejects(auth.fetchMe(), (e) => e.code === 'backend_not_deployed');
    assert.equal(storage.data[A.KEYS.token], 'tok');
});

// Account with bookmarks 1 and 2; records writes.
function bookmarkAuth(writeStatus = 200) {
    const writes = [];
    const auth = A.createAuth({
        apiBase: 'https://x.test/api/v1',
        storage: mockStorage({ [A.KEYS.token]: 't' }),
        fetchFn: async (url, options) => {
            if (options.method === 'GET') return jsonResponse(200, { data: [{ id: 1 }, { id: 2 }], meta: { last_page: 1 } });
            writes.push(options.method + ' ' + url.split('/me/bookmarks')[1] + (options.body || ''));
            return jsonResponse(writeStatus, { data: { id: 3 } });
        }
    });
    return { auth, writes };
}

test('bookmark sync: uploads local saves, removes local removals, keeps web ones', async () => {
    const { auth, writes } = bookmarkAuth();
    const result = await auth.syncBookmarks(['1', '3'], ['1', '2']);
    assert.deepEqual(writes, ['DELETE /2', 'POST {"content_item_id":3}']);
    assert.deepEqual(result.local.sort(), ['1', '3']);
    assert.deepEqual(result.base.sort(), ['1', '3']);
    assert.equal(result.readOnly, false);
});

test('bookmark sync: website removal is not re-uploaded', async () => {
    const { auth, writes } = bookmarkAuth();
    const result = await auth.syncBookmarks(['1', '2', '9'], ['1', '2', '9']);
    assert.deepEqual(writes, []);
    assert.deepEqual(result.local.sort(), ['1', '2']);
});

test('bookmark sync: read-only token keeps unsynced saves for later', async () => {
    const { auth } = bookmarkAuth(403);
    const result = await auth.syncBookmarks(['3'], []);
    assert.equal(result.readOnly, true);
    assert.ok(result.local.includes('3'));
    assert.ok(!result.base.includes('3'));
});
