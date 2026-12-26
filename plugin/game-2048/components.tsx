import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { defineReactComponentPackage, type LocalComponentContext } from '@rhemlet/engine/react';
import { useSwipe, useComponentState } from '@rhemlet/engine/react/runtime';
import { game2048 } from './manifest';
import {
  createGameState, move, tileTier,
  type Cell2048, type Direction2048, type Game2048State, type Game2048Status,
} from './game-engine';

interface Game2048Options { readonly size: number; readonly seed: number; readonly target: number; }

const numberProp = (ctx: LocalComponentContext, name: string, fallback: number, min: number, max: number): number => {
  const raw = ctx.props[name];
  return Math.max(min, Math.min(max, Math.round(typeof raw === 'number' && Number.isFinite(raw) ? raw : fallback)));
};

const readOptions = (ctx: LocalComponentContext): Game2048Options => ({
  size: numberProp(ctx, 'size', 4, 3, 6),
  seed: numberProp(ctx, 'seed', 7, 0, 99999),
  target: numberProp(ctx, 'target', 2048, 8, 131072),
});

const readLabel = (ctx: LocalComponentContext): string =>
  typeof ctx.props.label === 'string' && ctx.props.label.length > 0 ? ctx.props.label : '2048';

const cellKey = (cell: Cell2048): string => `${cell.row}:${cell.column}`;

const ICON_PATHS: Record<Direction2048, string> = {
  left: 'M19 12H5M11 18l-6-6 6-6',
  right: 'M5 12h14M13 6l6 6-6 6',
  up: 'M12 19V5M6 11l6-6 6 6',
  down: 'M12 5v14M6 13l6 6 6-6',
};

const KEY_DIRECTIONS: Record<string, Direction2048> = {
  ArrowLeft: 'left', a: 'left', A: 'left',
  ArrowRight: 'right', d: 'right', D: 'right',
  ArrowUp: 'up', w: 'up', W: 'up',
  ArrowDown: 'down', s: 'down', S: 'down',
};

const Icon = ({ path }: { readonly path: Direction2048 }) => (
  <svg className="rhm-2048-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={ICON_PATHS[path]} />
  </svg>
);

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isFiniteNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isCell = (v: unknown): v is Cell2048 => isRecord(v) && Number.isInteger(v.row) && Number.isInteger(v.column);

function isGame2048State(value: unknown): value is Game2048State {
  if (!isRecord(value)) return false;
  const { size, seed, target, board, score, moves, status, rng, spawned, merged } = value;
  return Number.isInteger(size) && (size as number) >= 3 && (size as number) <= 6
    && [seed, target, score, moves, rng].every(isFiniteNum)
    && Array.isArray(board) && board.length === size
    && board.every(row => Array.isArray(row) && row.length === size && row.every(isFiniteNum))
    && (status === 'playing' || status === 'won' || status === 'over')
    && Array.isArray(spawned) && spawned.every(isCell)
    && Array.isArray(merged) && merged.every(isCell);
}

