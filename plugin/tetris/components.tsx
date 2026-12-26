import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { defineReactComponentPackage, type LocalComponentContext } from '@rhemlet/engine/react';
import { useTicker, useComponentState } from '@rhemlet/engine/react/runtime';
import { tetris } from './manifests';
import {
  TETRIS_PIECES, createTetrisState, hardDrop, pieceMatrix, previewCells, renderBoard,
  restart, rotate, shift, softDrop, tick, togglePause,
  type ActivePiece, type TetrisCell, type TetrisPiece, type TetrisState,
} from './tetris-engine';

interface TetrisOptions { readonly width: number; readonly height: number; readonly seed: number; }

const numberProp = (ctx: LocalComponentContext, name: string, fallback: number, min: number, max: number): number => {
  const raw = ctx.props[name];
  return Math.max(min, Math.min(max, Math.round(typeof raw === 'number' && Number.isFinite(raw) ? raw : fallback)));
};

const readOptions = (ctx: LocalComponentContext): TetrisOptions => ({
  width: numberProp(ctx, 'width', 10, 6, 14),
  height: numberProp(ctx, 'height', 20, 12, 24),
  seed: numberProp(ctx, 'seed', 7, 0, 99999),
});

const readLabel = (ctx: LocalComponentContext): string =>
  typeof ctx.props.label === 'string' && ctx.props.label.length > 0 ? ctx.props.label : 'Tetris';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isFiniteNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isPiece = (v: unknown): v is TetrisPiece => typeof v === 'string' && (TETRIS_PIECES as readonly string[]).includes(v);
const isCell = (v: unknown): v is TetrisCell => v === null || isPiece(v);
const isActivePiece = (v: unknown): v is ActivePiece =>
  isRecord(v) && isPiece(v.type) && Number.isInteger(v.rotation) && Number.isInteger(v.x) && Number.isInteger(v.y);

function isTetrisState(value: unknown): value is TetrisState {
  if (!isRecord(value)) return false;
  const { width, height, seed, board, active, queue, rng, score, lines, level, moves, status } = value;
  return Number.isInteger(width) && (width as number) >= 6 && (width as number) <= 14
    && Number.isInteger(height) && (height as number) >= 12 && (height as number) <= 24
    && isFiniteNum(seed)
    && Array.isArray(board) && board.length === height
    && board.every(row => Array.isArray(row) && row.length === width && row.every(isCell))
    && (active === null || isActivePiece(active))
    && Array.isArray(queue) && queue.every(isPiece)
    && [rng, score, lines, level, moves].every(isFiniteNum)
    && (status === 'playing' || status === 'paused' || status === 'over');
}

function activeIndices(piece: ActivePiece | null, width: number, height: number): ReadonlySet<number> {
  const indices = new Set<number>();
  if (!piece) return indices;
  pieceMatrix(piece).forEach((row, dy) => row.forEach((filled, dx) => {
    const x = piece.x + dx;
    const y = piece.y + dy;
    if (filled && x >= 0 && x < width && y >= 0 && y < height) indices.add(y * width + x);
  }));
  return indices;
}

function trimPreview(rows: readonly (readonly boolean[])[]): readonly (readonly boolean[])[] {
  const filled = rows.filter(row => row.some(Boolean));
  if (!filled.length) return filled;
  let first = Infinity, last = -1;
  for (const row of filled) row.forEach((v, x) => { if (v) { first = Math.min(first, x); last = Math.max(last, x); } });
  return filled.map(row => row.slice(first, last + 1));
}

const ICON_PATHS = {
  left: 'M19 12H5M11 18l-6-6 6-6',
  right: 'M5 12h14M13 6l6 6-6 6',
  rotate: 'M21 3v5h-5M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8',
  down: 'M12 5v14M6 13l6 6 6-6',
  drop: 'M7 6l5 5 5-5M7 13l5 5 5-5',
} as const;

const KEY_ACTIONS: Record<string, (state: TetrisState) => TetrisState> = {
  ArrowLeft: s => shift(s, -1), ArrowRight: s => shift(s, 1), ArrowDown: softDrop,
  ArrowUp: rotate, x: rotate, X: rotate, ' ': hardDrop,
  p: togglePause, P: togglePause, r: restart, R: restart,
};

const Icon = ({ path }: { readonly path: keyof typeof ICON_PATHS }) => (
  <svg className="rhm-tetris-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={ICON_PATHS[path]} />
  </svg>
);

