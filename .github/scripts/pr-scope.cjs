// Checks that a pull request's title names the game it changes, for
// semantic-pr.yml. The title becomes the squash commit and the CHANGELOG
// entry, so its scope is how a reader tells a GemStone change from a
// DragonRealms one:
//
//   files under gs/ only     -> type(gs): ...
//   files under dr/ only     -> type(dr): ...
//   both                     -> type(gs,dr): ...
//   neither (CI, docs, ...)  -> no gs/dr scope
//
// A PR opened by `;repository mapdb submit` (see parseSubmitHeader) must also
// change exactly the one game its header names.

const { gamesTouched, scopeFor, parseSubmitHeader } = require('./games.cjs')

// type(scope)!: subject. Type and subject are action-semantic-pull-request's job;
// this only reads the scope.
const TITLE = /^([a-z]+)(?:\(([^)]*)\))?(!)?:\s/i

// @param title {string}
// @param paths {string[]} changed paths, both sides of a rename included
// @param body {string|null} PR description
// @returns {string[]} problems; empty when the title is right
function checkScope ({ title, paths, body }) {
  const problems = []
  const m = String(title ?? '').match(TITLE)
  if (!m) return problems // the semantic-pr step reports a malformed title
  const scopes = (m[2] ?? '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
  const titleGames = scopes.filter(s => s === 'gs' || s === 'dr')
  const games = gamesTouched(paths)
  const want = scopeFor(games)
  const suggest = want
    ? `${m[1]}(${want})${m[3] ?? ''}: ${String(title).slice(m[0].length)}`
    : `${m[1]}${m[3] ?? ''}: ${String(title).slice(m[0].length)}`

  if (games.length > 0) {
    if (scopeFor(titleGames) !== want || scopes.length !== titleGames.length) {
      problems.push(`This PR changes ${games.join(' and ')} files, so its scope must be exactly (${want}). Try: ${suggest}`)
    }
  } else if (titleGames.length > 0) {
    problems.push(`This PR changes no files under gs/ or dr/, so its title takes no game scope. Try: ${suggest}`)
  }

  const header = parseSubmitHeader(body)
  if (header) {
    const game = String(header.fields.game ?? '').toLowerCase()
    if (game !== 'gs' && game !== 'dr') {
      problems.push(`The mapdb-submit header names game=${JSON.stringify(header.fields.game ?? '')}; it must be gs or dr.`)
    } else if (games.length !== 1 || games[0] !== game) {
      problems.push(`An in-game submission changes one game; the header says ${game} but the PR changes ${games.join(' and ') || 'no game files'}.`)
    }
  }
  return problems
}

// Every path the PR touches, the old name of a renamed file included.
async function changedPaths ({ github, owner, repo, number }) {
  const files = await github.paginate(github.rest.pulls.listFiles, { owner, repo, pull_number: number, per_page: 100 })
  return files.flatMap(f => [f.filename, f.previous_filename].filter(Boolean))
}

module.exports = async function run ({ github, context, core }) {
  const pr = context.payload.pull_request
  const { owner, repo } = context.repo
  const paths = await changedPaths({ github, owner, repo, number: pr.number })
  const problems = checkScope({ title: pr.title, paths, body: pr.body })
  if (problems.length > 0) {
    problems.forEach(p => core.error(p))
    core.setFailed('The title\'s scope does not match the games this PR changes.')
  } else {
    core.info(`Scope matches: ${scopeFor(gamesTouched(paths)) || 'no game files'}.`)
  }
}

module.exports.checkScope = checkScope
module.exports.changedPaths = changedPaths
