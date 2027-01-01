/** Small stroke icons shared by the sidebar, tree and developer tools. */
import type { ReactNode, SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function Icon({ size = 18, children, ...props }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
      {children}
    </svg>
  );
}

const icon = (children: ReactNode) => (props: IconProps) => <Icon {...props}>{children}</Icon>;

export const FilePlusIcon = icon(<>
  <path d="M14 3H7a1.5 1.5 0 0 0-1.5 1.5v15A1.5 1.5 0 0 0 7 21h10a1.5 1.5 0 0 0 1.5-1.5V7.5Z" />
  <path d="M14 3v5h4.5M12 11v6M9 14h6" />
</>);
export const FolderPlusIcon = icon(<>
  <path d="M3.5 6.5A1.5 1.5 0 0 1 5 5h4l2 2h8a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5Z" />
  <path d="M12 11v6M9 14h6" />
</>);
export const FolderUploadIcon = icon(<>
  <path d="M3.5 6.5A1.5 1.5 0 0 1 5 5h4l2 2h8a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5Z" />
  <path d="M12 16.5v-5.5M9.5 13.5 12 11l2.5 2.5" />
</>);
export const FolderDownloadIcon = icon(<>
  <path d="M3.5 6.5A1.5 1.5 0 0 1 5 5h4l2 2h8a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5Z" />
  <path d="M12 10.5V16M9.5 13.5 12 16l2.5-2.5" />
</>);
export const FolderIcon = icon(<path d="M3.5 6.5A1.5 1.5 0 0 1 5 5h4l2 2h8a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5Z" />);
export const FileIcon = icon(<>
  <path d="M14 3H7a1.5 1.5 0 0 0-1.5 1.5v15A1.5 1.5 0 0 0 7 21h10a1.5 1.5 0 0 0 1.5-1.5V7.5Z" />
  <path d="M14 3v5h4.5M8.5 12h7M8.5 16h5" />
</>);
export const TrashIcon = icon(<path d="M4 7h16M9 7V4.5h6V7M6 7l1 13h10l1-13M10 11v5M14 11v5" />);
export const RestoreIcon = icon(<><path d="M4 5v5h5" /><path d="M4.8 10A8 8 0 1 1 5 15" /></>);
export const PencilIcon = icon(<><path d="m4 20 4.5-1 10-10a2.1 2.1 0 0 0-3-3l-10 10Z" /><path d="m13.5 5.5 3 3" /></>);
export const SplitViewIcon = icon(<><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M12 4v16" /></>);
export const PreviewViewIcon = icon(<><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></>);
export const CloseIcon = icon(<path d="m5 5 14 14M19 5 5 19" />);
export const FilesIcon = icon(<>
  <path d="M8 3h8l4 4v11a1.5 1.5 0 0 1-1.5 1.5H8A1.5 1.5 0 0 1 6.5 18V4.5A1.5 1.5 0 0 1 8 3Z" />
  <path d="M15.5 3v4.5H20M4 7v13a2 2 0 0 0 2 2h9" />
</>);
export const OutlineIcon = icon(<path d="M9 5h12M9 12h12M9 19h12M3 5h.01M3 12h.01M3 19h.01" />);
export const SlidersIcon = icon(<><path d="M4 7h7M15 7h5M4 17h5M13 17h7" /><circle cx="13" cy="7" r="2" /><circle cx="11" cy="17" r="2" /></>);
export const ChevronRightIcon = icon(<path d="m9 5 7 7-7 7" />);
export const DownloadIcon = icon(<path d="M12 3v12M7 10l5 5 5-5M4 19h16" />);
export const UploadIcon = icon(<path d="M12 21V9M7 14l5-5 5 5M4 4h16" />);
export const PanelLeftIcon = icon(<><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16" /></>);
export const PlayIcon = icon(<path d="M8 5.5v13l10-6.5Z" />);
export const CopyIcon = icon(<>
  <rect x="8" y="8" width="12" height="12" rx="1.5" />
  <path d="M16 8V5.5A1.5 1.5 0 0 0 14.5 4h-10A1.5 1.5 0 0 0 3 5.5v9A1.5 1.5 0 0 0 4.5 16H8" />
</>);
export const CodeIcon = icon(<path d="m8 8-4 4 4 4M16 8l4 4-4 4M13 5l-2 14" />);
export const CheckIcon = icon(<path d="m5 12 4.5 4.5L19 7" />);
export const PuzzleIcon = icon(<path d="M10 4.5a2 2 0 1 1 4 0V6h3.5A1.5 1.5 0 0 1 19 7.5V11h-1.5a2 2 0 1 0 0 4H19v3.5a1.5 1.5 0 0 1-1.5 1.5H14v-1.5a2 2 0 1 0-4 0V20H6.5A1.5 1.5 0 0 1 5 18.5V15h1.5a2 2 0 1 0 0-4H5V7.5A1.5 1.5 0 0 1 6.5 6H10Z" />);
export const InfoIcon = icon(<><circle cx="12" cy="12" r="9" /><path d="M12 11v6M12 7.5h.01" /></>);
export const MaximizeIcon = icon(<path d="M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5" />);
export const MinimizeIcon = icon(<path d="M4 9h5V4M20 9h-5V4M4 15h5v5M20 15h-5v5" />);
export const MenuIcon = icon(<path d="M4 7h16M4 12h16M4 17h16" />);
export const SunIcon = icon(<>
  <circle cx="12" cy="12" r="4" />
  <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
</>);
export const MoonIcon = icon(<path d="M21 12.8A8.5 8.5 0 1 1 11.2 3a6.5 6.5 0 0 0 9.8 9.8Z" />);
export const SystemIcon = icon(<><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8M12 16v4" /></>);
export const GitHubIcon = (props: IconProps) => (
  <Icon size={20} fill="currentColor" stroke="none" {...props}>
    <path d="M12 .5C5.73.5.5 5.73.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.56 0-.28-.01-1.02-.02-2-3.2.7-3.88-1.54-3.88-1.54-.53-1.34-1.29-1.7-1.29-1.7-1.05-.72.08-.71.08-.71 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.23-1.28-5.23-5.7 0-1.26.45-2.29 1.19-3.1-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.18 1.18a11.1 11.1 0 0 1 5.79 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.84 1.19 3.1 0 4.43-2.69 5.41-5.25 5.69.41.35.77 1.05.77 2.12 0 1.53-.01 2.76-.01 3.14 0 .31.21.67.8.56A10.52 10.52 0 0 0 23.5 12C23.5 5.73 18.27.5 12 .5Z" />
  </Icon>
);

export function CompileStatusIcon({ state, ...props }: IconProps & { state: 'success' | 'error' | 'pending' | 'waiting' }) {
  return (
    <Icon {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d={state === 'success' ? 'm8 12 3 3 5-6' : state === 'error' ? 'M12 7v6M12 16.5h.01' : 'M12 7v5l3 2'} />
    </Icon>
  );
}
