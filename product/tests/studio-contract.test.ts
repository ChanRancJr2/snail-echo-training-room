import assert from 'node:assert/strict';
import test from 'node:test';
import { createIntent, readStudioRoute } from '../apps/studio/src/contracts.ts';

test('the two start choices use the existing and distinct room modes', () => {
  assert.equal(createIntent('pair', 'now'), 'sync');
  assert.equal(createIntent('pair', 'later'), 'async');
  assert.equal(createIntent('sameDevice', 'later'), 'solo');
  assert.equal(createIntent('material', 'later'), 'practice');
});

test('room refresh and old invitation shape both enter training', () => {
  assert.deepEqual(readStudioRoute(new URL('https://example.test/studio/?room=example')), {
    page: 'training', roomId: 'example', invite: false, practice: false, practiceRoomId: null,
  });
  assert.deepEqual(readStudioRoute(new URL('https://example.test/studio/#invite=example')), {
    page: 'training', roomId: null, invite: true, practice: false, practiceRoomId: null,
  });
});

test('machine practice deep links do not enter the shared-room route', () => {
  const route = readStudioRoute(new URL('https://example.test/studio/?page=training&practice=personal-id'));
  assert.equal(route.roomId, null);
  assert.equal(route.practiceRoomId, 'personal-id');
  assert.equal(readStudioRoute(new URL('https://example.test/?page=training&practice=1')).practiceRoomId, null);
});
