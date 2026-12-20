// Resilient-fetch tests for coffeebrk-config.js — run: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const src = readFileSync(new URL('../coffeebrk-config.js', import.meta.url), 'utf8');
vm.runInThisContext(src);
const C = globalThis.CoffeeBrkConfig;

const okJson = (data) => ({ ok: true, status: 200, json: async () => data });
const errStatus = (status) => ({ ok: false, status, json: async () => ({}) });
const noSleep = async () => {};

test('transient classification: gateway/rate-limit yes, real 4xx no', () => {
    for (const s of [408, 429, 500, 502, 503, 504]) assert.equal(C.isTransientStatus(s), true, String(s));
    for (const s of [200, 400, 401, 403, 404, 422]) assert.equal(C.isTransientStatus(s), false, String(s));
    assert.equal(C.isTransientError(new TypeError('Failed to fetch')), true);
    const abort = new Error('aborted'); abort.name = 'AbortError';
    assert.equal(C.isTransientError(abort), true);
    assert.equal(C.isTransientError(new Error('boom')), false);
    assert.equal(C.isTransientError(null), false);
});

test('fetchJson retries 503 then succeeds, with backoff sleeps', async () => {
    let calls = 0; const sleeps = [];
    const data = await C.fetchJson('https://coffeebrk.ai/api/v1/articles', {
        sleep: async (ms) => sleeps.push(ms), random: () => 0,
        fetchImpl: async () => (++calls < 3 ? errStatus(503) : okJson({ data: [1] }))
    });
    assert.deepEqual(data, { data: [1] });
    assert.equal(calls, 3);
    assert.deepEqual(sleeps, [500, 1000]);
});

test('fetchJson does not retry 404', async () => {
    let calls = 0;
    await assert.rejects(
        C.fetchJson('https://coffeebrk.ai/nope', {
            sleep: noSleep, fetchImpl: async () => { calls++; return errStatus(404); }
        }),
        (e) => e.status === 404 && e.transient === false);
    assert.equal(calls, 1);
});

test('fetchJson retries network failure, gives up after max retries', async () => {
    let calls = 0;
    await assert.rejects(
        C.fetchJson('https://coffeebrk.ai/api/v1/articles', {
            sleep: noSleep, retries: 2,
            fetchImpl: async () => { calls++; throw new TypeError('Failed to fetch'); }
        }),
        /Failed to fetch/);
    assert.equal(calls, 3);
});

test('fetchJson times out via AbortController', async () => {
    await assert.rejects(
        C.fetchJson('https://coffeebrk.ai/slow', {
            timeoutMs: 20, retries: 0, sleep: noSleep,
            fetchImpl: (url, opts) => new Promise((resolve, reject) => {
                opts.signal.addEventListener('abort', () => {
                    const e = new Error('aborted'); e.name = 'AbortError'; reject(e);
                });
            })
        }),
        (e) => e.name === 'AbortError' && C.isTransientError(e));
});

function fakeStorage() {
    const map = new Map();
    return {
        map,
        get: async (k) => (map.has(k) ? { [k]: map.get(k) } : {}),
        set: async (obj) => { for (const [k, v] of Object.entries(obj)) map.set(k, v); }
    };
}

test('stale cache: success writes, transient failure serves last good', async () => {
    const storage = fakeStorage();
    const first = await C.fetchJsonWithStaleCache('articles_1__', 'https://x/a', {
        storage, sleep: noSleep, fetchImpl: async () => okJson({ data: ['fresh'] })
    });
    assert.deepEqual(first, { data: { data: ['fresh'] }, stale: false });

    const second = await C.fetchJsonWithStaleCache('articles_1__', 'https://x/a', {
        storage, sleep: noSleep, retries: 1,
        fetchImpl: async () => errStatus(502)
    });
    assert.deepEqual(second, { data: { data: ['fresh'] }, stale: true });
});

test('stale cache: no cache + transient failure still throws; 4xx never served stale', async () => {
    const storage = fakeStorage();
    await assert.rejects(
        C.fetchJsonWithStaleCache('k', 'https://x/a', {
            storage, sleep: noSleep, retries: 0, fetchImpl: async () => errStatus(503)
        }), (e) => e.status === 503);

    await C.writeStaleCache('k', { data: ['old'] }, storage);
    await assert.rejects(
        C.fetchJsonWithStaleCache('k', 'https://x/a', {
            storage, sleep: noSleep, fetchImpl: async () => errStatus(404)
        }), (e) => e.status === 404);
});

test('manifest grants TikTok host permission for oEmbed thumbnails', () => {
    const manifest = JSON.parse(
        readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
    assert.ok(manifest.host_permissions.includes('https://www.tiktok.com/*'));
    assert.match(manifest.content_security_policy.extension_pages,
        /connect-src[^;]*https:\/\/www\.tiktok\.com/);
    assert.equal(manifest.version, '2.3.0');
});
