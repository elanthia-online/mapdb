// Tests for .github/scripts/stringproc-diff.cjs. Run: node --test .github/scripts/test/*.test.cjs
// No dependencies: node's built-in test runner and assert, and a fake API.

const { test } = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const os = require('os')
const path = require('path')

const post = require('../stringproc-diff.cjs')
const { buildBody, fileBlock, isProc, MARKER } = post
const { resolvePr } = require('../validation-comment.cjs')

const P = (id, to, status = 'modified', patch = '@@ -1 +1 @@\n-old\n+new', previous_filename) =>
  ({ filename: `gs/rooms/${id}/wayto/stringproc-${to}.rb`, status, patch, previous_filename })
const ROOM = { filename: 'gs/rooms/1/room.json', status: 'modified', patch: '@@\n-a\n+b' }
const PR = { number: 7, html_url: 'https://github.com/o/r/pull/7', changed_files: 2, head: { sha: 'h' } }

// Splits a comment into its fenced blocks: [{fence, body}], checking each is closed.
function blocks (md) {
  const out = []
  const lines = md.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^(`{3,})(\S*)$/)
    if (!m) continue
    const close = lines.findIndex((l, j) => j > i && l === m[1])
    assert.ok(close > i, `block at line ${i} is never closed`)
    out.push({ fence: m[1], body: lines.slice(i + 1, close).join('\n') })
    i = close
  }
  return out
}

function fake ({ files = [], comments = [], pr = PR } = {}) {
  const calls = []
  const github = {
    rest: {
      pulls: { listFiles: 'listFiles', get: async () => ({ data: pr }) },
      issues: {
        listComments: 'listComments',
        createComment: async (a) => calls.push(['create', a.body]),
        updateComment: async (a) => calls.push(['update', a.comment_id, a.body])
      }
    },
    paginate: async (fn) => fn === 'listFiles' ? files : comments
  }
  const core = { info () {}, warning () {}, setFailed (m) { calls.push(['failed', m]) } }
  return { calls, github, core, context: { repo: { owner: 'o', repo: 'r' } } }
}

test('only StringProc files count, either side of a rename', () => {
  assert.ok(isProc(P(1, 2)))
  assert.ok(isProc({ filename: 'dr/rooms/5/timeto/stringproc-6.rb', status: 'added' }))
  assert.ok(isProc({ filename: 'gs/rooms/9/room.json', previous_filename: 'gs/rooms/9/wayto/stringproc-1.rb', status: 'renamed' }))
  assert.ok(!isProc(ROOM))
  assert.ok(!isProc({ filename: 'gs/images/wayto/x.png', status: 'added' }))
})

test('a StringProc with backticks cannot close its block', () => {
  const evil = '@@ -0,0 +1,3 @@\n+x = 1\n+```\n+**bold** @someone ````` <img src=x>'
  const body = buildBody({ files: [P(1, 2, 'added', evil)], listed: 2, total: 2, filesUrl: 'u' })
  const [b] = blocks(body)
  assert.ok(b.fence.length > 5, 'fence is longer than the longest backtick run')
  assert.match(b.body, /@someone/, 'the hostile text stays inside the block')
  assert.ok(!body.split(b.fence + '\n').slice(-1)[0].includes('@someone'))
})

test('control characters are stripped and CRLF folded', () => {
  const b = fileBlock(P(1, 2, 'modified', '+a\r\n+b\u0000\u001b[31m'))
  assert.ok(!/[\r\u0000\u001b]/.test(b))
})

test('invisible and C1 characters show as <U+XXXX> markers', () => {
  const sneaky = '+x = "a\u202Eb\u2066c\u2069" # \u200Bfoo\u0085\u009b\ufeff\u200f'
  const b = fileBlock(P(1, 2, 'modified', sneaky))
  assert.ok(!/[\u0080-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/.test(b), 'none survive raw')
  for (const m of ['<U+202E>', '<U+2066>', '<U+2069>', '<U+200B>', '<U+0085>', '<U+009B>', '<U+FEFF>', '<U+200F>']) assert.ok(b.includes(m), m)
  assert.ok(b.includes('x = "a<U+202E>b'), 'the rest of the line is unchanged')
  assert.ok(fileBlock(P(1, 2, 'modified', '+caf\u00e9 \u2713')).includes('caf\u00e9 \u2713'), 'ordinary non-ASCII is left alone')
})

test('every default-ignorable code point is marked, astral ones whole', () => {
  // Word joiner and invisible operators, soft hyphen, Arabic letter mark,
  // Hangul fillers, a tag character (astral), line separator.
  const cps = [0x2060, 0x2061, 0x2062, 0x2063, 0x2064, 0x00AD, 0x061C, 0x3164, 0xFFA0, 0x115F, 0xE0041, 0x2028]
  const b = fileBlock(P(1, 2, 'modified', '+ad' + cps.map(c => String.fromCodePoint(c)).join('') + 'min = 1'))
  for (const c of cps) assert.ok(b.includes(`<U+${c.toString(16).toUpperCase().padStart(4, '0')}>`), c.toString(16))
  assert.ok(!/[\p{Default_Ignorable_Code_Point}\u2028]/u.test(b), 'none survive raw')
  assert.ok(!/[\ud800-\udfff]/.test(b.replace(/[\u{10000}-\u{10FFFF}]/gu, '')), 'no lone surrogate halves')
  assert.ok(fileBlock(P(1, 2, 'modified', '+\u{1F600} ok')).includes('\u{1F600} ok'), 'a plain emoji is left alone')
})

test('a rename with no content change says so; one with changes but no patch keeps the files-view note', () => {
  const pure = { filename: 'gs/rooms/7157/timeto/stringproc-36342.rb', previous_filename: 'gs/rooms/7157/timeto/stringproc-8575.rb', status: 'renamed', changes: 0 }
  assert.match(fileBlock(pure), /\(renamed; contents unchanged\)/)
  assert.doesNotMatch(fileBlock(pure), /shows no diff/)
  assert.match(fileBlock({ ...pure, changes: 4 }), /shows no diff for this file/)
})

test('added, removed and renamed files are named', () => {
  const body = buildBody({
    files: [
      P(3, 4, 'removed', '@@ -1 +0,0 @@\n-gone'),
      P(1, 2, 'added', '@@ -0,0 +1 @@\n+new'),
      { ...P(5, 6, 'renamed', '@@ -1 +1 @@\n-a\n+b'), previous_filename: 'gs/rooms/5/wayto/stringproc-7.rb' }
    ],
    listed: 3,
    total: 3,
    filesUrl: 'u'
  })
  const names = blocks(body).map(b => b.body.split('\n')[0])
  assert.deepStrictEqual(names, [
    '# gs/rooms/1/wayto/stringproc-2.rb (added)',
    '# gs/rooms/3/wayto/stringproc-4.rb (removed)',
    '# gs/rooms/5/wayto/stringproc-7.rb -> gs/rooms/5/wayto/stringproc-6.rb (renamed)'
  ])
  assert.match(body, /^3 StringProc file\(s\)/m)
})

test('a file GitHub shows no patch for says so', () => {
  const b = fileBlock({ filename: 'gs/rooms/1/wayto/stringproc-2.rb', status: 'modified' })
  assert.match(b, /shows no diff for this file/)
})

test('a long diff is cut at the budget and says how many files are left', () => {
  const big = '@@\n' + '+'.padEnd(20000, 'x')
  const files = [1, 2, 3, 4, 5].map(i => P(i, 9, 'added', big))
  const body = buildBody({ files, listed: 5, total: 5, filesUrl: 'https://x/files' })
  assert.ok(body.length <= 65536, `body is ${body.length} chars`)
  const shown = blocks(body).length
  assert.ok(shown >= 1 && shown < 5)
  assert.match(body, new RegExp(`${5 - shown} more StringProc file\\(s\\) didn't fit.*https://x/files`))
})

