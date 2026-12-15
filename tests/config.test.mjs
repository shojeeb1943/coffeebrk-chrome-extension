// Normalizer tests for coffeebrk-config.js — run: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// The config is a classic script + module side-effect import; load it the
// classic way into this context, exactly like the extension pages do.
const src = readFileSync(new URL('../coffeebrk-config.js', import.meta.url), 'utf8');
vm.runInThisContext(src);
const C = globalThis.CoffeeBrkConfig;

test('environment defaults to production (live apex)', () => {
    assert.equal(C.ENVIRONMENT, 'production');
    assert.equal(C.SITE_BASE, 'https://coffeebrk.ai');
    assert.equal(C.API_BASE, 'https://coffeebrk.ai/api/v1');
    assert.equal(C.BASE_URLS.production, 'https://coffeebrk.ai');
    assert.equal(C.BASE_URLS.local, 'http://localhost:8001');
});

test('safeHttpUrl accepts http(s) only', () => {
    assert.equal(C.safeHttpUrl('https://example.com/a?b=1'), 'https://example.com/a?b=1');
    assert.equal(C.safeHttpUrl('http://localhost:8001/x.jpg'), 'http://localhost:8001/x.jpg');
    assert.equal(C.safeHttpUrl('javascript:alert(1)'), null);
    assert.equal(C.safeHttpUrl('data:image/png;base64,xx'), null);
    assert.equal(C.safeHttpUrl('/relative/path.jpg'), null);
    assert.equal(C.safeHttpUrl(''), null);
    assert.equal(C.safeHttpUrl(null), null);
    assert.equal(C.safeHttpUrl(undefined), null);
});

test('itemUrl builds from slug + configured base, ignores API url', () => {
    assert.equal(
        C.itemUrl({ slug: 'hello-world', url: 'https://wrong.example/hello-world' }),
        'https://coffeebrk.ai/hello-world');
    assert.equal(C.itemUrl({ slug: '/leading-slash' }), 'https://coffeebrk.ai/leading-slash');
    assert.equal(C.itemUrl({}), 'https://coffeebrk.ai');
    assert.equal(C.itemUrl(null), 'https://coffeebrk.ai');
});

test('paginated unwraps envelope and tolerates missing meta', () => {
    const page = C.paginated({
        data: [{ id: 1 }, { id: 2 }],
        meta: { current_page: 2, last_page: 5, per_page: 2, total: 9 }
    });
    assert.deepEqual(page, { items: [{ id: 1 }, { id: 2 }], total_pages: 5, total: 9, current_page: 2 });

    assert.deepEqual(C.paginated({ data: [{ id: 1 }] }),
        { items: [{ id: 1 }], total_pages: 1, total: 1, current_page: 1 });
    assert.deepEqual(C.paginated([{ id: 3 }]),
        { items: [{ id: 3 }], total_pages: 1, total: 1, current_page: 1 });
    assert.deepEqual(C.paginated(null),
        { items: [], total_pages: 1, total: 0, current_page: 1 });
});

test('normalizeArticle maps the 2.0 shape to UI fields', () => {
    const a = C.normalizeArticle({
        id: 7, type: 'article', title: 'Hello', slug: 'hello',
        url: 'https://coffeebrk.ai/hello', excerpt: 'Short version',
        external_image_url: 'https://cdn.example/img.jpg',
        source_name: 'The Verge', source_url: 'https://theverge.example/story',
        published_at: '2026-12-15T10:00:00+00:00',
        category: { id: 3, name: 'AI', slug: 'ai' }
    });
    assert.equal(a.id, 7);
    assert.equal(a.title, 'Hello');
    assert.equal(a.source, 'The Verge');
    assert.equal(a.date, '2026-12-15T10:00:00+00:00');
    assert.equal(a.image, 'https://cdn.example/img.jpg');
    assert.equal(a.source_url, 'https://theverge.example/story');
    assert.equal(a.permalink, 'https://coffeebrk.ai/hello');
    assert.equal(a.excerpt, 'Short version');
    assert.deepEqual(a.category, { slug: 'ai', name: 'AI' });
});

test('normalizeArticle fallbacks: source, unsafe image/source_url, null date', () => {
    const a = C.normalizeArticle({
        id: 8, title: 'No source', slug: 'no-source',
        external_image_url: 'javascript:alert(1)',
        source_name: null, source_url: 'not a url',
        published_at: null, category: { id: 1, name: 'Tech', slug: 'tech' }
    });
    assert.equal(a.source, 'Tech');
    assert.equal(a.image, null);
    assert.equal(a.source_url, 'https://coffeebrk.ai/no-source');
    assert.equal(a.date, null);

    assert.equal(C.normalizeArticle({ slug: 'x' }).source, 'Coffeebrk');
    assert.equal(C.normalizeArticle(null).permalink, 'https://coffeebrk.ai');
});

test('normalizeStory: caption, video_url, yt_video_id fallback', () => {
    const s = C.normalizeStory({
        id: 4, type: 'story', title: 'Clip', slug: 'clip',
        excerpt: 'Watch this', external_image_url: null,
        source_name: null, published_at: '2026-12-14T09:00:00+00:00',
        category: null,
        meta: { story: { video_url: 'https://www.tiktok.com/@x/video/1' } }
    });
    assert.equal(s.caption, 'Watch this');
    assert.equal(s.video_url, 'https://www.tiktok.com/@x/video/1');
    assert.equal(s.image, null);
    assert.equal(s.permalink, 'https://coffeebrk.ai/clip');

    const yt = C.normalizeStory({
        id: 5, title: 'YT', slug: 'yt',
        meta: { story: { video_url: null, yt_video_id: 'abc123XYZ_-' } }
    });
    assert.equal(yt.video_url, 'https://www.youtube.com/watch?v=abc123XYZ_-');

    assert.equal(C.normalizeStory({ slug: 'none' }).video_url, null);
});

