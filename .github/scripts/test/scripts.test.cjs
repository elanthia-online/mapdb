// Tests for the workflow scripts in .github/scripts. Run: node --test .github/scripts/test/
// No dependencies: node's built-in test runner and assert, and a fake API.

const { test } = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const os = require('os')
const path = require('path')

const scope = require('../pr-scope.cjs')
const labels = require('../pr-labels.cjs')
const issue = require('../issue-game.cjs')
const comment = require('../validation-comment.cjs')
const { checkScope } = scope
const { labelsFor } = labels
const { parseGame, normalizeTitle } = issue

const ok = (title, paths, body) => checkScope({ title, paths, body })
const H = g => `<!-- mapdb-submit v1 game=${g} base=v1.1.0 client=3.0.0 -->\n| id |`
const f = (filename, status = 'modified', previous_filename) => ({ filename, status, previous_filename })
const form = g => `### Game\n\n${g}\n\n### Instance (if it only happens on one)\n\nAny\n\n### Room ids\n\n25218`
const tmpFile = (name, text) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mapdb-')); fs.writeFileSync(path.join(d, name), text); return path.join(d, name) }

// A fake Octokit: records writes, answers reads from the options given.
function fakeGithub ({ files = [], pr = {}, issueNow = null, existingLabels = [], createError = null, trees = {}, mergeBase = 'mb' } = {}) {
  const calls = []
  const rest = {
    pulls: { listFiles: 'listFiles', get: async () => ({ data: pr }) },
    repos: {
      compareCommitsWithBasehead: async () => ({ data: { merge_base_commit: { sha: mergeBase } } }),
      getContent: async ({ ref, path: p }) => ({ data: Object.entries(trees[`${ref}:${p}`] ?? {}).map(([name, sha]) => ({ name, sha, type: 'dir' })) })
    },
    issues: {
      get: async () => ({ data: issueNow }),
      getLabel: async ({ name }) => { if (!existingLabels.includes(name)) { const e = new Error('nf'); e.status = 404; throw e } },
      createLabel: async (a) => { calls.push(['createLabel', a.name, a.color]); if (createError) throw createError },
      addLabels: async (a) => calls.push(['addLabels', a.labels]),
      removeLabel: async (a) => calls.push(['removeLabel', a.name]),
      update: async (a) => calls.push(['update', a.title])
    }
  }
  return { calls, github: { rest, paginate: async (fn) => { assert.equal(fn, 'listFiles'); return files } } }
}
const fakeCore = () => { const c = { errors: [], warnings: [], failed: null }; c.error = m => c.errors.push(m); c.warning = m => c.warnings.push(m); c.setFailed = m => { c.failed = m }; c.info = () => {}; return c }
const ctx = payload => ({ repo: { owner: 'o', repo: 'r' }, payload })

test('scope: title matches the games changed', () => {
  assert.deepStrictEqual(ok('fix(gs): x', ['gs/rooms/1/room.json']), [])
  assert.deepStrictEqual(ok('feat(dr)!: x', ['dr/images/a.png']), [])
  assert.deepStrictEqual(ok('fix(dr, gs): x', ['gs/a', 'dr/b']), [])
  assert.deepStrictEqual(ok('ci: x', ['.github/workflows/a.yml']), [])
  assert.deepStrictEqual(ok('chore(main): release 1.2.0', ['CHANGELOG.md', 'package.json']), [])
  assert.deepStrictEqual(ok('fix: x', ['gsx/a', 'docs/gs/a']), [])
  assert.deepStrictEqual(ok('update rooms', ['gs/a']), [], 'a malformed title is semantic-pr\'s to report')
})

