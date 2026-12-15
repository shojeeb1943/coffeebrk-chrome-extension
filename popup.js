/**
 * @file popup.js
 * @description Popup controller for the CoffeeBrk Chrome Extension.
 *
 * Renders the quick-access toolbar popup (opened when the user clicks the
 * extension icon). Provides fast toggles for the most common settings and
 * a one-click feed refresh button without requiring the full Options page.
 *
 * Features:
 *  - Dark mode / light mode toggle
 *  - Show/hide shortcuts toggle
 *  - Show/hide images toggle
 *  - Bookmarks count display
 *  - Articles-read-today counter (sourced from localStorage, stays on-device)
 *  - Refresh feed button (clears background cache and reloads open new-tab pages)
 *
 * @version 2.2.0
 * @author  CoffeeBrk.ai <hello@coffeebrk.ai>
 * @license Proprietary — © 2024 CoffeeBrk.ai. All rights reserved.
 */

(() => {
    'use strict';

    const { SITE_BASE } = globalThis.CoffeeBrkConfig;
    const Auth = globalThis.CoffeeBrkAuth;

    let authState = { status: 'logged-out', snapshot: null, pairing: null };
    let authError = null;
    let authBusy = false;
    let authPollGeneration = 0;

    // ─── Initialisation ──────────────────────────────────────────────────────

    /**
     * Entry point: loads settings, wires up controls, and updates stats.
     * @returns {Promise<void>}
     */
    async function init() {
        // "Open CoffeeBrk" follows the configured environment (see coffeebrk-config.js).
        const openApp = document.querySelector('.action-btn.primary');
        if (openApp) openApp.href = SITE_BASE;
        await loadSettings();
        setupControls();
        setupAccount();
        updateStats();
    }

    // ─── Settings ────────────────────────────────────────────────────────────

    /**
     * Retrieves the current settings from the background service worker and
     * pre-fills the popup toggle states.
     *
     * @returns {Promise<void>}
     */
    async function loadSettings() {
        try {
            const response = await chrome.runtime.sendMessage({ type: 'GET_SETTINGS' });
            if (response.success) {
                const settings = response.settings;

                // Theme: treat anything other than 'dark' as light mode
                document.getElementById('darkMode').checked = settings.theme === 'dark';
                document.getElementById('showShortcuts').checked = settings.showShortcuts !== false;
                document.getElementById('showImages').checked = settings.showImages !== false;

                // Show current bookmarks count
                document.getElementById('bookmarksCount').textContent =
                    settings.bookmarkedArticles?.length || 0;
            }
        } catch (e) {
            // Background worker not reachable — controls remain at HTML default state.
        }
    }

    // ─── Controls ────────────────────────────────────────────────────────────

    /**
     * Attaches change/click listeners to all interactive popup controls.
     */
    function setupControls() {
        // Dark mode toggle
        document.getElementById('darkMode').addEventListener('change', async (e) => {
            await updateSetting('theme', e.target.checked ? 'dark' : 'light');
        });

        // Show shortcuts toggle
        document.getElementById('showShortcuts').addEventListener('change', async (e) => {
            await updateSetting('showShortcuts', e.target.checked);
        });

        // Show images toggle
        document.getElementById('showImages').addEventListener('change', async (e) => {
            await updateSetting('showImages', e.target.checked);
        });

        // Refresh feed button
        const btn = document.getElementById('refreshFeed');
        btn.addEventListener('click', async () => {
            btn.disabled = true;
            btn.innerHTML = `
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="animation: spin 1s linear infinite">
                    <path d="M23 4v6h-6"/>
                    <path d="M1 20v-6h6"/>
                    <path d="M3.51 9a9 9 0 0114.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0020.49 15"/>
                </svg>
                Refreshing...
            `;

            try {
                // Clear the background cache so the next new-tab load fetches fresh data
                await chrome.runtime.sendMessage({ type: 'CLEAR_CACHE' });

                // Reload any currently open new-tab pages to pick up the fresh feed
                chrome.tabs.query({ url: 'chrome://newtab/*' }, (tabs) => {
                    tabs.forEach(tab => chrome.tabs.reload(tab.id));
                });
            } catch (e) {
                // Refresh is best-effort; the next new-tab open will still fetch fresh data.
            }

            // Restore button after a short feedback delay
            setTimeout(() => {
                btn.disabled = false;
                btn.innerHTML = `
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <path d="M23 4v6h-6"/>
                        <path d="M1 20v-6h6"/>
                        <path d="M3.51 9a9 9 0 0114.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0020.49 15"/>
                    </svg>
                    Refresh Feed
                `;
            }, 1500);
        });
    }

    // ─── Account (pairing login + synced data) ───────────────────────────

    function setupAccount() {
        document.getElementById('accountLoginBtn').addEventListener('click', startLogin);
        document.getElementById('accountCancelBtn').addEventListener('click', cancelLogin);
        document.getElementById('accountLogoutBtn').addEventListener('click', logout);
        const avatar = document.getElementById('accountAvatar');
        avatar.addEventListener('error', () => {
            avatar.hidden = true;
            const user = authState.snapshot?.user;
            if (user) showAccountInitials(user);
        });
        if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
            chrome.storage.onChanged.addListener((changes, namespace) => {
                if (namespace !== 'local') return;
                if (changes[Auth.KEYS.token] || changes[Auth.KEYS.snapshot] || changes[Auth.KEYS.pairing]) {
                    if (changes[Auth.KEYS.token]?.newValue) authPollGeneration++;
                    Auth.auth().getState().then(state => {
                        authState = state;
                        if (state.status === 'logged-in') authError = null;
                        renderAccount();
                    }).catch(() => { });
                }
            });
        }
        refreshAccount();
    }

    async function refreshAccount() {
        try {
            authState = await Auth.auth().getState();
        } catch (e) {
            authState = { status: 'logged-out', snapshot: null, pairing: null };
        }
        renderAccount();
        if (authState.status === 'logged-in') {
            try {
                const snapshot = await Auth.auth().fetchMe();
                authState = { status: 'logged-in', snapshot, pairing: null };
                authError = null;
            } catch (e) {
                if (e.code === 'unauthorized') {
                    authState = { status: 'logged-out', snapshot: null, pairing: null };
                    authError = Auth.errorMessage(e);
                }
            }
            renderAccount();
        } else if (authState.status === 'waiting') {
            pollForApproval();
        }
    }

    async function startLogin() {
        if (authBusy) return;
        authBusy = true;
        authError = null;
        renderAccount();
        try {
            const pairing = await Auth.auth().startPairing();
            authState = { status: 'waiting', snapshot: null, pairing };
            authBusy = false;
            renderAccount();
            pollForApproval();
        } catch (e) {
            authBusy = false;
            authError = Auth.errorMessage(e);
            renderAccount();
        }
    }

    async function pollForApproval() {
        const generation = ++authPollGeneration;
        try {
            const result = await Auth.auth().waitForApproval({
                isCancelled: () => generation !== authPollGeneration
            });
            if (generation !== authPollGeneration) return;
            authState = { status: 'logged-in', snapshot: result.snapshot, pairing: null };
            authError = null;
            renderAccount();
            refreshAccount();
        } catch (e) {
            if (generation !== authPollGeneration || e.code === 'pairing_cancelled') return;
            authState = { status: 'logged-out', snapshot: null, pairing: null };
            authError = Auth.errorMessage(e);
            renderAccount();
        }
    }

    async function cancelLogin() {
        authPollGeneration++;
        try { await Auth.auth().cancelPairing(); } catch (e) { }
        authState = { status: 'logged-out', snapshot: null, pairing: null };
        authError = null;
        renderAccount();
    }

    async function logout() {
        if (authBusy) return;
        authBusy = true;
        renderAccount();
        await Auth.auth().logout();
        authBusy = false;
        authState = { status: 'logged-out', snapshot: null, pairing: null };
        authError = null;
        renderAccount();
        loadSettings(); // bookmarks stat falls back to the local count
    }

    function showAccountInitials(user) {
        const initials = document.getElementById('accountInitials');
        initials.textContent = Auth.initials(user.name, user.username);
        initials.hidden = false;
    }

    function renderAccount() {
        const user = authState.snapshot?.user;
        const loggedIn = authState.status === 'logged-in' && user;
        const waiting = authState.status === 'waiting';

        document.getElementById('accountUser').hidden = !loggedIn;
        document.getElementById('accountText').hidden = loggedIn || waiting;
        document.getElementById('accountWaiting').hidden = !waiting;
        document.getElementById('accountCode').textContent = authState.pairing?.userCode || '';

        const loginBtn = document.getElementById('accountLoginBtn');
        loginBtn.hidden = loggedIn || waiting;
        loginBtn.disabled = authBusy;
        loginBtn.textContent = authBusy ? 'Opening login…' : (authError ? 'Try logging in again' : 'Log in');
        document.getElementById('accountCancelBtn').hidden = !waiting;
        const logoutBtn = document.getElementById('accountLogoutBtn');
        logoutBtn.hidden = !loggedIn;
        logoutBtn.disabled = authBusy;

        const errorEl = document.getElementById('accountError');
        errorEl.hidden = !authError || loggedIn || waiting;
        errorEl.textContent = authError || '';

        const pillsEl = document.getElementById('accountPills');
        pillsEl.innerHTML = '';
        const pills = loggedIn ? Auth.summarize(authState.snapshot) : [];
        pillsEl.hidden = pills.length === 0;
        pills.forEach(pill => {
            const a = document.createElement('a');
            a.className = 'account-pill';
            a.href = Auth.siteUrl(pill.path);
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
            const value = document.createElement('span');
            value.className = 'account-pill__value';
            value.textContent = pill.value;
            const label = document.createElement('span');
            label.textContent = pill.label;
            a.append(value, label);
            pillsEl.appendChild(a);
        });

        if (loggedIn) {
            document.getElementById('accountName').textContent = user.name || user.username || 'Coffeebrk member';
            document.getElementById('accountMeta').textContent =
                [user.username ? '@' + user.username : null, user.email].filter(Boolean).join(' · ');
            const avatar = document.getElementById('accountAvatar');
            document.getElementById('accountInitials').hidden = true;
            if (user.avatarUrl) {
                avatar.src = user.avatarUrl;
                avatar.alt = user.name || '';
                avatar.hidden = false;
            } else {
                avatar.hidden = true;
                showAccountInitials(user);
            }
            // Synced bookmarks count wins over the local-only count.
            const syncedBookmarks = authState.snapshot.bookmarks?.count;
            if (syncedBookmarks != null) {
                document.getElementById('bookmarksCount').textContent = syncedBookmarks;
            }
        }
    }

    // ─── Settings Helpers ────────────────────────────────────────────────────

    /**
     * Reads the current settings from the background, merges a single key-value
     * change, and persists the result.
     *
     * @param  {string} key    Settings key to update (e.g. 'theme').
     * @param  {*}      value  New value for the key.
     * @returns {Promise<void>}
     */
    async function updateSetting(key, value) {
        try {
            const response = await chrome.runtime.sendMessage({ type: 'GET_SETTINGS' });
            if (response.success) {
                const settings = { ...response.settings, [key]: value };
                await chrome.runtime.sendMessage({ type: 'UPDATE_SETTINGS', settings });
            }
        } catch (e) {
            // Setting update failed silently — user can retry via Options page.
        }
    }

    // ─── Stats ───────────────────────────────────────────────────────────────

    /**
     * Reads the daily articles-read counter from localStorage and displays it
     * in the popup. Resets naturally when the stored date differs from today.
     * No data is sent off-device.
     */
    function updateStats() {
        const today = new Date().toDateString();
        const articlesRaw = localStorage.getItem('coffeebrk_articles_read');
        if (!articlesRaw) return;

        try {
            const data = JSON.parse(articlesRaw);
            if (data.date === today) {
                document.getElementById('articlesRead').textContent = data.count || 0;
            }
        } catch (e) {
            // Corrupted localStorage entry — ignore, will reset on next article click.
        }
    }

    // ─── Keyframe for spinner ────────────────────────────────────────────────

    /**
     * Injects the @keyframes spin rule required by the refresh-button spinner.
     * Keeping it here avoids adding an extra <style> block in popup.html.
     */
    const style = document.createElement('style');
    style.textContent = `
        @keyframes spin {
            from { transform: rotate(0deg); }
            to   { transform: rotate(360deg); }
        }
    `;
    document.head.appendChild(style);

    // ─── Start ───────────────────────────────────────────────────────────────
    init();
})();
