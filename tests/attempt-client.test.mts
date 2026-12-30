import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { supportsAttemptClient } from '../lib/api/attempt-client.ts';

test('the shipping launcher must be admitted by the competitive session endpoint', async () => {
  const pkg = JSON.parse(await readFile(new URL('../local/hsl-local-app/package.json', import.meta.url), 'utf8'));
  assert.ok(supportsAttemptClient(pkg.version), 'Review session compatibility before releasing ' + pkg.version);
  assert.ok(supportsAttemptClient('0.3.2'));
  assert.ok(supportsAttemptClient('0.3.3'));
  assert.ok(supportsAttemptClient('0.4.0'));
});

test('session compatibility is explicit and does not coerce or infer versions', () => {
  for (const value of [undefined, null, 3, ['0.3.3'], {}, '', '0.3.1', '0.3.3 ', 'v0.3.3', '0.3.3-rc', '0.3.3+build', '0.4.1', '99.9.9']) {
    assert.equal(supportsAttemptClient(value), false);
  }
});
