// Posts the Ruby a pull request adds or changes in StringProc files, for
// validation-comment.yml (a trusted workflow_run job). StringProcs are code
// that runs in every player's Lich, so map maintainers review this diff
// (lich-5#1678 §5.5.3).
//
// The diff comes from GitHub's own file listing for the PR, never from the
// validation artifact or a checkout of the PR. The PR's content is still
// untrusted text: every line of it appears only inside a fenced code block
// whose fence is longer than any backtick run in it, so nothing in a
// StringProc can close the block or render as Markdown.

const { fence } = require('./validation-comment.cjs')
const { isProcFile } = require('./games.cjs')

const MARKER = '<!-- mapdb-stringproc-diff -->'
// GitHub rejects comments over 65,536 characters; leave room for the frame.
const BUDGET = 60000
// Only this account's comment is ever edited.
const ME = 'github-actions[bot]'

const isProc = isProcFile

// Text safe inside a code block: CRLF folded to LF, and C0 control
// characters other than tab and newline removed. Characters that change how a
// line reads or runs without being seen are shown as <U+XXXX> markers instead,
// so a reviewer sees that the file contains them rather than text that reads
// differently from what runs: C1 controls, the line and paragraph separators,
// and Unicode's Default_Ignorable_Code_Point set (zero-width characters, bidi
// marks, overrides and isolates, word joiners and invisible operators, the soft
// hyphen, the Hangul fillers, tag characters, variation selectors, the BOM).
// Ruby accepts many of these inside identifiers, so `admin` and `ad<U+2060>min`
// are different variables. The u flag keeps astral characters (tags) whole.
const INVISIBLE = /[\u0080-\u009f\u2028\u2029\p{Default_Ignorable_Code_Point}]/gu
const plain = s => String(s ?? '')
  .replace(/\r\n?/g, '\n')
  .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
  .replace(INVISIBLE, c => `<U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}>`)

// One file's block: a header line naming the file, then GitHub's patch.
function fileBlock (f) {
  const name = f.status === 'renamed' && f.previous_filename
    ? `${f.previous_filename} -> ${f.filename} (renamed)`
    : `${f.filename} (${f.status})`
  const patch = f.patch
    ? plain(f.patch)
    : f.status === 'renamed' && !f.changes
      ? '(renamed; contents unchanged)'
      : '(GitHub shows no diff for this file here, usually because it is too large; see the files view.)'
  const text = `# ${plain(name)}\n${patch}`
  const fc = fence(text)
  return `${fc}diff\n${text}\n${fc}`
}

// @param files the PR's StringProc files, as pulls.listFiles returns them
// @param listed, total how many files GitHub listed and how many the PR changes
// @param filesUrl the PR's files view
// @returns {string} the comment body
function buildBody ({ files, listed, total, filesUrl }) {
  const head = [MARKER, '## StringProc changes', '']
  const tail = ['', '---', '*StringProcs are Ruby that runs in players\' Lich; a map maintainer reviews every change (lich-5#1678 §5.5.3).*']
  const notes = []
  if (listed < total) {
    notes.push(`GitHub listed ${listed} of this PR's ${total} changed files, so StringProc changes past that aren't shown. Review them in the [files view](${filesUrl}) or with \`git diff\`.`)
  }
  if (files.length === 0) {
    head.push(notes.length ? 'No StringProc changes among the files GitHub listed.' : 'No StringProc changes in this PR.')
    return [...head, ...(notes.length ? ['', ...notes] : []), ...tail].join('\n')
  }
  const sorted = [...files].sort((a, b) => a.filename < b.filename ? -1 : a.filename > b.filename ? 1 : 0)
  head.push(`${sorted.length} StringProc file(s) added, changed or removed:`, '')
  const blocks = []
  let used = head.join('\n').length + tail.join('\n').length + notes.join('\n').length + 400
  const left = []
  for (const f of sorted) {
    const b = fileBlock(f)
    if (left.length === 0 && used + b.length + 2 <= BUDGET) {
      blocks.push(b)
      used += b.length + 2
    } else {
      left.push(f)
    }
  }
  if (left.length > 0) {
    notes.push(`${left.length} more StringProc file(s) didn't fit in this comment; see the [files view](${filesUrl}).`)
  }
  return [...head, blocks.join('\n\n'), ...(notes.length ? ['', ...notes] : []), ...tail].join('\n')
}

// @param pr {object} the pull request, already checked against the run's head commit
module.exports = async function postStringprocDiff ({ github, context, core, pr }) {
  const { owner, repo } = context.repo
  const all = await github.paginate(github.rest.pulls.listFiles, { owner, repo, pull_number: pr.number, per_page: 100 })
  const files = all.filter(isProc)
  const total = pr.changed_files ?? all.length

  const comments = await github.paginate(github.rest.issues.listComments, { owner, repo, issue_number: pr.number, per_page: 100 })
  const mine = comments.find(c => c.user?.login === ME && c.body?.startsWith(MARKER))
  // No comment for a PR that never changed a StringProc. One that did keeps
  // its comment, rewritten to say so when a later push drops the changes.
  if (!mine && files.length === 0 && all.length >= total) {
    core.info('No StringProc changes; not commenting.')
    return
  }
  const body = buildBody({ files, listed: all.length, total, filesUrl: `${pr.html_url}/files` })
  if (mine) {
    await github.rest.issues.updateComment({ owner, repo, comment_id: mine.id, body })
  } else {
    await github.rest.issues.createComment({ owner, repo, issue_number: pr.number, body })
  }
  core.info(`StringProc diff: ${files.length} file(s)`)
}

module.exports.buildBody = buildBody
module.exports.fileBlock = fileBlock
module.exports.isProc = isProc
module.exports.MARKER = MARKER
module.exports.BUDGET = BUDGET
