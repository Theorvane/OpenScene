import type { ReactElement } from 'react';

const iconPaths = {
  shorts: 'M4 5h16v10H9l-5 4z M8 9h8m-8 3h6',
  timeline: 'M4 6h16M4 12h16M4 18h16M8 4v4m8 2v4m-6 2v4',
  canvas: 'M4 4h5v5H4zM15 15h5v5h-5zM15 4h5v5h-5zM9 6.5h6M6.5 9v8.5H15',
  folder: 'M3.5 6h6l2 2h9v10h-17z',
  chat: 'M4 5h16v11H9l-5 4z',
  video: 'M4 5.5h16v13H4z M10 9l5 3-5 3z',
  refresh: 'M20 11a8 8 0 1 0-2 6m2-11v5h-5'
} as const;

export function SidebarIcon({ name }: { readonly name: keyof typeof iconPaths }): ReactElement {
  return (
    <svg className="desktop-sidebar-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={iconPaths[name]} />
    </svg>
  );
}