test('scope: wrong or missing game scope fails with a suggestion', () => {
  assert.match(ok('fix: x', ['gs/rooms/1/room.json'])[0], /Try: fix\(gs\): x/)
  assert.match(ok('fix(rooms): update 2 rooms', ['gs/rooms/1/room.json'])[0], /Try: fix\(gs\): update 2 rooms/)
  assert.equal(ok('fix(dr): x', ['gs/a']).length, 1)
  assert.match(ok('fix(gs): x', ['gs/a', 'dr/b'])[0], /\(gs,dr\)/)
  assert.equal(ok('fix(gs,ci): x', ['gs/a']).length, 1)
  assert.equal(ok('fix(gs): x', ['gs/images/a.png', 'dr/images/a.png']).length, 1)
  assert.match(ok('docs(gs): x', ['README.md'])[0], /no game scope.*Try: docs: x/)
})

test('scope: in-game submit header', () => {
  assert.deepStrictEqual(ok('fix(gs): update 2 rooms', ['gs/rooms/1/room.json'], H('gs')), [])
  assert.deepStrictEqual(ok('fix(dr): x', ['dr/rooms/1/room.json'], H('DR')), [])
  assert.equal(ok('fix(dr): x', ['dr/rooms/1/room.json'], H('gs')).length, 1)
  assert.equal(ok('fix(gs,dr): x', ['gs/a', 'dr/b'], H('gs')).length, 1)
  assert.match(ok('fix(gs): x', ['gs/a'], H('gsiv'))[0], /must be gs or dr/)
  assert.match(ok('fix(gs): x', ['gs/a'], '<!-- mapdb-submit v1 base=v1 -->')[0], /must be gs or dr/)
  assert.equal(ok('fix(dr): x', ['dr/a'], '\r\n\n' + H('gs')).length, 1, 'leading blank lines still count')
  assert.deepStrictEqual(ok('ci: x', ['README.md'], 'The format:\n- a header: `<!-- mapdb-submit v1 game=gs base=v1.1.0 client=… -->`'), [], 'quoted mid-body')
  assert.deepStrictEqual(ok('fix(gs): x', ['gs/a'], null), [])
})

test('scope run: uses the full git list past the API\'s 3000 files', async () => {
  // dr/ sorts first and would fill the API's 3000; gs/ only shows up in git's list.
  const gitPaths = [...Array.from({ length: 3000 }, (_, i) => `dr/rooms/${i}/room.json`), 'gs/rooms/1/room.json']
  const file = tmpFile('changed.z', gitPaths.join('\0') + '\0')
  const { github } = fakeGithub({ files: gitPaths.slice(0, 3000).map(p => f(p)) })
  const core = fakeCore()
  process.env.CHANGED_PATHS = file
  try {
    await scope({ github, context: ctx({ pull_request: { number: 1, title: 'chore(gs,dr): reformat', body: '', changed_files: 3001 } }), core })
  } finally { delete process.env.CHANGED_PATHS }
  assert.equal(core.failed, null)
})

test('scope run: API fallback warns when the list is cut short', async () => {
  const { github } = fakeGithub({ files: [f('dr/a')] })
  const core = fakeCore()
  await scope({ github, context: ctx({ pull_request: { number: 1, title: 'fix(dr): x', body: '', changed_files: 5000 } }), core })
  assert.equal(core.failed, null)
  assert.match(core.warnings[0], /listed 1 of 5000/)
})

test('scope run: a wrong title fails the check', async () => {
  const { github } = fakeGithub({ files: [f('gs/rooms/1/room.json'), f('dr/rooms/1/room.json', 'renamed', 'dr/rooms/2/room.json')] })
  const core = fakeCore()
  await scope({ github, context: ctx({ pull_request: { number: 1, title: 'fix(gs): x', body: null, changed_files: 2 } }), core })
  assert.ok(core.failed)
  assert.match(core.errors[0], /gs,dr/)
})