test('a cut-short listing says changes past it are not shown', () => {
  const body = buildBody({ files: [], listed: 3000, total: 20017, filesUrl: 'u' })
  assert.match(body, /GitHub listed 3000 of this PR's 20017 changed files/)
  assert.match(body, /No StringProc changes among the files GitHub listed/)
})

test('run: posts a new comment when StringProcs change', async () => {
  const f = fake({ files: [ROOM, P(1, 2)] })
  await post({ ...f, pr: PR })
  assert.equal(f.calls.length, 1)
  assert.equal(f.calls[0][0], 'create')
  assert.ok(f.calls[0][1].startsWith(MARKER))
})

test('run: no comment for a PR that never touched a StringProc', async () => {
  const f = fake({ files: [ROOM], pr: { ...PR, changed_files: 1 } })
  await post({ ...f, pr: { ...PR, changed_files: 1 } })
  assert.deepStrictEqual(f.calls, [])
})

test('run: updates its own comment, and says so when a push drops the changes', async () => {
  const mine = { id: 11, user: { login: 'github-actions[bot]' }, body: `${MARKER}\nold` }
  const f = fake({ files: [ROOM], comments: [mine] })
  await post({ ...f, pr: { ...PR, changed_files: 1 } })
  assert.deepStrictEqual(f.calls.map(c => c.slice(0, 2)), [['update', 11]])
  assert.match(f.calls[0][2], /No StringProc changes in this PR/)
})

test("run: never edits another account's comment with the marker", async () => {
  const theirs = { id: 12, user: { login: 'someone' }, body: `${MARKER}\nfake` }
  const f = fake({ files: [P(1, 2)], comments: [theirs], pr: { ...PR, changed_files: 1 } })
  await post({ ...f, pr: { ...PR, changed_files: 1 } })
  assert.equal(f.calls[0][0], 'create')
})

test('run: a cut-short listing comments even with no StringProc found', async () => {
  const f = fake({ files: [ROOM] })
  await post({ ...f, pr: { ...PR, changed_files: 20017 } })
  assert.match(f.calls[0][1], /GitHub listed 1 of this PR's 20017/)
})

test('the workflow step posts nothing for a run of an older head', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mapdb-spdiff-'))
  fs.writeFileSync(path.join(dir, 'pr-number'), '7')
  const f = fake({ files: [P(1, 2)], pr: { ...PR, head: { sha: 'newer' } } })
  // As validation-comment.yml runs it: resolvePr first, the diff only for a PR it returns.
  const pr = await resolvePr({ ...f, run: { head_sha: 'h' }, dir })
  if (pr) await post({ ...f, pr })
  assert.equal(pr, null)
  assert.deepStrictEqual(f.calls, [])
})
