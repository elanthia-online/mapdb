# Elanthia Online Map Database

[![Release](https://img.shields.io/github/v/release/elanthia-online/mapdb)](https://github.com/elanthia-online/mapdb/releases)

Lich's map database for GemStone IV and DragonRealms, kept as one directory per room so that map
fixes are ordinary pull requests. Tooling: [cartographer](https://github.com/elanthia-online/cartographer).

## Layout

```
gs/rooms/<id>/room.json                     one room, in Lich's own format
gs/rooms/<id>/wayto/stringproc-<to>.rb      the Ruby for a StringProc wayto
gs/rooms/<id>/timeto/stringproc-<to>.rb     the Ruby for a StringProc timeto
gs/images/<name>                            a map image, named by rooms' "image" field
dr/rooms/..., dr/images/...                 the same layout for DragonRealms
```

`room.json` is exactly what Lich's `Room#to_json` writes, plus a final newline: keys in Lich's order,
`wayto`/`timeto` sorted by room id, `tags` sorted, empty fields dropped. A StringProc (`";e <code>"`)
is stored as a reference to its file (room 20498):

```json
{
  "id": 20498,
  "title": [
    "[Arctic Waters]"
  ],
  "description": [
    "Beyond the murkiness of the tempest, the shore of an island comes into view. An electrical storm of red lightning plagues the sky above the isle."
  ],
  "paths": [
    "Obvious paths: south"
  ],
  "location": "the Pinefar Trading Post",
  "wayto": {
    "20497": "/rooms/20498/wayto/stringproc-20497.rb",
    "20499": "go shore"
  },
  "timeto": {
    "20497": 2,
    "20499": 2
  }
}
```

The `.rb` file holds the code exactly as Lich runs it. It is never reformatted, so reviewers read
what players will run.

## Using the map

Each [release](https://github.com/elanthia-online/mapdb/releases) has:

| Asset | For |
|---|---|
| `mapdb-gs.json`, `mapdb-dr.json` | Lich. The whole map in Lich's native format, StringProcs inline; Lich loads the newest `map-<epoch>.json` in its data directory for the game instance you are logged in to, so save the download there as `map-<unix time>.json`: `data/GSIV/` for GemStone Prime and `data/DR/` for DragonRealms Prime, with a directory of their own for Platinum, Shattered, the test instances and the DR variants (`File.join(DATA_DIR, XMLData.game)`). |
| `mapdb-gs-userland.json` + `stringprocs-gs.tar.gz`, `mapdb-dr-userland.json` + `stringprocs-dr.tar.gz` | Clients that resolve StringProcs themselves (VellumFE). StringProcs are `;e Cartographer.evaluate_script('wayto/room-<from>-to-<to>.rb')` references to files in the tarball. Lich can't load this format. |

The newest release's assets are always at a fixed address:

```
https://github.com/elanthia-online/mapdb/releases/latest/download/<asset>
```

A release is published only after all its assets are attached, so these URLs never point at a
half-uploaded release. Both games share one version, so a release can change one game's map and
leave the other's byte for byte the same. To download only when a map changed, compare the asset's
`digest` (`sha256:…`) from `GET https://api.github.com/repos/elanthia-online/mapdb/releases/latest`
with the one you saved, rather than comparing version numbers.

Map images are not release assets. Fetch the ones you don't have yet one at a time, at the tag of
the release your map came from, so the pictures match the map:

```
https://raw.githubusercontent.com/elanthia-online/mapdb/<tag>/<game>/images/<image>
```

`<game>` is `gs` or `dr`, and `<image>` is a room's `image` field, URL-encoded (some names have
spaces and commas). Lich looks for the files in `maps/` (`MAP_DIR`), one directory for both games.
A name always means the same picture, so a file you already have never needs downloading again.

Releases before the DragonRealms map was added (v0.2.1 to v0.3.0) had only `mapdb.json` and
`stringprocs.tar.gz`, the GS userland pair. Those names are gone; use `mapdb-gs-userland.json`
and `stringprocs-gs.tar.gz`.

## Changing the map

1. Fork, branch, and edit files under `gs/rooms/` or `dr/rooms/`. Map images go in `gs/images/`
   or `dr/images/`; see [Map images](#map-images).
2. Keep the files canonical. Check with the cartographer release CI uses (the tag below matches
   `CARTOGRAPHER_REF` in `.github/workflows/validate.yml`):

   ```sh
   git clone --branch v1.0.1 --depth 1 https://github.com/elanthia-online/cartographer ../cartographer
   ruby ../cartographer/exe/cartographer check gs
   ruby ../cartographer/exe/cartographer check --dr dr
   ```

   `check --fix gs` rewrites the rooms it reports in canonical form. **It also deletes any file
   in a room's directory that the room's `wayto` or `timeto` doesn't refer to**, including a new
   StringProc you haven't linked from `room.json` yet. Link new StringProcs first, or commit your
   work so it can be recovered, before running it. Then run `check` again.

   Ruby 4.0 or newer; cartographer needs no gems.
3. Open a pull request with a [Conventional Commits](https://www.conventionalcommits.org/) title
   whose scope is the game it changes, e.g. `fix(gs): correct wayto for room 12345`. See
   [Titles and labels](#titles-and-labels).

Every pull request is validated: the whole tree must be canonical and build into a valid map, and
for pull requests that change files under `gs/rooms` or `dr/rooms`, the bot posts the results as a comment. The
rooms you add or edit must be canonical and must pass every check: field types, StringProcs that parse, `wayto` and
`timeto` listing the same rooms, `wayto` leading to rooms that exist, no `uid` on two rooms.
Deleting a room fails while another room still leads to it. Only problems your change introduces
count; older problems in a room you edit don't block you.

StringProcs are Ruby that runs on every player's machine, so changes to them (and to images and
workflows) need a map maintainer's approval: CODEOWNERS names `@elanthia-online/mapdb-maintainers`,
and the branch ruleset requires a code owner's review. CI posts the Ruby diff of every StringProc a PR adds, changes or removes as a comment, so it
can be read without opening each file.

### Titles and labels

Both games share one repository, one changelog and one version, so every title says which game
it's about. A pull request's title becomes its squash commit and its line in `CHANGELOG.md`.

| | Title | Example |
|---|---|---|
| Pull request changing `gs/` | `type(gs): summary` | `fix(gs): exit from 25218 to 25231` |
| Pull request changing `dr/` | `type(dr): summary` | `feat(dr): add the exit from room 1903 to 1904` |
| Pull request changing both | `type(gs,dr): summary` | `fix(gs,dr): drop the stray timeto keys` |
| Anything else | no game scope | `ci: ...`, `docs: ...` |
| Issue | `gs: summary`, `dr: summary`, or `gs,dr: summary` for both | `gs: room 25218 has no exit to the SoS pit` |

Use `fix` for corrections and `feat` for new rooms, areas or routes. The `game-scope` check fails a
pull request whose scope doesn't match the files it changes, and says what the title should be.
A pull request needs four checks to pass: `validate`, `scripts`, `semantic-pr` and `game-scope`.
Issues opened from a form get their prefix and `game:` label from the form's Game field.

Pull requests are labeled from the files they change, after validation runs:

| Label | When |
|---|---|
| `game: gs`, `game: dr` | Files under `gs/` or `dr/` |
| `stringproc` | Any file under a room's `wayto/` or `timeto/` (a map maintainer must approve it) |
| `new-room`, `deleted-room` | A `room.json` added or removed |
| `images` | Files under `gs/images/` or `dr/images/` |
| `in-game` | Opened by `;repository mapdb submit` (below; not released yet) |

### Submitting from inside Lich

`;repository mapdb submit` is planned (lich-5 RFC 1678, §5.5.2; stage 2 of repository.lic v3, not
released yet). It will open pull requests from the player's own fork. GitHub doesn't apply the pull
request template to a pull request opened through the API, so the client will write the title and
body itself, in this format. The checks enforce only the header's `game` and the title's
conventional-commit form and scope; the rest is what the client will follow, and nothing checks it:

- **One game per pull request.** The game comes from `XMLData.game`: any `GS` instance is `gs`, any
  `DR` instance is `dr`.
- **Title:** `fix(<game>): update 12 rooms (2 added)`, or `feat(<game>): ...` when it adds rooms.
- **Body:** starts with a header the checks read, then a table of the changed rooms (id, title,
  which fields changed). No character names.

  ```
  <!-- mapdb-submit v1 game=gs base=v1.1.0 client=3.0.0 -->
  ```

  `game` is `gs` or `dr`; `base` is the mapdb release the player's map came from; `client` is
  `repository.lic`'s version. The check fails a submission that changes another game's files, and
  the labeler adds `in-game`.
- **Branch:** `mapdb/<game>-<timestamp>` in the player's fork.
- **Open it with `maintainer_can_modify: true`**, so maintainers can fix it up or renumber new
  rooms (RFC §5.5.4) without waiting for the player.

### Map images

A room points at its map with two fields: `image` is a file name in `<game>/images/`, and
`image_coords` is the room's box on that picture. Room 228 in GemStone, for example:

```json
"image": "wl-wehnimers-1264234799.png",
"image_coords": [277, 615, 313, 651],
```

To add or replace a map, put the picture in `<game>/images/` and set `image` on its rooms in the
same pull request. Give a replacement a new name (the old maps end in the time they were made)
instead of overwriting the file: clients only download names they don't have, so a new name is how
players get the new picture. Don't reuse a deleted image's name either; the check can't see those.
A name can't be used by both games, because Lich keeps both games' images in one directory.

Every pull request checks both image directories:

| | |
|---|---|
| Fails | A file that is not a PNG, GIF or JPEG, by name or by content. A file over 5 MB. Two names that differ only by case. A picture under a name that already had a different one. A name the other game uses. A room whose `image` has no file. |
| Warns | An image no room uses. An image of one type under another type's extension. |

The check compares bytes and never decodes a picture.

## Releases

[release-please](https://github.com/googleapis/release-please) opens a release PR from conventional
commits on `main`. When it merges, the release assets above are built with cartographer and
attached.

## License

BSD 3-Clause, the same as lich-5 and cartographer. See [LICENSE](LICENSE).
