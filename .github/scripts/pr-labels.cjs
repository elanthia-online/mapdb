// Labels a pull request by what it changes, for validation-comment.yml (a
// trusted workflow_run job). The labels are computed from the PR's file list
// as the API reports it, never from the validation artifact, which the PR's
// own code produced.
//
// Only the labels below are managed: they are added when they apply and
// removed when they stop applying (a later push dropped the files). Labels a
// maintainer adds by hand are left alone.

const { GAMES, gamesTouched, parseSubmitHeader } = require('./games.cjs')

const LABELS = {
  'game: gs': { color: '1d76db', description: 'Changes GemStone IV map data' },
  'game: dr': { color: '5319e7', description: 'Changes DragonRealms map data' },
  stringproc: { color: 'd93f0b', description: 'Adds or changes StringProc code; needs a map maintainer\'s review' },
  'new-room': { color: '0e8a16', description: 'Adds a room' },
  'deleted-room': { color: 'b60205', description: 'Removes a room' },
  images: { color: 'fbca04', description: 'Adds, changes or removes map images' },
  'in-game': { color: 'c5def5', description: 'Opened from inside Lich (;repository mapdb submit)' }
}

const ROOM_FILE = /^(gs|dr)\/rooms\/\d+\/room\.json$/
const PROC_FILE = /^(gs|dr)\/rooms\/\d+\/(wayto|timeto)\//
const IMAGE_FILE = /^(gs|dr)\/images\//

// @param files {{filename: string, previous_filename?: string, status: string}[]}
//   as pulls.listFiles returns them
// @param body {string|null}
// @returns {string[]} the managed labels that apply, sorted
function labelsFor (files, body) {
  const out = new Set()
  const paths = files.flatMap(f => [f.filename, f.previous_filename].filter(Boolean))
  for (const g of gamesTouched(paths)) out.add(`game: ${g}`)
  for (const f of files) {
    if (PROC_FILE.test(f.filename) || (f.previous_filename && PROC_FILE.test(f.previous_filename))) out.add('stringproc')
    if (IMAGE_FILE.test(f.filename) || (f.previous_filename && IMAGE_FILE.test(f.previous_filename))) out.add('images')
    if (ROOM_FILE.test(f.filename) && f.status === 'added') out.add('new-room')
    if (ROOM_FILE.test(f.filename) && f.status === 'removed') out.add('deleted-room')
    // A room renamed to another id is both a new id and a gone one.
    if (f.status === 'renamed' && ROOM_FILE.test(f.filename)) { out.add('new-room'); out.add('deleted-room') }
  }
  if (parseSubmitHeader(body)) out.add('in-game')
  return [...out].sort()
}

// Creates a managed label the first time it's used. Also used by issue-game.cjs.
// Two runs can both find a label missing; the slower one's create then fails
// with 422 already_exists, which means the label is there.
async function ensureLabel ({ github, owner, repo, name }) {
  try {
    await github.rest.issues.getLabel({ owner, repo, name })
  } catch (e) {
    if (e.status !== 404) throw e
    try {
      await github.rest.issues.createLabel({ owner, repo, name, ...LABELS[name] })
    } catch (c) {
      const exists = c.status === 422 && (c.response?.data?.errors ?? []).some(x => x?.code === 'already_exists')
      if (!exists) throw c
    }
  }
}

// GitHub's file listing stops at 3000 files, and bulk map PRs change tens of
// thousands. Without checking out PR code, the tree hashes still say which
// game directories (and their images/) differ from the merge base.
// @returns {string[]} the game and images labels the trees show
async function treeLabels ({ github, owner, repo, pr }) {
  const { data: cmp } = await github.rest.repos.compareCommitsWithBasehead({
    owner, repo, basehead: `${pr.base.sha}...${pr.head.sha}`, per_page: 1
  })
  const dirs = async (ref, path) => {
    const { data } = await github.rest.repos.getContent({ owner, repo, ref, path })
    return Object.fromEntries((Array.isArray(data) ? data : []).filter(e => e.type === 'dir').map(e => [e.name, e.sha]))
  }
  const base = cmp.merge_base_commit.sha
  const head = pr.head.sha
  const [baseRoot, headRoot] = await Promise.all([dirs(base, ''), dirs(head, '')])
  const out = []
  for (const game of GAMES) {
    if (baseRoot[game] === headRoot[game]) continue
    out.push(`game: ${game}`)
    const [b, h] = await Promise.all([baseRoot[game] ? dirs(base, game) : {}, headRoot[game] ? dirs(head, game) : {}])
    if (b.images !== h.images) out.push('images')
  }
  return [...new Set(out)]
}

// @param pr {object} the pull request, already checked against the run's head commit
module.exports = async function applyLabels ({ github, context, core, pr }) {
  const { owner, repo } = context.repo
  const files = await github.paginate(github.rest.pulls.listFiles, { owner, repo, pull_number: pr.number, per_page: 100 })
  let want = labelsFor(files, pr.body)
  const complete = files.length >= (pr.changed_files ?? 0)
  if (!complete) {
    // Game and images labels come from the trees; the rest only from the files
    // GitHub listed, so they may be missing, and none is removed.
    want = [...new Set([...want, ...await treeLabels({ github, owner, repo, pr })])].sort()
    core.warning(`GitHub listed ${files.length} of ${pr.changed_files} changed files. Game and images labels come from the trees; stringproc, new-room and deleted-room may be missing, and no label is removed.`)
  }
  const have = (pr.labels ?? []).map(l => l.name).filter(n => n in LABELS)
  const add = want.filter(n => !have.includes(n))
  const remove = complete ? have.filter(n => !want.includes(n)) : []
  for (const name of add) await ensureLabel({ github, owner, repo, name })
  if (add.length > 0) await github.rest.issues.addLabels({ owner, repo, issue_number: pr.number, labels: add })
  for (const name of remove) await github.rest.issues.removeLabel({ owner, repo, issue_number: pr.number, name })
  core.info(`Labels: +[${add.join(', ')}] -[${remove.join(', ')}]`)
}

module.exports.labelsFor = labelsFor
module.exports.ensureLabel = ensureLabel
module.exports.treeLabels = treeLabels
module.exports.LABELS = LABELS
