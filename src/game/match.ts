import { hashOf } from '../ai/search';
import { LEVELS, type Level } from '../ai/players';
import { BLACK, colorOf, moveFrom, moveTo, other, Position, typeOf, WHITE, type Color, type Move, type Piece } from '../engine/position';
import { describeMove, outcomeOf, type MoveText, type Outcome } from '../engine/rules';

export interface MatchSetup {
  mode: 'local' | 'computer';
  /** The person's color. Only used against the computer. */
  human: Color;
  level: Level;
  /** Practice games allow undo and hints. */
  practice: boolean;
}

/** What gets saved. The rest is rebuilt by replaying the moves. */
export interface MatchRecord extends MatchSetup {
  version: 1;
  id: string;
  createdAt: number;
  updatedAt: number;
  moves: Move[];
  /** Endings that the position alone cannot show. */
  ended?: { kind: 'resignation'; winner: Color } | { kind: 'agreement' };
}

export interface Ply {
  move: Move;
  piece: Piece;
  captured: Piece;
  text: MoveText;
}

/** One game: positions after every ply, plus outcome, undo and serialization. */
export class Match {
  readonly positions: Position[] = [Position.start()];
  readonly plies: Ply[] = [];
  outcome: Outcome | null = null;
  updatedAt = Date.now();

  constructor(
    readonly setup: MatchSetup,
    readonly id: string = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    readonly createdAt: number = Date.now(),
  ) {}

  get current(): Position {
    return this.positions[this.positions.length - 1]!;
  }

  /** True when the computer should be choosing a move. */
  get computerToMove(): boolean {
    return !this.outcome && this.setup.mode === 'computer' && this.current.turn !== this.setup.human;
  }

  repeats(): number {
    const now = this.current;
    const key = now.key();
    return this.positions.filter((p) => p.lo === now.lo && p.hi === now.hi && p.key() === key).length;
  }

  /** Hashes of every position so far, so the computer can see repetitions coming. */
  seen(): string[] {
    return this.positions.map(hashOf);
  }

  play(move: Move): Ply {
    if (this.outcome) throw new Error('The match is over');
    const before = this.current;
    if (!before.legalFrom(moveFrom(move)).includes(move)) throw new Error(`Illegal move ${move}`);
    const next = before.clone();
    next.make(move);
    const ply: Ply = {
      move,
      piece: before.board[moveFrom(move)]!,
      captured: before.board[moveTo(move)]!,
      text: describeMove(before, move),
    };
    this.plies.push(ply);
    this.positions.push(next);
    this.outcome = outcomeOf(next, this.repeats());
    this.updatedAt = Date.now();
    return ply;
  }

  get canUndo(): boolean {
    return this.setup.practice && this.undoCount() > 0;
  }

  /** Against the computer, undo goes back to the person's own last decision. */
  private undoCount(): number {
    const n = this.plies.length;
    if (this.setup.mode === 'local') return Math.min(n, 1);
    const count = this.current.turn === this.setup.human ? 2 : 1;
    return n >= count ? count : 0;
  }

  undo(): boolean {
    if (!this.canUndo) return false;
    for (let i = this.undoCount(); i > 0; i--) {
      this.plies.pop();
      this.positions.pop();
    }
    this.outcome = null;
    this.updatedAt = Date.now();
    return true;
  }

  resign(color: Color): void {
    if (!this.outcome) this.outcome = { kind: 'resignation', winner: other(color) };
    this.updatedAt = Date.now();
  }

  agreeDraw(): void {
    if (!this.outcome) this.outcome = { kind: 'agreement' };
    this.updatedAt = Date.now();
  }

  /** Pieces taken up to a ply, grouped by the color that lost them. */
  capturedBy(ply: number): [Piece[], Piece[]] {
    const lost: [Piece[], Piece[]] = [[], []];
    for (const { captured } of this.plies.slice(0, ply)) if (captured) lost[colorOf(captured)].push(captured);
    for (const l of lost) l.sort((a, b) => typeOf(b) - typeOf(a));
    return lost;
  }

  toRecord(): MatchRecord {
    const record: MatchRecord = {
      ...this.setup,
      version: 1,
      id: this.id,
      createdAt: this.createdAt,
      updatedAt: this.updatedAt,
      moves: this.plies.map((p) => p.move),
    };
    if (this.outcome?.kind === 'resignation') record.ended = { kind: 'resignation', winner: this.outcome.winner };
    if (this.outcome?.kind === 'agreement') record.ended = { kind: 'agreement' };
    return record;
  }

  /** Rebuilds a saved match, replaying (and so re-checking) every move. */
  static fromRecord(data: unknown): Match {
    const r = data as MatchRecord;
    if (!r || r.version !== 1 || typeof r.id !== 'string' || !Array.isArray(r.moves)) throw new Error('Unreadable save');
    const match = new Match(
      {
        mode: r.mode === 'computer' ? 'computer' : 'local',
        human: r.human === BLACK ? BLACK : WHITE,
        level: LEVELS.includes(r.level) ? r.level : 'easy',
        practice: Boolean(r.practice),
      },
      r.id,
      Number(r.createdAt) || Date.now(),
    );
    for (const m of r.moves) match.play(m);
    if (!match.outcome && r.ended?.kind === 'agreement') match.outcome = { kind: 'agreement' };
    if (!match.outcome && r.ended?.kind === 'resignation')
      match.outcome = { kind: 'resignation', winner: r.ended.winner === BLACK ? BLACK : WHITE };
    match.updatedAt = Number(r.updatedAt) || Date.now();
    return match;
  }
}
