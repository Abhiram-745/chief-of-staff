import React, { forwardRef, type ReactNode, type SVGProps } from 'react';
import type { ArtworkName } from './artwork';
import { ArtworkLayers } from './ArtworkLayers';
import { artworkMotion } from './artworkMotion';

export type ArtworkIconProps = Omit<SVGProps<SVGSVGElement>, 'ref'> & {
  size?: number | string;
  title?: string;
  weight?: string;
  mirrored?: boolean;
  absoluteStrokeWidth?: boolean;
  working?: boolean;
};

/** Shared SVG contract for both app glyphs and scroll-driven editorial illustrations. */
export const AnimatedArtwork = forwardRef<SVGSVGElement, ArtworkIconProps & {
  artwork: ArtworkName;
  iconName?: string;
  scrollMotion?: boolean;
}>(({ artwork, iconName = artwork, scrollMotion, size = 20, title, className, weight: _weight,
  mirrored, absoluteStrokeWidth: _absolute, working, children: _children, ...props }, ref) => (
  <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="none"
    aria-hidden={title || props['aria-label'] || props['aria-labelledby'] ? undefined : true}
    role={title ? 'img' : undefined} focusable="false" {...props} ref={ref}
    className={['art-icon', className].filter(Boolean).join(' ')}
    data-icon={iconName} data-artwork={artwork} data-motion={artworkMotion[artwork]}
    data-working={working || undefined} data-scroll-motion={scrollMotion || undefined}>
    {title && <title>{title}</title>}
    <g className="im-playback" transform={mirrored ? 'translate(24 0) scale(-1 1)' : undefined}>
      <ArtworkLayers artwork={artwork} />
      {/Off$|Slash$|Disconnect$/.test(iconName) && (
        <g fill="none" strokeLinecap="round"><path d="M5 4 20 20" stroke="white" strokeWidth="3.5" /><path d="M5 4 20 20" stroke="#315acb" strokeWidth="1.8" /></g>
      )}
      {/Plus$|Minus$/.test(iconName) && (
        <g stroke="#315acb" strokeWidth="1.6" strokeLinecap="round"><circle cx="18.5" cy="17.5" r="4.4" fill="white" stroke="#b7c9f4" /><path d="M16.3 17.5h4.4" />{iconName.endsWith('Plus') && <path d="M18.5 15.3v4.4" />}</g>
      )}
    </g>
  </svg>
));
AnimatedArtwork.displayName = 'AnimatedArtwork';

/** Factory names stay stable for the lucide names the app imports and its handwritten glyphs. */
export function createArtworkIcon(displayName: string, artwork: ArtworkName, defaultSize = 20) {
  const Icon = forwardRef<SVGSVGElement, ArtworkIconProps>((props, ref) => (
    <AnimatedArtwork size={defaultSize} {...props} ref={ref} artwork={artwork} iconName={displayName} />
  ));
  Icon.displayName = displayName;
  return Icon;
}

/** Tiny controls stay crisp and inherit the button's ink, including on cobalt actions. */
const controls = {
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  check: <path d="m5 12 4.5 4.5L19 7" />,
  down: <path d="m6 9 6 6 6-6" />,
  up: <path d="m6 15 6-6 6 6" />,
  left: <path d="m15 6-6 6 6 6" />,
  right: <path d="m9 6 6 6-6 6" />,
  arrowRight: <path d="M4 12h16m-6-6 6 6-6 6" />,
  arrowLeft: <path d="M20 12H4m6-6-6 6 6 6" />,
  arrowUp: <path d="M12 20V4m-6 6 6-6 6 6" />,
  arrowDown: <path d="M12 4v16m-6-6 6 6 6-6" />,
  arrowUpRight: <path d="M6 18 18 6M7 6h11v11" />,
  external: <><path d="M13 4h7v7m0-7L10 14" /><path d="M9 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-3" /></>,
  more: <g fill="currentColor" stroke="none"><circle cx="5" cy="12" r="1.7" /><circle cx="12" cy="12" r="1.7" /><circle cx="19" cy="12" r="1.7" /></g>,
  menu: <path d="M4 6h16M4 12h16M4 18h11" />,
  pause: <g fill="currentColor" stroke="none"><rect x="6" y="4" width="4" height="16" rx="1.5" /><rect x="14" y="4" width="4" height="16" rx="1.5" /></g>,
  stop: <rect x="5" y="5" width="14" height="14" rx="3" fill="currentColor" stroke="none" />,
} satisfies Record<string, ReactNode>;

export type ControlName = keyof typeof controls;

export function createControlIcon(displayName: string, control: ControlName, defaultSize = 20) {
  const Icon = forwardRef<SVGSVGElement, ArtworkIconProps>(
    ({ size = defaultSize, title, className, weight: _weight, mirrored, absoluteStrokeWidth: _absolute, working: _working, children: _children, strokeWidth = 2.2, ...props }, ref) => (
      <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24"
        fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round"
        aria-hidden={title || props['aria-label'] || props['aria-labelledby'] ? undefined : true}
        role={title ? 'img' : undefined} focusable="false" {...props} ref={ref}
        className={['control-icon', className].filter(Boolean).join(' ')} data-icon={displayName}>
        {title && <title>{title}</title>}
        <g transform={mirrored ? 'translate(24 0) scale(-1 1)' : undefined}>
          <g opacity="0.12" transform="translate(0 .55)">{controls[control]}</g>
          {controls[control]}
        </g>
      </svg>
    ),
  );
  Icon.displayName = displayName;
  return Icon;
}
