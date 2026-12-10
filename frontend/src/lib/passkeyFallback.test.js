import assert from 'node:assert/strict';
import test from 'node:test';
import { runWithRpIdFallback } from './passkeyFallback.js';

const cancelled = () => Object.assign(new Error('cancelled'), { name: 'NotAllowedError' });
const isCancel = (error) => error.name === 'NotAllowedError';

test('returns the first successful attempt without trying later RP IDs', async () => {
  const tried = [];
  const result = await runWithRpIdFallback([undefined, 'legacy.example'], async (rpID) => {
    tried.push(rpID);
    return 'ok';
  }, isCancel);

  assert.equal(result, 'ok');
  assert.deepEqual(tried, [undefined]);
});

test('falls back to the next RP ID when the prompt is cancelled', async () => {
  const tried = [];
  const result = await runWithRpIdFallback([undefined, 'legacy.example'], async (rpID) => {
    tried.push(rpID);
    if (!rpID) throw cancelled();
    return `login:${rpID}`;
  }, isCancel);

  assert.equal(result, 'login:legacy.example');
  assert.deepEqual(tried, [undefined, 'legacy.example']);
});

test('does not fall back on other errors', async () => {
  const tried = [];
  await assert.rejects(
    runWithRpIdFallback([undefined, 'legacy.example'], async (rpID) => {
      tried.push(rpID);
      throw new Error('server error');
    }, isCancel),
    /server error/,
  );
  assert.deepEqual(tried, [undefined]);
});

test('rejects with the first error when every RP ID is cancelled', async () => {
  const first = cancelled();
  let calls = 0;
  await assert.rejects(
    runWithRpIdFallback([undefined, 'legacy.example'], async () => {
      calls += 1;
      throw calls === 1 ? first : cancelled();
    }, isCancel),
    (error) => error === first,
  );
});
