import test from 'node:test';
import assert from 'node:assert/strict';
import '../sky-engine.js';

const Sky = globalThis.CoffeeBrkSky;

test('midday has high visible sun, hidden moon, no stars, light hero', () => {
    const s = Sky.computeSkyState(12.5);
    assert.equal(s.sun.visible, true);
    assert.ok(s.sun.y < 25, `expected high sun y < 25, got ${s.sun.y}`);
    assert.equal(s.moon.visible, false);
    assert.equal(s.starOpacity, 0);
    assert.equal(s.isDarkHero, false);
    assert.equal(s.greetingPeriod, 'afternoon');
});

test('golden hour (18.25) has descending sun on right, light hero', () => {
    const s = Sky.computeSkyState(18.25);
    assert.equal(s.sun.visible, true);
    assert.ok(s.sun.x > 55, `expected sun on right side, got ${s.sun.x}`);
    assert.ok(s.sun.y > 55, `expected low descending sun, got ${s.sun.y}`);
    assert.equal(s.isDarkHero, false);
    assert.equal(s.greetingPeriod, 'evening');
});

test('midnight has hidden sun, visible moon, twinkling stars, dark hero', () => {
    const s = Sky.computeSkyState(0.0);
    assert.equal(s.sun.visible, false);
    assert.equal(s.moon.visible, true);
    assert.ok(s.starOpacity > 0.8);
    assert.equal(s.isDarkHero, true);
    assert.equal(s.greetingPeriod, 'night');
});

test('dusk transition (19.0) has rising moon and dark hero', () => {
    const s = Sky.computeSkyState(19.0);
    assert.equal(s.moon.visible, true);
    assert.equal(s.isDarkHero, true);
});
