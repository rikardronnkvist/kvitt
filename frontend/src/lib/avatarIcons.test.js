import assert from 'node:assert/strict';
import test from 'node:test';
import { AVATAR_ICON_IDS, pickRandomFreeIcon, toAvatarIconUrl } from './avatarIcons.js';

test('toAvatarIconUrl only builds urls for known icons', () => {
  assert.equal(toAvatarIconUrl('topp'), '/uploads/avatar-icons/topp.svg');
  assert.equal(toAvatarIconUrl('../secret'), '');
  assert.equal(toAvatarIconUrl(null), '');
});

test('pickRandomFreeIcon prefers free icons other than the current one', () => {
  const taken = AVATAR_ICON_IDS.slice(0, 23);
  for (let i = 0; i < 30; i += 1) {
    assert.equal(pickRandomFreeIcon(taken, 'sol'), 'bult');
  }
});

test('pickRandomFreeIcon falls back to any other icon when all are taken', () => {
  const picked = pickRandomFreeIcon(AVATAR_ICON_IDS, 'topp');
  assert.ok(AVATAR_ICON_IDS.includes(picked));
  assert.notEqual(picked, 'topp');
});
