import '@fontsource/instrument-serif/latin-400.css';
import '@fontsource/instrument-serif/latin-400-italic.css';
import '@fontsource-variable/dm-sans/index.css';

export function BrandMark({ size = 35 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 36 36" fill="currentColor" aria-hidden="true">
    <path d="M3 30 11 5h8l-8 25zM18 5h7c12 0 10 15-1.5 16L31 31h-9l-7-11 1.2-3.6h5.6c5.1 0 6.2-6 1.2-6h-6.8z" />
  </svg>;
}

export function Brand({ href = "#top" }: { href?: string }) {
  return <a className="brand" href={href}><BrandMark />Rhemlet</a>;
}
