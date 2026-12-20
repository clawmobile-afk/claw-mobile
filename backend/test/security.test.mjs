import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  normalizeEmail,
  robokassaHash,
  formatPrice,
  validateSnapshot,
  verifyRobokassaSignature
} from '../index.mjs';

test('normalizes valid email addresses', () => {
  assert.equal(normalizeEmail('  Example.User@Example.COM  '), 'example.user@example.com');
});

test('rejects invalid email addresses', () => {
  assert.throws(() => normalizeEmail('not-an-email'), /Проверь адрес/);
  assert.throws(() => normalizeEmail('a'.repeat(250) + '@x.com'), /Проверь адрес/);
});

test('formats only positive bounded Premium prices', () => {
  assert.equal(formatPrice('399'), '399.00');
  assert.equal(formatPrice('3350.5'), '3350.50');
  assert.throws(() => formatPrice('0'));
  assert.throws(() => formatPrice('-10'));
  assert.throws(() => formatPrice('NaN'));
});

test('validates Claw Mobile cloud snapshots and preserves JSON', () => {
  const snapshot = {
    app: 'Claw Mobile',
    schemaVersion: 5,
    data: { pets: [], tasks: [], expenses: [], history: [], feeding: {}, checklistPlans: [], checklistCompletions: {} },
    preferences: { theme: 'light' }
  };
  assert.equal(validateSnapshot(snapshot), JSON.stringify(snapshot));
  assert.throws(() => validateSnapshot({ app: 'Other app', schemaVersion: 5 }), /не распознан/);
  assert.throws(() => validateSnapshot({ app: 'Claw Mobile', schemaVersion: 6 }), /не распознан/);
});

test('uses the configured Robokassa hash algorithm', () => {
  process.env.ROBOKASSA_HASH_ALGORITHM = 'md5';
  assert.equal(robokassaHash('demo:399.00:123456:secret'), createHash('md5').update('demo:399.00:123456:secret').digest('hex').toUpperCase());
});

test('verifies Robokassa result signatures and rejects tampering', () => {
  process.env.ROBOKASSA_HASH_ALGORITHM = 'md5';
  const signature = createHash('md5').update('399.00:123456:password2').digest('hex');
  assert.equal(verifyRobokassaSignature('399.00', '123456', signature, 'password2'), true);
  assert.equal(verifyRobokassaSignature('400.00', '123456', signature, 'password2'), false);
  assert.equal(verifyRobokassaSignature('399.00', '123456', signature, ''), false);
  assert.equal(verifyRobokassaSignature('399.00', 'not-an-invoice', signature, 'password2'), false);
});