function BoardView({ board, width, interactive, label, tabIndex, active, onKeyDown }: {
  readonly board: readonly (readonly TetrisCell[])[];
  readonly width: number;
  readonly interactive: boolean;
  readonly label: string;
  readonly tabIndex: number;
  readonly active?: ReadonlySet<number>;
  readonly onKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void;
}) {
  return (
    <div className="rhm-tetris-board" data-tetris-board role="grid" aria-label={label}
      aria-readonly={interactive ? undefined : true} tabIndex={tabIndex} onKeyDown={onKeyDown}
      style={{ gridTemplateColumns: `repeat(${width}, var(--rhm-tetris-cell))` }}>
      {board.map((row, y) => (
        <div className="rhm-tetris-row" role="row" key={y}>
          {row.map((cell, x) => (
            <span key={x} className="rhm-tetris-cell" role="gridcell" aria-label={cell ?? ''}
              data-tetris-cell={cell ?? 'empty'} data-piece={cell ?? undefined}
              data-active={cell !== null && active?.has(y * width + x) ? 'true' : undefined} />
          ))}
        </div>
      ))}
    </div>
  );
}

const statusText = (ctx: LocalComponentContext, status: TetrisState['status']): string =>
  status === 'playing' ? ctx.locale.t('Playing', '进行中')
    : status === 'paused' ? ctx.locale.t('Paused', '已暂停')
    : ctx.locale.t('Game over', '已结束');

