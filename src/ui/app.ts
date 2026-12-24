import { Engine } from '../ai/client';
import { LEVEL_INFO, LEVELS, type Level } from '../ai/players';
import { boardName, boardOf, pathOf, squareName, wOf, xOf, yOf, zOf, makeSquare, type Square } from '../engine/geometry';
import {
  BLACK, COLOR_NAMES, colorOf, moveFrom, movePromotion, moveTo, other, PIECE_NAMES, typeOf, WHITE,
  type Color, type Move, type Piece, type Position,
} from '../engine/position';
import { describeDelta, describeOutcome, explainIllegal } from '../engine/rules';
import { explainHint } from '../game/hint';
import { Match, type MatchRecord, type MatchSetup } from '../game/match';
import { PUZZLES, puzzlePosition } from '../game/puzzles';
import { Library, type Settings } from '../game/storage';
import { COLORS } from '../render/markers';
import { View } from '../render/view';
import { $, el } from './dom';
import { MiniGrid } from './minigrid';

/** The computer waits at least this long, so its replies can be followed. */
const MIN_THINK_MS = 650;
const HINT_MS = 1800;

interface PuzzleState {
  index: number;
  pos: Position;
  solved: boolean;
  helped: boolean;
  /** Last legal but off-target answer. */
  correction: string;
}

const pieceName = (p: Piece): string => PIECE_NAMES[typeOf(p)];
const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

function openStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Connects the match, the 3D view, the computer and the page around them. */
export class App {
  private readonly library = new Library(openStorage());
  private readonly engine = new Engine();
  private readonly view: View;
  private readonly mini: MiniGrid;
  private readonly tags: HTMLButtonElement[] = [];
  private readonly settings: Settings = this.library.settings();
  private readonly deviceMotion = matchMedia('(prefers-reduced-motion: reduce)');

  private match: Match;
  private puzzle: PuzzleState | null = null;
  /** Ply being viewed, or null for the live position. */
  private viewing: number | null = null;
  private playing = 0;
  private selected: Square = -1;
  private moves: Move[] = [];
  private hovered: Square = -1;
  private cursor: Square = -1;
  private focus: number | null = null;
  private attackShown = false;
  private thinking = false;
  private hint: { text: string; from: Square; to: Square } | null = null;
  private hinting = false;
  private promoting = false;
  private welcome = false;
  private endDismissed = false;
  private toastTimer = 0;
  private armed = '';

  constructor() {
    this.match = this.restore();
    this.view = new View($<HTMLCanvasElement>('field'), {
      click: (s, b) => this.onClick(s, b),
      hover: (s, x, y) => this.onHover(s, x, y),
      dragStart: (s) => this.onDragStart(s),
      drop: (from, to) => this.onDrop(from, to),
      moved: () => this.placeTags(),
      prefers: (s) => this.moves.some((m) => moveTo(m) === s),
    });
    this.mini = new MiniGrid((b) => this.setFocus(b));
    this.buildTags();
    this.buildLevels();
    this.bind();
    this.applySettings();
    this.faceHuman();
    this.view.setPosition(this.shown);
    this.refresh();
    this.think();
  }

  // ---- What is on the boards ------------------------------------------------

  private get plyShown(): number {
    return this.viewing ?? this.match.plies.length;
  }

  private get shown(): Position {
    return this.puzzle ? this.puzzle.pos : this.match.positions[this.plyShown]!;
  }

  private get canMove(): boolean {
    if (this.promoting) return false;
    if (this.puzzle) return !this.puzzle.solved;
    return this.viewing === null && !this.match.outcome && !this.match.computerToMove;
  }

  private restore(): Match {
    const saved = this.library.current();
    if (saved)
      try {
        return Match.fromRecord(saved);
      } catch {
        this.library.remove(saved.id);
      }
    this.welcome = !this.settings.tutorialSeen;
    return new Match({ mode: 'computer', human: WHITE, level: 'easy', practice: true });
  }

  private save(): void {
    if (!this.puzzle) this.library.save(this.match.toRecord());
  }

  // ---- Selecting and moving -------------------------------------------------

  private select(s: Square): void {
    this.selected = s;
    this.moves = s >= 0 ? this.shown.legalFrom(s) : [];
    this.view.setRoute('preview', null);
    this.refreshMarks();
  }

  private ownPiece(s: Square): boolean {
    const p = s >= 0 ? this.shown.board[s]! : 0;
    return p !== 0 && colorOf(p) === this.shown.turn;
  }

