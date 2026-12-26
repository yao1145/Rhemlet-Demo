/** Dependency-free, deterministic Tetris engine (pure data in/out). */

export const TETRIS_PIECES = ['I', 'O', 'T', 'S', 'Z', 'J', 'L'] as const;
export type TetrisPiece = (typeof TETRIS_PIECES)[number];
export type TetrisCell = TetrisPiece | null;
export type TetrisStatus = 'playing' | 'paused' | 'over';

export interface TetrisOptions {
  readonly width: number;
  readonly height: number;
  readonly seed: number;
}

export interface ActivePiece {
  readonly type: TetrisPiece;
  readonly rotation: number;
  readonly x: number;
  readonly y: number;
}

export interface TetrisState {
  readonly width: number;
  readonly height: number;
  readonly seed: number;
  readonly board: readonly (readonly TetrisCell[])[];
  readonly active: ActivePiece | null;
  readonly queue: readonly TetrisPiece[];
  readonly rng: number;
  readonly score: number;
  readonly lines: number;
  readonly level: number;
  readonly moves: number;
  readonly status: TetrisStatus;
}

type Matrix = readonly (readonly number[])[];

const BASE_SHAPES: Record<TetrisPiece, Matrix> = {
  I: [[0, 0, 0, 0], [1, 1, 1, 1], [0, 0, 0, 0], [0, 0, 0, 0]],
  O: [[1, 1], [1, 1]],
  T: [[0, 1, 0], [1, 1, 1], [0, 0, 0]],
  S: [[0, 1, 1], [1, 1, 0], [0, 0, 0]],
  Z: [[1, 1, 0], [0, 1, 1], [0, 0, 0]],
  J: [[1, 0, 0], [1, 1, 1], [0, 0, 0]],
  L: [[0, 0, 1], [1, 1, 1], [0, 0, 0]],
};

const LINE_SCORES = [0, 100, 300, 500, 800] as const;
const KICKS = [0, -1, 1, -2, 2] as const;

const rotateMatrix = (matrix: Matrix): Matrix =>
  matrix.map((_, row) => matrix.map((_, col) => matrix[matrix.length - 1 - col][row]));

function rotationsOf(matrix: Matrix): readonly Matrix[] {
  const rotations: Matrix[] = [matrix];
  for (let i = 1; i < 4; i += 1) rotations.push(rotateMatrix(rotations[i - 1]));
  return rotations;
}

const ROTATIONS = Object.fromEntries(
  TETRIS_PIECES.map((piece) => [piece, rotationsOf(BASE_SHAPES[piece])]),
) as Record<TetrisPiece, readonly Matrix[]>;

const clampInt = (value: number, min: number, max: number, fallback: number): number =>
  Math.max(min, Math.min(max, Number.isFinite(value) ? Math.round(value) : fallback));

/** Mulberry32: tiny 32-bit seeded PRNG. */
function nextRandom(state: number): { value: number; state: number } {
  const next = (state + 0x6d2b79f5) >>> 0;
  let mixed = Math.imul(next ^ (next >>> 15), next | 1);
  mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
  return { value: ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296, state: next };
}

function shuffledBag(state: number): { pieces: TetrisPiece[]; state: number } {
  const pieces: TetrisPiece[] = [...TETRIS_PIECES];
  let current = state;
  for (let i = pieces.length - 1; i > 0; i -= 1) {
    const rand = nextRandom(current);
    current = rand.state;
    const j = Math.floor(rand.value * (i + 1));
    [pieces[i], pieces[j]] = [pieces[j], pieces[i]];
  }
  return { pieces, state: current };
}

const emptyRows = (width: number, height: number): TetrisCell[][] =>
  Array.from({ length: height }, () => Array<TetrisCell>(width).fill(null));

const matrixFor = (piece: ActivePiece): Matrix => ROTATIONS[piece.type][piece.rotation % 4];

function stampPiece(board: TetrisCell[][], piece: ActivePiece): TetrisCell[][] {
  const matrix = matrixFor(piece);
  const height = board.length;
  const width = board[0]?.length ?? 0;
  for (let r = 0; r < matrix.length; r += 1) {
    for (let c = 0; c < matrix[r].length; c += 1) {
      if (matrix[r][c] === 0) continue;
      const y = piece.y + r;
      const x = piece.x + c;
      if (y >= 0 && y < height && x >= 0 && x < width) board[y][x] = piece.type;
    }
  }
  return board;
}

function collides(board: readonly (readonly TetrisCell[])[], width: number, height: number, piece: ActivePiece): boolean {
  const matrix = matrixFor(piece);
  return matrix.some((row, r) => row.some((cell, c) => {
    if (cell === 0) return false;
    const x = piece.x + c;
    const y = piece.y + r;
    return x < 0 || x >= width || y >= height || (y >= 0 && board[y][x] !== null);
  }));
}

