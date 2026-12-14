/**
 * Line and object icons.
 *
 * Semantic objects use the shared matte 3D artwork; compact controls retain `currentColor`. Shapes keep
 * generous counters and soft corners so they sit calmly next to Geist at
 * 13–15px. Live content sits inside a 3.5px safe margin (x/y 3.5–20.5) so
 * every glyph has the same optical weight.
 *
 * Usage: `<Flag />`, `<Flag size={16} />`, `<Flag strokeWidth={1.8} />`.
 */
import React, { forwardRef, type ReactNode, type SVGProps } from 'react';
import { createArtworkIcon, createControlIcon } from './ArtworkIcon';
import { artworkForName, controlForName } from './iconNames';

export type LineIconProps = Omit<SVGProps<SVGSVGElement>, 'ref'> & {
  size?: number | string;
  strokeWidth?: number;
  /** Accessible name. Without it the icon is decorative (aria-hidden). */
  title?: string;
};

export type LineIcon = ReturnType<typeof createIcon>;

function createIcon(displayName: string, body: ReactNode) {
  const Art = artworkForName[displayName]
    ? createArtworkIcon(displayName, artworkForName[displayName])
    : controlForName[displayName] ? createControlIcon(displayName, controlForName[displayName]) : null;
  const Icon = forwardRef<SVGSVGElement, LineIconProps>(
    ({ size = 20, strokeWidth = 2, title, className, ...rest }, ref) => (
      Art ? <Art ref={ref} size={size} strokeWidth={strokeWidth} title={title} className={className} {...rest} /> : <svg
        ref={ref}
        xmlns="http://www.w3.org/2000/svg"
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden={title ? undefined : true}
        role={title ? 'img' : undefined}
        className={['line-icon', className].filter(Boolean).join(' ')}
        data-icon={displayName}
        {...rest}
      >
        {title ? <title>{title}</title> : null}
        {body}
      </svg>
    ),
  );
  Icon.displayName = displayName;
  return Icon;
}

/* ------------------------------------------------------------ navigation */

export const Home = createIcon('Home', <>
  <path d="M4.5 10.4 11.05 4.8a1.45 1.45 0 0 1 1.9 0l6.55 5.6" />
  <path d="M6.2 9.2v9.1a1.7 1.7 0 0 0 1.7 1.7h2.35v-4.6a1.1 1.1 0 0 1 1.1-1.1h1.3a1.1 1.1 0 0 1 1.1 1.1V20h2.35a1.7 1.7 0 0 0 1.7-1.7V9.2" />
</>);

export const Route = createIcon('Route', <>
  <circle cx="6.2" cy="17.8" r="2.2" />
  <circle cx="17.8" cy="6.2" r="2.2" />
  <path d="M8.4 17.8h7.1a3 3 0 0 0 0-6h-7a3 3 0 0 1 0-6h7.1" />
</>);

export const Chat = createIcon('Chat', <>
  <path d="M12 4.6c4.4 0 7.9 2.85 7.9 6.45s-3.5 6.45-7.9 6.45c-.95 0-1.85-.13-2.7-.38L5.4 19.2l1-3.35C4.95 14.7 4.1 12.95 4.1 11.05 4.1 7.45 7.6 4.6 12 4.6Z" />
  <path d="M12 8.3c.25 1.6 1.1 2.45 2.7 2.7-1.6.25-2.45 1.1-2.7 2.7-.25-1.6-1.1-2.45-2.7-2.7 1.6-.25 2.45-1.1 2.7-2.7Z" strokeWidth="1.3" />
</>);

export const InfinityLoop = createIcon('InfinityLoop', <>
  <path d="M12 12c-1.65-2.2-3.05-3.6-5.05-3.6a3.6 3.6 0 0 0 0 7.2c2 0 3.4-1.4 5.05-3.6Zm0 0c1.65 2.2 3.05 3.6 5.05 3.6a3.6 3.6 0 0 0 0-7.2c-2 0-3.4 1.4-5.05 3.6Z" />
</>);

export const BookOpen = createIcon('BookOpen', <>
  <path d="M12 6.6C10.2 5.35 7.9 4.85 4.4 5.05v12.6c3.5-.2 5.8.3 7.6 1.55 1.8-1.25 4.1-1.75 7.6-1.55V5.05c-3.5-.2-5.8.3-7.6 1.55Z" />
  <path d="M12 6.6v12.6" />
</>);

