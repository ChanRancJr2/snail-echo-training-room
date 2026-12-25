import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile, stat } from 'node:fs/promises';

test('beginner practice has one short sentence, one scored point, and bundled audio', async () => {
  const materials = JSON.parse(await readFile(new URL('../apps/web/src/practice-materials.json', import.meta.url), 'utf8'));
  assert.equal(materials[0].id, 'family', 'regular practice keeps its original default material');
  const guide = materials.find((item: { id: string }) => item.id === 'beginner');
  assert.ok(guide, 'a dedicated beginner material must exist');
  assert.deepEqual(guide.source, ['今天晚饭后，我们一起散步十分钟。']);
  assert.equal(guide.checks.length, 1);
  assert.equal(guide.checks[0].sourceIndex, 0);
  assert.ok((await stat(new URL('../apps/web/public/practice-audio/beginner.mp3', import.meta.url))).size > 1000);
});
