import { useId } from 'react';
import './loading-wave.css';

const PRIMARY_CYCLE = 'c 7.03,-6.08 12.97,-11 20,-11 s 12.97,4.92 20,11 s 12.97,11 20,11 s 12.97,-4.92 20,-11';
const PRIMARY_WAVE = `M 0,18 ${PRIMARY_CYCLE} ${PRIMARY_CYCLE} ${PRIMARY_CYCLE}`;
const PRIMARY_WASH = `${PRIMARY_WAVE} L 240,18 L 0,18 Z`;

const HARMONIC_CYCLE = 'c 3.52,-3.31 6.48,-6 10,-6 s 6.48,2.69 10,6 s 6.48,6 10,6 s 6.48,-2.69 10,-6';
const HARMONIC_WAVE = `M 0,18 ${HARMONIC_CYCLE} ${HARMONIC_CYCLE} ${HARMONIC_CYCLE} ${HARMONIC_CYCLE} ${HARMONIC_CYCLE}`;

/**
 * Travelling sine-wave indicator echoing the homepage plot and Fourier motif.
 * Uses pure GPU-composited translation over exact periodic Bézier segments.
 */
export function LoadingWave({ size = 'compact' }: { size?: 'compact' | 'feature' }) {
  const washId = useId();
  return (
    <span className={`rhm-wave-loader is-${size}`} aria-hidden="true">
      <svg viewBox="0 0 160 36" fill="none" focusable="false">
        <defs>
          <linearGradient id={washId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="currentColor" stopOpacity=".20" />
            <stop offset=".5" stopColor="currentColor" stopOpacity=".02" />
            <stop offset="1" stopColor="currentColor" stopOpacity=".20" />
          </linearGradient>
        </defs>
        <line className="rhm-wave-axis" x1="0" y1="18" x2="160" y2="18" />
        <g className="rhm-wave-harmonic">
          <path d={HARMONIC_WAVE} />
        </g>
        <g className="rhm-wave-primary">
          <path className="rhm-wave-wash" d={PRIMARY_WASH} fill={`url(#${washId})`} />
          <path className="rhm-wave-stroke" d={PRIMARY_WAVE} />
        </g>
      </svg>
    </span>
  );
}