  private onClick(s: Square, board: number): void {
    this.hideTip();
    this.cursor = -1;
    const legal = this.moves.some((m) => moveTo(m) === s);
    // Overview squares are small on phones: a tap that hits nothing useful enlarges the board.
    const coarse = matchMedia('(pointer: coarse)').matches;
    if (coarse && this.focus === null && board >= 0 && !legal && !(this.canMove && this.ownPiece(s))) {
      this.setFocus(board);
      return;
    }
    if (s < 0) {
      if (board < 0) this.select(-1);
      return;
    }
    this.activate(s);
  }

  /** A click, tap or Enter on one square. */
  private activate(s: Square): void {
    if (!this.canMove) {
      this.toast(this.whyLocked());
      return;
    }
    if (s === this.selected) return this.select(-1);
    if (this.ownPiece(s)) {
      this.select(s);
      if (!this.moves.length) this.toast(`This ${pieceName(this.shown.board[s]!)} has no legal move right now.`);
      return;
    }
    if (this.selected >= 0) this.attempt(this.selected, s);
    else if (this.shown.board[s]) this.toast(`It is ${COLOR_NAMES[this.shown.turn]}’s turn.`);
  }

  private whyLocked(): string {
    if (this.puzzle) return 'Puzzle solved. Continue with the button beside the boards.';
    if (this.viewing !== null) return 'You are looking at an earlier position. Go back to the latest move to play.';
    if (this.match.outcome) return 'This game is over. Start a new one or replay it.';
    return 'The computer is choosing its move.';
  }

  private async attempt(from: Square, to: Square, dragged = false): Promise<void> {
    const options = this.shown.legalFrom(from).filter((m) => moveTo(m) === to);
    if (!options.length) {
      this.toast(explainIllegal(this.shown, from, to));
      return;
    }
    let move = options[0]!;
    if (movePromotion(move)) {
      const before = this.shown;
      const choice = await this.askPromotion();
      // The board may have changed while the dialog was open.
      if (!choice || this.shown !== before || !this.canMove) return this.select(-1);
      move = options.find((m) => movePromotion(m) === choice)!;
    }
    if (this.puzzle) this.playPuzzle(move);
    else this.commit(move, dragged);
  }

  private askPromotion(): Promise<number> {
    const dialog = $<HTMLDialogElement>('dlg-promote');
    dialog.returnValue = '';
    dialog.showModal();
    this.promoting = true;
    return new Promise((resolve) =>
      dialog.addEventListener(
        'close',
        () => {
          this.promoting = false;
          resolve(Number(dialog.returnValue) || 0);
        },
        { once: true },
      ),
    );
  }

  private commit(move: Move, instant = false): void {
    this.engine.cancel();
    const ply = this.match.play(move);
    this.welcome = false;
    this.endDismissed = false;
    this.clearTransient();
    this.save();
    if (instant) this.view.setPosition(this.match.current);
    else void this.view.animate(move, this.match.current);
    this.refresh();
    $('history').scrollTop = $('history').scrollHeight;
    this.announce(`${COLOR_NAMES[colorOf(ply.piece)]}: ${ply.text.text}`);
    this.think();
  }

  /** Drops everything that belonged to the previous position. */
  private clearTransient(): void {
    $('toast').classList.remove('show');
    this.selected = -1;
    this.moves = [];
    this.hint = null;
    this.hinting = false;
    this.attackShown = false;
    this.view.setRoute('', null);
    this.hideTip();
  }

  private think(): void {
    this.thinking = !this.puzzle && this.match.computerToMove;
    this.refreshStatus();
    if (!this.thinking) return;
    const { match } = this;
    const started = performance.now();
    void this.engine.search(match.current, match.setup.level, match.seen()).then(async (result) => {
      if (!result) return;
      const before = match.current;
      await new Promise((r) => setTimeout(r, Math.max(0, MIN_THINK_MS - (performance.now() - started))));
      // Undo, restart or loading may have happened during the pause.
      if (this.match !== match || match.current !== before || !match.computerToMove || this.puzzle) return;
      if (this.viewing !== null) {
        // The person is replaying. Record the move without disturbing their view.
        match.play(result.move);
        this.save();
        this.think();
        this.refresh();
        return;
      }
      this.commit(result.move);
    });
  }

  // ---- Pointer --------------------------------------------------------------

  private onDragStart(s: Square): boolean {
    if (!this.canMove || !this.ownPiece(s)) return false;
    this.cursor = -1;
    this.select(s);
    return this.moves.length > 0;
  }

  private onDrop(from: Square, to: Square): void {
    this.hideTip();
    if (to >= 0 && to !== from) void this.attempt(from, to, true);
  }