export const Nodes = createIcon('Nodes', <>
  <circle cx="6.3" cy="6.8" r="2.3" />
  <circle cx="17.7" cy="6.8" r="2.3" />
  <circle cx="12" cy="17.4" r="2.3" />
  <path d="M8.6 6.8h6.8M7.4 8.85l3.5 6.5M16.6 8.85l-3.5 6.5" />
</>);

export const Plug = createIcon('Plug', <>
  <path d="M9.2 3.8v3.7M14.8 3.8v3.7" />
  <path d="M6.6 7.5h10.8v2.9a5.4 5.4 0 0 1-10.8 0V7.5Z" />
  <path d="M12 15.8v4.4" />
</>);

export const Sliders = createIcon('Sliders', <>
  <path d="M4.2 7.2h8.6M17.8 7.2h2M4.2 16.8h2M11.2 16.8h8.6" />
  <circle cx="15.3" cy="7.2" r="2.3" />
  <circle cx="8.7" cy="16.8" r="2.3" />
</>);

export const Grid = createIcon('Grid', <>
  <rect x="4.2" y="4.2" width="6.6" height="6.6" rx="1.8" />
  <rect x="13.2" y="4.2" width="6.6" height="6.6" rx="1.8" />
  <rect x="4.2" y="13.2" width="6.6" height="6.6" rx="1.8" />
  <rect x="13.2" y="13.2" width="6.6" height="6.6" rx="3.3" />
</>);

export const PanelLeft = createIcon('PanelLeft', <>
  <rect x="3.6" y="4.6" width="16.8" height="14.8" rx="3.2" />
  <path d="M9.4 4.6v14.8" />
</>);

export const Menu = createIcon('Menu', <path d="M4.5 7.5h15M4.5 12h15M4.5 16.5h9" />);

/* ------------------------------------------------------------ objects */

export const Flag = createIcon('Flag', <>
  <path d="M5.8 20.4V4.4" />
  <path d="M5.8 5.1c2.35-1.25 4.35-1.25 6.35 0s4 1.25 6.35 0v8.1c-2.35 1.25-4.35 1.25-6.35 0s-4-1.25-6.35 0" />
</>);

export const Calendar = createIcon('Calendar', <>
  <rect x="4.1" y="5.4" width="15.8" height="14.6" rx="2.8" />
  <path d="M4.1 10h15.8M8.6 3.6v3.5M15.4 3.6v3.5" />
</>);

export const Folder = createIcon('Folder', <path d="M3.9 7.6a2.1 2.1 0 0 1 2.1-2.1h3.35c.55 0 1.05.25 1.45.65l1.2 1.35h6a2.1 2.1 0 0 1 2.1 2.1v7.7a2.1 2.1 0 0 1-2.1 2.1H6a2.1 2.1 0 0 1-2.1-2.1V7.6Z" />);

export const Bell = createIcon('Bell', <>
  <path d="M6.3 16.4V11a5.7 5.7 0 0 1 11.4 0v5.4l1.4 1.6H4.9l1.4-1.6Z" />
  <path d="M10 20.2c.45.55 1.15.9 2 .9s1.55-.35 2-.9" />
</>);

export const Lightbulb = createIcon('Lightbulb', <>
  <path d="M12 3.7a6 6 0 0 0-3.55 10.85c.7.5 1.1 1.3 1.1 2.15v.6h4.9v-.6c0-.85.4-1.65 1.1-2.15A6 6 0 0 0 12 3.7Z" />
  <path d="M10 20.3h4" />
</>);

export const Sparkle = createIcon('Sparkle', <>
  <path d="M11 3.8c.55 4.1 2.6 6.15 6.7 6.7-4.1.55-6.15 2.6-6.7 6.7-.55-4.1-2.6-6.15-6.7-6.7 4.1-.55 6.15-2.6 6.7-6.7Z" />
  <path d="M18 15.6c.2 1.4.9 2.1 2.3 2.3-1.4.2-2.1.9-2.3 2.3-.2-1.4-.9-2.1-2.3-2.3 1.4-.2 2.1-.9 2.3-2.3Z" strokeWidth="1.3" />
</>);

export const Star = createIcon('Star', <path d="m12 4.2 2.25 4.6 5.05.72-3.65 3.55.86 5.03L12 15.72l-4.51 2.38.86-5.03L4.7 9.52l5.05-.72L12 4.2Z" />);

