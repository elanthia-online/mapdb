// Shared rules for which game a change, a title or an issue is about.
// Used by pr-scope.cjs (semantic-pr.yml), pr-labels.cjs (validation-comment.yml)
// and issue-game.cjs (issue-game.yml). Pure functions, no API calls.

const GAMES = ['gs', 'dr']

// The games a list of changed paths touches: any path under gs/ or dr/.
// @param paths {string[]} repository paths, both sides of a rename included
// @returns {string[]} sorted subset of GAMES
function gamesTouched (paths) {
  const found = new Set()
  for (const p of paths) {
    const top = String(p).split('/')[0]
    if (GAMES.includes(top)) found.add(top)
  }
  return GAMES.filter(g => found.has(g))
}

// The scope a title should carry for these games: 'gs', 'dr' or 'gs,dr'.
function scopeFor (games) {
  return GAMES.filter(g => games.includes(g)).join(',')
}

// The in-game submit header, written by `;repository mapdb submit` as the very
// start of the PR body:
//   <!-- mapdb-submit v1 game=gs base=v1.1.0 client=3.0.0 -->
// Only the start counts, so a description that quotes the format (a docs PR,
// a review) isn't taken for a submission.
// @returns {{version: string, fields: object}|null}
const SUBMIT_HEADER = /^\s*<!--\s*mapdb-submit\s+(v\d+)((?:\s+[a-z_]+=[^\s>]*)*)\s*-->/i

function parseSubmitHeader (body) {
  const m = String(body ?? '').match(SUBMIT_HEADER)
  if (!m) return null
  const fields = {}
  for (const pair of m[2].trim().split(/\s+/).filter(Boolean)) {
    const i = pair.indexOf('=')
    fields[pair.slice(0, i).toLowerCase()] = pair.slice(i + 1)
  }
  return { version: m[1].toLowerCase(), fields }
}

// A StringProc file: <game>/rooms/<id>/{wayto,timeto}/... The `stringproc`
// label and the StringProc diff comment both use this, so they agree.
const PROC_FILE = /^(gs|dr)\/rooms\/\d+\/(wayto|timeto)\//
// A listed PR file (pulls.listFiles shape) that is or was a StringProc.
const isProcFile = f => PROC_FILE.test(f.filename) || (!!f.previous_filename && PROC_FILE.test(f.previous_filename))

module.exports = { GAMES, gamesTouched, scopeFor, parseSubmitHeader, PROC_FILE, isProcFile }
