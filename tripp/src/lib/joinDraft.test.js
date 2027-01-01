import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { clearJoinDraft, loadJoinDraft, saveJoinDraft } from './joinDraft.js';

const original = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
const empty = { name: '', phone: '', interest: null, dateVotes: {} };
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

test('restores a draft for its own invitation only, until it is cleared', () => {
  const draft = { name: 'Anna Berg', phone: '070', interest: 'yes', dateVotes: { 1: 'maybe' } };
  saveJoinDraft('a', draft);
  assert.deepEqual(loadJoinDraft('a'), draft);
  assert.deepEqual(loadJoinDraft('b'), empty);
  clearJoinDraft('a');
  assert.deepEqual(loadJoinDraft('a'), empty);
});

test('ignores malformed drafts', () => {
  for (const value of ['{', 'null', '"text"', '{"name":1,"interest":"x","dateVotes":{"a":"yes","1":"x"}}']) {
    store.set('tripp_join_draft:a', value);
    assert.deepEqual(loadJoinDraft('a'), empty, value);
  }
});

test('works when storage is unavailable', () => {
  const blocked = () => { throw new Error('blocked'); };
  stubStorage({ getItem: blocked, setItem: blocked, removeItem: blocked });
  saveJoinDraft('a', empty);
  clearJoinDraft('a');
  assert.deepEqual(loadJoinDraft('a'), empty);
});