function spawn(state: TetrisState): TetrisState {
  let { queue, rng } = state;
  while (queue.length < 5) {
    const bag = shuffledBag(rng);
    queue = [...queue, ...bag.pieces];
    rng = bag.state;
  }
  const [type, ...rest] = queue;
  const active: ActivePiece = {
    type,
    rotation: 0,
    x: Math.floor((state.width - ROTATIONS[type][0].length) / 2),
    y: 0,
  };
  const next: TetrisState = { ...state, active, queue: rest, rng };
  return collides(state.board, state.width, state.height, active)
    ? { ...next, active: null, status: 'over' }
    : next;
}

function lock(state: TetrisState): TetrisState {
  if (!state.active) return state;
  const board = stampPiece(state.board.map((row) => [...row]), state.active);
  const remaining = board.filter((row) => row.some((cell) => cell === null));
  const cleared = board.length - remaining.length;
  const nextBoard = cleared === 0 ? board : [...emptyRows(board[0].length, cleared), ...remaining];
  const lines = state.lines + cleared;
  return spawn({
    ...state,
    board: nextBoard,
    active: null,
    lines,
    level: 1 + Math.floor(lines / 10),
    score: state.score + (LINE_SCORES[cleared] ?? 0) * state.level,
  });
}

function stepDown(state: TetrisState, soft: boolean): TetrisState {
  if (state.status !== 'playing' || !state.active) return state;
  const moved: ActivePiece = { ...state.active, y: state.active.y + 1 };
  if (!collides(state.board, state.width, state.height, moved)) {
    return soft ? { ...state, active: moved, moves: state.moves + 1, score: state.score + 1 } : { ...state, active: moved };
  }
  const locked = lock(state);
  return soft ? { ...locked, moves: state.moves + 1 } : locked;
}

export function createTetrisState(options: TetrisOptions): TetrisState {
  const width = clampInt(options.width, 6, 14, 10);
  const height = clampInt(options.height, 12, 24, 20);
  const seed = clampInt(options.seed, 0, 99999, 7);
  const bag = shuffledBag(seed);
  return spawn({
    width, height, seed,
    board: emptyRows(width, height),
    active: null,
    queue: bag.pieces,
    rng: bag.state,
    score: 0, lines: 0, level: 1, moves: 0, status: 'playing',
  });
}

/** One gravity step: move down, or lock the piece and spawn the next one. */
export const tick = (state: TetrisState): TetrisState => stepDown(state, false);
export const softDrop = (state: TetrisState): TetrisState => stepDown(state, true);

export function shift(state: TetrisState, direction: -1 | 1): TetrisState {
  if (state.status !== 'playing' || !state.active) return state;
  const moved: ActivePiece = { ...state.active, x: state.active.x + direction };
  return collides(state.board, state.width, state.height, moved)
    ? state
    : { ...state, active: moved, moves: state.moves + 1 };
}

export function rotate(state: TetrisState): TetrisState {
  if (state.status !== 'playing' || !state.active) return state;
  const rotation = (state.active.rotation + 1) % 4;
  for (const offset of KICKS) {
    const candidate: ActivePiece = { ...state.active, rotation, x: state.active.x + offset };
    if (!collides(state.board, state.width, state.height, candidate)) {
      return { ...state, active: candidate, moves: state.moves + 1 };
    }
  }
  return state;
}

export function hardDrop(state: TetrisState): TetrisState {
  if (state.status !== 'playing' || !state.active) return state;
  let active = state.active;
  let distance = 0;
  while (!collides(state.board, state.width, state.height, { ...active, y: active.y + 1 })) {
    active = { ...active, y: active.y + 1 };
    distance += 1;
  }
  return lock({ ...state, active, moves: state.moves + 1, score: state.score + distance * 2 });
}

export const togglePause = (state: TetrisState): TetrisState =>
  state.status === 'over' ? state : { ...state, status: state.status === 'playing' ? 'paused' : 'playing' };

export const restart = (state: TetrisState): TetrisState =>
  createTetrisState({ width: state.width, height: state.height, seed: state.seed });

/** Board plus the active piece, ready for rendering and for tests. */
export function renderBoard(state: TetrisState): readonly (readonly TetrisCell[])[] {
  const board = state.board.map((row) => [...row]);
  return state.active ? stampPiece(board, state.active) : board;
}

/** Shape cells of the next pieces, for the preview panel. */
export const previewCells = (piece: TetrisPiece): readonly (readonly boolean[])[] =>
  ROTATIONS[piece][0].map((row) => row.map((cell) => cell === 1));

/** Boolean shape of a placed piece, for render overlays. */
export const pieceMatrix = (piece: ActivePiece): readonly (readonly boolean[])[] =>
  matrixFor(piece).map((row) => row.map((cell) => cell === 1));