export function Tetris(context: LocalComponentContext) {
  const options = readOptions(context);
  const label = readLabel(context);
  const speed = numberProp(context, 'speed', 600, 100, 2000);
  const debug = context.props.debug === true;
  const locked = context.disabled;

  const { value: game, setValue } = useComponentState<TetrisState>(context, {
    initial: () => createTetrisState(options),
    validate: (v): v is TetrisState => isTetrisState(v) && v.width === options.width && v.height === options.height && v.seed === options.seed,
    version: 1,
    autoSave: context.props['save-progress'] !== false,
  });
  const gameRef = useRef(game);
  gameRef.current = game;
  const updateGame = (next: TetrisState | ((prev: TetrisState) => TetrisState)) =>
    setValue(typeof next === 'function' ? next(gameRef.current) : next);
  const [exploded, setExploded] = useState(false);

  const signature = `${options.width}:${options.height}:${options.seed}`;
  const signatureRef = useRef(signature);
  useEffect(() => {
    if (signatureRef.current !== signature) { signatureRef.current = signature; updateGame(createTetrisState(options)); }
  }, [signature, options.width, options.height, options.seed]);

  useTicker(context, speed, () => updateGame(tick), {
    enabled: !locked && context.visible && game.status === 'playing',
    background: 'pause',
  });

  if (exploded) throw new Error('tetris exploded during render');

  const t = context.locale.t;
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const action = !locked ? KEY_ACTIONS[event.key] : undefined;
    if (!action) return;
    event.preventDefault();
    updateGame(action);
  };

  const paused = game.status === 'paused';
  const badgeTone = game.status === 'over' ? 'danger' : paused ? 'warning' : 'neutral';
  const stats = [
    ['score', { 'data-tetris-score': true }, t('Score', '得分'), game.score],
    ['lines', { 'data-tetris-lines': true }, t('Lines', '行数'), game.lines],
    ['level', { 'data-tetris-level': true }, t('Level', '等级'), game.level],
  ] as const;
  const padButtons: readonly {
    key: keyof typeof ICON_PATHS; attr: Record<string, true>; action: (s: TetrisState) => TetrisState;
    aria?: string; wide?: boolean; text?: string;
  }[] = [
    { key: 'left', attr: { 'data-tetris-left': true }, action: s => shift(s, -1), aria: t('Move left', '左移') },
    { key: 'rotate', attr: { 'data-tetris-rotate': true }, action: rotate, aria: t('Rotate', '旋转') },
    { key: 'right', attr: { 'data-tetris-right': true }, action: s => shift(s, 1), aria: t('Move right', '右移') },
    { key: 'down', attr: { 'data-tetris-down': true }, action: softDrop, aria: t('Soft drop', '下移') },
    { key: 'drop', attr: { 'data-tetris-drop': true }, action: hardDrop, wide: true, text: t('Drop', '落底') },
  ];

  return (
    <div className="rhm-tetris md-panel" data-tetris data-tetris-state={game.status}
      data-tetris-points={game.score} data-tetris-moves={game.moves} data-tetris-piece={game.active?.type ?? ''}>
      <div className="rhm-tetris-head">
        <strong className="rhm-tetris-title">{label}</strong>
        <output className={`rhm-tetris-status md-badge md-badge-${badgeTone}`} data-tetris-status>
          {statusText(context, game.status)}
        </output>
      </div>
      <div className="rhm-tetris-body">
        <div className="rhm-tetris-screen">
          <BoardView board={renderBoard(game)} width={options.width} interactive
            label={`${label}: ${t('Use arrow keys, Space to drop, P to pause and R to restart.', '使用方向键，空格落底，P 暂停，R 重开。')}`}
            tabIndex={locked ? -1 : 0} onKeyDown={onKeyDown}
            active={activeIndices(game.active, options.width, options.height)} />
          {game.status !== 'playing' && (
            <div className="rhm-tetris-overlay" aria-hidden="true">
              <strong>{statusText(context, game.status)}</strong>
              <span>{paused ? t('Press P or Resume to continue.', '按 P 或点击「继续」恢复。') : `${t('Score', '得分')} ${game.score}`}</span>
            </div>
          )}
        </div>
        <aside className="rhm-tetris-side" aria-label={t('Game information', '游戏信息')}>
          <dl className="rhm-tetris-stats">
            {stats.map(([key, attr, statLabel, value]) => <div key={key}><dt>{statLabel}</dt><dd {...attr}>{value}</dd></div>)}
          </dl>
          <div className="rhm-tetris-next-label">{t('Next', '下一个')}</div>
          <div className="rhm-tetris-next" aria-label="Next pieces">
            {game.queue.slice(0, 3).map((piece, index) => (
              <span className="rhm-tetris-next-piece" data-next-piece={piece} key={`${piece}-${index}`}>
                {trimPreview(previewCells(piece)).map((row, y) => (
                  <span className="rhm-tetris-next-row" key={y}>
                    {row.map((filled, x) => <span className="rhm-tetris-next-cell" data-filled={filled ? 'true' : 'false'} key={x} />)}
                  </span>
                ))}
              </span>
            ))}
          </div>
          <div className="rhm-tetris-controls">
            <div className="rhm-tetris-pad">
              {padButtons.map(btn => (
                <button key={btn.key} type="button" className={btn.wide ? 'rhm-tetris-wide' : undefined}
                  {...btn.attr} disabled={locked} onClick={() => updateGame(btn.action)} aria-label={btn.aria}>
                  <Icon path={btn.key} />{btn.text}
                </button>
              ))}
            </div>
            <div className="rhm-tetris-actions">
              <button type="button" data-tetris-pause disabled={locked} onClick={() => updateGame(togglePause)}>
                {paused ? t('Resume', '继续') : t('Pause', '暂停')}
              </button>
              <button type="button" className="md-button-primary" data-tetris-new disabled={locked}
                onClick={() => updateGame(createTetrisState(options))}>{t('New', '新局')}</button>
              <button type="button" data-tetris-reset onClick={() => {
                context.runtime.reset(context.content);
                updateGame(createTetrisState(options));
              }}>{t('Reset', '重置')}</button>
              {debug && <button type="button" data-tetris-break onClick={() => setExploded(true)}>{t('Break', '模拟错误')}</button>}
            </div>
          </div>
          <p className="rhm-tetris-hint">{t('Arrows move · Space drops · P pause · R restart', '方向键移动 · 空格落底 · P 暂停 · R 重开')}</p>
        </aside>
      </div>
    </div>
  );
}

export function TetrisStatic(context: LocalComponentContext) {
  const options = readOptions(context);
  const label = readLabel(context);
  const initial = createTetrisState(options);
  const t = context.locale.t;
  return (
    <div className="rhm-tetris rhm-tetris-static md-panel" data-tetris-static>
      <div className="rhm-tetris-head">
        <strong className="rhm-tetris-title">{label}</strong>
        <span className="rhm-tetris-status md-badge md-badge-neutral">{options.width} × {options.height}</span>
      </div>
      <BoardView board={renderBoard(initial)} width={options.width} interactive={false}
        label={`${label}: ${t('Static preview', '静态预览')}`} tabIndex={-1}
        active={activeIndices(initial.active, options.width, options.height)} />
      <p className="rhm-tetris-static-note" data-tetris-static-note>
        {t('Open the document in a browser to play.', '在浏览器中打开本文档即可游玩。')}
      </p>
    </div>
  );
}

export const tetrisPackage = defineReactComponentPackage({ ...tetris, render: Tetris, renderStatic: TetrisStatic });
