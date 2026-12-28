import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = {};
const { state, loadState, setObjectiveDone } = await import('../src/web/js/state.js');
const { applyQuestEvent } = await import('../src/web/js/tasksview.js');
const { data, loadData } = await import('../src/web/js/data.js');
const { prepare } = await import('../src/web/js/season.js');
const modes = ['pve', 'regular', 'pvp-season'];

test('each profile keeps only its own progress, flags, counts and level', () => {
  const saves = new Map();
  for (const [i, m] of modes.entries()) {
    loadState(null, m);
    assert.deepEqual(state.pins, {});
    assert.deepEqual(state.totals, {});
    assert.equal(state.level[m], 1);
    state.level[m] = 20 + i;
    state.pins[m] = true;
    state.progress[m].shared = ['active', 'failed', 'complete'][i];
    setObjectiveDone('sample', false, i + 1);
    saves.set(m, structuredClone(state));
  }
  for (const m of modes.toReversed()) {
    loadState(structuredClone(saves.get(m)), m);
    assert.deepEqual(state, saves.get(m));
    for (const key of ['level', 'progress', 'objectives']) assert.deepEqual(Object.keys(state[key]), [m]);
  }
  assert.throws(() => loadState(null, 'other'));
});

test('task log rejects another profile, stale catalog, unknown IDs and replay', () => {
  loadState(null, 'regular');
  data.mode = 'pve';
  data.tasksById = { shared: { id: 'shared' } };
  const apply = (mode, status, taskId = 'shared') =>
    applyQuestEvent({ mode, status, taskId }, { quiet: true });
  assert.equal(apply('regular', 'started'), false);
  data.mode = 'regular';
  assert.equal(apply('pvp-season', 'started'), false);
  assert.equal(apply('regular', 'started', 'missing'), false);
  assert.equal(apply('regular', 'started'), true);
  assert.equal(apply('regular', 'complete'), true);
  assert.equal(apply('regular', 'started'), false);
  assert.deepEqual(state.progress.regular, { shared: 'complete' });
});

test('all catalogs follow the mode, with UN markers and extra tasks only for PVPS', async (t) => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (path) => {
    calls.push(path);
    const fixtures = {
      maps: {
        maps: {
          abc: {
            id: 'abc',
            nameId: 'bigmap',
            normalizedName: 'customs',
            extracts: [{ name: 'ex_customs_pmc_auto_UN', position: { x: 0, y: 0, z: 0 } }],
          },
        },
      },
      tasks: { tasks: { one: { id: 'one', normalizedName: 'peace-begins-with-me', objectives: [] } } },
      items: { items: {} },
      traders: {},
    };
    if (path === '/data/meta/maps')
      return Response.json([{ maps: [{ projection: 'interactive', key: 'customs' }] }]);
    return Response.json({ data: fixtures[path.split('/').pop()] ?? {} });
  });
  for (const m of [...modes, 'pve']) {
    calls.length = 0;
    await loadData(m);
    assert.equal(data.mode, m);
    for (const set of ['maps', 'tasks', 'items', 'traders']) assert.ok(calls.includes(`/data/${m}/${set}`));
    assert.equal(prepare(data.maps[0]).length, m === 'pvp-season' ? 1 : 0);
    assert.equal(data.tasks.filter((t) => t.season).length, m === 'pvp-season' ? 6 : 0);
    assert.equal(data.tasks.filter((t) => t.normalizedName === 'peace-begins-with-me').length, 1);
  }
});