test('normalizeSocial: profile, text from excerpt, metrics incl. 0 likes', () => {
    const post = C.normalizeSocial({
        id: 9, type: 'x_post', slug: 'post-by-someone',
        title: 'Truncated title text', excerpt: 'The full post text here',
        source_url: 'https://x.com/someone/status/1',
        published_at: '2026-12-15T12:00:00+00:00',
        meta: {
            x: {
                author_display_name: 'Some One', author_username: 'someone',
                author_avatar_url: 'https://pbs.example/avatar.jpg',
                author_verified: true,
                permalink: 'https://x.com/someone/status/1',
                like_count: 0, reply_count: 3, media_url: 'https://pbs.example/media.jpg'
            }
        }
    });
    assert.deepEqual(post.profile, {
        display_name: 'Some One', username: 'someone',
        verified: true, avatar_url: 'https://pbs.example/avatar.jpg'
    });
    assert.equal(post.text, 'The full post text here');
    assert.equal(post.posted_at, '2026-12-15T12:00:00+00:00');
    assert.deepEqual(post.metrics, { likes: 0, replies: 3 });
    assert.equal(post.url, 'https://x.com/someone/status/1');
    assert.equal(post.image, 'https://pbs.example/media.jpg');
});

test('normalizeSocial fallbacks: no meta.x, unverified, permalink', () => {
    const post = C.normalizeSocial({ id: 10, slug: 'bare', title: 'Only title', meta: null });
    assert.equal(post.profile.verified, false);
    assert.equal(post.profile.username, '');
    assert.equal(post.text, 'Only title');
    assert.deepEqual(post.metrics, { likes: 0, replies: 0 });
    assert.equal(post.url, 'https://coffeebrk.ai/bare');
    assert.equal(post.posted_at, null);
});

test('normalizeCategory keeps slug/name only', () => {
    assert.deepEqual(
        C.normalizeCategory({ id: 2, name: 'AI', slug: 'ai', published_count: 42 }),
        { slug: 'ai', name: 'AI' });
    assert.deepEqual(C.normalizeCategory(null), { slug: '', name: '' });
});

test('relative source_logo_url / image fields absolutise against SITE_BASE', () => {
    const a = C.normalizeArticle({
        slug: 'x', source_logo_url: '/source-favicon?host=example.com',
        external_image_url: '/images/hero.jpg'
    });
    assert.equal(a.source_logo_url, 'https://coffeebrk.ai/source-favicon?host=example.com');
    assert.equal(a.image, 'https://coffeebrk.ai/images/hero.jpg');
    assert.equal(C.absoluteSiteUrl('//cdn.example/a.jpg'), 'https://cdn.example/a.jpg');
    assert.equal(C.absoluteSiteUrl('javascript:alert(1)'), null);
    assert.equal(C.absoluteSiteUrl(null), null);
    assert.equal(C.normalizeStory({ slug: 's', source_logo_url: '/source-favicon?host=a.b' }).source_logo_url,
        'https://coffeebrk.ai/source-favicon?host=a.b');
});

test('absolute source_logo_url / external_image_url pass through unchanged', () => {
    const a = C.normalizeArticle({
        slug: 'live',
        source_logo_url: 'https://coffeebrk.ai/source-favicon?host=example.com',
        external_image_url: 'https://media.coffeebrk.ai/images/hero.jpg'
    });
    assert.equal(a.source_logo_url, 'https://coffeebrk.ai/source-favicon?host=example.com');
    assert.equal(a.image, 'https://media.coffeebrk.ai/images/hero.jpg');
    assert.equal(C.absoluteSiteUrl('https://coffeebrk.ai/source-favicon?host=a.b'),
        'https://coffeebrk.ai/source-favicon?host=a.b');
    const s = C.normalizeStory({
        slug: 'live-story',
        source_logo_url: 'https://coffeebrk.ai/source-favicon?host=example.com',
        external_image_url: 'https://media.coffeebrk.ai/story.jpg'
    });
    assert.equal(s.source_logo_url, 'https://coffeebrk.ai/source-favicon?host=example.com');
    assert.equal(s.image, 'https://media.coffeebrk.ai/story.jpg');
    const post = C.normalizeSocial({
        slug: 'live-post',
        source_logo_url: 'https://coffeebrk.ai/source-favicon?host=x.com',
        external_image_url: 'https://media.coffeebrk.ai/post.jpg',
        meta: { x: {} }
    });
    assert.equal(post.source_logo_url, 'https://coffeebrk.ai/source-favicon?host=x.com');
    assert.equal(post.image, 'https://media.coffeebrk.ai/post.jpg');
});

test('normalizeCategory handles live shape without content_count', () => {
    assert.deepEqual(
        C.normalizeCategory({ id: 1, name: 'Blog', slug: 'blog', published_count: 102 }),
        { slug: 'blog', name: 'Blog' });
    assert.deepEqual(
        C.normalizeCategory({ id: 2, name: 'AI', slug: 'ai', published_count: 0 }),
        { slug: 'ai', name: 'AI' });
});
