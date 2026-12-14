import React from 'react';
import { iconArtwork, type ArtworkName } from './artwork';
import { artworkHover, artworkHoverScale } from './artworkHover';
import { artworkMotion } from './artworkMotion';
import targetFace from './motion/target-face.webp';
import shieldFace from './motion/shield-face.webp';
import rocketExhaust from './motion/rocket-exhaust.webp';
import targetDart from './motion/target-dart.webp';

/** Hover uses a matching full-image state; these SVG additions remain for scroll and working states. */
export function ArtworkLayers({ artwork }: { artwork: ArtworkName }) {
  const motion = artworkMotion[artwork];
  const hoverSize = 24 * artworkHoverScale[artwork];
  const hoverOffset = (24 - hoverSize) / 2;
  const source = artwork === 'opportunity' ? targetFace
    : artwork === 'approval' ? shieldFace : iconArtwork[artwork];
  return <>
    {artwork === 'rocket' && <image className="im-exhaust" href={rocketExhaust} x="-3" y="12" width="15" height="15" />}
    {motion === 'pages' && <image className="im-page-back" href={source} width="24" height="24" />}
    <g className="im-object">
      <image className="im-base" href={source} width="24" height="24" preserveAspectRatio="xMidYMid meet" />
      <image className="im-hover" href={artworkHover[artwork]} x={hoverOffset} y={hoverOffset} width={hoverSize} height={hoverSize} preserveAspectRatio="xMidYMid meet" />
    </g>
    {artwork === 'approval' && <g className="im-shield-check" fill="none" strokeLinecap="round" strokeLinejoin="round">
      <path pathLength="1" d="m7 12 3.5 3.5 6-7" stroke="#5d80ce" strokeWidth="2.8" transform="translate(0 .6)" />
      <path pathLength="1" d="m7 12 3.5 3.5 6-7" stroke="white" strokeWidth="2.8" />
    </g>}
    {motion === 'target' && <>
      <circle className="im-impact im-effect" cx="11.5" cy="13" r="7" stroke="#6a98ff" strokeWidth=".9" />
      <image className="im-dart" href={targetDart} x="7" y="-3" width="19" height="19" />
    </>}
    <g className="im-effect" fill="none" stroke="#7aa2ff" strokeWidth="1.15" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {motion === 'scan' && <><path className="im-scan" d="M4 11h16" stroke="#fff" strokeWidth="1.6" /><path className="im-trace" pathLength="1" d="M3 7V3h4m10 0h4v4m0 10v4h-4M7 21H3v-4" /></>}
      {motion === 'route' && <><path className="im-trace" pathLength="1" d="M4 19v-5a3 3 0 0 1 3-3h9a3 3 0 0 0 3-3V4" /><circle className="im-route-dot" cx="19" cy="4" r="2" fill="#c7d9ff" stroke="white" /></>}
      {motion === 'connect' && <><path className="im-connect-left" d="m6 9 3 3-3 3" strokeWidth="1.6" /><path className="im-connect-right" d="m18 9-3 3 3 3" strokeWidth="1.6" /><path className="im-trace" pathLength="1" d="m11 7 2 4-3 2 3 4" stroke="#fff" /></>}
      {motion === 'type' && <><path className="im-trace im-typing" pathLength="1" d="M6 8h8M6 11h11M6 14h6" stroke="white" /><path className="im-caret" d="M17 12v3" stroke="white" /></>}
      {motion === 'approve' && <><circle className="im-impact" cx="12" cy="12" r="10" stroke="#8faef3" />{artwork !== 'approval' && <path className="im-trace" pathLength="1" d="m7 12 3.5 3.5 6-7" stroke="white" strokeWidth="2.2" />}</>}
      {motion === 'draw' && <path className="im-trace" pathLength="1" d="M4 6h16v13H4V6m2 10 4-5 4 3 4-6" stroke="white" />}
      {motion === 'chart' && <g className="im-bars" strokeWidth="2"><path d="M7 18v-4" /><path d="M12 18V9" /><path d="M17 18V5" /></g>}
      {motion === 'chat' && <g className="im-dots" fill="white" stroke="none"><circle cx="7" cy="11" r="1.3" /><circle cx="12" cy="11" r="1.3" /><circle cx="17" cy="11" r="1.3" /></g>}
      {motion === 'signal' && <><path className="im-wave-one" d="M19 7q4 5 0 10" /><path className="im-wave-two" d="M22 4q6 8 0 16" /></>}
      {motion === 'people' && <><path className="im-trace" pathLength="1" d="M3 18q9-17 18 0" /><circle className="im-person-one" cx="4" cy="5" r="1.4" fill="#c2d7ff" /><circle className="im-person-two" cx="20" cy="5" r="1.4" fill="white" /></>}
      {motion === 'assemble' && <g className="im-tool-gear"><path d="M18 13v2m0 6v2m-5-5h2m6 0h2m-8.5-3.5L16 16m4 4 1.5 1.5m-7 0L16 20m4-4 1.5-1.5" /><circle cx="18" cy="18" r="2.5" fill="#e8efff" /></g>}
      {motion === 'clock' && <g className="im-hand"><path d="M12 6v6l4 2" stroke="white" strokeWidth="1.5" /></g>}
      {motion === 'compass' && <path className="im-hand" d="m12 5-3 9 3-2 3 2-3-9Z" fill="white" />}
      {motion === 'calendar' && <><path className="im-date" d="M6 10h12v8H6Z" fill="#dce7ff" stroke="white" /><path className="im-trace" pathLength="1" d="m9 14 2 2 4-4" stroke="#426bd1" /></>}
      {motion === 'glow' && <g className="im-rays"><path d="M12 0v3m0 18v3M0 12h3m18 0h3M3 3l2 2m14 14 2 2M3 21l2-2M19 5l2-2" /></g>}
      {motion === 'orbit' && <ellipse className="im-orbit" cx="12" cy="12" rx="12" ry="5" transform="rotate(-25 12 12)" />}
      {motion === 'bubble' && <g className="im-bubbles"><circle cx="8" cy="10" r="1.4" fill="#dceaff" /><circle cx="15" cy="6" r="1" fill="white" /><circle cx="13" cy="14" r="1.6" /></g>}
      {(motion === 'upload' || motion === 'download') && <path className="im-transfer" d={motion === 'upload' ? 'M12 19V5m-4 4 4-4 4 4' : 'M12 5v14m-4-4 4 4 4-4'} stroke="white" strokeWidth="1.8" />}
      {motion === 'mail' && <path className="im-envelope" d="m3 8 9 6 9-6M3 8l9-5 9 5" stroke="white" />}
      {motion === 'filter' && <g className="im-filter"><path d="M5 7h14M8 12h8m-5 5h2" stroke="white" strokeWidth="1.6" /></g>}
      {motion === 'steam' && <path className="im-steam" d="M8 8C4 4 11 3 8 0m7 8c-4-4 3-5 0-8" />}
      {motion === 'home' && <path className="im-window" d="M9 12h6v7H9Z" fill="#fff2a0" stroke="white" />}
      {motion === 'click' && <g className="im-click"><path d="M4 3 6 6m6-6v4m7 0-3 3" /><circle cx="10" cy="10" r="6" /></g>}
      {motion === 'bin' && <path className="im-lid" d="M5 6h14M9 3h6" strokeWidth="2" />}
    </g>
  </>;
}
