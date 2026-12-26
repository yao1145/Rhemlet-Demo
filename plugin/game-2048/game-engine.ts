/** Dependency-free, deterministic 2048 engine (pure data in/out). */

export type Direction2048 = 'left' | 'right' | 'up' | 'down';
export type Game2048Status = 'playing' | 'won' | 'over';

export interface Cell2048 {
  readonly row: number;
  readonly column: number;
}

export interface Game2048Options {
  readonly size: number;
  readonly seed: number;
  readonly target: number;
}

export interface Game2048State {
  readonly size: number;
  readonly seed: number;
  readonly target: number;
  /** Row-major values; `0` means an empty cell. */
  readonly board: readonly (readonly number[])[];
  readonly score: number;
  readonly moves: number;
  readonly status: Game2048Status;
  readonly rng: number;
  readonly spawned: readonly Cell2048[];
  readonly merged: readonly Cell2048[];
}

const TWO_PROBABILITY = 0.9;
const DIRECTIONS: readonly Direction2048[] = ['left', 'right', 'up', 'down'];

const clampInt = (value: number, min: number, max: number, fallback: number): number =>
  Math.max(min, Math.min(max, Number.isFinite(value) ? Math.round(value) : fallback));

/** Mulberry32: tiny 32-bit seeded PRNG. */
function nextRandom(state: number): { value: number; state: number } {
  const next = (state + 0x6d2b79f5) >>> 0;
  let mixed = Math.imul(next ^ (next >>> 15), next | 1);
  mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
  return { value: ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296, state: next };
}

const sameBoard = (a: readonly (readonly number[])[], b: readonly (readonly number[])[]): boolean =>
  a.every((row, y) => row.every((cell, x) => cell === b[y][x]));

const highestTile = (board: readonly (readonly number[])[]): number =>
  board.reduce((max, row) => Math.max(max, ...row), 0);

/** Coordinates of one line in traversal order: far edge first. */
const lineCoordinates = (size: number, direction: Direction2048, index: number): Cell2048[] =>
  Array.from({ length: size }, (_, offset) => {
    const rev = size - 1 - offset;
    if (direction === 'left') return { row: index, column: offset };
    if (direction === 'right') return { row: index, column: rev };
    if (direction === 'up') return { row: offset, column: index };
    return { row: rev, column: index };
  });

/** Collapse one line toward its far edge, merging each tile at most once. */
function collapseLine(values: readonly number[]): { values: number[]; score: number; mergedAt: number[] } {
  const collapsed: { value: number; merged: boolean }[] = [];
  const mergedAt: number[] = [];
  let score = 0;
  for (const value of values) {
    if (value === 0) continue;
    const prev = collapsed[collapsed.length - 1];
    if (prev && prev.value === value && !prev.merged) {
      prev.value *= 2;
      prev.merged = true;
      score += prev.value;
      mergedAt.push(collapsed.length - 1);
    } else {
      collapsed.push({ value, merged: false });
    }
  }
  const result = collapsed.map((tile) => tile.value);
  while (result.length < values.length) result.push(0);
  return { values: result, score, mergedAt };
}

/** True when at least one direction would change the board. */
export function canMove(board: readonly (readonly number[])[]): boolean {
  const size = board.length;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const cell = board[y][x];
      if (cell === 0 || (x + 1 < size && cell === board[y][x + 1]) || (y + 1 < size && cell === board[y + 1][x])) {
        return true;
      }
    }
  }
  return false;
}

function addRandomTile(board: number[][], size: number, rng: number): { rng: number; cell: Cell2048 | null } {
  const empties: Cell2048[] = [];
  for (let row = 0; row < size; row += 1) {
    for (let column = 0; column < size; column += 1) {
      if (board[row][column] === 0) empties.push({ row, column });
    }
  }
  if (empties.length === 0) return { rng, cell: null };
  const idx = nextRandom(rng);
  const pick = empties[Math.floor(idx.value * empties.length)];
  const val = nextRandom(idx.state);
  board[pick.row][pick.column] = val.value < TWO_PROBABILITY ? 2 : 4;
  return { rng: val.state, cell: pick };
}

/** Create a fresh game with two starting tiles. */
export function createGameState(options: Game2048Options): Game2048State {
  const size = clampInt(options.size, 3, 6, 4);
  const target = clampInt(options.target, 8, 131072, 2048);
  const seed = clampInt(options.seed, 0, 99999, 7);
  const board = Array.from({ length: size }, () => Array<number>(size).fill(0));
  const first = addRandomTile(board, size, seed);
  const second = addRandomTile(board, size, first.rng);
  const status: Game2048Status = highestTile(board) >= target ? 'won' : canMove(board) ? 'playing' : 'over';
  return {
    size, seed, target, board, score: 0, moves: 0, status,
    rng: second.rng,
    spawned: [first.cell, second.cell].filter((cell): cell is Cell2048 => cell !== null),
    merged: [],
  };
}

/** Apply one move; returns the same state object if nothing changes. */
export function move(state: Game2048State, direction: Direction2048): Game2048State {
  if (state.status === 'over' || !DIRECTIONS.includes(direction)) return state;
  const { size } = state;
  const board = state.board.map((row) => [...row]);
  const merged: Cell2048[] = [];
  let score = 0;

  for (let index = 0; index < size; index += 1) {
    const coords = lineCoordinates(size, direction, index);
    const collapsed = collapseLine(coords.map(({ row, column }) => state.board[row][column]));
    score += collapsed.score;
    for (const pos of collapsed.mergedAt) merged.push(coords[pos]);
    coords.forEach(({ row, column }, pos) => { board[row][column] = collapsed.values[pos]; });
  }
  if (sameBoard(state.board, board)) return state;

  const spawnedTile = addRandomTile(board, size, state.rng);
  const status: Game2048Status = !canMove(board) ? 'over'
    : highestTile(board) >= state.target || state.status === 'won' ? 'won'
    : 'playing';
  return {
    ...state, board, status, merged,
    score: state.score + score,
    moves: state.moves + 1,
    rng: spawnedTile.rng,
    spawned: spawnedTile.cell ? [spawnedTile.cell] : [],
  };
}

/** Restart with the same size, target and seed. */
export const restart = (state: Game2048State): Game2048State =>
  createGameState({ size: state.size, seed: state.seed, target: state.target });

/** Data attribute friendly label for a tile value. */
export const tileTier = (value: number): string =>
  value === 0 ? 'empty' : value > 2048 ? 'super' : String(value);