export const Shield = createIcon('Shield', <>
  <path d="M12 3.9 5.4 6.3v5.3c0 4.1 2.75 7.1 6.6 8.5 3.85-1.4 6.6-4.4 6.6-8.5V6.3L12 3.9Z" />
  <path d="m9.3 12 1.9 1.9 3.6-3.8" />
</>);

export const Users = createIcon('Users', <>
  <circle cx="9.3" cy="8.6" r="3.2" />
  <path d="M3.9 19.2c.4-3 2.6-4.9 5.4-4.9s5 1.9 5.4 4.9" />
  <path d="M15.6 5.6a3.2 3.2 0 0 1 0 6.1M17.4 14.6c1.55.65 2.55 2.2 2.8 4.6" />
</>);

export const User = createIcon('User', <>
  <circle cx="12" cy="8.4" r="3.6" />
  <path d="M5.4 19.6c.55-3.4 3.2-5.5 6.6-5.5s6.05 2.1 6.6 5.5" />
</>);

export const UserPlus = createIcon('UserPlus', <>
  <circle cx="10" cy="8.4" r="3.6" />
  <path d="M3.6 19.6c.55-3.4 3.1-5.5 6.4-5.5 1.3 0 2.5.3 3.5.9M18.2 13.6v6M15.2 16.6h6" />
</>);

export const Mail = createIcon('Mail', <>
  <rect x="3.8" y="5.6" width="16.4" height="12.8" rx="2.8" />
  <path d="m4.6 7.4 6.25 4.6c.7.5 1.6.5 2.3 0l6.25-4.6" />
</>);

export const Send = createIcon('Send', <>
  <path d="M5 11.7 18.9 5.1c.5-.25 1.05.3.8.8l-6.6 13.9c-.25.55-1.05.5-1.2-.1l-1.55-5.6-5.6-1.55c-.6-.15-.65-.95-.1-1.2Z" />
  <path d="m10.3 13.7 3.5-3.5" />
</>);

export const Globe = createIcon('Globe', <>
  <circle cx="12" cy="12" r="8.2" />
  <path d="M3.9 12h16.2M12 3.8c2.2 2.3 3.3 5 3.3 8.2s-1.1 5.9-3.3 8.2c-2.2-2.3-3.3-5-3.3-8.2s1.1-5.9 3.3-8.2Z" />
</>);

export const Clock = createIcon('Clock', <>
  <circle cx="12" cy="12" r="8.2" />
  <path d="M12 7.6V12l2.9 1.9" />
</>);

export const Target = createIcon('Target', <>
  <circle cx="12" cy="12" r="8.2" />
  <circle cx="12" cy="12" r="4.4" />
  <circle cx="12" cy="12" r=".9" fill="currentColor" stroke="none" />
</>);

export const Bolt = createIcon('Bolt', <path d="M13.2 3.8 5.9 13.1c-.3.4 0 .95.5.95h4.85l-.95 6.15 7.3-9.3c.3-.4 0-.95-.5-.95h-4.85l.95-6.15Z" />);

export const Chart = createIcon('Chart', <>
  <path d="M4.3 19.7h15.4" />
  <rect x="5.6" y="11.6" width="3" height="5.4" rx="1.1" />
  <rect x="10.5" y="5.6" width="3" height="11.4" rx="1.1" />
  <rect x="15.4" y="8.8" width="3" height="8.2" rx="1.1" />
</>);

export const TrendUp = createIcon('TrendUp', <>
  <path d="m4.4 16.6 4.9-4.9 3.3 3.3 6.9-6.9" />
  <path d="M15.2 8.1h4.3v4.3" />
</>);

export const Document = createIcon('Document', <>
  <path d="M6.9 3.9h6.45L18 8.55v10.25a1.7 1.7 0 0 1-1.7 1.7H6.9a1.7 1.7 0 0 1-1.7-1.7V5.6a1.7 1.7 0 0 1 1.7-1.7Z" />
  <path d="M13 4.1v3.4a1.2 1.2 0 0 0 1.2 1.2h3.6M8.6 13h6.8M8.6 16.4h4.4" />
</>);

export const Layers = createIcon('Layers', <>
  <path d="m12 4.2 8 4.3-8 4.3-8-4.3 8-4.3Z" />
  <path d="m4 12.2 8 4.3 8-4.3M4 15.9l8 4.3 8-4.3" />
</>);

export const Compass = createIcon('Compass', <>
  <circle cx="12" cy="12" r="8.2" />
  <path d="m14.9 9.1-1.55 4.25-4.25 1.55 1.55-4.25 4.25-1.55Z" />
</>);

