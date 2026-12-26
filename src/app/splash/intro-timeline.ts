import type { IntroDrive } from './intro-document';

export type IntroPhase = 'boot' | 'frame' | 'type' | 'react' | 'reveal' | 'hold' | 'out' | 'fade' | 'done';

/** Milliseconds each phase holds before the next one starts. */
export const INTRO_DURATIONS: Readonly<Record<Exclude<IntroPhase, 'done'>, number>> = {
  boot: 450, frame: 400, type: 1500, react: 1400,
  reveal: 400, hold: 250, out: 150, fade: 250,
};

/** Longest the react phase waits for the playground underneath before revealing it. */
export const INTRO_READY_TIMEOUT_MS = 15000;
/** Share of the react phase the focus ring leads the driven value. */
export const INTRO_RING_LEAD = 0.03;
/** Share of the react phase the focus ring lingers after the value settles. */
export const INTRO_RING_TAIL = 0.07;

const TYPE_FILL = 0.78;
const ORDER: readonly IntroPhase[] = ['boot', 'frame', 'type', 'react', 'reveal', 'hold', 'out', 'fade', 'done'];

export function nextPhase(phase: IntroPhase): IntroPhase {
  return ORDER[Math.min(ORDER.length - 1, ORDER.indexOf(phase) + 1)];
}

/** The complete walkthrough is a destination, not a barrier in front of every document. */
export function introRequested(search: string): boolean {
  return new URLSearchParams(search).get('intro') === '1';
}

/** Characters typed at `progress` (0..1) of the type phase. */
export function typedAt(progress: number, blockEnds: readonly number[], length: number): number {
  if (progress <= 0) return 0;
  if (progress >= 1) return length;
  let index = 0;
  while (index < blockEnds.length - 1 && progress > blockEnds[index] / length) index += 1;
  const from = index === 0 ? 0 : blockEnds[index - 1];
  const sliceStart = from / length;
  const local = (progress - sliceStart) / Math.max(0.0001, blockEnds[index] / length - sliceStart);
  return from + Math.round((blockEnds[index] - from) * Math.min(1, local / TYPE_FILL));
}

/** Blocks whose source is complete at `typed` characters. */
export function completedBlocks(typed: number, blockEnds: readonly number[]): number {
  return blockEnds.filter(end => typed >= end).length;
}

/** Value of one drive at `progress` (0..1) of the react phase. */
export function driveValueAt(drive: IntroDrive, progress: number): number | boolean {
  const local = Math.min(1, Math.max(0, (progress - drive.start) / Math.max(0.0001, drive.end - drive.start)));
  if (typeof drive.from === 'number' && typeof drive.to === 'number') {
    return Math.round(drive.from + (drive.to - drive.from) * (1 - (1 - local) ** 3));
  }
  return local >= 1 ? drive.to : drive.from;
}

/** Value of every driven parameter at `progress` (0..1) of the react phase. */
export function driveValuesAt(
  drives: readonly IntroDrive[],
  progress: number,
): { parameter: string; value: number | boolean }[] {
  const current = new Map<string, IntroDrive>();
  for (const drive of drives) {
    if (!current.has(drive.parameter) || progress >= drive.start) current.set(drive.parameter, drive);
  }
  return [...current].map(([parameter, drive]) => ({ parameter, value: driveValueAt(drive, progress) }));
}

/** Parameter whose control wears the focus ring at `progress` (0..1) of the react phase. */
export function ringParametersAt(drives: readonly IntroDrive[], progress: number): string[] {
  let latest: IntroDrive | null = null;
  for (const drive of drives) {
    if (progress >= drive.start - INTRO_RING_LEAD && (!latest || drive.start > latest.start)) latest = drive;
  }
  return latest && progress <= latest.end + INTRO_RING_TAIL ? [latest.parameter] : [];
}