  private onHover(s: Square, x: number, y: number): void {
    if (s !== this.hovered) {
      this.hovered = s;
      this.previewTo(s);
      this.refreshReadout();
    }
    const tip = $('tip');
    if (tip.hidden) return;
    const stage = $('stage').getBoundingClientRect();
    const w = tip.offsetWidth;
    const h = tip.offsetHeight;
    const left = Math.min(x - stage.left + 18, stage.width - w - 8);
    const top = y - stage.top + 20 + h > stage.height ? y - stage.top - h - 14 : y - stage.top + 20;
    tip.style.transform = `translate(${Math.max(8, left)}px, ${Math.max(8, top)}px)`;
  }

  /** Draws the route to a legal destination and says which coordinates change. */
  private previewTo(s: Square): void {
    const tip = $('tip');
    const move = this.moves.find((m) => moveTo(m) === s);
    if (move === undefined) {
      this.hideTip();
      return;
    }
    const capture = this.shown.board[s]!;
    this.view.setRoute('preview', [this.selected, s], capture ? COLORS.capture : COLORS.legal);
    const through = pathOf(this.selected, s).slice(1, -1);
    const middle = through.length > 2 ? `Passes ${through.length} squares` : through.length ? `Through ${through.map(squareName).join(' and ')}` : '';
    tip.replaceChildren(
      el('b', {}, `${capture ? `Captures ${pieceName(capture)} on ` : ''}${squareName(s)}`),
      el('span', {}, describeDelta(this.selected, s)),
      ...(middle ? [el('br'), el('span', {}, middle)] : []),
    );
    tip.hidden = false;
  }

  private hideTip(): void {
    $('tip').hidden = true;
    this.view.setRoute('preview', null);
  }

  // ---- Drawing state --------------------------------------------------------

  private refresh(): void {
    this.refreshMarks();
    this.refreshStatus();
    this.refreshNote();
    this.refreshHistory();
  }

  private checkSquares(): { king: Square; attackers: Square[] } | null {
    const pos = this.shown;
    if (!pos.inCheck()) return null;
    const king = pos.kings[pos.turn];
    return { king, attackers: pos.attackersOf(king, other(pos.turn)).map((a) => a.square) };
  }

  /** What "Show attack" would draw: attacks on the selected piece, or the check. */
  private attackLines(): [Square, Square][] {
    const pos = this.shown;
    const target = this.selected >= 0 ? this.selected : pos.kings[pos.turn];
    const lines = pos.attackersOf(target, other(pos.turn)).map((a): [Square, Square] => [a.square, target]);
    if (lines.length || this.selected < 0) return lines;
    const check = this.checkSquares();
    return check ? check.attackers.map((a): [Square, Square] => [a, check.king]) : [];
  }

  private refreshMarks(): void {
    const pos = this.shown;
    const targets = [...new Set(this.moves.map(moveTo))];
    const quiet = targets.filter((s) => !pos.board[s]);
    const captures = targets.filter((s) => pos.board[s]);
    const check = this.checkSquares();
    const last = this.puzzle ? undefined : this.match.plies[this.plyShown - 1]?.move;
    const { view } = this;
    view.mark('selected', this.selected >= 0 ? [this.selected] : []);
    view.mark('dot', quiet);
    view.mark('ring', captures);
    view.mark('threatened', check ? [check.king] : []);
    view.mark('attacker', check ? check.attackers : []);
    view.mark('last', last === undefined ? [] : [moveFrom(last), moveTo(last)]);
    view.mark('cursor', this.cursor >= 0 ? [this.cursor] : []);
    const demo = this.puzzle && !this.puzzle.solved ? PUZZLES[this.puzzle.index]!.demo : undefined;
    view.mark('hint', this.hint ? [this.hint.from, this.hint.to] : demo ? [...demo] : []);
    view.setRoute('hint', this.hint ? [this.hint.from, this.hint.to] : (demo ?? null), COLORS.hint);

    const lines = this.attackLines();
    view.setRoute('attack', null);
    if (this.attackShown) lines.forEach((l, i) => view.setRoute(`attack${i}`, l, COLORS.danger));
    const button = $<HTMLButtonElement>('attack');
    button.disabled = !lines.length;
    button.ariaPressed = String(this.attackShown && lines.length > 0);
    button.textContent = this.attackShown && lines.length ? 'Hide attack' : 'Show attack';

    const counts = Array.from({ length: 9 }, () => 0);
    for (const s of targets) counts[boardOf(s)]!++;
    const danger = check ? [check.king, ...check.attackers] : [];
    this.tags.forEach((tag, b) => {
      const inCheck = danger.some((s) => boardOf(s) === b);
      tag.className = `tag ${this.focus === b ? 'on' : ''} ${inCheck ? 'check' : ''}`;
      tag.replaceChildren(boardName(b), ...(counts[b] ? [el('b', {}, String(counts[b]))] : []));
      tag.ariaLabel = `Board ${boardName(b)}${counts[b] ? `, ${plural(counts[b]!, 'legal destination')}` : ''}${inCheck ? ', part of a check' : ''}. ${this.focus === b ? 'Show all boards' : 'Enlarge'}`;
    });
    if (this.focus === null) this.mini.hide();
    else
      this.mini.draw({ pos, focus: this.focus, flipped: view.layout.flipped, quiet, captures, counts, danger, selected: this.selected, cursor: this.cursor });
    this.placeTags();
    this.refreshReadout();
  }

