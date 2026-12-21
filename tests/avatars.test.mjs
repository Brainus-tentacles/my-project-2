import test from 'node:test';
import assert from 'node:assert/strict';

import {
  AVATAR_ROLES,
  ANIMAL_AVATARS,
  PLANT_AVATARS,
  ALL_AVATARS,
  getAvatarsForRole,
  getAvatarById,
  isValidAvatarForRole,
  inferRoleFromText
} from '../src/dashboard/avatars.js';
import { createStore } from '../src/dashboard/store.js';

function createMockStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k)
  };
}

test('avatars: Field animals and CAD plants each have at least 30 minimal monochrome line art options', () => {
  assert.ok(ANIMAL_AVATARS.length >= 30, `expected >=30 animals, got ${ANIMAL_AVATARS.length}`);
  assert.ok(PLANT_AVATARS.length >= 30, `expected >=30 plants, got ${PLANT_AVATARS.length}`);
  const ids = new Set(ALL_AVATARS.map((a) => a.id));
  assert.equal(ids.size, ANIMAL_AVATARS.length + PLANT_AVATARS.length);

  assert.deepEqual(getAvatarsForRole(AVATAR_ROLES.FIELD), ANIMAL_AVATARS);
  assert.deepEqual(getAvatarsForRole(AVATAR_ROLES.CAD), PLANT_AVATARS);

  for (const avatar of ALL_AVATARS) {
    assert.match(avatar.svg, /viewBox="0 0 48 48"/);
    assert.match(avatar.svg, /fill="none"/);
    assert.match(avatar.svg, /stroke="currentColor"/);
    assert.equal(getAvatarById(avatar.id)?.label, avatar.label);
  }
});

test('avatars: enforces animals for Field and plants for CAD', () => {
  assert.equal(isValidAvatarForRole('field', 'animal-fox'), true);
  assert.equal(isValidAvatarForRole('field', 'plant-fern'), false);
  assert.equal(isValidAvatarForRole('cad', 'plant-fern'), true);
  assert.equal(isValidAvatarForRole('cad', 'animal-fox'), false);
  assert.equal(isValidAvatarForRole('', 'animal-fox'), false);
  assert.equal(isValidAvatarForRole('field', 'unknown-id'), false);
});

test('avatars: infers team role from common crew roster strings', () => {
  assert.equal(inferRoleFromText('Jordan (Crew Chief)'), 'field');
  assert.equal(inferRoleFromText('Sam — Field Tech'), 'field');
  assert.equal(inferRoleFromText('Alex (Office CAD)'), 'cad');
  assert.equal(inferRoleFromText('Taylor PLS'), 'cad');
  assert.equal(inferRoleFromText('Morgan'), null);
});

test('store: persists sender role/avatar and syncs them on messages', () => {
  const storage = createMockStorage();
  const store = createStore(storage);
  const ch = store.addChannel('coord');

  store.setSenderProfile({ identity: 'Jordan', role: 'field', avatar: 'animal-owl' });
  assert.equal(store.getState().senderIdentity, 'Jordan');
  assert.equal(store.getState().senderRole, 'field');
  assert.equal(store.getState().senderAvatar, 'animal-owl');

  // Switching role without providing a new avatar clears the previous role's avatar
  store.setSenderProfile({ role: 'cad' });
  assert.equal(store.getState().senderRole, 'cad');
  assert.equal(store.getState().senderAvatar, '');

  store.setSenderProfile({ identity: 'Alex', role: 'cad', avatar: 'plant-monstera' });
  const msg = store.sendMessage({ channelId: ch.id, text: 'Sheet 2 updated' });
  assert.equal(msg.senderRole, 'cad');
  assert.equal(msg.senderAvatar, 'plant-monstera');

  // Synced into another store preserves role & avatar
  const peerStore = createStore(createMockStorage());
  peerStore.mergeSyncedMessenger({ channels: store.getState().channels, messages: [msg] });
  const synced = peerStore.getState().messages.find((m) => m.id === msg.id);
  assert.equal(synced.senderRole, 'cad');
  assert.equal(synced.senderAvatar, 'plant-monstera');

  // Reloading from storage preserves profile
  const reloaded = createStore(storage);
  assert.equal(reloaded.getState().senderRole, 'cad');
  assert.equal(reloaded.getState().senderAvatar, 'plant-monstera');
});
