// Keeps an issue's game label and title prefix in step with the Game field
// of the issue forms, for issue-game.yml. Issue forms can pre-fill a title but
// can't make it follow a field, so this does: "Game: DragonRealms" gives the
// label "game: dr" and a title starting "dr: ".
//
// The issue body is untrusted text. It is only matched against fixed patterns
// here, and nothing from it reaches a shell.

const FORM_GAME = /^###\s+Game\s*\r?\n\s*\r?\n\s*(GemStone IV|DragonRealms|Both)\s*$/m
const GAME_OF = { 'GemStone IV': ['gs'], DragonRealms: ['dr'], Both: ['gs', 'dr'] }

// Any game prefix someone may already have typed: "gs: ", "[DR] ", "gs,dr - ".
const PREFIX = /^\s*(?:\[\s*(?:gs|dr)(?:\s*[,/]\s*(?:gs|dr))?\s*\]|(?:gs|dr)(?:\s*[,/]\s*(?:gs|dr))?\s*(?::|\s-\s))\s*/i

// @returns {string[]|null} games from the form's Game field, or null when the
//   issue wasn't opened from a form with that field
function parseGame (body) {
  const m = String(body ?? '').match(FORM_GAME)
  return m ? GAME_OF[m[1]] : null
}

// @returns {string} the title with exactly one prefix for these games
function normalizeTitle (title, games) {
  let rest = String(title ?? '')
  while (PREFIX.test(rest)) rest = rest.replace(PREFIX, '')
  return `${games.join(',')}: ${rest.trim()}`.trim()
}

const GAME_LABELS = ['game: gs', 'game: dr']
// The labels' color and description live with the PR labeler, which manages them too.
const { ensureLabel } = require('./pr-labels.cjs')

module.exports = async function run ({ github, context, core }) {
  const { owner, repo } = context.repo
  // The event's copy of the issue is a snapshot from when it fired. Runs are
  // queued, so read the issue as it is now: an earlier run may have changed
  // its title or labels, and the field may have been edited again since.
  const { data: issue } = await github.rest.issues.get({ owner, repo, issue_number: context.payload.issue.number })
  const games = parseGame(issue.body)
  if (!games) {
    core.info('No Game field (not opened from a form); leaving the issue alone.')
    return
  }
  const title = normalizeTitle(issue.title, games)
  if (title !== issue.title) {
    await github.rest.issues.update({ owner, repo, issue_number: issue.number, title })
    core.info(`Title: ${JSON.stringify(issue.title)} -> ${JSON.stringify(title)}`)
  }
  const want = games.map(g => `game: ${g}`)
  const have = (issue.labels ?? []).map(l => l.name).filter(n => GAME_LABELS.includes(n))
  const add = want.filter(n => !have.includes(n))
  for (const name of add) await ensureLabel({ github, owner, repo, name })
  if (add.length > 0) await github.rest.issues.addLabels({ owner, repo, issue_number: issue.number, labels: add })
  for (const name of have.filter(n => !want.includes(n))) {
    await github.rest.issues.removeLabel({ owner, repo, issue_number: issue.number, name })
  }
}

module.exports.parseGame = parseGame
module.exports.normalizeTitle = normalizeTitle
