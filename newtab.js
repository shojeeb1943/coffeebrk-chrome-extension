/**
 * @file newtab.js
 * @description New Tab page controller for the CoffeeBrk Chrome Extension (Editorial Redesign).
 *
 * Responsibilities:
 *  - Load and apply user settings from the background service worker.
 *  - Render greeting, search bar, and quick-access shortcuts.
 *  - Fetch and display mixed news articles & video reel stories in a 3-column feed.
 *  - Render curated X (Twitter) AI market intelligence cards in the sidebar.
 *  - Support video modal playback for Reels/Stories.
 *  - Infinite scroll for continuous story discovery.
 *  - Real-time settings sync via chrome.storage.onChanged.
 *
 * @version 2.2.1
 * @author  CoffeeBrk.ai <hello@coffeebrk.ai>
 * @license Proprietary — © 2024 CoffeeBrk.ai. All rights reserved.
 */

(() => {
    'use strict';

    // ─── Config (shared, see coffeebrk-config.js) ────────────────────────
    const { ENVIRONMENT, SITE_BASE, API_BASE, safeHttpUrl, paginated,
            normalizeArticle, normalizeStory, normalizeCategory } = globalThis.CoffeeBrkConfig;
    const Auth = globalThis.CoffeeBrkAuth;
    const Sky = globalThis.CoffeeBrkSky;

    const SEARCH_ENGINES = {
        google: 'https://www.google.com/search',
        bing: 'https://www.bing.com/search',
        duckduckgo: 'https://duckduckgo.com/',
        brave: 'https://search.brave.com/search'
    };

    // ─── Module State ─────────────────────────────────────────────────────
    let currentPage = 1;
    let totalPages = 1;
    let isLoading = false;
    let activeCategory = '';
    let settings = null;
    let storiesCache = [];
    let socialCache = [];
    let loadedArticles = [];
    let savedOnlyMode = false;
    let accountBookmarks = [];      // normalized stories saved on the account
    let bookmarkSyncRunning = false;
    let bookmarkSyncQueued = false;
    let bookmarksNeedReconnect = false;
    let hasMoreArticles = true;
    let autoRefreshTimer = null;
    let authState = { status: 'logged-out', snapshot: null, pairing: null };
    let authError = null;
    let authBusy = false;
    let authPollGeneration = 0;

    const DEFAULT_SETTINGS = {
        theme: 'light',
        accentColor: '#B46938',
        cardLayout: 'grid',
        showImages: true,
        showExcerpts: true,
        showShortcuts: true,
        shortcutMode: 'prefixed', // 'prefixed' | 'mostVisited'
        shortcuts: [
            { name: 'Google', url: 'https://google.com', icon: 'google', enabled: true },
            { name: 'YouTube', url: 'https://youtube.com', icon: 'youtube', enabled: true },
            { name: 'GitHub', url: 'https://github.com', icon: 'github', enabled: true },
            { name: 'X', url: 'https://x.com', icon: 'x', enabled: true },
            { name: 'Notion', url: 'https://notion.so', icon: 'notion', enabled: true },
            { name: 'LinkedIn', url: 'https://linkedin.com', icon: 'linkedin', enabled: true }
        ],
        maxShortcuts: 8,
        showSearchBar: true,
        showGreeting: true,
        searchEngine: 'google',
        customGreeting: '',
        articlesPerPage: 18,
        openLinksIn: 'newTab',
        defaultCategory: '',
        showSocialFeed: true,
        autoRefresh: true,
        refreshInterval: 15
    };

    // ─── DOM refs ────────────────────────────────────────────────────────
    const grid = document.getElementById('news-grid');
    const socialFeedEl = document.getElementById('social-feed');
    const loader = document.getElementById('loader');
    const emptyState = document.getElementById('empty-state');
    const errorState = document.getElementById('error-state');
    const retryBtn = document.getElementById('retry-btn');
    const greetingEl = document.getElementById('greeting');
    const greetingLineEl = document.getElementById('greeting-line');
    const greetingLeadEl = document.getElementById('greeting-lead');
    const greetingWaveEl = document.getElementById('greeting-wave');
    const userNameDisplay = document.getElementById('user-name-display');
    const authLoginBtn = document.getElementById('auth-login-btn');
    const authWaitingEl = document.getElementById('auth-waiting');
    const authCodeEl = document.getElementById('auth-code');
    const authCancelBtn = document.getElementById('auth-cancel-btn');
    const authErrorEl = document.getElementById('auth-error');
    const authPillsEl = document.getElementById('auth-pills');
    const statsLoggedInEl = document.getElementById('stats-logged-in');
    const statsGuestEl = document.getElementById('stats-guest');
    const statsStreakVal = document.getElementById('stats-streak-val');
    const statsPointsVal = document.getElementById('stats-points-val');
    const statsLevelVal = document.getElementById('stats-level-val');
    const statsXpVal = document.getElementById('stats-xp-val');
    const statsProgressFill = document.getElementById('stats-progress-fill');
    const statsStreakLink = document.getElementById('stats-streak-link');
    const statsPointsLink = document.getElementById('stats-points-link');
    const statsLevelLink = document.getElementById('stats-level-link');
    const appsBtn = document.getElementById('apps-btn');
    const appsPopover = document.getElementById('apps-popover');
    const notifBtn = document.getElementById('notif-btn');
    const notifPopover = document.getElementById('notif-popover');
    const notifBadge = document.getElementById('notif-badge');
    const notifList = document.getElementById('notif-list');
    const categoryBar = document.getElementById('category-bar');
    const bentoShowcaseSection = document.getElementById('bento-showcase-section');
    const bentoShowcase = document.getElementById('bento-showcase');
    const moreStoriesHeader = document.getElementById('more-stories-header');
    const reelsSection = document.getElementById('reels-section');
    const reelsStrip = document.getElementById('reels-strip');
    const savedCountText = document.getElementById('saved-count-text');
    const toggleSavedBtn = document.getElementById('toggle-saved-btn');
    const viewAllBtn = document.getElementById('view-all-btn');
    const viewSavedBtn = document.getElementById('view-saved-btn');
    const savedBadge = document.getElementById('saved-badge');
    const continueReadingBody = document.getElementById('continue-reading-body');
    const todaysPickBody = document.getElementById('todays-pick-body');
    const socialSection = document.getElementById('social-section');
    const searchInput = document.getElementById('search-input');
    const searchKbd = document.getElementById('search-kbd');
    const shortcutModal = document.getElementById('shortcut-modal');
    const shortcutModalBackdrop = document.getElementById('shortcut-modal-backdrop');
    const shortcutModalForm = document.getElementById('shortcut-modal-form');
    const shortcutNameInput = document.getElementById('shortcut-name-input');
    const shortcutUrlInput = document.getElementById('shortcut-url-input');
    const shortcutCancelBtn = document.getElementById('shortcut-cancel-btn');
    const profileBtn = document.getElementById('profile-btn');
    const profileAvatar = document.getElementById('profile-avatar');
    const profileInitials = document.getElementById('profile-initials');
    const searchSection = document.getElementById('search-section');
    const shortcutsSection = document.getElementById('shortcuts-section');
    const searchForm = document.getElementById('search-form');
    const videoModal = document.getElementById('video-modal');
    const videoModalContent = document.getElementById('video-modal-content');
    const videoModalClose = document.querySelector('.video-modal__close');
    const videoModalBackdrop = document.querySelector('.video-modal__backdrop');
    const videoModalPrevBtn = document.querySelector('.video-modal__nav--prev');
    const videoModalNextBtn = document.querySelector('.video-modal__nav--next');
    const loadMoreContainer = document.getElementById('load-more-container');
    const loadMoreBtn = document.getElementById('load-more-btn');
    const loadMoreText = loadMoreBtn?.querySelector('.load-more-text');

    // ─── Initialize ──────────────────────────────────────────────────────
    async function init() {
        // Start real-time sky/sun/moon cycle immediately
        if (Sky) {
            Sky.updateSky();
            setInterval(() => {
                Sky.updateSky();
                renderGreeting();
            }, 30000);
        }

        await loadSettings();
        applySettings();
        renderGreeting();
        renderShortcuts();
        renderContinueReading(null);
        updateSavedUI();
        renderSocialFeed();
        setupEventListeners();
        setupVideoModal();
        setupTopPopovers();
        setupShortcutModal();

        // Fetch categories, stories, then articles
        fetchCategories();
        await fetchStories();
        fetchNews(1);
        setupAuth();
        setupAutoRefresh();
    }

    // ─── Account / Auth ───────────────────────────────────────────────────
    // Real identity only, from Coffeebrk pairing login (coffeebrk-auth.js):
    // logged out → login prompt, waiting → approval code, logged in →
    // real name/avatar + synced stat pills. No fake/default name anywhere.
    function setupAuth() {
        document.querySelectorAll('.brand a, .editorial-footer__logo a')
            .forEach(a => { a.href = SITE_BASE; });

        authLoginBtn?.addEventListener('click', startLogin);
        authCancelBtn?.addEventListener('click', cancelLogin);
        profileBtn?.addEventListener('click', (e) => {
            if (authState.status === 'logged-out') {
                e.preventDefault();
                startLogin();
            } else if (authState.status === 'waiting') {
                e.preventDefault();
                const url = authState.pairing?.verificationUrl;
                if (url && typeof chrome !== 'undefined' && chrome.tabs?.create) {
                    chrome.tabs.create({ url });
                } else if (url) {
                    window.open(url, '_blank', 'noopener');
                }
            }
            // logged-in: normal link to the dashboard (href set in render)
        });
        if (profileAvatar) {
            profileAvatar.addEventListener('error', () => {
                // Avatar failed to load (offline/CSP): fall back to initials.
                profileBtn?.classList.remove('has-avatar');
                if (authState.snapshot?.user) showInitials(authState.snapshot.user);
            });
        }

        refreshAuthState();
    }

    /** Renders from the cached snapshot instantly, then syncs/resumes. */
    async function refreshAuthState() {
        try {
            authState = await Auth.auth().getState();
        } catch (e) {
            authState = { status: 'logged-out', snapshot: null, pairing: null };
        }
        renderGreeting();

        if (authState.status === 'logged-in') {
            try {
                const snapshot = await Auth.auth().fetchMe();
                authState = { status: 'logged-in', snapshot, pairing: null };
                authError = null;
                syncAccountBookmarks();
            } catch (e) {
                if (e.code === 'unauthorized') {
                    forgetAccountBookmarks();
                    authState = { status: 'logged-out', snapshot: null, pairing: null };
                    authError = Auth.errorMessage(e);
                }
                // Network/other: keep showing the cached snapshot.
            }
            renderGreeting();
        } else if (authState.status === 'waiting') {
            // Pairing started earlier (popup/options/previous tab): resume.
            pollForApproval();
        } else {
            forgetAccountBookmarks();
        }
    }

    async function startLogin() {
        if (authBusy) return;
        authBusy = true;
        authError = null;
        renderGreeting();
        try {
            const pairing = await Auth.auth().startPairing();
            authState = { status: 'waiting', snapshot: null, pairing };
            authBusy = false;
            renderGreeting();
            pollForApproval();
        } catch (e) {
            authBusy = false;
            authError = Auth.errorMessage(e);
            renderGreeting();
        }
    }

    async function pollForApproval() {
        const generation = ++authPollGeneration;
        try {
            const result = await Auth.auth().waitForApproval({
                isCancelled: () => generation !== authPollGeneration,
                onUpdate: ({ pairing }) => {
                    if (generation !== authPollGeneration) return;
                    authState = { status: 'waiting', snapshot: null, pairing };
                    renderGreeting();
                }
            });
            if (generation !== authPollGeneration) return;
            authState = { status: 'logged-in', snapshot: result.snapshot, pairing: null };
            authError = null;
            renderGreeting();
            // Fresh sync (streak/points may have moved since approval).
            refreshAuthState();
        } catch (e) {
            if (generation !== authPollGeneration || e.code === 'pairing_cancelled') return;
            authState = { status: 'logged-out', snapshot: null, pairing: null };
            authError = Auth.errorMessage(e);
            renderGreeting();
        }
    }

    async function cancelLogin() {
        authPollGeneration++;
        try { await Auth.auth().cancelPairing(); } catch (e) { }
        authState = { status: 'logged-out', snapshot: null, pairing: null };
        authError = null;
        renderGreeting();
    }

    function showInitials(user) {
        if (!profileBtn || !profileInitials) return;
        profileInitials.textContent = Auth.initials(user.name, user.username);
        profileInitials.hidden = false;
        profileBtn.classList.add('has-initials');
    }

    function renderProfileButton() {
        if (!profileBtn) return;
        profileBtn.classList.remove('has-avatar', 'has-initials');
        if (profileInitials) profileInitials.hidden = true;

        if (authState.status === 'logged-in' && authState.snapshot?.user) {
            const user = authState.snapshot.user;
            profileBtn.href = Auth.siteUrl(Auth.SITE_PATHS.dashboard);
            profileBtn.title = user.name ? `${user.name} — open your Coffeebrk dashboard` : 'Open your Coffeebrk dashboard';
            profileBtn.setAttribute('aria-label', profileBtn.title);
            if (user.avatarUrl && profileAvatar) {
                profileAvatar.src = user.avatarUrl;
                profileAvatar.alt = user.name || '';
                profileBtn.classList.add('has-avatar');
            } else {
                showInitials(user);
            }
        } else if (authState.status === 'waiting') {
            profileBtn.href = authState.pairing?.verificationUrl || SITE_BASE;
            profileBtn.title = 'Waiting for login approval — click to reopen the approval page';
            profileBtn.setAttribute('aria-label', profileBtn.title);
        } else {
            profileBtn.href = SITE_BASE;
            profileBtn.title = 'Log in to Coffeebrk';
            profileBtn.setAttribute('aria-label', 'Log in to Coffeebrk');
        }
    }

    function renderPills() {
        renderStatsCard();
        renderNotifications();
        if (!authPillsEl) return;
        const pills = authState.status === 'logged-in' ? Auth.summarize(authState.snapshot) : [];
        authPillsEl.innerHTML = '';
        authPillsEl.hidden = pills.length === 0;
        pills.forEach(pill => {
            const a = document.createElement('a');
            a.className = 'auth-pill';
            a.href = Auth.siteUrl(pill.path);
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
            const value = document.createElement('span');
            value.className = 'auth-pill__value';
            value.textContent = pill.value;
            const label = document.createElement('span');
            label.className = 'auth-pill__label';
            label.textContent = pill.label;
            a.append(value, label);
            authPillsEl.appendChild(a);
        });
    }

    function renderStatsCard() {
        if (!statsLoggedInEl || !statsGuestEl) return;
        const isLoggedIn = authState.status === 'logged-in' && authState.snapshot;
        statsLoggedInEl.hidden = !isLoggedIn;
        statsGuestEl.hidden = isLoggedIn;

        if (!isLoggedIn) return;

        const g = authState.snapshot.gamification || {};
        const streak = g.streak?.current ?? 0;
        const points = g.points ?? 0;
        const lvl = g.level?.level ?? 1;
        const lvlName = g.level?.name || 'New Reader';
        const xp = g.level?.xp ?? 0;
        const nextXp = g.level?.nextLevelXp ?? 500;
        const pct = g.level?.progressPct != null
            ? Math.max(0, Math.min(100, g.level.progressPct))
            : (nextXp > 0 ? Math.min(100, Math.round((xp / nextXp) * 100)) : 0);

        if (statsStreakVal) statsStreakVal.textContent = `${streak}-day streak`;
        if (statsPointsVal) statsPointsVal.textContent = `${points} points`;
        if (statsLevelVal) statsLevelVal.textContent = `Lv ${lvl}  ${lvlName}`;
        if (statsXpVal) statsXpVal.textContent = `${xp} / ${nextXp} XP`;
        if (statsProgressFill) statsProgressFill.style.width = `${pct}%`;

        if (statsStreakLink) statsStreakLink.href = Auth.siteUrl(Auth.SITE_PATHS.streak);
        if (statsPointsLink) statsPointsLink.href = Auth.siteUrl(Auth.SITE_PATHS.wallet);
        if (statsLevelLink) statsLevelLink.href = Auth.siteUrl(Auth.SITE_PATHS.level);
    }

    function renderNotifications() {
        if (!notifBadge || !notifList) return;
        const notifs = authState.status === 'logged-in' ? authState.snapshot?.notifications : null;
        const unread = notifs?.unreadCount || 0;
        notifBadge.hidden = unread <= 0;

        const recent = Array.isArray(notifs?.recent) ? notifs.recent : [];
        if (authState.status !== 'logged-in') {
            notifList.innerHTML = '<p class="top-popover__empty">Log in to see your notifications.</p>';
            return;
        }
        if (recent.length === 0) {
            notifList.innerHTML = '<p class="top-popover__empty">You\'re all caught up.</p>';
            return;
        }
        notifList.innerHTML = recent.map(n => `
            <a href="${escapeHtml(Auth.siteUrl(Auth.SITE_PATHS.notifications))}" target="_blank" rel="noopener noreferrer" class="notif-item">
                ${escapeHtml(n.title || n.message || 'New notification')}
            </a>
        `).join('');
    }

    function setupTopPopovers() {
        document.querySelectorAll('[data-site-path]').forEach(el => {
            el.href = Auth.siteUrl(el.getAttribute('data-site-path'));
        });

        const toggle = (btn, pop, otherPop, otherBtn) => {
            if (!btn || !pop) return;
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const willOpen = pop.hidden;
                if (otherPop) otherPop.hidden = true;
                if (otherBtn) otherBtn.setAttribute('aria-expanded', 'false');
                pop.hidden = !willOpen;
                btn.setAttribute('aria-expanded', String(willOpen));
            });
        };

        toggle(appsBtn, appsPopover, notifPopover, notifBtn);
        toggle(notifBtn, notifPopover, appsPopover, appsBtn);

        document.addEventListener('click', (e) => {
            if (appsPopover && !appsPopover.hidden && !appsPopover.contains(e.target) && e.target !== appsBtn) {
                appsPopover.hidden = true;
                appsBtn?.setAttribute('aria-expanded', 'false');
            }
            if (notifPopover && !notifPopover.hidden && !notifPopover.contains(e.target) && e.target !== notifBtn) {
                notifPopover.hidden = true;
                notifBtn?.setAttribute('aria-expanded', 'false');
            }
        });
    }

    // ─── Settings ────────────────────────────────────────────────────────
    async function loadSettings() {
        try {
            if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
                const response = await chrome.runtime.sendMessage({ type: 'GET_SETTINGS' });
                if (response?.success) {
                    settings = { ...DEFAULT_SETTINGS, ...response.settings };
                    delete settings.userName; // legacy fake-identity setting, ignored
                    return;
                }
            }
        } catch (e) { }
        settings = { ...DEFAULT_SETTINGS };
    }

    function applySettings() {
        if (settings.theme === 'dark') {
            document.documentElement.setAttribute('data-theme', 'dark');
        } else if (settings.theme === 'system') {
            const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
            document.documentElement.setAttribute('data-theme', prefersDark ? 'dark' : 'light');
        } else {
            document.documentElement.setAttribute('data-theme', 'light');
        }

        if (settings.accentColor) {
            document.documentElement.style.setProperty('--accent', settings.accentColor);
        }

        if (searchSection) searchSection.style.display = settings.showSearchBar ? '' : 'none';
        if (shortcutsSection) shortcutsSection.style.display = settings.showShortcuts ? '' : 'none';
        if (socialSection) socialSection.style.display = settings.showSocialFeed ? '' : 'none';

        if (searchForm && settings.searchEngine) {
            searchForm.action = SEARCH_ENGINES[settings.searchEngine] || SEARCH_ENGINES.google;
        }

        if (settings.defaultCategory) activeCategory = settings.defaultCategory;
        renderShortcuts();
    }

    // ─── Greeting ────────────────────────────────────────────────────────
    function getTimeGreeting() {
        const h = new Date().getHours();
        if (h >= 5 && h < 12) return 'Good morning,';
        if (h >= 12 && h < 17) return 'Good afternoon,';
        if (h >= 17 && h < 21) return 'Good evening,';
        return 'Good night,';
    }

    function renderGreeting() {
        if (!greetingEl || !settings) return;
        greetingEl.style.display = 'block';
        if (greetingLineEl) greetingLineEl.style.display = settings.showGreeting ? 'flex' : 'none';

        const timeLead = getTimeGreeting();
        const user = authState.snapshot?.user;
        if (authState.status === 'logged-in' && user) {
            if (settings.customGreeting) {
                greetingLeadEl.textContent = settings.customGreeting;
                userNameDisplay.textContent = '';
                greetingWaveEl.hidden = true;
            } else {
                greetingLeadEl.textContent = timeLead;
                userNameDisplay.textContent = user.firstName || user.name || user.username || 'Coffeebrk';
                greetingWaveEl.hidden = false;
            }
        } else if (authState.status === 'waiting') {
            greetingLeadEl.textContent = 'Almost there';
            userNameDisplay.textContent = '';
            greetingWaveEl.hidden = true;
        } else {
            greetingLeadEl.textContent = settings.customGreeting || timeLead;
            userNameDisplay.textContent = settings.customGreeting ? '' : 'Coffeebrk';
            greetingWaveEl.hidden = Boolean(settings.customGreeting);
        }

        if (authLoginBtn) {
            authLoginBtn.hidden = authState.status !== 'logged-out';
            authLoginBtn.disabled = authBusy;
            authLoginBtn.textContent = authBusy ? 'Opening login…' : (authError ? 'Try logging in again' : 'Log in');
        }
        if (authWaitingEl) {
            authWaitingEl.hidden = authState.status !== 'waiting';
            if (authCodeEl) authCodeEl.textContent = authState.pairing?.userCode || '';
        }
        if (authCancelBtn) authCancelBtn.hidden = authState.status !== 'waiting';
        if (authErrorEl) {
            authErrorEl.hidden = !authError || authState.status !== 'logged-out';
            authErrorEl.textContent = authError || '';
        }

        renderProfileButton();
        renderPills();
    }

    // ─── Shortcuts Rendering (Prefixed / Most Visited) ───────────────────
    function renderShortcuts() {
        if (!shortcutsSection) return;
        if (!settings.showShortcuts) {
            shortcutsSection.style.display = 'none';
            return;
        }
        shortcutsSection.style.display = 'flex';

        if (settings.shortcutMode === 'mostVisited' && typeof chrome !== 'undefined' && chrome.topSites?.get) {
            try {
                chrome.topSites.get((sites) => {
                    if (sites && sites.length > 0) {
                        const maxCount = settings.maxShortcuts || 8;
                        const formatted = sites.slice(0, maxCount).map(s => ({
                            name: s.title || getDomain(s.url),
                            url: s.url,
                            enabled: true
                        }));
                        buildShortcutElements(formatted);
                    } else {
                        buildShortcutElements(getPrefixedShortcuts());
                    }
                });
                return;
            } catch (e) { }
        }

        buildShortcutElements(getPrefixedShortcuts());
    }

    function getPrefixedShortcuts() {
        const list = settings.shortcuts || DEFAULT_SETTINGS.shortcuts;
        const enabled = list.filter(s => s.enabled !== false)
            .map(s => s.icon === 'coffeebrk' ? { ...s, url: SITE_BASE } : s);
        return enabled.length > 0 ? enabled : DEFAULT_SETTINGS.shortcuts;
    }

    function getDomain(urlStr) {
        try {
            return new URL(urlStr).hostname.replace(/^www\./, '');
        } catch (e) {
            return urlStr;
        }
    }

    function getShortcutIconHtml(shortcut) {
        const url = shortcut.url || '';
        const iconKey = (shortcut.icon || '').toLowerCase();
        const domain = getDomain(url).toLowerCase();

        // Google
        if (iconKey === 'google' || domain === 'google.com') {
            return `
                <div class="shortcut-circle">
                    <svg viewBox="0 0 24 24">
                        <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"/>
                        <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.1-6.72-4.93H1.25v3.15C3.26 21.36 7.33 24 12 24z"/>
                        <path fill="#FBBC05" d="M5.28 14.27c-.25-.72-.38-1.49-.38-2.27s.13-1.55.38-2.27V6.58H1.25C.45 8.18 0 9.99 0 12s.45 3.82 1.25 5.42l4.03-3.15z"/>
                        <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.33 0 3.26 2.64 1.25 6.58l4.03 3.15c.95-2.83 3.6-4.98 6.72-4.98z"/>
                    </svg>
                </div>`;
        }

        // Notion
        if (iconKey === 'notion' || domain.includes('notion.so') || domain.includes('notion.site')) {
            return `
                <div class="shortcut-circle shortcut-circle--notion">
                    <svg viewBox="0 0 24 24" fill="currentColor" style="color:#1F1A17">
                        <path d="M4.459 4.208c.746.606 1.026.56 2.428.466l13.215-.793c.28 0 .047-.28-.046-.326L17.86 1.968c-.42-.326-.98-.7-2.055-.607L3.01 2.295c-.466.046-.56.28-.374.466zm.793 3.08v13.904c0 .747.373 1.027 1.214.98l14.523-.84c.841-.046.935-.56.935-1.167V6.354c0-.606-.233-.933-.748-.886l-15.177.887c-.56.047-.747.327-.747.933zm14.337.745c.093.42 0 .84-.42.888l-.7.14v10.264c-.608.327-1.168.514-1.635.514-.748 0-.935-.234-1.495-.933l-4.577-7.186v6.952l1.448.327s0 .84-1.168.84l-3.222.186c-.093-.186 0-.653.327-.746l.84-.233V9.854L7.822 9.76c-.094-.42.14-1.026.793-1.073l3.456-.233 4.764 7.279v-6.44l-1.215-.14c-.093-.514.28-.887.747-.933z"/>
                    </svg>
                </div>`;
        }

        // LinkedIn
        if (iconKey === 'linkedin' || domain.includes('linkedin.com')) {
            return `
                <div class="shortcut-circle">
                    <svg viewBox="0 0 24 24" fill="#0A66C2">
                        <path d="M19 0h-14c-2.761 0-5 2.239-5 5v14c0 2.761 2.239 5 5 5h14c2.762 0 5-2.239 5-5v-14c0-2.761-2.238-5-5-5zm-11 19h-3v-11h3v11zm-1.5-12.268c-.966 0-1.75-.79-1.75-1.764s.784-1.764 1.75-1.764 1.75.79 1.75 1.764-.783 1.764-1.75 1.764zm13.5 12.268h-3v-5.604c0-3.368-4-3.113-4 0v5.604h-3v-11h3v1.765c1.396-2.586 7-2.777 7 2.476v6.759z"/>
                    </svg>
                </div>`;
        }

        // YouTube
        if (iconKey === 'youtube' || domain.includes('youtube.com') || domain.includes('youtu.be')) {
            return `
                <div class="shortcut-circle shortcut-circle--youtube">
                    <svg viewBox="0 0 24 24" fill="#FF0000">
                        <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z"/>
                    </svg>
                </div>`;
        }

        // Figma
        if (iconKey === 'figma' || domain.includes('figma.com')) {
            return `
                <div class="shortcut-circle shortcut-circle--figma">
                    <svg viewBox="0 0 38 57" width="18" height="26">
                        <path fill="#0ACF83" d="M19 28.5a9.5 9.5 0 1 1 19 0 9.5 9.5 0 0 1-19 0z"/>
                        <path fill="#A259FF" d="M0 47.5A9.5 9.5 0 0 1 9.5 38H19v9.5a9.5 9.5 0 1 1-19 0z"/>
                        <path fill="#F24E1E" d="M0 28.5A9.5 9.5 0 0 1 9.5 19H19v19H9.5A9.5 9.5 0 0 1 0 28.5z"/>
                        <path fill="#FF7262" d="M0 9.5A9.5 9.5 0 0 1 9.5 0H19v19H9.5A9.5 9.5 0 0 1 0 9.5z"/>
                        <path fill="#1ABCFE" d="M19 0h9.5a9.5 9.5 0 1 1 0 19H19V0z"/>
                    </svg>
                </div>`;
        }

        // Claude / Anthropic
        if (iconKey === 'claude' || iconKey === 'anthropic' || domain.includes('claude.ai') || domain.includes('anthropic.com')) {
            return `
                <div class="shortcut-circle shortcut-circle--claude">
                    <svg viewBox="0 0 24 24" width="20" height="20" fill="#D97757">
                        <path d="M12 2L13.8 8.2L20 10L13.8 11.8L12 18L10.2 11.8L4 10L10.2 8.2L12 2Z" fill="#D97757"/>
                        <path d="M18 16L18.9 19.1L22 20L18.9 20.9L18 24L17.1 20.9L14 20L17.1 19.1L18 16Z" fill="#D97757"/>
                        <path d="M6 16L6.9 19.1L10 20L6.9 20.9L6 24L5.1 20.9L2 20L5.1 19.1L6 16Z" fill="#D97757"/>
                    </svg>
                </div>`;
        }

        // GitHub
        if (iconKey === 'github' || domain.includes('github.com')) {
            return `
                <div class="shortcut-circle shortcut-circle--github">
                    <svg viewBox="0 0 24 24" fill="currentColor" style="color:#181717">
                        <path d="M12 2C6.477 2 2 6.477 2 12c0 4.42 2.865 8.166 6.839 9.489.5.092.682-.217.682-.482 0-.237-.009-.866-.013-1.7-2.782.603-3.369-1.342-3.369-1.342-.454-1.155-1.11-1.462-1.11-1.462-.908-.62.069-.608.069-.608 1.003.07 1.531 1.03 1.531 1.03.892 1.529 2.341 1.087 2.91.831.092-.646.35-1.086.636-1.336-2.22-.253-4.555-1.11-4.555-4.943 0-1.091.39-1.984 1.029-2.683-.103-.253-.446-1.27.098-2.647 0 0 .84-.269 2.75 1.025A9.578 9.578 0 0112 6.836c.85.004 1.705.114 2.504.336 1.909-1.294 2.747-1.025 2.747-1.025.546 1.377.203 2.394.1 2.647.64.699 1.028 1.592 1.028 2.683 0 3.842-2.339 4.687-4.566 4.935.359.309.678.919.678 1.852 0 1.336-.012 2.415-.012 2.743 0 .267.18.578.688.48C19.138 20.164 22 16.418 22 12c0-5.523-4.477-10-10-10z"/>
                    </svg>
                </div>`;
        }

        // X / Twitter
        if (iconKey === 'x' || domain.includes('x.com') || domain.includes('twitter.com')) {
            return `
                <div class="shortcut-circle shortcut-circle--x">
                    <svg viewBox="0 0 24 24" fill="currentColor" style="color:#0F1419">
                        <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/>
                    </svg>
                </div>`;
        }

        // Gmail
        if (iconKey === 'gmail' || domain.includes('mail.google.com')) {
            return `
                <div class="shortcut-circle shortcut-circle--gmail">
                    <svg viewBox="0 0 24 24" width="18" height="18"><path fill="#EA4335" d="M20 18h-2V9.25L12 13 6 9.25V18H4V6h1.2l6.8 4.25L18.8 6H20v12z"/></svg>
                </div>`;
        }

        // ChatGPT / OpenAI
        if (iconKey === 'chatgpt' || domain.includes('openai.com')) {
            return `
                <div class="shortcut-circle shortcut-circle--chatgpt">
                    <svg viewBox="0 0 24 24" fill="white"><path d="M22.282 9.821a5.985 5.985 0 00-.516-4.91 6.046 6.046 0 00-6.51-2.9A6.065 6.065 0 0011.052.5a6.044 6.044 0 00-5.79 4.26 6.028 6.028 0 00-4.035 2.921 6.044 6.044 0 00.745 7.09 5.985 5.985 0 00.516 4.91 6.046 6.046 0 006.51 2.9A6.065 6.065 0 0012.95 23.5a6.044 6.044 0 005.79-4.26 6.028 6.028 0 004.035-2.921 6.043 6.043 0 00-.493-6.498zM12.95 21.654a4.508 4.508 0 01-2.9-1.055l.144-.08 4.818-2.782a.783.783 0 00.395-.678v-6.79l2.037 1.176a.071.071 0 01.039.055v5.627a4.527 4.527 0 01-4.533 4.527zM3.584 17.656a4.494 4.494 0 01-.538-3.028l.144.085 4.818 2.782a.779.779 0 00.789 0l5.884-3.398v2.352a.07.07 0 01-.028.061l-4.87 2.813a4.527 4.527 0 01-6.199-1.667zM2.308 7.877a4.494 4.494 0 012.362-1.973V11.6a.78.78 0 00.395.678l5.884 3.398-2.037 1.176a.072.072 0 01-.067.006l-4.87-2.813A4.527 4.527 0 012.308 7.877zm16.56 3.858l-5.884-3.398 2.037-1.176a.072.072 0 01.067-.006l4.87 2.813a4.525 4.525 0 01-.7 8.164v-5.72a.78.78 0 00-.39-.677zm2.028-3.044l-.144-.085-4.818-2.782a.779.779 0 00-.789 0l-5.884 3.398V6.87a.07.07 0 01.028-.061l4.87-2.813a4.527 4.527 0 016.737 4.695zm-12.727 4.19L6.132 11.704a.071.071 0 01-.039-.055V6.022a4.527 4.527 0 017.433-3.472l-.144.08-4.818 2.782a.783.783 0 00-.395.678v6.79zm1.106-2.385l2.621-1.513 2.621 1.513v3.026l-2.621 1.513-2.621-1.513V10.496z"/></svg>
                </div>`;
        }

        // CoffeeBrk
        if (iconKey === 'coffeebrk' || domain.includes('coffeebrk.ai')) {
            return `
                <div class="shortcut-circle shortcut-circle--coffeebrk">
                    <img src="icons/icon-48.png" alt="">
                </div>`;
        }

        // Generic / Fallback using Google Favicon Service or letter monogram
        const faviconUrl = `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=64`;
        const initial = (shortcut.name || domain || 'W').charAt(0).toUpperCase();

        return `
            <div class="shortcut-circle shortcut-circle--custom">
                <img src="${faviconUrl}" alt="${escapeHtml(shortcut.name)}">
                <span class="shortcut-letter" style="display:none">${escapeHtml(initial)}</span>
            </div>`;
    }

    function buildShortcutElements(shortcuts) {
        shortcutsSection.innerHTML = '';
        shortcuts.forEach(s => {
            const link = document.createElement('a');
            link.href = s.url;
            link.className = 'shortcut-pill';
            link.title = s.name || s.url;
            link.target = settings.openLinksIn === 'sameTab' ? '_self' : '_blank';
            link.innerHTML = `${getShortcutIconHtml(s)}<span class="shortcut-label">${escapeHtml(s.name || getDomain(s.url))}</span>`;
            const img = link.querySelector('img');
            if (img) {
                img.addEventListener('error', () => {
                    img.style.display = 'none';
                    if (img.nextElementSibling) img.nextElementSibling.style.display = 'block';
                });
            }
            shortcutsSection.appendChild(link);
        });

        // Add button opens quick shortcut modal
        const addBtn = document.createElement('button');
        addBtn.type = 'button';
        addBtn.className = 'shortcut-pill';
        addBtn.title = 'Add Shortcut';
        addBtn.innerHTML = `
            <div class="shortcut-circle shortcut-circle--add">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                    <line x1="12" y1="5" x2="12" y2="19"/>
                    <line x1="5" y1="12" x2="19" y2="12"/>
                </svg>
            </div>
            <span class="shortcut-label">Add</span>`;
        addBtn.addEventListener('click', openShortcutModal);
        shortcutsSection.appendChild(addBtn);
    }

    function openShortcutModal() {
        if (!shortcutModal) return;
        shortcutModal.hidden = false;
        if (shortcutNameInput) shortcutNameInput.value = '';
        if (shortcutUrlInput) shortcutUrlInput.value = '';
        setTimeout(() => shortcutNameInput?.focus(), 20);
    }

    function closeShortcutModal() {
        if (shortcutModal) shortcutModal.hidden = true;
    }

    function setupShortcutModal() {
        shortcutCancelBtn?.addEventListener('click', closeShortcutModal);
        shortcutModalBackdrop?.addEventListener('click', closeShortcutModal);
        shortcutModalForm?.addEventListener('submit', async (e) => {
            e.preventDefault();
            const name = shortcutNameInput?.value.trim();
            let url = shortcutUrlInput?.value.trim();
            if (!name || !url) return;
            if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
            const validUrl = safeHttpUrl(url);
            if (!validUrl) return;

            const current = Array.isArray(settings.shortcuts) ? [...settings.shortcuts] : [...DEFAULT_SETTINGS.shortcuts];
            current.push({ name, url: validUrl, icon: '', enabled: true });
            settings.shortcuts = current;

            if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
                try {
                    await chrome.runtime.sendMessage({ type: 'UPDATE_SETTINGS', settings });
                } catch (err) { }
            }
            renderShortcuts();
            closeShortcutModal();
        });
    }

    // ─── Helpers ─────────────────────────────────────────────────────────
    function escapeHtml(str) {
        const div = document.createElement('div');
        div.textContent = str || '';
        return div.innerHTML.replace(/"/g, '&quot;');
    }

    function formatArticleDate(dateStr) {
        if (!dateStr) return '';
        try {
            const date = new Date(dateStr);
            if (isNaN(date.getTime())) return '';
            return date.toLocaleDateString('en-US', {
                month: 'long',
                day: 'numeric',
                year: 'numeric'
            });
        } catch (e) {
            return '';
        }
    }

    // ─── Skeleton Loading ────────────────────────────────────────────────
    function showSkeletons(count = 6) {
        grid.innerHTML = '';
        for (let i = 0; i < count; i++) {
            const el = document.createElement('div');
            el.className = 'skeleton-article';
            el.innerHTML = `
                <div class="skeleton-article__img"></div>
                <div class="skeleton-article__line" style="width: 35%;"></div>
                <div class="skeleton-article__line" style="width: 90%;"></div>
                <div class="skeleton-article__line" style="width: 75%;"></div>
            `;
            grid.appendChild(el);
        }
    }

    // ─── Stories / Reels Fetching ────────────────────────────────────────
    async function fetchStories() {
        try {
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), 8000);
            const res = await fetch(`${API_BASE}/stories?per_page=20`, {
                signal: controller.signal,
                headers: { 'Accept': 'application/json' }
            });
            clearTimeout(timeout);
            if (res.ok) {
                const data = await res.json();
                const items = paginated(data).items.map(normalizeStory);
                if (items.length > 0) {
                    storiesCache = items;
                    return;
                }
            }
        } catch (e) { }

        // No stories available (fetch failed or returned none) — leave storiesCache
        // empty; callers already skip reel cards when it's empty.
        storiesCache = [];
    }

    // ─── Card Builders ───────────────────────────────────────────────────

    // API posts/stories often have image: null when the source is a YouTube
    // video — derive the thumbnail from YouTube's CDN instead of falling
    // straight through to the generic stock placeholder.
    function getYouTubeThumbnail(url) {
        if (!url) return null;
        const match = url.match(/(?:youtube\.com\/(?:shorts\/|watch\?v=)|youtu\.be\/)([a-zA-Z0-9_-]{11})/);
        return match ? `https://img.youtube.com/vi/${match[1]}/hqdefault.jpg` : null;
    }

    // Many articles come back with image: null (e.g. syndicated Adweek posts).
    // Rotate through a small pool of stock photos keyed by article id instead
    // of one static URL, so a run of image-less articles doesn't render as
    // visibly duplicate cards.
    const FALLBACK_IMAGES = [
        'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?w=600&auto=format&fit=crop&q=80',
        'https://images.unsplash.com/photo-1504711434969-e33886168f5c?w=600&auto=format&fit=crop&q=80',
        'https://images.unsplash.com/photo-1495020689067-958852a7765e?w=600&auto=format&fit=crop&q=80',
        'https://images.unsplash.com/photo-1495474472287-4d71bcdd2085?w=600&auto=format&fit=crop&q=80',
        'https://images.unsplash.com/photo-1519389950473-47ba0277781c?w=600&auto=format&fit=crop&q=80',
        'https://images.unsplash.com/photo-1519125323398-675f0ddb6308?w=600&auto=format&fit=crop&q=80'
    ];

    // TikTok's public oEmbed endpoint returns a real per-video thumbnail
    // (CORS-open, no auth) — used when a story has no image of its own.
    async function getTikTokThumbnail(url) {
        try {
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), 5000);
            const res = await fetch(`https://www.tiktok.com/oembed?url=${encodeURIComponent(url)}`, {
                signal: controller.signal
            });
            clearTimeout(timeout);
            if (!res.ok) return null;
            const data = await res.json();
            return data.thumbnail_url || null;
        } catch (e) {
            return null;
        }
    }

    function getFallbackImage(seed) {
        const key = String(seed || '');
        let hash = 0;
        for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) | 0;
        return FALLBACK_IMAGES[Math.abs(hash) % FALLBACK_IMAGES.length];
    }

    function estimateReadTime(article) {
        const text = `${article.title || ''} ${article.excerpt || ''}`.trim();
        const words = text ? text.split(/\s+/).length : 0;
        if (words > 40) return `${Math.max(3, Math.min(9, Math.round(words / 25)))} min read`;
        const seed = String(article.id || article.title || '1');
        let hash = 0;
        for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) | 0;
        return `${3 + (Math.abs(hash) % 5)} min read`;
    }

    function getSavedBookmarks() {
        try {
            const raw = localStorage.getItem('coffeebrk_bookmarks');
            return raw ? JSON.parse(raw) : [];
        } catch (e) {
            return [];
        }
    }

    function toggleBookmark(articleKey) {
        const list = getSavedBookmarks();
        const idx = list.indexOf(articleKey);
        if (idx >= 0) list.splice(idx, 1);
        else list.push(articleKey);
        try { localStorage.setItem('coffeebrk_bookmarks', JSON.stringify(list)); } catch (e) { }
        updateSavedUI();
        if (savedOnlyMode) renderArticlesView();
        syncAccountBookmarks();
        return idx < 0;
    }

    function readKeyList(storageKey) {
        try {
            return JSON.parse(localStorage.getItem(storageKey)) || [];
        } catch (e) {
            return [];
        }
    }

    function writeKeyList(storageKey, list) {
        try { localStorage.setItem(storageKey, JSON.stringify(list)); } catch (e) { }
    }

    async function syncAccountBookmarks() {
        if (authState.status !== 'logged-in') return;
        if (bookmarkSyncRunning) { bookmarkSyncQueued = true; return; }
        bookmarkSyncRunning = true;
        try {
            const before = getSavedBookmarks();
            const result = await Auth.auth().syncBookmarks(before, readKeyList('coffeebrk_bookmarks_synced'));
            // Keep clicks made while the sync was in flight.
            const now = getSavedBookmarks();
            const merged = new Set(result.local);
            now.filter(k => !before.includes(k)).forEach(k => merged.add(k));
            before.filter(k => !now.includes(k)).forEach(k => merged.delete(k));
            writeKeyList('coffeebrk_bookmarks', [...merged]);
            writeKeyList('coffeebrk_bookmarks_synced', result.base);
            accountBookmarks = result.items.map(normalizeArticle);
            bookmarksNeedReconnect = result.readOnly;
            updateSavedUI();
            refreshBookmarkViews();
        } catch (e) {
            // Offline or server error: local bookmarks stay and retry later.
            console.warn('[CoffeeBrk] Bookmark sync failed:', e.message);
        } finally {
            bookmarkSyncRunning = false;
            if (bookmarkSyncQueued) {
                bookmarkSyncQueued = false;
                syncAccountBookmarks();
            }
        }
    }

    /** After logout, drop the account's copies so they can't reach another account. */
    function forgetAccountBookmarks() {
        const synced = readKeyList('coffeebrk_bookmarks_synced');
        accountBookmarks = [];
        bookmarksNeedReconnect = false;
        if (synced.length === 0) return;
        writeKeyList('coffeebrk_bookmarks', getSavedBookmarks().filter(k => !synced.includes(k)));
        writeKeyList('coffeebrk_bookmarks_synced', []);
        updateSavedUI();
        refreshBookmarkViews();
    }

    function refreshBookmarkViews() {
        if (isLoading) return;
        if (savedOnlyMode || loadedArticles.length > 0) renderArticlesView();
    }

    function updateSavedUI() {
        const count = getSavedBookmarks().length;
        if (savedBadge) savedBadge.textContent = String(count);
        if (savedCountText) {
            savedCountText.textContent = bookmarksNeedReconnect
                ? 'Log out and back in to sync bookmarks'
                : count === 1
                ? '1 saved story for later'
                : `${count} saved stories for later`;
        }
    }

    function setSavedViewMode(enabled) {
        savedOnlyMode = Boolean(enabled);
        viewAllBtn?.classList.toggle('active', !savedOnlyMode);
        viewSavedBtn?.classList.toggle('active', savedOnlyMode);
        if (toggleSavedBtn) {
            toggleSavedBtn.querySelector('span').textContent = savedOnlyMode ? 'Back to all' : 'View saved';
        }
        renderArticlesView();
    }

    /**
     * 2x2 Full-bleed Bento Hero Card
     */
    function createBentoHeroCard(article) {
        const card = document.createElement('article');
        card.className = 'bento-hero-card';

        const categoryTag = (article.category?.name || article.source || 'Coffeebrk').toUpperCase();
        const readTime = estimateReadTime(article);
        const fallbackImage = getFallbackImage(article.id || article.title);
        const imageUrl = article.image || getYouTubeThumbnail(article.source_url) || fallbackImage;
        const bookmarkKey = String(article.id || article.permalink || article.title);
        const isBookmarked = getSavedBookmarks().includes(bookmarkKey);

        card.innerHTML = `
            <img class="bento-hero-card__img" src="${escapeHtml(imageUrl)}" alt="${escapeHtml(article.title)}" loading="lazy">
            <div class="bento-hero-card__scrim"></div>
            <div class="bento-hero-card__content">
                <span class="bento-hero-card__pill">✦ ${escapeHtml(categoryTag)}</span>
                <h3 class="bento-hero-card__title">${escapeHtml(article.title)}</h3>
                ${article.excerpt ? `<p class="bento-hero-card__excerpt">${escapeHtml(article.excerpt)}</p>` : ''}
                <div class="bento-hero-card__footer">
                    <span class="article-card__readtime">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                            <circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>
                        </svg>
                        ${escapeHtml(readTime)}
                    </span>
                    <button type="button" class="article-card__bookmark ${isBookmarked ? 'is-bookmarked' : ''}" title="Save story" aria-label="Save story">
                        <svg viewBox="0 0 24 24" fill="${isBookmarked ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                            <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>
                        </svg>
                    </button>
                </div>
            </div>
        `;

        const img = card.querySelector('.bento-hero-card__img');
        if (img) img.addEventListener('error', function () { this.src = fallbackImage; });

        const bookmarkBtn = card.querySelector('.article-card__bookmark');
        bookmarkBtn?.addEventListener('click', (e) => {
            e.stopPropagation();
            const saved = toggleBookmark(bookmarkKey);
            bookmarkBtn.classList.toggle('is-bookmarked', saved);
            const svg = bookmarkBtn.querySelector('svg');
            if (svg) svg.setAttribute('fill', saved ? 'currentColor' : 'none');
        });

        card.addEventListener('click', () => {
            trackArticleRead();
            const url = article.permalink || article.source_url || SITE_BASE;
            saveContinueReading({ title: article.title, url, image: imageUrl, progress: 62 });
            const target = settings.openLinksIn === 'sameTab' ? '_self' : '_blank';
            window.open(url, target);
        });

        return card;
    }

    /**
     * Standard Article Card (layered sheet style with floating source/category pill)
     */
    function createArticleCard(article) {
        const card = document.createElement('article');
        card.className = 'article-card';

        const categoryName = article.category?.name || article.source || 'Blog';
        const readTime = estimateReadTime(article);
        const fallbackImage = getFallbackImage(article.id || article.title);
        const imageUrl = article.image || getYouTubeThumbnail(article.source_url) || fallbackImage;
        const bookmarkKey = String(article.id || article.permalink || article.title);
        const isBookmarked = getSavedBookmarks().includes(bookmarkKey);
        const logoHtml = article.source_logo_url
            ? `<img class="article-card__badge-logo" src="${escapeHtml(article.source_logo_url)}" alt="">`
            : `<span class="article-card__badge-dot" aria-hidden="true">${escapeHtml(categoryName.charAt(0).toUpperCase())}</span>`;

        card.innerHTML = `
            <div class="article-card__thumb">
                <img class="article-card__img" src="${escapeHtml(imageUrl)}" alt="${escapeHtml(article.title)}" loading="lazy">
                <div class="article-card__badge">
                    ${logoHtml}
                    <span class="article-card__badge-text">${escapeHtml(categoryName)}</span>
                </div>
            </div>
            <div class="article-card__body">
                <h3 class="article-card__title">${escapeHtml(article.title)}</h3>
                <div class="article-card__footer">
                    <span class="article-card__readtime">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                            <circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>
                        </svg>
                        ${escapeHtml(readTime)}
                    </span>
                    <button type="button" class="article-card__bookmark ${isBookmarked ? 'is-bookmarked' : ''}" title="Save story" aria-label="Save story">
                        <svg viewBox="0 0 24 24" fill="${isBookmarked ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                            <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>
                        </svg>
                    </button>
                </div>
            </div>
        `;

        // Handle image error fallback
        const img = card.querySelector('.article-card__img');
        if (img) {
            img.addEventListener('error', function () {
                this.src = fallbackImage;
            });
        }

        const logoImg = card.querySelector('.article-card__badge-logo');
        if (logoImg) {
            logoImg.addEventListener('error', function () {
                this.style.display = 'none';
            });
        }

        const bookmarkBtn = card.querySelector('.article-card__bookmark');
        bookmarkBtn?.addEventListener('click', (e) => {
            e.stopPropagation();
            const saved = toggleBookmark(bookmarkKey);
            bookmarkBtn.classList.toggle('is-bookmarked', saved);
            const svg = bookmarkBtn.querySelector('svg');
            if (svg) svg.setAttribute('fill', saved ? 'currentColor' : 'none');
        });

        card.addEventListener('click', () => {
            trackArticleRead();
            const url = article.permalink || article.source_url || SITE_BASE;
            saveContinueReading({
                title: article.title,
                url,
                image: imageUrl,
                progress: 62
            });
            const target = settings.openLinksIn === 'sameTab' ? '_self' : '_blank';
            window.open(url, target);
        });

        return card;
    }

    const REEL_COLUMNS = [1, 3, 2]; // Alternates Left (Col 1), Right (Col 3), Center (Col 2)
    let totalReelsRendered = 0;

    /**
     * Tall Video Reel / Story Card
     */
    function createReelCard(story, colNum = 1) {
        const card = document.createElement('article');
        card.className = `reel-card reel-card--col-${colNum}`;

        const sourceName = story.source || 'Coffeebrk';
        const formattedDate = formatArticleDate(story.date);
        const reelFallback = getFallbackImage(story.id || story.title);
        const knownImage = story.image || getYouTubeThumbnail(story.video_url);
        const imageUrl = knownImage || reelFallback;

        card.innerHTML = `
            <div class="reel-card__video-wrap">
                <img class="reel-card__img" src="${escapeHtml(imageUrl)}" alt="${escapeHtml(story.title)}" loading="lazy">
                <div class="reel-card__overlay"></div>
                <div class="reel-card__play-btn" aria-label="Play Reel">
                    <svg viewBox="0 0 24 24">
                        <polygon points="6 4 20 12 6 20 6 4"/>
                    </svg>
                </div>
                ${story.caption ? `<div class="reel-card__caption">${escapeHtml(story.caption)}</div>` : ''}
            </div>
            <div class="reel-card__body">
                <span class="reel-card__source">${escapeHtml(sourceName)}</span>
                <h3 class="reel-card__title">${escapeHtml(story.title)}</h3>
                <div class="reel-card__footer">
                    <span class="reel-card__date">${escapeHtml(formattedDate)}</span>
                    <span class="reel-card__link-icon" title="View Reel">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                            <rect x="3" y="3" width="18" height="18" rx="3"/>
                            <path d="M10 14L15 9"/>
                            <path d="M11 9h4v4"/>
                        </svg>
                    </span>
                </div>
            </div>
        `;

        // No image of our own and not a YouTube link — try TikTok's public
        // oEmbed for a real thumbnail before settling for the static fallback.
        if (!knownImage && story.video_url && story.video_url.includes('tiktok.com')) {
            getTikTokThumbnail(story.video_url).then((thumb) => {
                if (thumb) card.querySelector('.reel-card__img').src = thumb;
            });
        }

        card.addEventListener('click', () => {
            if (story.video_url) {
                const idx = storiesCache.indexOf(story);
                if (idx !== -1) {
                    showStoryAt(idx);
                } else {
                    currentStoryIndex = -1;
                    openVideoModal(story.video_url);
                }
            } else {
                window.open(story.permalink || SITE_BASE, '_blank');
            }
        });

        return card;
    }

    // ─── Social Feed (X posts sidebar) ────────────────────────────────────
    const X_LOGO_SVG = `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg>`;
    const VERIFIED_BADGE_SVG = `<svg class="tweet-card__verified" viewBox="0 0 24 24" fill="#1D9BF0"><path d="M22.5 12.5c0-1.58-.8-2.9-2-3.66.4-1.5-.07-3.08-1.2-4.2-1.12-1.13-2.7-1.6-4.2-1.2C14.34 2.24 13.02 1.5 11.5 1.5s-2.84.74-3.6 1.94c-1.5-.4-3.08.07-4.2 1.2-1.13 1.12-1.6 2.7-1.2 4.2C1.24 9.6.5 10.92.5 12.5s.74 2.84 1.94 3.6c-.4 1.5.07 3.08 1.2 4.2 1.12 1.13 2.7 1.6 4.2 1.2.76 1.2 2.08 1.94 3.6 1.94s2.84-.74 3.6-1.94c1.5.4 3.08-.07 4.2-1.2 1.13-1.12 1.6-2.7 1.2-4.2 1.2-.76 1.94-2.08 1.94-3.6zM9.5 16.5l-4-4 1.4-1.4 2.6 2.6 6.6-6.6 1.4 1.4-8 8z"/></svg>`;
    const REPLY_ICON_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>`;
    const LIKE_ICON_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.6l-1-1a5.5 5.5 0 0 0-7.8 7.8l1 1L12 21l7.8-7.8 1-1a5.5 5.5 0 0 0 0-7.8z"/></svg>`;
    const COPY_LINK_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>`;
    const INFO_ICON_SVG = `<svg class="tweet-card__info-icon" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>`;

    function getAvatarInitials(name, username) {
        const text = (name || username || 'X').trim();
        const parts = text.split(/\s+/);
        if (parts.length >= 2) {
            return (parts[0].charAt(0) + parts[1].charAt(0)).toUpperCase();
        }
        return text.substring(0, 2).toUpperCase();
    }

    function formatCompactNumber(n) {
        return new Intl.NumberFormat('en', { notation: 'compact' }).format(n || 0);
    }

    function formatTweetDate(dateStr) {
        if (!dateStr) return '';
        try {
            const date = new Date(dateStr.replace(' ', 'T'));
            if (isNaN(date.getTime())) return '';
            const time = date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
            const day = date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
            return `${time} · ${day}`;
        } catch (e) {
            return '';
        }
    }

    // ponytail: regex-based linkify for tickers, tags, and URLs
    function linkifyTweetText(text) {
        let html = escapeHtml(text);
        html = html.replace(/(^|[^\w@/])([#@$]\w+)/g, '$1<span class="tweet-ticker">$2</span>');
        html = html.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener noreferrer" class="tweet-ticker">$1</a>');
        return html;
    }

    function createTweetCard(post) {
        const card = document.createElement('article');
        card.className = 'tweet-card';

        const profile = post.profile || {};
        const name = profile.display_name || profile.username || 'Coffeebrk';
        const username = profile.username || '';
        const metrics = post.metrics || {};

        card.innerHTML = `
            <div class="tweet-card__header">
                <div class="tweet-card__author">
                    <div class="tweet-card__avatar">${escapeHtml(getAvatarInitials(name, username))}</div>
                    <div class="tweet-card__meta">
                        <div class="tweet-card__name-row">
                            <span class="tweet-card__name">${escapeHtml(name)}</span>
                            ${profile.verified ? VERIFIED_BADGE_SVG : ''}
                        </div>
                        ${username ? `<div class="tweet-card__handle-row">
                            <span>@${escapeHtml(username)}</span>
                            <span class="tweet-card__dot">·</span>
                            <a class="tweet-card__follow" href="https://x.com/${encodeURIComponent(username)}" target="_blank" rel="noopener noreferrer">Follow</a>
                        </div>` : ''}
                    </div>
                </div>
                <span class="tweet-card__x-logo">${X_LOGO_SVG}</span>
            </div>
            <div class="tweet-card__text">${linkifyTweetText(post.text || '')}</div>
            <div class="tweet-card__time-row">
                <span>${escapeHtml(formatTweetDate(post.posted_at))}</span>
                ${INFO_ICON_SVG}
            </div>
            <div class="tweet-card__actions">
                <span class="tweet-action tweet-action--like">${LIKE_ICON_SVG}<span>${formatCompactNumber(metrics.likes ?? 0)}</span></span>
                <span class="tweet-action">${REPLY_ICON_SVG}<span>Reply</span></span>
                <span class="tweet-action">${COPY_LINK_SVG}<span>Copy link</span></span>
            </div>
            <a class="tweet-card__read-more" href="${escapeHtml(post.url || 'https://x.com')}" target="_blank" rel="noopener noreferrer">Read more on X</a>
        `;

        card.addEventListener('click', (e) => {
            if (e.target.closest('a') || e.target.closest('.tweet-action')) return;
            const target = settings.openLinksIn === 'sameTab' ? '_self' : '_blank';
            window.open(post.url || 'https://x.com', target);
        });

        return card;
    }

    // ─── Social Feed Infinite Scroll & State ──────────────────────────────
    let socialFeedPage = 1;
    let isSocialFeedLoading = false;
    let hasMoreSocialFeed = true;
    let socialObserver = null;
    let socialLoadingEl = null;
    let socialSentinelEl = null;
    const SOCIAL_PER_PAGE = 4;

    function getOrCreateSocialLoadingElements() {
        if (!socialLoadingEl) {
            socialLoadingEl = document.createElement('div');
            socialLoadingEl.className = 'social-feed__loading';
            socialLoadingEl.innerHTML = '<div class="social-feed__spinner"></div><span>Loading more on X...</span>';
        }
        if (!socialSentinelEl) {
            socialSentinelEl = document.createElement('div');
            socialSentinelEl.className = 'social-feed__sentinel';
        }
        return { loading: socialLoadingEl, sentinel: socialSentinelEl };
    }

    async function loadMoreSocialFeed() {
        if (isSocialFeedLoading || !hasMoreSocialFeed) return;
        isSocialFeedLoading = true;

        const { loading } = getOrCreateSocialLoadingElements();
        loading.classList.add('active');

        try {
            const nextPage = socialFeedPage + 1;
            const response = await chrome.runtime.sendMessage({
                type: 'GET_SOCIAL_FEED',
                page: nextPage,
                perPage: SOCIAL_PER_PAGE
            });

            const items = response?.items || [];
            if (response?.success && items.length > 0) {
                socialFeedPage = nextPage;
                items.forEach(post => {
                    socialFeedEl.insertBefore(createTweetCard(post), loading);
                });

                if (items.length < SOCIAL_PER_PAGE || (response.total_pages && socialFeedPage >= response.total_pages)) {
                    hasMoreSocialFeed = false;
                }
            } else {
                hasMoreSocialFeed = false;
            }
        } catch (e) {
            hasMoreSocialFeed = false;
        } finally {
            isSocialFeedLoading = false;
            loading.classList.remove('active');
        }
    }

    function setupSocialInfiniteScroll() {
        const { sentinel } = getOrCreateSocialLoadingElements();
        if (socialObserver) {
            socialObserver.disconnect();
        }

        if ('IntersectionObserver' in window) {
            socialObserver = new IntersectionObserver((entries) => {
                if (entries[0].isIntersecting && !isSocialFeedLoading && hasMoreSocialFeed) {
                    loadMoreSocialFeed();
                }
            }, {
                rootMargin: '300px 0px 300px 0px'
            });
            socialObserver.observe(sentinel);
        }

        // Window scroll listener as fallback
        window.addEventListener('scroll', () => {
            if (isSocialFeedLoading || !hasMoreSocialFeed) return;
            const scrollBottom = window.innerHeight + window.scrollY;
            const sidebar = socialFeedEl?.closest('.sidebar-column');
            if (sidebar) {
                const sidebarBottom = sidebar.offsetTop + sidebar.offsetHeight;
                if (scrollBottom >= sidebarBottom - 400) {
                    loadMoreSocialFeed();
                }
            }
        }, { passive: true });
    }

    /**
     * Fetches curated X post cards into socialCache so they can be woven
     * directly between article posts in the main grid.
     */
    async function renderSocialFeed() {
        if (!settings.showSocialFeed) {
            socialCache = [];
            if (loadedArticles.length > 0) renderArticlesView();
            return;
        }

        try {
            if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
                const response = await chrome.runtime.sendMessage({ type: 'GET_SOCIAL_FEED', page: 1, perPage: 12 });
                socialCache = (response?.success && Array.isArray(response.items)) ? response.items : [];
            }
        } catch (e) {
            socialCache = [];
        }

        if (loadedArticles.length > 0) {
            renderArticlesView();
        }
    }

    // ─── Categories Filter Bar ───────────────────────────────────────────
    const DEFAULT_CATEGORIES = [
        { slug: 'ai', name: 'AI' },
        { slug: 'productivity', name: 'Productivity' },
        { slug: 'tech', name: 'Tech' },
        { slug: 'business', name: 'Business' },
        { slug: 'design', name: 'Design' }
    ];

    function getCategoryIcon(slug, name) {
        const s = `${slug || ''} ${name || ''}`.toLowerCase();
        if (!slug) {
            return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="4"/><path d="M9 12l2 2 4-4"/></svg>';
        }
        if (s.includes('event') || s.includes('calendar')) {
            return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>';
        }
        if (s.includes('blog') || s.includes('writ')) {
            return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>';
        }
        if (s.includes('shot') || s.includes('break')) {
            return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>';
        }
        if (s.includes('communit')) {
            return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>';
        }
        if (s.includes('deep') || s.includes('ai')) {
            return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M12 2v3m0 14v3M4.93 4.93l2.12 2.12m9.9 9.9l2.12 2.12M2 12h3m14 0h3M4.93 19.07l2.12-2.12m9.9-9.9l2.12-2.12"/></svg>';
        }
        if (s.includes('prod')) {
            return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M8 10h8M8 14h5"/></svg>';
        }
        if (s.includes('tech')) {
            return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8m-4-4v4"/></svg>';
        }
        if (s.includes('bus')) {
            return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/></svg>';
        }
        return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg>';
    }

    async function fetchCategories() {
        let categories = DEFAULT_CATEGORIES;
        try {
            const res = await fetch(`${API_BASE}/categories`, { headers: { 'Accept': 'application/json' } });
            if (res.ok) {
                const json = await res.json();
                const list = (Array.isArray(json) ? json : (json?.data || []))
                    .map(normalizeCategory)
                    .filter(c => c.slug && c.name);
                if (list.length > 0) categories = list;
            }
        } catch (e) { }
        renderCategories(categories);
    }

    function renderCategories(categories) {
        if (!categoryBar) return;
        categoryBar.innerHTML = '';

        const primary = [{ slug: '', name: 'For you' }, ...categories.slice(0, 4)];
        const overflow = categories.slice(4);

        primary.forEach(cat => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = `cat-pill ${activeCategory === cat.slug ? 'active' : ''}`;
            btn.setAttribute('role', 'tab');
            btn.setAttribute('aria-selected', String(activeCategory === cat.slug));
            btn.innerHTML = `${getCategoryIcon(cat.slug, cat.name)}<span>${escapeHtml(cat.name)}</span>`;
            btn.addEventListener('click', () => {
                if (activeCategory === cat.slug) return;
                activeCategory = cat.slug;
                renderCategories(categories);
                fetchNews(1);
            });
            categoryBar.appendChild(btn);
        });

        if (overflow.length > 0) {
            const wrap = document.createElement('div');
            wrap.className = 'cat-more-wrap';
            const moreBtn = document.createElement('button');
            moreBtn.type = 'button';
            moreBtn.className = 'cat-pill';
            moreBtn.innerHTML = '<span>More ▾</span>';

            const menu = document.createElement('div');
            menu.className = 'cat-more-menu';
            menu.hidden = true;
            overflow.forEach(cat => {
                const item = document.createElement('button');
                item.type = 'button';
                item.className = `cat-more-item ${activeCategory === cat.slug ? 'active' : ''}`;
                item.textContent = cat.name;
                item.addEventListener('click', () => {
                    activeCategory = cat.slug;
                    menu.hidden = true;
                    renderCategories(categories);
                    fetchNews(1);
                });
                menu.appendChild(item);
            });

            moreBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                menu.hidden = !menu.hidden;
            });
            document.addEventListener('click', () => { menu.hidden = true; });

            wrap.append(moreBtn, menu);
            categoryBar.appendChild(wrap);
        }
    }

    // ─── Sidebar: Continue Reading & Today's Pick ────────────────────────
    function saveContinueReading(entry) {
        try {
            localStorage.setItem('coffeebrk_continue_reading', JSON.stringify(entry));
            renderContinueReading();
        } catch (e) { }
    }

    function renderContinueReading(fallbackArticle) {
        if (!continueReadingBody) return;
        let item = null;
        try {
            const raw = localStorage.getItem('coffeebrk_continue_reading');
            if (raw) item = JSON.parse(raw);
        } catch (e) { }

        if (!item && fallbackArticle) {
            item = {
                title: fallbackArticle.title,
                url: fallbackArticle.permalink || fallbackArticle.source_url || SITE_BASE,
                image: fallbackArticle.image || getFallbackImage(fallbackArticle.id || fallbackArticle.title),
                progress: 15,
                isSuggested: true
            };
        }

        if (!item) {
            continueReadingBody.innerHTML = '<p class="top-popover__empty">Pick a story to start reading.</p>';
            return;
        }

        const pct = Math.max(0, Math.min(100, Number(item.progress) || 0));
        const pctLabel = item.isSuggested ? 'Start' : `${pct}%`;
        continueReadingBody.innerHTML = `
            <a href="${escapeHtml(item.url)}" target="${settings?.openLinksIn === 'sameTab' ? '_self' : '_blank'}" rel="noopener noreferrer" class="continue-item">
                <div class="continue-item__row">
                    <img class="continue-item__thumb" src="${escapeHtml(item.image || getFallbackImage(item.title))}" alt="">
                    <span class="continue-item__title">${escapeHtml(item.title)}</span>
                    <span class="continue-item__chevron" aria-hidden="true">›</span>
                </div>
                <div class="continue-progress-row">
                    <div class="continue-progress-track">
                        <div class="continue-progress-fill" style="width: ${pct}%;"></div>
                    </div>
                    <span class="continue-progress-pct">${pctLabel}</span>
                </div>
            </a>
        `;
    }

    function renderTodaysPick(article) {
        if (!todaysPickBody) return;
        if (!article) {
            todaysPickBody.innerHTML = '<div class="briefing-pick-link"><span class="briefing-pick-badge">✦ Today\'s Pick</span><h3 class="briefing-pick-title">Loading today\'s featured story…</h3></div>';
            return;
        }
        const url = article.permalink || article.source_url || SITE_BASE;
        const readTime = estimateReadTime(article);
        const fallbackImage = getFallbackImage(article.id || article.title);
        const imageUrl = article.image || getYouTubeThumbnail(article.source_url) || fallbackImage;

        todaysPickBody.innerHTML = `
            <img class="briefing-pick-bg" src="${escapeHtml(imageUrl)}" alt="">
            <div class="briefing-pick-scrim"></div>
            <a href="${escapeHtml(url)}" target="${settings?.openLinksIn === 'sameTab' ? '_self' : '_blank'}" rel="noopener noreferrer" class="briefing-pick-link">
                <span class="briefing-pick-badge">✦ Today's Pick</span>
                <h3 class="briefing-pick-title">${escapeHtml(article.title)}</h3>
                <div class="briefing-pick-footer">
                    <span>${escapeHtml(readTime)}</span>
                    <span class="briefing-pick-cta">Read story →</span>
                </div>
            </a>
        `;
        const bgImg = todaysPickBody.querySelector('.briefing-pick-bg');
        if (bgImg) bgImg.addEventListener('error', function () { this.src = fallbackImage; });
    }

    function renderReelsStrip() {
        if (!reelsSection || !reelsStrip) return;
        if (!storiesCache || storiesCache.length === 0) {
            reelsSection.hidden = true;
            return;
        }
        reelsStrip.innerHTML = '';
        storiesCache.slice(0, 4).forEach((story, idx) => {
            reelsStrip.appendChild(createReelCard(story, idx + 1));
        });
        reelsSection.hidden = savedOnlyMode;
    }

    function renderArticlesView() {
        const savedKeys = getSavedBookmarks();
        // Account bookmarks may be older than anything in the loaded feed.
        const byKey = new Map([...accountBookmarks, ...loadedArticles]
            .map(a => [String(a.id || a.permalink || a.title), a]));
        const sourceList = savedOnlyMode
            ? savedKeys.map(k => byKey.get(k)).filter(Boolean).reverse()
            : loadedArticles;

        if (reelsSection) reelsSection.hidden = savedOnlyMode || storiesCache.length === 0;

        if (bentoShowcase) bentoShowcase.innerHTML = '';
        grid.innerHTML = '';

        if (sourceList.length === 0) {
            if (bentoShowcaseSection) bentoShowcaseSection.hidden = true;
            if (moreStoriesHeader) moreStoriesHeader.hidden = true;
            emptyState.style.display = 'block';
            const h3 = emptyState.querySelector('h3');
            const p = emptyState.querySelector('p');
            if (savedOnlyMode) {
                if (h3) h3.textContent = 'No saved stories yet';
                if (p) p.textContent = 'Click the bookmark icon on any story to save it here.';
            } else {
                if (h3) h3.textContent = 'No stories yet';
                if (p) p.textContent = 'Check back later for the latest news from CoffeeBrk.';
            }
            if (loadMoreContainer) loadMoreContainer.style.display = 'none';
            return;
        }

        emptyState.style.display = 'none';
        errorState.style.display = 'none';

        if (!savedOnlyMode && bentoShowcase && bentoShowcaseSection) {
            bentoShowcaseSection.hidden = false;
            const showcaseItems = sourceList.slice(0, 5);
            showcaseItems.forEach((article, idx) => {
                bentoShowcase.appendChild(idx === 0 ? createBentoHeroCard(article) : createArticleCard(article, false));
            });

            const restItems = sourceList.slice(5);
            if (moreStoriesHeader) moreStoriesHeader.hidden = restItems.length === 0;
            let tweetIdx = 0;
            const canWeaveTweets = settings.showSocialFeed && socialCache.length > 0;
            restItems.forEach((article, i) => {
                grid.appendChild(createArticleCard(article));
                if (canWeaveTweets && (i + 1) % 3 === 0 && tweetIdx < socialCache.length) {
                    grid.appendChild(createTweetCard(socialCache[tweetIdx++]));
                }
            });
            if (loadMoreContainer) loadMoreContainer.style.display = hasMoreArticles ? 'flex' : 'none';
        } else {
            if (bentoShowcaseSection) bentoShowcaseSection.hidden = true;
            if (moreStoriesHeader) moreStoriesHeader.hidden = true;
            sourceList.forEach((article) => {
                grid.appendChild(createArticleCard(article, false));
            });
            if (loadMoreContainer) loadMoreContainer.style.display = 'none';
        }
    }

    // ─── Fetch News Articles ─────────────────────────────────────────────
    async function fetchNews(page = 1, append = false) {
        if (isLoading) return;
        isLoading = true;

        if (!append) {
            loadedArticles = [];
            if (bentoShowcase) bentoShowcase.innerHTML = '';
            showSkeletons();
            emptyState.style.display = 'none';
            errorState.style.display = 'none';
            if (loadMoreContainer) loadMoreContainer.style.display = 'none';
        } else {
            if (loadMoreBtn) {
                loadMoreBtn.classList.add('loading');
                loadMoreBtn.disabled = true;
            }
            if (loadMoreText) loadMoreText.textContent = 'Loading Stories...';
        }

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 15000);

        try {
            const perPage = settings.articlesPerPage || 18;
            let url = `${API_BASE}/articles?page=${page}&per_page=${perPage}`;
            if (activeCategory) url += `&category=${encodeURIComponent(activeCategory)}`;

            const res = await fetch(url, {
                signal: controller.signal,
                headers: { 'Accept': 'application/json' }
            });

            if (!res.ok) throw new Error(`HTTP ${res.status}`);

            const data = paginated(await res.json());
            totalPages = data.total_pages || 1;
            currentPage = page;
            hasMoreArticles = currentPage < totalPages;

            const items = data.items.map(normalizeArticle);
            loadedArticles = append ? [...loadedArticles, ...items] : items;

            if (!append && loadedArticles.length > 0) {
                renderTodaysPick(loadedArticles[5] || loadedArticles[2] || loadedArticles[0]);
                renderContinueReading(loadedArticles[1] || loadedArticles[0]);
            }

            if (!append) {
                renderReelsStrip();
            }

            renderArticlesView();
        } catch (err) {
            console.error('[CoffeeBrk] Article fetch failed:', err);
            // currentPage only advances on success, so retry/load-more
            // re-requests the same page instead of skipping it.
            if (!append) {
                const errorText = errorState.querySelector('p');
                if (errorText) {
                    errorText.textContent = ENVIRONMENT === 'local'
                        ? `The local Coffeebrk server may be off — check ${SITE_BASE} and try again.`
                        : "We'll try again shortly.";
                }
                grid.innerHTML = '';
                totalReelsRendered = 0;
                emptyState.style.display = 'none';
                errorState.style.display = 'block';
                if (loadMoreContainer) loadMoreContainer.style.display = 'none';
            }
            // On a failed "load more", just leave the existing grid as-is so the user can retry.
        } finally {
            clearTimeout(timeout);
            isLoading = false;
            loader.style.display = 'none';
            if (loadMoreBtn) {
                loadMoreBtn.classList.remove('loading');
                loadMoreBtn.disabled = false;
            }
            if (loadMoreText) loadMoreText.textContent = 'Load More Stories';
        }
    }

    function trackArticleRead() {
        try {
            const today = new Date().toDateString();
            const stored = localStorage.getItem('coffeebrk_articles_read');
            let data = stored ? JSON.parse(stored) : { date: today, count: 0 };
            if (data.date !== today) data = { date: today, count: 0 };
            data.count++;
            localStorage.setItem('coffeebrk_articles_read', JSON.stringify(data));
        } catch (e) { }
    }

    // ─── Video Modal ─────────────────────────────────────────────────────
    function isVerticalVideo(url) {
        if (!url) return false;
        return /\/shorts\//.test(url) || /instagram\.com\//.test(url) || /tiktok\.com\//.test(url);
    }

    // TikTok/Instagram embed pages ship extra chrome (caption, like/share
    // counts, "watch on..." banner) around the video, unlike YouTube's bare
    // player — give those platforms a taller box instead of the strict 9:16
    // video-only ratio so their own internal scrollbar isn't needed.
    function isWidgetEmbed(url) {
        return /tiktok\.com\//.test(url) || /instagram\.com\//.test(url);
    }

    let currentStoryIndex = -1;

    function updateVideoNavButtons() {
        const hasMultiple = currentStoryIndex >= 0 && storiesCache.length > 1;
        if (videoModalPrevBtn) {
            videoModalPrevBtn.classList.toggle('video-modal__nav--hidden', !hasMultiple);
            videoModalPrevBtn.disabled = currentStoryIndex <= 0;
        }
        if (videoModalNextBtn) {
            videoModalNextBtn.classList.toggle('video-modal__nav--hidden', !hasMultiple);
            videoModalNextBtn.disabled = currentStoryIndex < 0 || currentStoryIndex >= storiesCache.length - 1;
        }
    }

    function showStoryAt(index) {
        if (index < 0 || index >= storiesCache.length) return;
        currentStoryIndex = index;
        openVideoModal(storiesCache[index].video_url);
    }

    async function openVideoModal(url) {
        const embedApiUrl = `${SITE_BASE}/api/coffeebrk/v1/public/video-embed?url=${encodeURIComponent(url)}`;
        const isVertical = isVerticalVideo(url);
        const container = videoModal.querySelector('.video-modal__container');

        if (isVertical) {
            videoModalContent.classList.remove('landscape');
            container?.classList.remove('landscape');
        } else {
            videoModalContent.classList.add('landscape');
            container?.classList.add('landscape');
        }
        videoModalContent.classList.toggle('widget-embed', isWidgetEmbed(url));

        videoModalContent.innerHTML = '';
        videoModal.classList.add('active');
        document.body.style.overflow = 'hidden';
        updateVideoNavButtons();

        // The 2.0 video-embed endpoint returns JSON { url, embed_url } and
        // only supports YouTube today — embed_url is null for other
        // platforms (TikTok/Instagram). Fall back to an "open externally"
        // link instead of a broken player when there is no embed.
        let embedUrl = null;
        try {
            const res = await fetch(embedApiUrl, { headers: { 'Accept': 'application/json' } });
            if (res.ok) {
                const data = await res.json();
                embedUrl = safeHttpUrl(data?.embed_url);
            }
        } catch (e) { }

        if (!videoModal.classList.contains('active')) return; // closed while checking

        if (embedUrl) {
            // Sandboxed so embedded content can play (scripts) and let the
            // user open an explicit "view on X" link as a normal popup, but
            // can never navigate our own top-level page away (no
            // allow-top-navigation) — this is what stops platforms like
            // Instagram from hijacking the tab when they don't recognize the
            // framing origin.
            // scrolling left on (not "no"): platforms like Instagram serve
            // widget content taller than our box (embed.js resizes its own
            // nested iframe to fit). Letting this outer iframe scroll keeps
            // that overflow reachable at one clean, predictable boundary
            // instead of trapped in an inner iframe we can't see or style.
            videoModalContent.innerHTML = `<iframe src="${escapeHtml(embedUrl)}" sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen></iframe>`;
        } else {
            videoModalContent.innerHTML = `
                <div class="video-modal__unavailable">
                    <p>This video can't be played here yet.</p>
                    <a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">Open original</a>
                </div>
            `;
        }
    }

    function closeVideoModal() {
        videoModal.classList.remove('active');
        document.body.style.overflow = '';
        currentStoryIndex = -1;
        setTimeout(() => {
            videoModalContent.innerHTML = '';
        }, 300);
    }

    function setupVideoModal() {
        if (!videoModal) return;
        videoModalClose?.addEventListener('click', closeVideoModal);
        videoModalBackdrop?.addEventListener('click', closeVideoModal);
        videoModalPrevBtn?.addEventListener('click', () => showStoryAt(currentStoryIndex - 1));
        videoModalNextBtn?.addEventListener('click', () => showStoryAt(currentStoryIndex + 1));

        document.addEventListener('keydown', (e) => {
            if (!videoModal.classList.contains('active')) return;
            if (e.key === 'Escape') {
                closeVideoModal();
            } else if (e.key === 'ArrowRight') {
                showStoryAt(currentStoryIndex + 1);
            } else if (e.key === 'ArrowLeft') {
                showStoryAt(currentStoryIndex - 1);
            }
        });
    }

    // ─── Article Infinite Scroll ─────────────────────────────────────────
    function setupArticleInfiniteScroll() {
        if (!loadMoreContainer || !('IntersectionObserver' in window)) return;
        const observer = new IntersectionObserver((entries) => {
            if (entries[0].isIntersecting && !isLoading && hasMoreArticles) {
                fetchNews(currentPage + 1, true);
            }
        }, { rootMargin: '300px 0px 300px 0px' });
        observer.observe(loadMoreContainer);
    }

    // ─── Auto Refresh ────────────────────────────────────────────────────
    async function refreshFeed() {
        if (currentPage !== 1 || isLoading) return;
        await fetchStories();
        fetchNews(1);
    }

    function setupAutoRefresh() {
        if (autoRefreshTimer) {
            clearInterval(autoRefreshTimer);
            autoRefreshTimer = null;
        }
        if (settings.autoRefresh) {
            autoRefreshTimer = setInterval(refreshFeed, (settings.refreshInterval || 15) * 60 * 1000);
        }
    }

    // ─── Event Listeners ─────────────────────────────────────────────────
    function setupEventListeners() {
        if (searchKbd) {
            const isMac = /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || '');
            searchKbd.textContent = isMac ? '⌘ K' : 'Ctrl K';
            searchKbd.addEventListener('click', () => {
                searchInput?.focus();
                searchInput?.select();
            });
        }

        document.addEventListener('keydown', (e) => {
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
                e.preventDefault();
                searchInput?.focus();
                searchInput?.select();
            } else if (e.key === 'Escape' && shortcutModal && !shortcutModal.hidden) {
                closeShortcutModal();
            }
        });

        viewAllBtn?.addEventListener('click', () => setSavedViewMode(false));
        viewSavedBtn?.addEventListener('click', () => setSavedViewMode(true));
        toggleSavedBtn?.addEventListener('click', () => setSavedViewMode(!savedOnlyMode));

        retryBtn?.addEventListener('click', () => fetchNews(1));

        loadMoreBtn?.addEventListener('click', () => {
            if (!isLoading) {
                fetchNews(currentPage + 1, true);
            }
        });

        setupArticleInfiniteScroll();

        if (typeof chrome !== 'undefined' && chrome.storage) {
            chrome.storage.onChanged.addListener((changes, namespace) => {
                if (namespace === 'sync' && changes.settings) {
                    settings = { ...DEFAULT_SETTINGS, ...changes.settings.newValue };
                    delete settings.userName; // legacy fake-identity setting, ignored
                    applySettings();
                    renderGreeting();
                    fetchNews(1);
                    renderSocialFeed();
                    setupAutoRefresh();
                }
                if (namespace === 'local'
                    && (changes[Auth.KEYS.token] || changes[Auth.KEYS.snapshot] || changes[Auth.KEYS.pairing])) {
                    // Login/logout/pairing changed in popup, options or
                    // another tab: re-render from storage. Stop our poll
                    // loop if a token landed (login finished elsewhere).
                    if (changes[Auth.KEYS.token]?.newValue) authPollGeneration++;
                    Auth.auth().getState().then(state => {
                        authState = state;
                        if (state.status === 'logged-in') authError = null;
                        renderGreeting();
                        if (state.status !== 'logged-in') forgetAccountBookmarks();
                        else if (changes[Auth.KEYS.token]) syncAccountBookmarks();
                        if (state.status === 'waiting') pollForApproval();
                    }).catch(() => { });
                }
            });
        }

        window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
            if (settings.theme === 'system') {
                document.documentElement.setAttribute('data-theme', e.matches ? 'dark' : 'light');
            }
        });
    }

    // ─── Start ───────────────────────────────────────────────────────────
    init();
})();