test('labels: from the file list', () => {
  assert.deepStrictEqual(labelsFor([f('gs/rooms/25218/wayto/stringproc-25231.rb', 'added'), f('gs/rooms/25218/room.json')], ''), ['game: gs', 'stringproc'])
  // The label and the StringProc diff comment share one rule (games.cjs).
  const diff = require('../stringproc-diff.cjs')
  for (const file of [f('gs/rooms/1/timeto/stringproc-2.rb'), f('gs/rooms/1/room.json'), f('gs/rooms/1/x.rb', 'renamed', 'gs/rooms/1/wayto/stringproc-2.rb'), f('dr/images/wayto.png')]) {
    assert.strictEqual(labelsFor([file], '').includes('stringproc'), diff.isProc(file), file.filename)
  }
  assert.deepStrictEqual(labelsFor([f('dr/rooms/9/room.json', 'added'), f('dr/rooms/8/room.json', 'removed')], ''), ['deleted-room', 'game: dr', 'new-room'])
  assert.deepStrictEqual(labelsFor([f('gs/images/x.png', 'added')], H('gs')), ['game: gs', 'images', 'in-game'])
  assert.deepStrictEqual(labelsFor([f('gs/rooms/2/room.json', 'renamed', 'gs/rooms/1/room.json')], ''), ['deleted-room', 'game: gs', 'new-room'])
  assert.deepStrictEqual(labelsFor([f('.github/workflows/a.yml')], ''), [])
  assert.deepStrictEqual(labelsFor([f('gs/rooms/3/timeto/stringproc-4.rb', 'added')], ''), ['game: gs', 'stringproc'])
  assert.deepStrictEqual(labelsFor([f('README.md')], 'see `<!-- mapdb-submit v1 game=gs -->`'), [])
})

test('labels run: adds, creates missing, removes stale managed, keeps manual', async () => {
  const { github, calls } = fakeGithub({ files: [f('gs/rooms/1/wayto/stringproc-2.rb')], existingLabels: ['game: gs'] })
  await labels({ github, context: ctx({}), core: fakeCore(), pr: { number: 5, body: '', changed_files: 1, labels: [{ name: 'game: gs' }, { name: 'images' }, { name: 'help wanted' }] } })
  assert.deepStrictEqual(calls, [['createLabel', 'stringproc', 'd93f0b'], ['addLabels', ['stringproc']], ['removeLabel', 'images']])
})

test('labels run: a cut-short list takes games from the trees and removes nothing', async () => {
  const trees = {
    'mb:': { gs: 'g1', dr: 'd1', '.github': 'x' },
    'head:': { gs: 'g2', dr: 'd2', '.github': 'x' },
    'mb:gs': { rooms: 'r1', images: 'i1' },
    'head:gs': { rooms: 'r2', images: 'i1' },
    'mb:dr': { rooms: 'r3', images: 'i3' },
    'head:dr': { rooms: 'r4', images: 'i4' }
  }
  const { github, calls } = fakeGithub({ files: [f('dr/rooms/1/room.json')], trees, existingLabels: ['game: gs', 'game: dr', 'images', 'stringproc'] })
  const core = fakeCore()
  await labels({ github, context: ctx({}), core, pr: { number: 9, body: '', changed_files: 46133, base: { sha: 'b' }, head: { sha: 'head' }, labels: [{ name: 'stringproc' }] } })
  assert.deepStrictEqual(calls, [['addLabels', ['game: dr', 'game: gs', 'images']]])
  assert.match(core.warnings[0], /listed 1 of 46133/)
})

test('ensureLabel: a create race (422 already_exists) is fine; other 422s are not', async () => {
  const race = Object.assign(new Error('exists'), { status: 422, response: { data: { errors: [{ resource: 'Label', code: 'already_exists', field: 'name' }] } } })
  await labels.ensureLabel({ ...fakeGithub({ createError: race }), owner: 'o', repo: 'r', name: 'game: dr' })
  const other = Object.assign(new Error('bad'), { status: 422, response: { data: { errors: [{ code: 'invalid', field: 'color' }] } } })
  await assert.rejects(labels.ensureLabel({ ...fakeGithub({ createError: other }), owner: 'o', repo: 'r', name: 'game: dr' }), /bad/)
})

