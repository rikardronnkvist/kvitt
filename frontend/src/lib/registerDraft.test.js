import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { clearRegisterDraft, loadRegisterDraft, saveRegisterDraft } from './registerDraft.js';

const original = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
const empty = { full_name: '' };
let store;

function stubStorage(value) {
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value });
}

beforeEach(() => {
  store = new Map();
  stubStorage({
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, value),
    removeItem: (key) => store.delete(key),
  });
});

afterEach(() => {
  if (original) Object.defineProperty(globalThis, 'sessionStorage', original);
  else delete globalThis.sessionStorage;
});

test('restores a draft for its own registration link only, until it is cleared', () => {
  saveRegisterDraft('a', { full_name: 'Anna Berg', phone: '070' });
  assert.doesNotMatch([...store.values()].join(), /070/u);
  assert.deepEqual(loadRegisterDraft('a'), { full_name: 'Anna Berg' });
  assert.deepEqual(loadRegisterDraft('b'), empty);
  clearRegisterDraft('a');
  assert.deepEqual(loadRegisterDraft('a'), empty);
});

test('ignores malformed drafts and unavailable storage', () => {
  for (const value of ['{', 'null', '"text"', '{"full_name":1}']) {
    store.set('kvitt_register_draft:a', value);
    assert.deepEqual(loadRegisterDraft('a'), empty, value);
  }
  const blocked = () => { throw new Error('blocked'); };
  stubStorage({ getItem: blocked, setItem: blocked, removeItem: blocked });
  saveRegisterDraft('a', empty);
  clearRegisterDraft('a');
  assert.deepEqual(loadRegisterDraft('a'), empty);
});
