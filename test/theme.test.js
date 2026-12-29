import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../theme.js', import.meta.url), 'utf8');

// Run the blocking head script up to DOMContentLoaded, before first paint.
function load(hostname, cookie, saved) {
  const document = {
    cookie, documentElement: { dataset: {} }, currentScript: { dataset: {} },
    addEventListener() {}
  };
  runInNewContext(source, {
    document, location: { hostname }, matchMedia: () => ({ matches: true }),
    localStorage: { getItem: key => key === 'deftools-theme' ? saved : null }
  });
  return { theme: document.documentElement.dataset.theme, cookie: document.cookie };
}

test('migrate an explicit home preference and override stale tool preferences', () => {
  const home = load('deftools.xyz', '', 'light');
  assert.equal(home.theme, 'light');
  assert.match(home.cookie, /^deftools-theme=light; Domain=deftools\.xyz; Path=\/;.*Secure/);
  for (const tool of ['aero', 'night', 'check']) {
    const cookie = 'other=1; ' + home.cookie.split(';')[0];
    assert.equal(load(tool + '.deftools.xyz', cookie, 'dark').theme, 'light');
  }
  assert.equal(load('deftools.xyz', 'deftools-theme=dark', 'light').theme, 'dark');
});

test('keep the system default unsaved and ignore unrelated or malformed cookies', () => {
  const cookie = 'other-deftools-theme=light; deftools-theme=lightx';
  assert.deepEqual(load('deftools.xyz', cookie), { theme: 'dark', cookie });
  assert.equal(load('aero.deftools.xyz', '', 'light').theme, 'dark');
});

test('carry scale across desktop tool hosts only when the physical window matches', () => {
  function visit(hostname, innerWidth, dpr, referrer = '', cookie = '', fine = true) {
    let factor = 1, navigate;
    const window = { devicePixelRatio: dpr, navigation: {
      addEventListener(name, cb) { if (name === 'navigate') navigate = cb; }
    }};
    window.top = window;
    const style = { setProperty(key, value) { if (key === '--dt-desktop-scale') factor = Number(value); } };
    const document = { referrer, cookie, documentElement: { dataset: {}, style },
      currentScript: { dataset: {} }, addEventListener() {} };
    runInNewContext(source, {
      URL, window, innerWidth, document, location: { hostname, protocol: 'https:' },
      CSS: { supports: () => true }, matchMedia: () => ({ matches: fine }),
      performance: { getEntriesByType: () => [] },
      sessionStorage: { setItem() {}, removeItem() {} }
    });
    return { factor, click(url) {
      navigate({ destination: { url }, userInitiated: true, navigationType: 'push' });
      return document.cookie.split(';')[0];
    }};
  }
  const main = 'deftools.xyz', aero = 'aero.deftools.xyz';
  const home = 'https://' + main + '/', radar = 'https://' + aero + '/';
  const cookie = visit(main, 1440, 1.125).click(radar);
  const next = visit(aero, 1200, 1.35, home, cookie);
  assert.equal(next.factor * 1.35, 1.125);
  assert.equal(visit(main, 1440, 1.125, radar, next.click(home)).factor, 1);
  assert.equal(visit(aero, 1300, 1.35, home, cookie).factor, 1);
  assert.equal(visit(aero, 1200, 1.35, '', cookie).factor, 1);
  assert.equal(visit(aero, 1200, 1.35, home, cookie, false).factor, 1);
  assert.equal(visit(aero, 1200, 1.35, home, 'dt-view-1=0:1620:0.01').factor, 1);
});
