import assert from 'node:assert/strict';
import test from 'node:test';
import { createIntent, readStudioRoute } from '../apps/studio/src/contracts.ts';

test('new pair practice always creates an asynchronous room', () => {
  assert.equal(createIntent('pair'), 'async');
  assert.equal(createIntent('sameDevice'), 'solo');
  assert.equal(createIntent('material'), 'practice');
});

test('room refresh and old invitation shape both enter training', () => {
  assert.deepEqual(readStudioRoute(new URL('https://example.test/studio/?room=example')), {
    page: 'training', roomId: 'example', invite: false, practice: false, practiceRoomId: null, broadcastAttemptId: null,
  });
  assert.deepEqual(readStudioRoute(new URL('https://example.test/studio/#invite=example')), {
    page: 'training', roomId: null, invite: true, practice: false, practiceRoomId: null, broadcastAttemptId: null,
  });
});

test('a public broadcast attempt has its own reloadable route', () => {
  const route = readStudioRoute(new URL('https://example.test/?page=training&broadcast=attempt'));
  assert.equal(route.page, 'training');
  assert.equal(route.broadcastAttemptId, 'attempt');
  assert.equal(route.roomId, null);
});

test('machine practice deep links do not enter the shared-room route', () => {
  const route = readStudioRoute(new URL('https://example.test/studio/?page=training&practice=personal-id'));
  assert.equal(route.roomId, null);
  assert.equal(route.practiceRoomId, 'personal-id');
  assert.equal(readStudioRoute(new URL('https://example.test/?page=training&practice=1')).practiceRoomId, null);
});
