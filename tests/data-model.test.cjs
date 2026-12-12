const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync(new URL('../index.html', `file://${__filename}`), 'utf8');
const start = html.indexOf('const ClawMobileData=(()=>{');
const end = html.indexOf('window.ClawMobileData=ClawMobileData;', start);
assert.notEqual(start, -1, 'ClawMobileData module must exist in index.html');
assert.notEqual(end, -1, 'ClawMobileData module must be exposed in index.html');

const source = html.slice(start, end);
function loadModule(overrides = {}) {
  const context = {
    paletteNames: { rose: 'Rose', lavender: 'Lavender' },
    pets: [], tasks: [], expenses: [], history: [], feeding: {},
    monthlyExpenseBudget: 0,
    document: { body: { dataset: { palette: 'rose' } } },
    ClawMobileStorage: {
      getStatus: () => ({ mode: 'guest' }),
      getText: (_key, fallback = '') => fallback
    },
    read: (_key, fallback) => fallback,
    ...overrides
  };
  vm.runInNewContext(source + '\nglobalThis.result = ClawMobileData;', context);
  return { api: context.result, context };
}

const valid = {
  app: 'Claw Mobile',
  schemaVersion: 3,
  data: {
    pets: [{ id: 'p1', name: 'Мята', age: '2 года', weight: '4 кг', photo: 'data:image/jpeg;base64,AA==', favorite: true }],
    tasks: [{ id: 't1', petId: 'p1', title: 'Уход', repeatRule: { type: 'weekly', weekdays: [1, 3] } }],
    expenses: [{ id: 'e1', petId: 'p1', amount: 125.5, category: 'Корм', date: '2026-12-01' }],
    history: [{ id: 'h1', petId: 'p1', title: 'Осмотр' }],
    feeding: { p1: ['08:00', '19:00'] }
  },
  preferences: {
    monthlyExpenseBudget: 5000,
    theme: 'light',
    palette: 'rose',
    profileName: 'Хозяин',
    welcomeSeen: true,
    guideFavorites: [1, 4]
  }
};

test('accepts current schema v3 and preserves all data groups', () => {
  const { api } = loadModule();
  const result = api.normalizeSnapshot(valid);
  assert.equal(result.schemaVersion, 3);
  assert.deepEqual(JSON.parse(JSON.stringify(result.data)), JSON.parse(JSON.stringify(valid.data)));
  assert.equal(result.preferences.monthlyExpenseBudget, 5000);
  assert.deepEqual(Array.from(result.preferences.guideFavorites), [1, 4]);
});

test('accepts legacy top-level backup without schemaVersion', () => {
  const { api } = loadModule();
  const legacy = {
    pets: [{ id: 'old-pet', name: 'Луна' }],
    tasks: [], expenses: [], history: [], feeding: {},
    theme: 'dark', profileName: 'Старый профиль'
  };
  const result = api.normalizeSnapshot(legacy);
  assert.equal(result.schemaVersion, 3);
  assert.equal(result.data.pets[0].id, 'old-pet');
  assert.equal(result.preferences.theme, 'dark');
});

test('fills absent optional history and feeding with empty defaults', () => {
  const { api } = loadModule();
  const result = api.normalizeSnapshot({ pets: [], tasks: [], expenses: [] });
  assert.deepEqual(JSON.parse(JSON.stringify(result.data.history)), []);
  assert.deepEqual(JSON.parse(JSON.stringify(result.data.feeding)), {});
});

test('rejects invalid roots, missing core arrays and malformed collections', () => {
  const { api } = loadModule();
  for (const value of [null, [], 'backup', { pets: [], tasks: [] },
    { pets: [], tasks: [], expenses: [], history: {} },
    { pets: [], tasks: [], expenses: [], feeding: [] }]) {
    assert.throws(() => api.normalizeSnapshot(value));
  }
});

test('rejects unsupported future schema versions', () => {
  const { api } = loadModule();
  assert.throws(() => api.normalizeSnapshot({ ...valid, schemaVersion: 99 }), /более новой версией/);
});

test('rejects invalid preferences and unknown palette values', () => {
  const { api } = loadModule();
  for (const preferences of [
    { monthlyExpenseBudget: -1 },
    { monthlyExpenseBudget: 'not-a-number' },
    { theme: 'system' },
    { palette: 'not-a-real-palette' },
    { guideFavorites: 'not-an-array' }
  ]) {
    assert.throws(() => api.normalizeSnapshot({
      schemaVersion: 3,
      data: { pets: [], tasks: [], expenses: [] },
      preferences
    }));
  }
});

test('creates a guest snapshot with separated data and preferences', () => {
  const { api } = loadModule({
    pets: [{ id: 'p2', name: 'Тучка' }],
    tasks: [{ id: 't2' }],
    expenses: [{ id: 'e2' }],
    history: [{ id: 'h2' }],
    feeding: { p2: ['07:30'] },
    monthlyExpenseBudget: 3000,
    ClawMobileStorage: {
      getStatus: () => ({ mode: 'guest' }),
      getText: (key, fallback = '') => key === 'clawProfileName' ? 'Профиль' : fallback
    },
    read: (_key, fallback) => fallback
  });
  const snapshot = api.createSnapshot();
  assert.equal(snapshot.schemaVersion, 3);
  assert.equal(snapshot.storage.mode, 'guest');
  assert.equal(snapshot.data.pets[0].id, 'p2');
  assert.equal(snapshot.data.tasks[0].id, 't2');
  assert.equal(snapshot.data.expenses[0].id, 'e2');
  assert.equal(snapshot.data.history[0].id, 'h2');
  assert.deepEqual(JSON.parse(JSON.stringify(snapshot.data.feeding)), { p2: ['07:30'] });
  assert.equal(snapshot.preferences.monthlyExpenseBudget, 3000);
  assert.equal(snapshot.preferences.profileName, 'Профиль');
});