  private refreshReadout(): void {
    const s = this.cursor >= 0 ? this.cursor : this.hovered;
    const p = s >= 0 ? this.shown.board[s]! : 0;
    $('readout').textContent = s < 0 ? '' : `${squareName(s)}${p ? `  ${COLOR_NAMES[colorOf(p)]} ${pieceName(p)}` : ''}`;
  }

  private placeTags(): void {
    const { clientWidth: w, clientHeight: h } = $('stage');
    this.tags.forEach((tag, b) => {
      const { x, y } = this.view.labelPoint(b);
      const inside = x > 0 && x < w && y > 40 && y < h + 10;
      tag.hidden = !inside;
      if (inside) tag.style.transform = `translate(${Math.round(x)}px, ${Math.round(Math.min(y, h - 28))}px) translateX(-50%)`;
    });
  }

  private refreshStatus(): void {
    const pos = this.shown;
    const { setup, outcome, plies } = this.match;
    const live = this.viewing === null && !this.puzzle;
    let title = `${COLOR_NAMES[pos.turn]} to move`;
    let detail =
      setup.mode === 'local' ? 'Two players on this device' : `You play ${COLOR_NAMES[setup.human]} against ${LEVEL_INFO[setup.level].name}`;
    if (!setup.practice) detail += ', no undo or hints';
    if (this.puzzle) detail = `Puzzle ${this.puzzle.index + 1} of ${PUZZLES.length}`;
    else if (outcome && live) title = describeOutcome(outcome).title;
    else if (!live) detail = this.plyShown ? `Replay, move ${this.plyShown} of ${plies.length}` : `Replay, starting position`;
    const check = pos.inCheck();
    if (check && !(outcome && live)) title = `${COLOR_NAMES[pos.turn]} is in check`;
    if (live && this.thinking) title = 'Computer is thinking';
    const text = el('div', {}, el('strong', {}, title), el('small', {}, detail));
    if (live && this.thinking) text.firstElementChild!.append(el('span', { className: 'dots', ariaHidden: 'true' }, el('i'), el('i'), el('i')));
    $('status').className = check ? 'check' : '';
    $('status').replaceChildren(el('span', { className: `stone ${pos.turn ? 'black' : ''}` }), text);

    $<HTMLButtonElement>('undo').disabled = this.puzzle ? false : !this.match.canUndo;
    $('undo').textContent = this.puzzle ? 'Restart' : 'Undo';
    const hint = $<HTMLButtonElement>('hint');
    hint.disabled = this.hinting || !this.canMove || (!this.puzzle && !setup.practice);
    hint.textContent = this.hinting ? 'Looking' : 'Hint';
    $('ending').hidden = Boolean(outcome || this.puzzle);
    $('draw').hidden = setup.mode !== 'local';
    this.armed = '';
    $('resign').textContent = 'Resign';
    $('draw').textContent = 'Agree to a draw';
  }