export const Lock = createIcon('Lock', <>
  <rect x="5" y="10.4" width="14" height="9.8" rx="2.6" />
  <path d="M8.3 10.4V8a3.7 3.7 0 0 1 7.4 0v2.4" />
</>);

export const Chain = createIcon('Chain', <>
  <path d="M10.4 13.6a3.9 3.9 0 0 0 5.5 0l2.5-2.5a3.9 3.9 0 0 0-5.5-5.5l-.9.9" />
  <path d="M13.6 10.4a3.9 3.9 0 0 0-5.5 0l-2.5 2.5a3.9 3.9 0 0 0 5.5 5.5l.9-.9" />
</>);

export const Eye = createIcon('Eye', <>
  <path d="M3.4 12c1.8-3.9 4.9-6.1 8.6-6.1s6.8 2.2 8.6 6.1c-1.8 3.9-4.9 6.1-8.6 6.1S5.2 15.9 3.4 12Z" />
  <circle cx="12" cy="12" r="2.8" />
</>);

export const Pencil = createIcon('Pencil', <>
  <path d="M15.3 5.1a2.05 2.05 0 0 1 2.9 2.9l-9.5 9.5-3.9 1 1-3.9 9.5-9.5Z" />
  <path d="m13.8 6.6 3.6 3.6" />
</>);

export const Copy = createIcon('Copy', <>
  <rect x="8.4" y="8.4" width="11.4" height="11.4" rx="2.6" />
  <path d="M15.6 8.4V6.8a2.6 2.6 0 0 0-2.6-2.6H6.8a2.6 2.6 0 0 0-2.6 2.6V13a2.6 2.6 0 0 0 2.6 2.6h1.6" />
</>);

export const Trash = createIcon('Trash', <>
  <path d="M4.6 6.9h14.8M9.6 6.9V5.4c0-.65.55-1.2 1.2-1.2h2.4c.65 0 1.2.55 1.2 1.2v1.5" />
  <path d="m6.4 6.9.8 11.45a1.8 1.8 0 0 0 1.8 1.65h6c.95 0 1.75-.75 1.8-1.65l.8-11.45M10.3 10.8v5.4M13.7 10.8v5.4" />
</>);

export const Download = createIcon('Download', <>
  <path d="M12 4.3v10.6M7.8 10.9 12 15.1l4.2-4.2" />
  <path d="M4.8 15.8v1.9a2 2 0 0 0 2 2h10.4a2 2 0 0 0 2-2v-1.9" />
</>);

export const Upload = createIcon('Upload', <>
  <path d="M12 15.1V4.5M7.8 8.5 12 4.3l4.2 4.2" />
  <path d="M4.8 15.8v1.9a2 2 0 0 0 2 2h10.4a2 2 0 0 0 2-2v-1.9" />
</>);

export const Refresh = createIcon('Refresh', <>
  <path d="M19.5 11.2A7.5 7.5 0 0 0 6.3 7.2L4.6 9" />
  <path d="M4.4 4.9V9h4.1M4.5 12.8a7.5 7.5 0 0 0 13.2 4L19.4 15" />
  <path d="M19.6 19.1V15h-4.1" />
</>);

export const Filter = createIcon('Filter', <path d="M4.6 5.4h14.8c.5 0 .8.6.45 1L14 13.2v5.1c0 .4-.25.75-.6.9l-2.2.95a.65.65 0 0 1-.9-.6v-6.35L4.15 6.4c-.35-.4-.05-1 .45-1Z" />);

export const Search = createIcon('Search', <>
  <circle cx="10.9" cy="10.9" r="6.3" />
  <path d="m15.6 15.6 4.1 4.1" />
</>);

export const Play = createIcon('Play', <path d="M7.4 5.9v12.2c0 .75.8 1.2 1.45.8l9.6-6.1c.6-.4.6-1.25 0-1.6l-9.6-6.1c-.65-.4-1.45.05-1.45.8Z" />);

export const Pause = createIcon('Pause', <>
  <rect x="6.6" y="5.2" width="3.6" height="13.6" rx="1.3" />
  <rect x="13.8" y="5.2" width="3.6" height="13.6" rx="1.3" />
</>);

export const Mic = createIcon('Mic', <>
  <rect x="9" y="3.8" width="6" height="10.4" rx="3" />
  <path d="M5.9 11.2a6.1 6.1 0 0 0 12.2 0M12 17.3v2.9" />
</>);

