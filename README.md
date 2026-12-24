# Fourth Rank

Chess in four spatial dimensions. Nine 8×8 boards form a 3×3 grid, and pieces slide and jump between them. Play a friend on one device or a computer opponent, and learn with three short puzzles.

## Run it

Needs Node 20.19 or newer.

```sh
npm install
npm run dev        # development server, prints a local address
npm run build      # type-checks, then writes dist/
npm run preview    # serves the build
```

`npm run build` also writes `dist/fourth-rank.html`, a single file you can open directly without a server.

## Test it

```sh
npm test           # rules, matches, puzzles, hints and computer players
npm run build && npm run e2e   # plays the built game in Chromium
```

The browser checks use Playwright. Install its browser once with `npx playwright install chromium`, or point `CHROMIUM` at one you have. Screenshots land in `e2e/shots/`.

## Rules in brief

A square is written `e4 [Z2 W2]`: file, rank, board column (Z, grows right) and board row (W, grows down). All 32 pieces start on the center board.

| Piece | Movement |
| --- | --- |
| Rook | Any distance along exactly one axis |
| Bishop | Equal distances along exactly two axes |
| Queen | Equal distances along one to four axes |
| King | One step along any combination of axes |
| Knight | Two steps along one axis, one along another, jumping |
| Pawn | One rank forward (two if it has never moved). Captures one rank forward and one step along exactly one of file, Z or W |

Sliding pieces need every intermediate square empty, including those on boards in between. There is no castling and no en passant. Games end by checkmate, stalemate, bare kings, or automatically at the third occurrence of a position (same placement, side to move and pawn double-step rights). Players can also resign, or agree to a draw in two-player games.

## Code map

| Path | What it holds |
| --- | --- |
| `src/engine/` | Pure rules: 4D geometry, positions, move generation, endings, explanations. No DOM, no Three.js |
| `src/ai/` | Evaluation, search, the three players, the Web Worker and its client |
| `src/game/` | Matches with undo and saving, puzzles, hint explanations |
| `src/render/` | Three.js scene: tables, pieces, markers, routes, camera, pointer input |
| `src/ui/` | The page: panels, dialogs, keyboard, mini grid |
| `tests/`, `e2e/` | Unit tests and browser checks |

## Computer players

| Level | Style | Limit |
| --- | --- | --- |
| Easy | Looks one move ahead with a shaky eye, likes visiting new boards, overlooks captures | 0.4 s |
| Medium | Searches 2 plies plus captures. Weighs material, mobility and king safety | 1.5 s |
| Hard | Iterative deepening with alpha-beta, null-move pruning, late-move reductions and check extensions. Weighs pressure on your king heavily | 4.5 s |

Captures, promotions and checks are always searched first. Cancelling a search terminates the worker, so an old result can never reach a new game.

## Known limits

- With about 170 legal moves per turn, Hard looked 5 plies ahead from the starting position on the machine it was built on, and sees less in crowded positions. Deeper plans are beyond it.
- There is no fifty-move rule, so a game can run long if neither side makes progress. Use the draw button in two-player games.
- Matches are saved in the browser that played them and do not sync.
- WebGL 2 is required.
