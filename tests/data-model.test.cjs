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
const manifest = JSON.parse(fs.readFileSync(new URL('../manifest.webmanifest', `file://${__filename}`), 'utf8'));
const serviceWorker = fs.readFileSync(new URL('../service-worker.js', `file://${__filename}`), 'utf8');

test('PWA manifest and offline shell are configured for the GitHub Pages subpath', () => {
  assert.equal(manifest.name, 'Claw Mobile — забота о питомцах');
  assert.equal(manifest.start_url, './');
  assert.equal(manifest.scope, './');
  assert.equal(manifest.display, 'standalone');
  assert.ok(manifest.icons.some(icon => icon.src === './assets/claw-mobile-icon.svg'));
  assert.match(html, /rel="manifest" href="\.\/manifest\.webmanifest"/);
  assert.match(html, /navigator\.serviceWorker\.register\('\.\/service-worker\.js'/);
  assert.match(serviceWorker, /request\.mode === 'navigate'/);
  assert.match(serviceWorker, /caches\.match\(request\)/);
  assert.match(serviceWorker, /self\.clients\.claim\(\)/);
});

function loadModule(overrides = {}) {
  const context = {
    paletteNames: { rose: 'Rose', lavender: 'Lavender' },
    pets: [], tasks: [], expenses: [], history: [], feeding: {}, checklistPlans: [], checklistCompletions: {}, taskCompletionHistory: [], monthlyPetReports: {},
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
  schemaVersion: 5,
  data: {
    pets: [{ id: 'p1', name: 'Мята', age: '2 года', weight: '4 кг', photo: 'data:image/jpeg;base64,AA==', favorite: true }],
    tasks: [{ id: 't1', petId: 'p1', title: 'Уход', repeatRule: { type: 'weekly', weekdays: [1, 3] } }],
    expenses: [{ id: 'e1', petId: 'p1', amount: 125.5, category: 'Корм', date: '2026-12-01' }],
    history: [{ id: 'h1', petId: 'p1', title: 'Осмотр' }],
    feeding: { p1: ['08:00', '19:00'] },
    checklistPlans: [{ id: 'plan1', petId: 'p1', title: 'Ежедневный уход' }],
    checklistCompletions: { plan1: { date: '2026-12-01', done: true } },
    taskCompletionHistory: [{ id: 'done1', taskId: 't1', date: '2026-12-01' }],
    monthlyPetReports: { '2026-12': { month: '2026-12', pets: [] } },
    photoStory: [{ id: 'photo1', petId: 'p1', dataUrl: 'data:image/jpeg;base64,AA==' }]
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

test('accepts current schema v5 and preserves all data groups', () => {
  const { api } = loadModule();
  const result = api.normalizeSnapshot(valid);
  assert.equal(result.schemaVersion, 5);
  assert.deepEqual(JSON.parse(JSON.stringify(result.data)), JSON.parse(JSON.stringify(valid.data)));
  assert.equal(result.preferences.monthlyExpenseBudget, 5000);
  assert.equal(Object.prototype.hasOwnProperty.call(result.preferences, 'guideFavorites'), false);
});

test('accepts legacy top-level backup without schemaVersion', () => {
  const { api } = loadModule();
  const legacy = {
    pets: [{ id: 'old-pet', name: 'Луна' }],
    tasks: [], expenses: [], history: [], feeding: {},
    theme: 'dark', profileName: 'Старый профиль'
  };
  const result = api.normalizeSnapshot(legacy);
  assert.equal(result.schemaVersion, 5);
  assert.equal(result.data.pets[0].id, 'old-pet');
  assert.equal(result.preferences.theme, 'dark');
});

test('fills absent optional history and feeding with empty defaults', () => {
  const { api } = loadModule();
  const result = api.normalizeSnapshot({ pets: [], tasks: [], expenses: [] });
  assert.deepEqual(JSON.parse(JSON.stringify(result.data.history)), []);
  assert.deepEqual(JSON.parse(JSON.stringify(result.data.checklistPlans)), []);
  assert.deepEqual(JSON.parse(JSON.stringify(result.data.checklistCompletions)), {});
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
    checklistPlans: [{ id: 'plan2', petId: 'p2' }],
    checklistCompletions: { plan2: { date: '2026-12-02', done: true } },
    taskCompletionHistory: [{ id: 'done2' }],
    monthlyPetReports: { '2026-12': { month: '2026-12' } },
    monthlyExpenseBudget: 3000,
    ClawMobileStorage: {
      getStatus: () => ({ mode: 'guest' }),
      getText: (key, fallback = '') => key === 'clawProfileName' ? 'Профиль' : fallback
    },
    read: (_key, fallback) => fallback
  });
  const snapshot = api.createSnapshot();
  assert.equal(snapshot.schemaVersion, 5);
  assert.equal(snapshot.storage.mode, 'guest');
  assert.equal(snapshot.data.pets[0].id, 'p2');
  assert.equal(snapshot.data.tasks[0].id, 't2');
  assert.equal(snapshot.data.expenses[0].id, 'e2');
  assert.equal(snapshot.data.history[0].id, 'h2');
  assert.deepEqual(JSON.parse(JSON.stringify(snapshot.data.feeding)), { p2: ['07:30'] });
  assert.equal(snapshot.data.checklistPlans[0].id, 'plan2');
  assert.equal(snapshot.data.checklistCompletions.plan2.done, true);
  assert.equal(snapshot.preferences.monthlyExpenseBudget, 3000);
  assert.equal(snapshot.preferences.profileName, 'Профиль');
});


function loadImportHandler(overrides = {}) {
  const marker = 'function importData(event){';
  const handlerStart = html.indexOf(marker);
  const handlerEnd = html.indexOf('\n /* =====================================================', handlerStart);
  assert.notEqual(handlerStart, -1, 'importData handler must exist in index.html');
  assert.notEqual(handlerEnd, -1, 'importData handler boundary must exist in index.html');
  const handlerSource = html.slice(handlerStart, handlerEnd);
  const calls = [];
  const readers = [];
  const state = {
    pets: [{ id: 'existing' }],
    tasks: [], expenses: [], history: [], feeding: {}, checklistPlans: [], checklistCompletions: {},
    taskCompletionHistory: [], monthlyPetReports: {}, monthlyExpenseBudget: 0
  };
  const context = {
    ...state,
    ClawMobileData: { normalizeSnapshot: value => {
      if (overrides.normalizeThrows) throw new Error('Некорректный файл');
      return value;
    }},
    FileReader: class {
      constructor() { readers.push(this); }
      readAsText() { this.result = JSON.stringify(overrides.payload || valid); this.pending = this.onload(); }
    },
    photoStoryDB: { replaceAll: async records => calls.push(['replaceAll', records]) },
    confirm: message => { calls.push(['confirm', message]); return true; },
    ClawMobileStorage: {
      setText: (key, value) => calls.push(['setText', key, value]),
      remove: key => calls.push(['remove', key])
    },
    save: (key, value) => calls.push(['save', key, value]),
    persist: () => calls.push(['persist']),
    applyHeroPhoto: () => calls.push(['applyHeroPhoto']),
    render: () => calls.push(['render']),
    renderProfile: () => calls.push(['renderProfile']),
    renderThemeSettings: () => calls.push(['renderThemeSettings']),
    renderPaletteSettings: () => calls.push(['renderPaletteSettings']),
    alert: message => calls.push(['alert', message]),
    paletteNames: { rose: 'Rose', lavender: 'Lavender' },
    document: { body: { dataset: { palette: 'rose' }, classList: { toggle: (...args) => calls.push(['toggle', ...args]) } } },
    ...overrides.globals
  };
  vm.runInNewContext(handlerSource, context);
  return { context, calls, readers };
}

test('imports a valid backup and restores every primary data collection, including photo albums', async () => {
  const { context, calls, readers } = loadImportHandler();
  const input = { target: { files: [{ name: 'backup.json' }], value: 'backup.json' } };
  context.importData(input);
  await readers[0].pending;
  assert.equal(context.pets[0].id, 'p1');
  assert.equal(context.tasks[0].id, 't1');
  assert.equal(context.expenses[0].id, 'e1');
  assert.equal(context.history[0].id, 'h1');
  assert.deepEqual(JSON.parse(JSON.stringify(context.feeding)), { p1: ['08:00', '19:00'] });
  assert.deepEqual(JSON.parse(JSON.stringify(context.checklistPlans)), valid.data.checklistPlans);
  assert.deepEqual(JSON.parse(JSON.stringify(context.checklistCompletions)), valid.data.checklistCompletions);
  assert.deepEqual(JSON.parse(JSON.stringify(context.taskCompletionHistory)), valid.data.taskCompletionHistory);
  assert.deepEqual(JSON.parse(JSON.stringify(context.monthlyPetReports)), valid.data.monthlyPetReports);
  assert.ok(calls.some(call => call[0] === 'replaceAll' && call[1][0].id === 'photo1'));
  assert.equal(input.target.value, '');
  assert.ok(calls.some(call => call[0] === 'persist'));
  assert.ok(calls.some(call => call[0] === 'alert' && call[1].includes('восстановлена')));
});

test('does not replace existing data when backup validation fails', async () => {
  const { context, calls, readers } = loadImportHandler({ normalizeThrows: true });
  context.importData({ target: { files: [{ name: 'broken.json' }], value: 'broken.json' } });
  await readers[0].pending;
  assert.equal(context.pets[0].id, 'existing');
  assert.ok(!calls.some(call => call[0] === 'persist'));
  assert.ok(calls.some(call => call[0] === 'alert' && call[1].includes('Не удалось восстановить')));
});


test('preserves photos, repeat rules and expenses not linked to a pet', () => {
  const { api } = loadModule();
  const backup = {
    schemaVersion: 3,
    data: {
      pets: [{ id: 'photo-pet', name: 'Ириска', photo: 'data:image/png;base64,IMAGE_DATA' }],
      tasks: [{ id: 'repeat-task', petId: '', repeatRule: { type: 'monthly', day: 15 } }],
      expenses: [
        { id: 'general-expense', petId: '', amount: 80 },
        { id: 'pet-expense', petId: 'photo-pet', amount: 240 }
      ],
      history: [],
      feeding: {}
    },
    preferences: {}
  };
  const original = JSON.parse(JSON.stringify(backup));
  const result = api.normalizeSnapshot(backup);
  assert.equal(result.data.pets[0].photo, 'data:image/png;base64,IMAGE_DATA');
  assert.equal(result.data.tasks[0].petId, '');
  assert.deepEqual(JSON.parse(JSON.stringify(result.data.tasks[0].repeatRule)), { type: 'monthly', day: 15 });
  assert.deepEqual(JSON.parse(JSON.stringify(result.data.checklistPlans)), []);
  assert.deepEqual(JSON.parse(JSON.stringify(result.data.checklistCompletions)), {});
  assert.equal(result.data.expenses[0].petId, '');
  assert.equal(result.data.expenses[1].petId, 'photo-pet');
  assert.deepEqual(backup, original, 'normalization must not mutate the source backup');
});

test('accepts an empty guest profile and produces an empty snapshot', () => {
  const { api } = loadModule();
  const snapshot = api.createSnapshot();
  assert.deepEqual(JSON.parse(JSON.stringify(snapshot.data)), {
    pets: [], tasks: [], expenses: [], history: [], feeding: {}, checklistPlans: [], checklistCompletions: {},
    taskCompletionHistory: [], monthlyPetReports: {}
  });
  assert.equal(snapshot.storage.mode, 'guest');
});

test('restores application preferences together with guest data', async () => {
  const payload = {
    ...valid,
    preferences: {
      monthlyExpenseBudget: 4200,
      theme: 'dark',
      palette: 'lavender',
      profileName: 'Мой профиль',
      welcomeSeen: true,
      guideFavorites: [2, 7],
      heroPhoto: 'data:image/jpeg;base64,HERO'
    }
  };
  const { context, calls, readers } = loadImportHandler({ payload });
  context.importData({ target: { files: [{ name: 'full-backup.json' }], value: 'full-backup.json' } });
  await readers[0].pending;

  assert.equal(context.monthlyExpenseBudget, 4200);
  assert.equal(context.document.body.dataset.palette, 'lavender');
  assert.ok(!calls.some(call => call[1] === 'clawGuideFavorites' || call[1] === 'clawGuideMemoFavorites' || call[1] === 'clawGuideChecklistProgress'));
  assert.ok(calls.some(call => call[0] === 'setText' && call[1] === 'clawMonthlyExpenseBudget' && call[2] === '4200'));
  assert.ok(calls.some(call => call[0] === 'setText' && call[1] === 'clawProfileName' && call[2] === 'Мой профиль'));
  assert.ok(calls.some(call => call[0] === 'setText' && call[1] === 'clawWelcomeSeen' && call[2] === '1'));
  assert.ok(calls.some(call => call[0] === 'setText' && call[1] === 'clawTheme' && call[2] === 'dark'));
  assert.ok(calls.some(call => call[0] === 'setText' && call[1] === 'clawPalette' && call[2] === 'lavender'));
  assert.ok(calls.some(call => call[0] === 'setText' && call[1] === 'clawHeroPhoto' && call[2] === 'data:image/jpeg;base64,HERO'));
  assert.ok(calls.some(call => call[0] === 'renderThemeSettings'));
  assert.ok(calls.some(call => call[0] === 'renderPaletteSettings'));
});