export const Paperclip = createIcon('Paperclip', <path d="m19.1 11.3-6.9 6.9a4.5 4.5 0 0 1-6.4-6.4l7.2-7.2a3 3 0 0 1 4.25 4.25l-7.1 7.1a1.5 1.5 0 0 1-2.1-2.1l6.5-6.5" />);

/** Pointer cursor, for product demos and "each agent has its own cursor". Solid by default. */
export const Cursor = createIcon('Cursor', <path d="M5.6 4.3 18.9 9.95c.65.3.6 1.25-.1 1.45l-5.45 1.6-1.95 5.35c-.25.7-1.2.7-1.45.05L5.6 4.3Z" fill="currentColor" />);

/* ------------------------------------------------------------ theme */

export const Sun = createIcon('Sun', <>
  <circle cx="12" cy="12" r="3.6" />
  <path d="M12 3.6v1.6M12 18.8v1.6M20.4 12h-1.6M5.2 12H3.6M17.95 6.05l-1.15 1.15M7.2 16.8l-1.15 1.15M17.95 17.95 16.8 16.8M7.2 7.2 6.05 6.05" />
</>);

export const Moon = createIcon('Moon', <path d="M19.4 14.6A7.9 7.9 0 0 1 9.4 4.6a7.9 7.9 0 1 0 10 10Z" />);

/* ------------------------------------------------------------ actions */

export const Plus = createIcon('Plus', <path d="M12 5.2v13.6M5.2 12h13.6" />);
export const Minus = createIcon('Minus', <path d="M5.2 12h13.6" />);
export const Check = createIcon('Check', <path d="m5.4 12.6 4.1 4.1 9.1-9.4" />);
export const Close = createIcon('Close', <path d="m6.3 6.3 11.4 11.4M17.7 6.3 6.3 17.7" />);
export const More = createIcon('More', <>
  <circle cx="6.2" cy="12" r="1.15" fill="currentColor" stroke="none" />
  <circle cx="12" cy="12" r="1.15" fill="currentColor" stroke="none" />
  <circle cx="17.8" cy="12" r="1.15" fill="currentColor" stroke="none" />
</>);
export const SignOut = createIcon('SignOut', <>
  <path d="M10.4 4.4H7a2 2 0 0 0-2 2v11.2a2 2 0 0 0 2 2h3.4" />
  <path d="m14.6 8 4 4-4 4M18.4 12H9.6" />
</>);
export const External = createIcon('External', <>
  <path d="M13.6 4.6h5.8v5.8M19.2 4.8l-8 8" />
  <path d="M17.4 13.8v3.6a2 2 0 0 1-2 2H6.6a2 2 0 0 1-2-2V8.6a2 2 0 0 1 2-2h3.6" />
</>);

/* ------------------------------------------------------------ arrows */

export const ArrowRight = createIcon('ArrowRight', <path d="M4.8 12h14.2M13.4 6.4 19 12l-5.6 5.6" />);
export const ArrowLeft = createIcon('ArrowLeft', <path d="M19.2 12H5M10.6 6.4 5 12l5.6 5.6" />);
export const ArrowUp = createIcon('ArrowUp', <path d="M12 19.2V5M6.4 10.6 12 5l5.6 5.6" />);
export const ArrowUpRight = createIcon('ArrowUpRight', <path d="M7.2 16.8 16.6 7.4M8.6 7.2h8.2v8.2" />);
export const ChevronDown = createIcon('ChevronDown', <path d="m6.8 9.6 5.2 5.2 5.2-5.2" />);
export const ChevronUp = createIcon('ChevronUp', <path d="m6.8 14.4 5.2-5.2 5.2 5.2" />);
export const ChevronRight = createIcon('ChevronRight', <path d="m9.6 6.8 5.2 5.2-5.2 5.2" />);
export const ChevronLeft = createIcon('ChevronLeft', <path d="m14.4 6.8-5.2 5.2 5.2 5.2" />);
export const ChevronsUpDown = createIcon('ChevronsUpDown', <path d="m8.2 9.4 3.8-3.8 3.8 3.8M8.2 14.6l3.8 3.8 3.8-3.8" />);

/** Indeterminate progress arc: a faint track, an arc in the current colour and
 *  a peach head. Spin it with `animate-spin`. */
export const Spinner = createIcon('Spinner', <>
  <circle cx="12" cy="12" r="8" opacity="0.16" />
  <path d="M20 12a8 8 0 1 1-8-8" />
  <circle cx="12" cy="4" r="1.5" fill="#F6B58D" stroke="none" />
</>);
