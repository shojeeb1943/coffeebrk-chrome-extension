/**
 * @file sky-engine.js
 * @description Real-time 24-hour celestial & atmospheric sky engine for CoffeeBrk New Tab.
 *
 * Computes sun/moon positions, star visibility, sky & mountain color palettes,
 * and hero contrast mode from the current local time, interpolating smoothly
 * across dawn, morning, midday, golden hour, dusk, and night.
 *
 * @version 2.2.1
 */

'use strict';

(function () {
    const KEYFRAMES = [
        {
            hour: 0.0, // Midnight
            skyTop: '#0A0F1E',
            skyMid: '#131C36',
            skyBottom: '#1F2C4D',
            glowColor: '#A5C4FF',
            glowOpacity: 0.18,
            mtnFar: '#1C2640',
            mtnMid: '#141C30',
            mtnNear: '#0D1322',
            pine: '#070B14',
            starOpacity: 0.95,
            isDarkHero: true
        },
        {
            hour: 4.5, // Pre-dawn
            skyTop: '#131836',
            skyMid: '#2D2B52',
            skyBottom: '#594263',
            glowColor: '#C89B9B',
            glowOpacity: 0.22,
            mtnFar: '#2E2C4A',
            mtnMid: '#20213A',
            mtnNear: '#15182B',
            pine: '#0B0E1A',
            starOpacity: 0.55,
            isDarkHero: true
        },
        {
            hour: 6.0, // Sunrise
            skyTop: '#5E7FB5',
            skyMid: '#C5A9C4',
            skyBottom: '#F5B88A',
            glowColor: '#FFD18C',
            glowOpacity: 0.72,
            mtnFar: '#8E88A8',
            mtnMid: '#5D6180',
            mtnNear: '#363D57',
            pine: '#1B2233',
            starOpacity: 0.05,
            isDarkHero: false
        },
        {
            hour: 8.5, // Morning
            skyTop: '#7FB3E6',
            skyMid: '#BBD8F2',
            skyBottom: '#F2E7D8',
            glowColor: '#FFF0C2',
            glowOpacity: 0.55,
            mtnFar: '#9DB3CC',
            mtnMid: '#6E85A3',
            mtnNear: '#455975',
            pine: '#212E40',
            starOpacity: 0,
            isDarkHero: false
        },
        {
            hour: 12.5, // Midday
            skyTop: '#6CA8E3',
            skyMid: '#B5D7F5',
            skyBottom: '#EAF1F7',
            glowColor: '#FFF7D6',
            glowOpacity: 0.5,
            mtnFar: '#99B2CC',
            mtnMid: '#6A84A3',
            mtnNear: '#425875',
            pine: '#1F2D40',
            starOpacity: 0,
            isDarkHero: false
        },
        {
            hour: 16.0, // Afternoon
            skyTop: '#7AAAE0',
            skyMid: '#C6D8EB',
            skyBottom: '#F2DFC9',
            glowColor: '#FFE4A8',
            glowOpacity: 0.62,
            mtnFar: '#9BA9C4',
            mtnMid: '#6C7D99',
            mtnNear: '#42526B',
            pine: '#1E2A3B',
            starOpacity: 0,
            isDarkHero: false
        },
        {
            hour: 18.25, // Golden hour / Sunset (matches reference)
            skyTop: '#95B4D8',
            skyMid: '#DDD0D6',
            skyBottom: '#F4C392',
            glowColor: '#FFB85C',
            glowOpacity: 0.85,
            mtnFar: '#A3A8C2',
            mtnMid: '#6C7A96',
            mtnNear: '#3E4C66',
            pine: '#1D2636',
            starOpacity: 0,
            isDarkHero: false
        },
        {
            hour: 19.25, // Dusk / Twilight
            skyTop: '#2D3A66',
            skyMid: '#6B5578',
            skyBottom: '#C97B6B',
            glowColor: '#FF8A5B',
            glowOpacity: 0.45,
            mtnFar: '#464566',
            mtnMid: '#2D324D',
            mtnNear: '#1C2238',
            pine: '#0F1424',
            starOpacity: 0.45,
            isDarkHero: true
        },
        {
            hour: 20.5, // Early night
            skyTop: '#0F162B',
            skyMid: '#192442',
            skyBottom: '#29375C',
            glowColor: '#A5C4FF',
            glowOpacity: 0.22,
            mtnFar: '#232F4D',
            mtnMid: '#182138',
            mtnNear: '#101729',
            pine: '#080D18',
            starOpacity: 0.88,
            isDarkHero: true
        },
        {
            hour: 24.0, // Midnight wrap
            skyTop: '#0A0F1E',
            skyMid: '#131C36',
            skyBottom: '#1F2C4D',
            glowColor: '#A5C4FF',
            glowOpacity: 0.18,
            mtnFar: '#1C2640',
            mtnMid: '#141C30',
            mtnNear: '#0D1322',
            pine: '#070B14',
            starOpacity: 0.95,
            isDarkHero: true
        }
    ];

    function hexToRgb(hex) {
        const clean = hex.replace('#', '');
        const num = parseInt(clean, 16);
        return {
            r: (num >> 16) & 255,
            g: (num >> 8) & 255,
            b: num & 255
        };
    }

    function rgbToHex(r, g, b) {
        const toHex = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
        return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
    }

    function lerp(a, b, t) {
        return a + (b - a) * t;
    }

    function lerpColor(hexA, hexB, t) {
        const a = hexToRgb(hexA);
        const b = hexToRgb(hexB);
        return rgbToHex(
            lerp(a.r, b.r, t),
            lerp(a.g, b.g, t),
            lerp(a.b, b.b, t)
        );
    }

    function getHourDecimal(date) {
        const d = date instanceof Date ? date : new Date();
        return d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600;
    }

    /**
     * Computes full sky, sun, moon, and tone state for a given decimal hour (0..24).
     */
    function computeSkyState(hourDecimal) {
        const h = ((hourDecimal % 24) + 24) % 24;

        let prev = KEYFRAMES[0];
        let next = KEYFRAMES[KEYFRAMES.length - 1];
        for (let i = 0; i < KEYFRAMES.length - 1; i++) {
            if (h >= KEYFRAMES[i].hour && h <= KEYFRAMES[i + 1].hour) {
                prev = KEYFRAMES[i];
                next = KEYFRAMES[i + 1];
                break;
            }
        }

        const span = next.hour - prev.hour || 1;
        const t = Math.max(0, Math.min(1, (h - prev.hour) / span));

        // Sun: rises at 5.5, sets behind mountains around 19.0
        const sunRise = 5.5;
        const sunSet = 19.0;
        let sunVisible = false;
        let sunX = 58;
        let sunY = 92;
        let sunOpacity = 0;
        let sunColor = '#FFE49E';

        if (h >= sunRise && h <= sunSet) {
            sunVisible = true;
            const sunP = (h - sunRise) / (sunSet - sunRise); // 0..1
            // Arcs left-to-right into the evening right-side mountain valley (60%)
            sunX = lerp(34, 62, sunP);
            // Parabolic arc: highest at noon (sunP = 0.5 -> y = 16%), low at rise/set (y = 78%)
            const arc = Math.sin(sunP * Math.PI);
            sunY = lerp(78, 16, arc);
            // Fade softly right at horizon
            sunOpacity = Math.min(1, Math.sin(sunP * Math.PI) * 2.8);
            // Warmer orange-gold near sunrise/sunset, bright pale gold at noon
            if (sunP < 0.2 || sunP > 0.78) {
                sunColor = '#FFBE6B';
            } else {
                sunColor = '#FFE7A3';
            }
        }

        // Moon: rises at 18.5, sets at 6.0
        const moonRise = 18.5;
        const moonDuration = 11.5; // 18.5 -> 24 -> 6.0
        let moonVisible = false;
        let moonX = 68;
        let moonY = 92;
        let moonOpacity = 0;

        const nightElapsed = h >= moonRise ? (h - moonRise) : (h <= 6.0 ? (24 - moonRise + h) : -1);
        if (nightElapsed >= 0 && nightElapsed <= moonDuration) {
            moonVisible = true;
            const moonP = nightElapsed / moonDuration;
            moonX = lerp(74, 42, moonP);
            const arc = Math.sin(moonP * Math.PI);
            moonY = lerp(78, 18, arc);
            moonOpacity = Math.min(1, Math.sin(moonP * Math.PI) * 2.5);
        }

        // Hero text contrast: dark text during bright day/golden hour, light text at twilight/night
        const isDarkHero = h < 5.75 || h >= 18.95;

        // Time of day phase label
        let greetingPeriod = 'evening';
        if (h >= 5 && h < 12) greetingPeriod = 'morning';
        else if (h >= 12 && h < 17) greetingPeriod = 'afternoon';
        else if (h >= 17 && h < 21.5) greetingPeriod = 'evening';
        else greetingPeriod = 'night';

        return {
            hour: h,
            skyTop: lerpColor(prev.skyTop, next.skyTop, t),
            skyMid: lerpColor(prev.skyMid, next.skyMid, t),
            skyBottom: lerpColor(prev.skyBottom, next.skyBottom, t),
            glowColor: lerpColor(prev.glowColor, next.glowColor, t),
            glowOpacity: lerp(prev.glowOpacity, next.glowOpacity, t),
            mtnFar: lerpColor(prev.mtnFar, next.mtnFar, t),
            mtnMid: lerpColor(prev.mtnMid, next.mtnMid, t),
            mtnNear: lerpColor(prev.mtnNear, next.mtnNear, t),
            pine: lerpColor(prev.pine, next.pine, t),
            starOpacity: lerp(prev.starOpacity, next.starOpacity, t),
            isDarkHero,
            greetingPeriod,
            // Clouds catch the horizon colour: white-ish by day, dim at night.
            cloudColor: lerpColor(lerpColor(prev.skyBottom, next.skyBottom, t), '#FFFFFF',
                0.12 + 0.68 * (1 - lerp(prev.starOpacity, next.starOpacity, t))),
            cloudOpacity: 0.22 + 0.58 * (1 - lerp(prev.starOpacity, next.starOpacity, t)),
            birdOpacity: h > 5.5 && h < 19 ? Math.min(1, h - 5.5, 19 - h) : 0,
            sun: { visible: sunVisible, x: sunX, y: sunY, opacity: sunOpacity, color: sunColor },
            moon: { visible: moonVisible, x: moonX, y: moonY, opacity: moonOpacity }
        };
    }

    const SVG_NS = 'http://www.w3.org/2000/svg';

    function svgEl(name, attrs, parent) {
        const el = document.createElementNS(SVG_NS, name);
        for (const key in attrs) el.setAttribute(key, attrs[key]);
        parent.appendChild(el);
        return el;
    }

    /** Builds the moving scenery once. Fixed pseudo-random, so tabs look alike. */
    function buildScene() {
        const clouds = document.getElementById('sky-clouds');
        if (!clouds || clouds.childNodes.length) return;
        let seed = 7;
        const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

        // [height 0..1, scale, seconds to cross, start 0..1]
        [[0.10, 1.0, 110, 0.12], [0.30, 0.65, 160, 0.45], [0.06, 0.75, 135, 0.68],
         [0.42, 1.15, 90, 0.85], [0.22, 0.5, 190, 0.28]].forEach(([y, scale, secs, start]) => {
            const lane = svgEl('g', { class: 'cloud-lane', 'data-y': y }, clouds);
            const drift = svgEl('g', { class: 'cloud' }, lane);
            drift.style.animationDuration = secs + 's';
            drift.style.animationDelay = -(secs * start) + 's';
            svgEl('path', {
                transform: `scale(${scale})`,
                d: 'M0 40C-4 24 18 16 32 22C36 2 68-6 86 12C100-2 134 4 136 24C160 18 182 30 172 42C168 50 8 52 0 40Z'
            }, drift);
        });

        const birds = svgEl('g', { class: 'bird-flock' }, document.getElementById('sky-birds'));
        [[0, 0], [-28, 12], [-52, -6], [-80, 8]].forEach(([x, y], i) => {
            const bird = svgEl('g', { transform: `translate(${x}, ${y})` }, birds);
            const wings = svgEl('path', { class: 'bird', d: 'M-9 0Q-4-6 0 0Q4-6 9 0' }, bird);
            wings.style.animationDelay = (i * 0.17) + 's';
        });

        const stars = document.getElementById('sky-stars');
        for (let i = 0; i < 70; i++) {
            const star = svgEl('circle', {
                cx: (rand() * 1440).toFixed(0), cy: (60 + rand() * 250).toFixed(0),
                r: (0.5 + rand()).toFixed(1), fill: '#FFF', class: 'star'
            }, stars);
            star.style.animation = `twinkle ${(2 + rand() * 4).toFixed(1)}s ease-in-out ${(-rand() * 5).toFixed(1)}s infinite`;
        }

        const fireflies = document.getElementById('sky-fireflies');
        for (let i = 0; i < 18; i++) {
            const fly = svgEl('circle', {
                cx: (rand() * 1440).toFixed(0), cy: (350 + rand() * 75).toFixed(0),
                r: 1.8, class: 'firefly'
            }, fireflies);
            fly.style.animationDuration = (4 + rand() * 5).toFixed(1) + 's';
            fly.style.animationDelay = (-rand() * 8).toFixed(1) + 's';
        }
    }

    /**
     * The SVG is cover-scaled from the bottom, so wide windows crop its top.
     * Returns the first visible viewBox y, to keep sun/moon/clouds on screen.
     */
    function visibleTop() {
        const svg = document.getElementById('sky-scene');
        if (!svg || !svg.clientWidth || !svg.clientHeight) return 0;
        const scale = Math.max(svg.clientWidth / 1440, svg.clientHeight / 440);
        return Math.max(0, 440 - svg.clientHeight / scale);
    }

    /**
     * Applies computed sky state to the DOM hero SVG and CSS custom properties.
     */
    function applySkyToDom(state) {
        const hero = document.getElementById('hero-banner');
        if (!hero) return;

        hero.style.setProperty('--sky-top', state.skyTop);
        hero.style.setProperty('--sky-mid', state.skyMid);
        hero.style.setProperty('--sky-bottom', state.skyBottom);
        hero.style.setProperty('--sky-glow', state.glowColor);
        hero.style.setProperty('--sky-glow-opacity', state.glowOpacity.toFixed(3));
        hero.style.setProperty('--mtn-far', state.mtnFar);
        hero.style.setProperty('--mtn-mid', state.mtnMid);
        hero.style.setProperty('--mtn-near', state.mtnNear);
        hero.style.setProperty('--pine-color', state.pine);

        hero.classList.toggle('hero-banner--dark', state.isDarkHero);

        buildScene();
        hero.style.setProperty('--cloud-color', state.cloudColor);
        hero.style.setProperty('--cloud-opacity', state.cloudOpacity.toFixed(3));
        hero.style.setProperty('--bird-opacity', state.birdOpacity.toFixed(3));
        hero.style.setProperty('--night-opacity', state.starOpacity.toFixed(3));

        const top = visibleTop();
        const place = (percent) => top + (percent / 100) * (440 - top);
        document.querySelectorAll('.cloud-lane').forEach(lane => {
            lane.setAttribute('transform', `translate(0, ${place(lane.dataset.y * 100).toFixed(1)})`);
        });
        document.getElementById('sky-birds')?.setAttribute('transform', `translate(0, ${place(30).toFixed(1)})`);
        document.getElementById('sky-shooting')?.setAttribute('transform', `translate(1050, ${place(12).toFixed(1)})`);

        // Position celestial bodies in SVG viewBox (1440 x 440)
        const sunEl = document.getElementById('sky-sun');
        if (sunEl) {
            const cx = (state.sun.x / 100) * 1440;
            const cy = place(state.sun.y);
            sunEl.setAttribute('transform', `translate(${cx.toFixed(1)}, ${cy.toFixed(1)})`);
            sunEl.style.opacity = state.sun.visible ? state.sun.opacity.toFixed(3) : '0';
            const sunCore = document.getElementById('sky-sun-core');
            if (sunCore) sunCore.setAttribute('fill', state.sun.color);
        }

        const sunGlowEl = document.getElementById('sky-celestial-glow');
        if (sunGlowEl) {
            const gx = state.sun.visible ? state.sun.x : state.moon.x;
            const gy = state.sun.visible ? state.sun.y : state.moon.y;
            sunGlowEl.style.left = `${gx.toFixed(1)}%`;
            sunGlowEl.style.top = `${(((place(gy) - top) / (440 - top)) * 100).toFixed(1)}%`;
        }

        const moonEl = document.getElementById('sky-moon');
        if (moonEl) {
            const mx = (state.moon.x / 100) * 1440;
            const my = place(state.moon.y);
            moonEl.setAttribute('transform', `translate(${mx.toFixed(1)}, ${my.toFixed(1)})`);
            moonEl.style.opacity = state.moon.visible ? state.moon.opacity.toFixed(3) : '0';
        }

        const starsEl = document.getElementById('sky-stars');
        if (starsEl) {
            starsEl.style.opacity = state.starOpacity.toFixed(3);
        }
    }

    let previewHour = null;

    function updateSky(date) {
        const hour = previewHour !== null ? previewHour : getHourDecimal(date);
        const state = computeSkyState(hour);
        applySkyToDom(state);
        return state;
    }

    function setPreviewHour(hour) {
        previewHour = (typeof hour === 'number' && Number.isFinite(hour)) ? hour : null;
        return updateSky();
    }

    if (typeof window !== 'undefined') {
        window.addEventListener('resize', () => updateSky());
    }

    globalThis.CoffeeBrkSky = {
        computeSkyState,
        getHourDecimal,
        updateSky,
        setPreviewHour
    };
})();