test('issue: Game field and title prefix', () => {
  assert.deepStrictEqual(parseGame(form('GemStone IV')), ['gs'])
  assert.deepStrictEqual(parseGame(form('Both')), ['gs', 'dr'])
  assert.deepStrictEqual(parseGame(form('DragonRealms').replace(/\n/g, '\r\n')), ['dr'])
  assert.equal(parseGame('just text ### Game GemStone IV'), null)
  assert.equal(parseGame('### Game\n\n_No response_'), null)
  assert.equal(normalizeTitle('room broken', ['gs']), 'gs: room broken')
  assert.equal(normalizeTitle('gs: room broken', ['gs']), 'gs: room broken')
  assert.equal(normalizeTitle('gs: room broken', ['dr']), 'dr: room broken')
  assert.equal(normalizeTitle('[GS] room broken', ['gs']), 'gs: room broken')
  assert.equal(normalizeTitle('dr: x', ['gs', 'dr']), 'gs,dr: x')
  assert.equal(normalizeTitle('gs: dr: x', ['dr']), 'dr: x')
  assert.equal(normalizeTitle('DR - x', ['dr']), 'dr: x')
  assert.equal(normalizeTitle('gsiv map wrong', ['gs']), 'gs: gsiv map wrong')
  assert.equal(normalizeTitle('dragonrealms ferry', ['dr']), 'dr: dragonrealms ferry')
  assert.equal(normalizeTitle('gs: ', ['gs']), 'gs:')
})

test('issue run: retitles, creates the missing label, swaps the old one', async () => {
  const now = { number: 3, title: 'gs: ferry missing', body: form('DragonRealms'), labels: [{ name: 'game: gs' }, { name: 'bug' }] }
  const { github, calls } = fakeGithub({ issueNow: now })
  await issue({ github, context: ctx({ issue: { number: 3 } }), core: fakeCore() })
  assert.deepStrictEqual(calls, [['update', 'dr: ferry missing'], ['createLabel', 'game: dr', '5319e7'], ['addLabels', ['game: dr']], ['removeLabel', 'game: gs']])
})

test('issue run: reads the issue as it is now, not the event snapshot', async () => {
  // The event saw no labels; an earlier run has since added game: gs, and the
  // field now says DragonRealms.
  const now = { number: 3, title: 'gs: x', body: form('DragonRealms'), labels: [{ name: 'game: gs' }] }
  const { github, calls } = fakeGithub({ issueNow: now, existingLabels: ['game: dr'] })
  await issue({ github, context: ctx({ issue: { number: 3, title: 'x', body: form('GemStone IV'), labels: [] } }), core: fakeCore() })
  assert.deepStrictEqual(calls, [['update', 'dr: x'], ['addLabels', ['game: dr']], ['removeLabel', 'game: gs']])
})

test('issue run: blank issues and correct issues are left alone', async () => {
  let g = fakeGithub({ issueNow: { number: 3, title: 'ci broke', body: 'text', labels: [] } })
  await issue({ github: g.github, context: ctx({ issue: { number: 3 } }), core: fakeCore() })
  assert.deepStrictEqual(g.calls, [])
  g = fakeGithub({ issueNow: { number: 3, title: 'gs: x', body: form('GemStone IV'), labels: [{ name: 'game: gs' }] } })
  await issue({ github: g.github, context: ctx({ issue: { number: 3 } }), core: fakeCore() })
  assert.deepStrictEqual(g.calls, [])
})

test('resolvePr: only the PR at the run\'s head commit', async () => {
  const dir = path.dirname(tmpFile('pr-number', '7'))
  const { github } = fakeGithub({ pr: { number: 7, head: { sha: 'new' } } })
  const core = fakeCore()
  assert.equal(await comment.resolvePr({ github, context: ctx({}), core, run: { head_sha: 'old' }, dir }), null)
  assert.equal((await comment.resolvePr({ github, context: ctx({}), core, run: { head_sha: 'new' }, dir })).number, 7)
  fs.writeFileSync(path.join(dir, 'pr-number'), '7; rm')
  assert.equal(await comment.resolvePr({ github, context: ctx({}), core, run: { head_sha: 'new' }, dir }), null)
  assert.ok(core.failed)
})

test('buildBody: no comment text change for a PR without room files', () => {
  assert.match(comment.buildBody({ conclusion: 'success', changedCount: 0, results: null, runUrl: 'u' }), /No files under/)
})