  private refreshNote(): void {
    const note = $('note');
    const button = (label: string, action: () => void, primary = false): HTMLElement =>
      el('button', { type: 'button', className: primary ? 'primary' : '', onclick: action }, label);
    const show = (kind: string, title: string, lines: string[], ...buttons: HTMLElement[]): void => {
      note.hidden = false;
      note.className = kind;
      note.replaceChildren(el('h2', {}, title), ...lines.map((l) => el('p', {}, l)), ...(buttons.length ? [el('div', { className: 'row' }, ...buttons)] : []));
    };

    if (this.puzzle) {
      const { index, solved, helped, correction } = this.puzzle;
      const p = PUZZLES[index]!;
      const leave = button('Back to game', () => this.leavePuzzles());
      if (solved) {
        const next = index + 1 < PUZZLES.length;
        show('good', 'Solved', [p.lesson], next ? button('Next puzzle', () => this.startPuzzle(index + 1), true) : button('Play a game', () => this.openNew(), true), leave);
      } else show('', p.title, [p.goal, correction, helped ? p.help : ''].filter(Boolean), leave);
      return;
    }
    const { outcome } = this.match;
    if (outcome && this.viewing === null && !this.endDismissed) {
      const o = describeOutcome(outcome);
      show(
        'good', o.title, [o.detail],
        button('New game', () => this.openNew(), true),
        button('Replay', () => {
          this.endDismissed = true;
          this.goTo(0);
          this.togglePlay();
        }),
      );
      return;
    }
    if (this.viewing !== null) {
      show('', 'Looking back', ['The live game is waiting for you.'], button('Back to latest move', () => this.goTo(null), true));
      return;
    }
    if (this.hint) {
      const { from, to, text } = this.hint;
      show('hint', `Try ${pieceName(this.shown.board[from]!)} to ${squareName(to)}`, [text], button('Dismiss', () => {
        this.hint = null;
        this.refreshMarks();
        this.refreshNote();
      }));
      return;
    }
    if (this.welcome) {
      show(
        '', 'Chess on nine boards', ['A queen can leave this board and attack your king from another one. Three short puzzles show how, or select a piece and start playing.'],
        button('Start the puzzles', () => this.startPuzzle(0), true),
        button('Just play', () => {
          this.welcome = false;
          this.rememberTutorial();
          this.refreshNote();
        }),
      );
      return;
    }
    note.hidden = true;
  }

  private refreshHistory(): void {
    const list = $('history');
    const { plies } = this.match;
    if (!plies.length) list.replaceChildren(el('li', { className: 'empty' }, 'No moves yet.'));
    else {
      list.replaceChildren(
        ...plies.map((p, i) => {
          const b = el(
            'button', { type: 'button', onclick: () => this.goTo(i + 1) },
            el('small', {}, String(i + 1)), el('i', { className: colorOf(p.piece) ? 'black' : '', title: COLOR_NAMES[colorOf(p.piece)] }), el('span', {}, p.text.text),
          );
          if (i + 1 === this.plyShown) b.setAttribute('aria-current', 'true');
          return el('li', {}, b);
        }),
      );
      const current = list.querySelector<HTMLElement>('[aria-current]');
      if (current && (current.offsetTop < list.scrollTop || current.offsetTop + 40 > list.scrollTop + list.clientHeight))
        list.scrollTop = current.offsetTop - list.clientHeight / 2;
    }
    const lost = this.match.capturedBy(this.plyShown);
    const rows = ([WHITE, BLACK] as Color[]).flatMap((c) => {
      if (!lost[c].length) return [];
      const tally = new Map<string, number>();
      for (const p of lost[c]) tally.set(pieceName(p), (tally.get(pieceName(p)) ?? 0) + 1);
      return [el('div', {}, `${COLOR_NAMES[c]} lost ${[...tally].map(([n, k]) => (k > 1 ? `${k} ${n}s` : n)).join(', ')}`)];
    });
    $('captured').replaceChildren(...rows);
    const at = this.plyShown;
    const set = (name: string, off: boolean): void => void (document.querySelector<HTMLButtonElement>(`[data-do="${name}"]`)!.disabled = off);
    const off = this.puzzle !== null;
    set('first', off || at === 0);
    set('back', off || at === 0);
    set('forward', off || at >= plies.length);
    set('last', off || at >= plies.length);
    set('play', off || !plies.length);
    $('play').ariaLabel = this.playing ? 'Pause' : 'Play moves';
    $('play').querySelector('path')!.setAttribute('d', this.playing ? 'M8 5v14M16 5v14' : 'M8 5l11 7-11 7z');
  }

  private buildTags(): void {
    for (let b = 0; b < 9; b++) {
      const tag = el('button', { type: 'button', onclick: () => this.setFocus(this.focus === b ? null : b) });
      this.tags.push(tag);
      $('tags').append(tag);
    }
  }

  private buildLevels(): void {
    for (const level of LEVELS) {
      const input = el('input', { type: 'radio', name: 'level', value: level, checked: level === 'easy' });
      input.defaultChecked = level === 'easy';
      $('levels').append(el('label', { className: 'pick' }, input, el('span', {}, LEVEL_INFO[level].name, el('small', {}, LEVEL_INFO[level].blurb))));
    }
  }

