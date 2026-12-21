import test from 'node:test';
import assert from 'node:assert/strict';
import { askDexScreener } from '../check-worker/dex.js';

async function withAnswers(answers, run) {
  const real = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    const a = answers[Math.min(calls++, answers.length - 1)];
    if (a === 'broken') throw new Error('network');
    return new Response(a === 200 ? '{"pairs":[1]}' : 'no', { status: a });
  };
  try { return [await run(), calls]; } finally { globalThis.fetch = real; }
}
const ask = () => askDexScreener('https://x', [0, 0]);

test('a refused DexScreener is asked again', async () => {
  assert.deepEqual(await withAnswers([429, 200], ask), ['{"pairs":[1]}', 2]);
  assert.deepEqual(await withAnswers(['broken', 503, 200], ask), ['{"pairs":[1]}', 3]);
});
test('it gives up after the pauses run out, and at once on a plain 404', async () => {
  assert.deepEqual(await withAnswers([429], ask), [null, 3]);
  assert.deepEqual(await withAnswers([404], ask), [null, 1]);
});