function BoardView({ board, label, interactive, tabIndex, boardRef, spawned, merged, onKeyDown }: {
  readonly board: readonly (readonly number[])[];
  readonly label: string;
  readonly interactive: boolean;
  readonly tabIndex: number;
  readonly boardRef?: RefObject<HTMLDivElement | null>;
  readonly spawned?: readonly Cell2048[];
  readonly merged?: readonly Cell2048[];
  readonly onKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void;
}) {
  const spawnedSet = new Set((spawned ?? []).map(cellKey));
  const mergedSet = new Set((merged ?? []).map(cellKey));
  const n = board.length;
  return (
    <div ref={boardRef} className="rhm-2048-board" data-game-2048-board role="grid"
      aria-label={label} aria-rowcount={n} aria-colcount={n}
      aria-readonly={interactive ? undefined : true} tabIndex={tabIndex} onKeyDown={onKeyDown}
      style={{
        gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))`,
        width: `calc(var(--rhm-2048-cell) * ${n} + var(--rhm-2048-gap) * ${n + 1})`,
      }}>
      {board.map((row, y) => (
        <div className="rhm-2048-row" role="row" key={y}>
          {row.map((value, x) => (
            <span key={x} className="rhm-2048-cell" role="gridcell"
              aria-label={value === 0 ? '' : String(value)} data-game-2048-cell
              data-value={value} data-tier={tileTier(value)}
              data-spawn={spawnedSet.has(`${y}:${x}`) ? 'true' : undefined}
              data-merged={mergedSet.has(`${y}:${x}`) ? 'true' : undefined}>
              {value === 0 ? null : <span className="rhm-2048-tile">{value}</span>}
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}

const statusText = (ctx: LocalComponentContext, status: Game2048Status): string =>
  status === 'won' ? ctx.locale.t('You win', '已达成')
    : status === 'over' ? ctx.locale.t('Game over', '已结束')
    : ctx.locale.t('Playing', '进行中');

export function Game2048(context: LocalComponentContext) {
  const options = readOptions(context);
  const label = readLabel(context);
  const debug = context.props.debug === true;
  const locked = context.disabled;

  const { value: game, setValue } = useComponentState<Game2048State>(context, {
    initial: () => createGameState(options),
    validate: (v): v is Game2048State => isGame2048State(v) && v.size === options.size && v.seed === options.seed && v.target === options.target,
    version: 1,
    autoSave: context.props['save-progress'] !== false,
  });
  const gameRef = useRef(game);
  gameRef.current = game;
  const updateGame = (next: Game2048State | ((prev: Game2048State) => Game2048State)) =>
    setValue(typeof next === 'function' ? next(gameRef.current) : next);
  const [exploded, setExploded] = useState(false);

  const signature = `${options.size}:${options.seed}:${options.target}`;
  const signatureRef = useRef(signature);
  useEffect(() => {
    if (signatureRef.current !== signature) { signatureRef.current = signature; updateGame(createGameState(options)); }
  }, [signature, options.size, options.seed, options.target]);

  if (exploded) throw new Error('2048 exploded during render');

  const t = context.locale.t;
  const apply = (direction: Direction2048) => { if (!locked) updateGame(prev => move(prev, direction)); };
  const boardRef = useRef<HTMLDivElement | null>(null);
  useSwipe(boardRef, { onSwipe: apply }, { threshold: 24, axis: 'both', preventScroll: true, disabled: locked });

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (locked) return;
    const direction = KEY_DIRECTIONS[event.key];
    if (direction) { event.preventDefault(); apply(direction); }
    else if (event.key === 'r' || event.key === 'R') { event.preventDefault(); updateGame(createGameState(options)); }
  };

  const badgeTone = game.status === 'won' ? 'success' : game.status === 'over' ? 'danger' : 'neutral';
  const stats = [
    ['score', { 'data-game-2048-score': true }, t('Score', '得分'), game.score],
    ['moves', { 'data-game-2048-moves': true }, t('Moves', '步数'), game.moves],
    ['target', { 'data-game-2048-target': true }, t('Target', '目标'), game.target],
  ] as const;
  const padButtons: readonly [Direction2048, Record<string, true>, string][] = [
    ['up', { 'data-game-2048-up': true }, t('Move up', '上移')],
    ['left', { 'data-game-2048-left': true }, t('Move left', '左移')],
    ['down', { 'data-game-2048-down': true }, t('Move down', '下移')],
    ['right', { 'data-game-2048-right': true }, t('Move right', '右移')],
  ];

  return (
    <div className="rhm-2048 md-panel" data-game-2048 data-state={game.status} data-points={game.score} data-moves={game.moves}>
      <div className="rhm-2048-head">
        <strong className="rhm-2048-title">{label}</strong>
        <output className={`rhm-2048-status md-badge md-badge-${badgeTone}`} data-game-2048-status>
          {statusText(context, game.status)}
        </output>
      </div>
      <div className="rhm-2048-body">
        <div className="rhm-2048-screen">
          <BoardView board={game.board} interactive
            label={`${label}: ${t('Use arrow keys, W A S D or swipe to move tiles, and R to restart.', '使用方向键、W A S D 或滑动来移动方块，R 重开。')}`}
            tabIndex={locked ? -1 : 0} spawned={game.spawned} merged={game.merged} boardRef={boardRef} onKeyDown={onKeyDown} />
          {game.status === 'over' && (
            <div className="rhm-2048-overlay" aria-hidden="true">
              <strong>{statusText(context, game.status)}</strong>
              <span>{`${t('Score', '得分')} ${game.score}`}</span>
            </div>
          )}
        </div>
        <aside className="rhm-2048-side" aria-label={t('Game information', '游戏信息')}>
          <dl className="rhm-2048-stats">
            {stats.map(([key, attr, statLabel, value]) => <div key={key}><dt>{statLabel}</dt><dd {...attr}>{value}</dd></div>)}
          </dl>
          <div className="rhm-2048-controls">
            <div className="rhm-2048-pad">
              {padButtons.map(([dir, attr, aria]) => (
                <button key={dir} type="button" {...attr} disabled={locked} onClick={() => apply(dir)} aria-label={aria}>
                  <Icon path={dir} />
                </button>
              ))}
            </div>
            <div className="rhm-2048-actions">
              <button type="button" className="md-button-primary" data-game-2048-new disabled={locked}
                onClick={() => updateGame(createGameState(options))}>{t('New', '新局')}</button>
              <button type="button" data-game-2048-reset onClick={() => {
                context.runtime.reset(context.content);
                updateGame(createGameState(options));
              }}>{t('Reset', '重置')}</button>
              {debug && <button type="button" data-game-2048-break onClick={() => setExploded(true)}>{t('Break', '模拟错误')}</button>}
            </div>
          </div>
          <p className="rhm-2048-hint">{t('Arrows / WASD / swipe · R restart', '方向键 / WASD / 滑动 · R 重开')}</p>
        </aside>
      </div>
    </div>
  );
}

export function Game2048Static(context: LocalComponentContext) {
  const options = readOptions(context);
  const label = readLabel(context);
  const initial = createGameState(options);
  const t = context.locale.t;
  return (
    <div className="rhm-2048 rhm-2048-static md-panel" data-game-2048-static data-state={initial.status}>
      <div className="rhm-2048-head">
        <strong className="rhm-2048-title">{label}</strong>
        <span className="rhm-2048-status md-badge md-badge-neutral">{options.size} × {options.size}</span>
      </div>
      <BoardView board={initial.board} interactive={false}
        label={`${label}: ${t('Static preview', '静态预览')}`} tabIndex={-1} spawned={initial.spawned} />
      <p className="rhm-2048-static-note" data-game-2048-static-note>
        {t('Open the document in a browser to play.', '在浏览器中打开本文档即可游玩。')}
      </p>
    </div>
  );
}

export const game2048Package = defineReactComponentPackage({ ...game2048, render: Game2048, renderStatic: Game2048Static });
