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
