import { useEffect, useState } from 'react';
import { CheckIcon, CodeIcon, CopyIcon, RestoreIcon } from '../ui/icons';

const startFrequency = 2.5;

function WavePlot({ frequency, zh }: { frequency: number; zh: boolean }) {
  const points = Array.from({ length: 401 }, (_, x) =>
    (x + 24) + ',' + (73 - 60 * Math.sin(x * Math.PI * frequency / 200)).toFixed(2)
  ).join(' ');
  return <svg className="wave-plot" viewBox="0 0 440 170" role="img"
    aria-label={zh ? frequency + ' 赫兹正弦波' : frequency + ' Hz sine wave'}>
    <defs>
      <linearGradient id="wash" x2="0" y2="1">
        <stop stopColor="currentColor" stopOpacity=".18" />
        <stop offset=".5" stopColor="currentColor" stopOpacity=".02" />
        <stop offset="1" stopColor="currentColor" stopOpacity=".18" />
      </linearGradient>
    </defs>
    {[1, 0.5, 0, -0.5, -1].map(y => <g key={y} transform={'translate(0 ' + (73-y*60) + ')'}>
      <line x1="24" x2="424" className={y === 0 ? 'axis' : ''} />
      {Number.isInteger(y) && <text x="11" y="4">{y}</text>}
    </g>)}
    {Array.from({length: 11}, (_, i) =>
      <g key={i} transform={'translate(' + (24 + i*40) + ' 0)'}>
        <line y1="5" y2="141" />
        {i % 2 === 0 && <text y="161">{i/10}</text>}
      </g>)}
    <polygon points={points + ' 424,73 24,73'} fill="url(#wash)" />
    <polyline points={points} fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinejoin="round" />
  </svg>;
}

function highlight(line: string) {
  if (line.startsWith('#')) return <b>{line}</b>;
  if (line.startsWith('$$')) return <span className="math">{line}</span>;
  return line.split(/("[^"]*"|<\/?\w+|[\w-]+(?==)|>)/g).map((token, index) => {
    if (!token.trim()) return token;
    const kind = token.startsWith('"') ? 'value' : /^[<>]/.test(token) ? 'tag' : 'attribute';
    return <span className={kind} key={index}>{token}</span>;
  });
}

export function WaveDemo({ zh }: { zh: boolean }) {
  const [frequency, setFrequency] = useState(startFrequency);
  const [feedback, setFeedback] = useState<'done' | 'error'>();
  const title = zh ? '正弦波' : 'Sine wave';
  const label = zh ? '频率' : 'Frequency';
  const lines = [
    '# ' + title,
    '',
    '<slider bind="f" label="' + label + '"',
    '  min="1" max="5" step="0.1"',
    '  initial="' + frequency + '">',
    '',
    '<plot min="0" max="1">',
    '$$ y = \\sin(2\\pi f x) $$',
    '</plot>',
  ];
  useEffect(() => {
    if (!feedback) return;
    const timer = setTimeout(() => setFeedback(undefined), 2000);
    return () => clearTimeout(timer);
  }, [feedback]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setFeedback('done');
    } catch { setFeedback('error'); }
  }

  const copyLabel = zh ? '复制源码' : 'Copy source';
  const reset = zh ? '重置频率' : 'Reset frequency';
  return <div className="wave-demo">
    <div className="source">
      <div className="bar">
        <CodeIcon size={19} />wave.rmd
        <span className="feedback" role="status">
          {feedback === 'done' && (zh ? '已复制' : 'Copied')}
          {feedback === 'error' && (zh ? '请手动复制' : 'Select and copy manually')}
        </span>
        <button type="button" onClick={copy} aria-label={copyLabel} title={copyLabel}>
          {feedback === 'done' ? <CheckIcon /> : <CopyIcon />}
        </button>
      </div>
      <pre><code>{lines.map((line, i) =>
        <span className="line" key={i}>{highlight(line)}{i < lines.length - 1 && '\n'}</span>
      )}</code></pre>
    </div>
    <div className="preview">
      <div className="bar">
        <i />{zh ? '实时预览' : 'Live preview'}
        <button type="button" onClick={() => setFrequency(startFrequency)} aria-label={reset} title={reset}>
          <RestoreIcon />
        </button>
      </div>
      <div className="sheet">
        <h2>{title}</h2>
        <label>
          {label}
          <input type="range" min="1" max="5" step="0.1" value={frequency}
            aria-valuetext={frequency + ' Hz'} aria-label={label}
            style={{ backgroundSize: ((frequency - 1) * 25) + '% 4px, 100% 4px' }}
            onChange={event => setFrequency(event.currentTarget.valueAsNumber)} />
          <output>{frequency.toFixed(1)} Hz</output>
        </label>
        <WavePlot frequency={frequency} zh={zh} />
      </div>
    </div>
  </div>;
}
