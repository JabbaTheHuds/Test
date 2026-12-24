import { boardName, boardOf, xOf, yOf, type Square } from '../engine/geometry';
import { colorOf, KING, typeOf, type Position } from '../engine/position';
import { $, el } from './dom';

export interface MiniState {
  pos: Position;
  focus: number;
  flipped: boolean;
  quiet: Square[];
  captures: Square[];
  counts: number[];
  /** Attacked king and its attackers, or empty. */
  danger: Square[];
  selected: Square;
  cursor: Square;
}

const CELL = 14;
const SIZE = CELL * 8;

/** The 3 by 3 map shown in close view: pieces, checks and legal destinations. */
export class MiniGrid {
  private readonly root = $('mini');
  private readonly cells: { button: HTMLButtonElement; ctx: CanvasRenderingContext2D; badge: HTMLElement }[] = [];

  constructor(onPick: (board: number) => void) {
    for (let b = 0; b < 9; b++) {
      const canvas = el('canvas', { width: SIZE, height: SIZE });
      const badge = el('b');
      const button = el('button', { type: 'button', onclick: () => onPick(b) }, canvas, badge);
      this.cells.push({ button, badge, ctx: canvas.getContext('2d')! });
      this.root.append(button);
    }
  }

  hide(): void {
    this.root.hidden = true;
  }

  draw(s: MiniState): void {
    this.root.hidden = false;
    const place = (sq: Square): [number, number] => {
      const x = s.flipped ? 7 - xOf(sq) : xOf(sq);
      const y = s.flipped ? yOf(sq) : 7 - yOf(sq);
      return [x * CELL, y * CELL];
    };
    this.cells.forEach(({ button, badge, ctx }, b) => {
      const danger = s.danger.some((d) => boardOf(d) === b);
      button.className = `${b === s.focus ? 'on' : ''} ${danger ? 'check' : ''}`;
      button.ariaLabel = `Show board ${boardName(b)}${s.counts[b] ? `, ${s.counts[b]} legal destinations` : ''}${danger ? ', part of a check' : ''}`;
      badge.textContent = s.counts[b] ? String(s.counts[b]) : '';
      badge.hidden = !s.counts[b];
      const parity = (b % 3) + Math.floor(b / 3);
      for (let sq = b * 64; sq < b * 64 + 64; sq++) {
        const [x, y] = place(sq);
        ctx.fillStyle = (xOf(sq) + yOf(sq) + parity) % 2 ? '#5b6985' : '#333f5c';
        ctx.fillRect(x, y, CELL, CELL);
        const p = s.pos.board[sq]!;
        if (!p) continue;
        ctx.fillStyle = colorOf(p) ? '#0c1c6b' : '#fff3d8';
        ctx.strokeStyle = colorOf(p) ? '#a9bcff' : '#3a2f1a';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        if (typeOf(p) === KING) ctx.rect(x + 2, y + 2, CELL - 4, CELL - 4);
        else ctx.arc(x + CELL / 2, y + CELL / 2, CELL / 2 - 2.5, 0, 7);
        ctx.fill();
        ctx.stroke();
      }
      const mark = (list: Square[], color: string, draw: (x: number, y: number) => void): void => {
        ctx.fillStyle = ctx.strokeStyle = color;
        ctx.lineWidth = 3;
        for (const sq of list) if (sq >= 0 && boardOf(sq) === b) draw(...place(sq));
      };
      const box = (x: number, y: number): void => ctx.strokeRect(x + 1, y + 1, CELL - 2, CELL - 2);
      mark(s.quiet, '#5ff0dc', (x, y) => ctx.fillRect(x + 4, y + 4, 6, 6));
      mark(s.captures, '#ffb14a', box);
      mark(s.danger, '#ff4b4b', box);
      mark([s.selected], '#5ff0dc', box);
      mark([s.cursor], '#ffffff', box);
    });
  }
}