  private toast(text: string): void {
    const t = $('toast');
    t.textContent = text;
    t.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => t.classList.remove('show'), 2600 + text.length * 35);
  }

  /** Read out by screen readers without showing anything. */
  private announce(text: string): void {
    $('live').textContent = text;
  }

  // ---- Camera ---------------------------------------------------------------

  private setFocus(board: number | null): void {
    this.focus = board;
    this.view.setFocus(board ?? 'overview');
    $('overview').hidden = board === null;
    this.refreshMarks();
  }

  /** Seats the person on the near side of every table. */
  private faceHuman(): void {
    const { mode, human } = this.match.setup;
    this.view.setFlipped(!this.puzzle && mode === 'computer' && human === BLACK);
  }

  // ---- Commands -------------------------------------------------------------

  private load(match: Match): void {
    this.engine.cancel();
    this.stopPlaying();
    this.puzzle = null;
    this.viewing = null;
    this.match = match;
    this.welcome = this.endDismissed = false;
    this.cursor = -1;
    this.clearTransient();
    this.faceHuman();
    this.setFocus(null);
    this.view.setPosition(this.shown);
    this.save();
    this.refresh();
    this.think();
  }

  private undo(): void {
    if (this.puzzle) return this.startPuzzle(this.puzzle.index);
    if (!this.match.canUndo) {
      if (!this.match.setup.practice) this.toast('Undo is only available in practice games.');
      return;
    }
    this.engine.cancel();
    this.stopPlaying();
    this.viewing = null;
    this.match.undo();
    this.clearTransient();
    this.view.setPosition(this.shown);
    this.save();
    this.refresh();
    this.think();
  }

  private async askHint(): Promise<void> {
    if (this.puzzle) {
      this.puzzle.helped = true;
      this.refreshNote();
      return;
    }
    if (!this.canMove || this.hinting) return;
    if (!this.match.setup.practice) return this.toast('Hints are only available in practice games.');
    const pos = this.match.current;
    this.hinting = true;
    this.refreshStatus();
    const result = await this.engine.search(pos, 'hard', this.match.seen(), HINT_MS);
    if (!result || this.match.current !== pos || this.puzzle) return;
    this.hinting = false;
    this.select(-1);
    this.hint = { from: moveFrom(result.move), to: moveTo(result.move), text: explainHint(pos, result) };
    this.refresh();
  }

  private toggleAttack(): void {
    if (!this.attackLines().length) return this.toast('Nothing is attacked right now. Select one of your pieces to see attacks on it.');
    this.attackShown = !this.attackShown;
    this.refreshMarks();
  }

  /** Shows an earlier position, or the live one for null. */
  private goTo(ply: number | null, animate = false): void {
    if (this.puzzle) return;
    const { plies } = this.match;
    const next = ply === null || ply >= plies.length ? null : Math.max(0, ply);
    const from = this.plyShown;
    this.viewing = next;
    if (this.hinting) this.engine.cancel();
    this.clearTransient();
    if (animate && this.plyShown === from + 1) void this.view.animate(plies[from]!.move, this.shown);
    else this.view.setPosition(this.shown);
    this.refresh();
  }

  private togglePlay(): void {
    if (this.playing) {
      this.stopPlaying();
      this.refreshHistory();
      return;
    }
    if (this.puzzle || !this.match.plies.length) return;
    if (this.viewing === null) this.goTo(0);
    const step = (): void => {
      if (this.viewing === null) {
        this.stopPlaying();
        this.refreshHistory();
        return;
      }
      this.goTo(this.viewing + 1, true);
    };
    this.playing = window.setInterval(step, 1500);
    this.refreshHistory();
  }

  private stopPlaying(): void {
    clearInterval(this.playing);
    this.playing = 0;
  }

  // ---- Tutorial -------------------------------------------------------------

  private rememberTutorial(): void {
    this.settings.tutorialSeen = true;
    this.library.saveSettings(this.settings);
  }

  private startPuzzle(index: number): void {
    this.engine.cancel();
    this.stopPlaying();
    this.viewing = null;
    this.welcome = false;
    this.rememberTutorial();
    this.puzzle = { index, pos: puzzlePosition(PUZZLES[index]!), solved: false, helped: false, correction: '' };
    this.cursor = -1;
    this.clearTransient();
    this.faceHuman();
    this.setFocus(null);
    this.view.setPosition(this.shown);
    this.attackShown = this.shown.inCheck();
    this.thinking = false;
    this.refresh();
  }

  private playPuzzle(move: Move): void {
    const puzzle = this.puzzle!;
    const correction = PUZZLES[puzzle.index]!.judge(puzzle.pos, move);
    if (correction !== null) {
      puzzle.correction = correction;
      this.select(-1);
      this.refreshNote();
      this.toast(correction);
      return;
    }
    const after = puzzle.pos.clone();
    after.make(move);
    puzzle.pos = after;
    puzzle.solved = true;
    this.clearTransient();
    void this.view.animate(move, after);
    this.refresh();
  }

  private leavePuzzles(): void {
    this.load(this.match);
  }

  // ---- Dialogs --------------------------------------------------------------

  private openNew(): void {
    $<HTMLDialogElement>('dlg-new').showModal();
  }

  private startFromForm(form: HTMLFormElement): void {
    const data = new FormData(form);
    const setup: MatchSetup = {
      mode: data.get('mode') === 'local' ? 'local' : 'computer',
      human: data.get('color') === '1' ? BLACK : WHITE,
      level: (data.get('level') as Level | null) ?? 'easy',
      practice: data.get('practice') !== null,
    };
    this.load(new Match(setup));
  }

  private openMatches(): void {
    const list = $('match-list');
    const dialog = $<HTMLDialogElement>('dlg-matches');
    const describe = (r: MatchRecord): string =>
      r.mode === 'local' ? 'Two players' : `${COLOR_NAMES[r.human === BLACK ? BLACK : WHITE]} against ${LEVEL_INFO[r.level]?.name ?? 'computer'}`;
    const draw = (): void => {
      const records = this.library.matches().filter((r) => Array.isArray(r.moves) && r.moves.length > 0);
      if (!records.length) return list.replaceChildren(el('li', {}, el('div', {}, 'No saved matches yet. Your games appear here after the first move.')));
      list.replaceChildren(
        ...records.map((r) => {
          const current = r.id === this.match.id;
          const when = new Date(r.updatedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
          return el(
            'li', {},
            el('div', {}, describe(r), el('small', {}, `${plural(r.moves.length, 'move')}, ${when}${current ? ', open now' : ''}`)),
            el('button', {
              type: 'button',
              onclick: () => {
                try {
                  this.load(current ? this.match : Match.fromRecord(r));
                  dialog.close();
                } catch {
                  this.library.remove(r.id);
                  draw();
                  this.toast('That save could not be read, so it was removed.');
                }
              },
            }, 'Open'),
            !current && el('button', { type: 'button', ariaLabel: `Delete ${describe(r)}, ${when}`, onclick: () => (this.library.remove(r.id), draw()) }, 'Delete'),
          );
        }),
      );
    };
    draw();
    dialog.showModal();
  }

  private applySettings(): void {
    const { contrast, reducedMotion } = this.settings;
    const still = reducedMotion ?? this.deviceMotion.matches;
    this.view.reducedMotion = still;
    document.body.classList.toggle('still', still);
    this.view.setContrast(contrast / 100);
    $<HTMLInputElement>('contrast').value = String(contrast);
    $<HTMLSelectElement>('motion').value = reducedMotion === null ? 'auto' : reducedMotion ? 'reduce' : 'full';
  }

  /** Two-step buttons, so a stray tap cannot end a game. */
  private confirmThen(id: 'resign' | 'draw', question: string, action: () => void): void {
    if (this.armed !== id) {
      this.refreshStatus();
      this.armed = id;
      $(id).textContent = question;
      return;
    }
    this.engine.cancel();
    this.stopPlaying();
    this.viewing = null;
    action();
    this.endDismissed = false;
    this.clearTransient();
    this.view.setPosition(this.shown);
    this.save();
    this.thinking = false;
    this.refresh();
  }

  // ---- Input wiring ---------------------------------------------------------

  private bind(): void {
    const actions: Record<string, () => void> = {
      new: () => this.openNew(),
      learn: () => this.startPuzzle(0),
      matches: () => this.openMatches(),
      rules: () => $<HTMLDialogElement>('dlg-rules').showModal(),
      settings: () => $<HTMLDialogElement>('dlg-settings').showModal(),
      overview: () => this.setFocus(null),
      reset: () => this.view.resetCamera(),
      flip: () => {
        this.view.setFlipped(!this.view.layout.flipped);
        this.refreshMarks();
      },
      undo: () => this.undo(),
      hint: () => void this.askHint(),
      attack: () => this.toggleAttack(),
      moves: () => {
        const open = $('panel').classList.toggle('open');
        $('moves').ariaExpanded = String(open);
        $('history').scrollTop = $('history').scrollHeight;
      },
      first: () => this.step(0),
      back: () => this.step(this.plyShown - 1),
      forward: () => this.step(this.plyShown + 1),
      last: () => this.step(null),
      play: () => this.togglePlay(),
      resign: () =>
        this.confirmThen('resign', 'Really resign?', () =>
          this.match.resign(this.match.setup.mode === 'computer' ? this.match.setup.human : this.match.current.turn),
        ),
      draw: () => this.confirmThen('draw', 'Both agree?', () => this.match.agreeDraw()),
    };
    document.addEventListener('click', (e) => {
      const name = (e.target as Element).closest<HTMLElement>('[data-do]')?.dataset.do;
      if (name) actions[name]?.();
    });

    const dialog = $<HTMLDialogElement>('dlg-new');
    const form = dialog.querySelector('form')!;
    const sync = (): void => void ($('cpu-options').hidden = new FormData(form).get('mode') === 'local');
    form.addEventListener('change', sync);
    dialog.addEventListener('close', () => {
      if (dialog.returnValue === 'start') this.startFromForm(form);
      dialog.returnValue = '';
    });

    $('contrast').addEventListener('input', (e) => {
      this.settings.contrast = Number((e.target as HTMLInputElement).value);
      this.library.saveSettings(this.settings);
      this.applySettings();
    });
    $('motion').addEventListener('change', (e) => {
      const v = (e.target as HTMLSelectElement).value;
      this.settings.reducedMotion = v === 'auto' ? null : v === 'reduce';
      this.library.saveSettings(this.settings);
      this.applySettings();
    });
    this.deviceMotion.addEventListener('change', () => this.applySettings());
    document.addEventListener('keydown', (e) => this.onKey(e));
  }

  private step(ply: number | null): void {
    this.stopPlaying();
    this.goTo(ply, true);
  }

  private onKey(e: KeyboardEvent): void {
    if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]')) return;
    const target = e.target as HTMLElement;
    if (target.matches('input, select, textarea')) return;
    const onButton = target.matches('button');
    const flip = this.view.layout.flipped ? -1 : 1;
    const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
    const arrow = arrows[e.key];
    if (arrow && target !== $('history')) {
      const [dx, dy] = arrow;
      if (e.shiftKey) this.moveCursor(0, 0, dx, -dy);
      else this.moveCursor(dx * flip, dy * flip, 0, 0);
    } else if ((e.key === 'Enter' || e.key === ' ') && !onButton) {
      if (this.cursor < 0) this.moveCursor(0, 0, 0, 0);
      else this.activate(this.cursor);
    } else if (e.key === 'Escape') {
      if (this.selected >= 0) this.select(-1);
      else this.setFocus(null);
    } else if (/^[1-9]$/.test(e.key)) this.setFocus(Number(e.key) - 1);
    else {
      const command: Record<string, () => void> = {
        o: () => this.setFocus(null),
        r: () => this.view.resetCamera(),
        a: () => this.toggleAttack(),
        h: () => void this.askHint(),
        u: () => this.undo(),
        n: () => this.nextUseful(),
        ',': () => this.step(this.plyShown - 1),
        '.': () => this.step(this.plyShown + 1),
      };
      const run = command[e.key.toLowerCase()];
      if (!run) return;
      run();
    }
    e.preventDefault();
  }

  private moveCursor(dx: number, dy: number, dz: number, dw: number): void {
    const clamp = (v: number, max: number): number => Math.min(max, Math.max(0, v));
    let s = this.cursor;
    if (s < 0) s = this.selected >= 0 ? this.selected : makeSquare(4, this.shown.turn ? 6 : 1, 1, 1);
    else s = makeSquare(clamp(xOf(s) + dx, 7), clamp(yOf(s) + dy, 7), clamp(zOf(s) + dz, 2), clamp(wOf(s) + dw, 2));
    this.placeCursor(s);
  }

  /** Cycles through legal destinations, or through pieces that can move. */
  private nextUseful(): void {
    const pos = this.shown;
    const list = this.selected >= 0
      ? this.moves.map(moveTo)
      : [...pos.lists[pos.turn].slice(0, pos.counts[pos.turn])].filter((s) => pos.legalFrom(s).length);
    const order = [...new Set(list)].sort((a, b) => a - b);
    if (order.length) this.placeCursor(order.find((s) => s > this.cursor) ?? order[0]!);
  }

  private placeCursor(s: Square): void {
    this.cursor = s;
    if (this.focus !== null && this.focus !== boardOf(s)) this.setFocus(boardOf(s));
    this.refreshMarks();
    this.hovered = s;
    this.previewTo(s);
    if (!$('tip').hidden) {
      const { x, y } = this.view.project(this.view.layout.square(s));
      const r = $('stage').getBoundingClientRect();
      this.onHover(s, x + r.left, y + r.top);
    }
    const p = this.shown.board[s]!;
    const legal = this.moves.some((m) => moveTo(m) === s);
    this.announce(`${squareName(s)}, ${p ? `${COLOR_NAMES[colorOf(p)]} ${pieceName(p)}` : 'empty'}${legal ? ', legal destination' : ''}`);
  }
}

