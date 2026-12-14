import React from "react";

import { AnimatedArtwork } from "./icons/ArtworkIcon";

// Object icons: the shared matte 3D artwork (icons/art). Older call sites use
// these short names, so they map onto the artwork family here.
const artworkFor = {
  home: "home",
  team: "team",
  people: "team",
  calendar: "calendar",
  oneonones: "calendar",
  flag: "flag",
  followups: "flag",
  chat: "chat",
  studio: "chat",
  library: "library",
  playbook: "library",
  routines: "clock",
  grid: "grid",
  connections: "connections",
  plug: "connections",
  settings: "settings",
  approval: "approval",
  shield: "approval",
  layers: "layers",
  chart: "chart",
  idea: "idea",
  bell: "bell",
  invite: "customer",
  notes: "document",
  document: "document",
  lock: "lock",
  clock: "clock",
};
export function Pixel({ name, size, className = "" }) {
  const artwork = artworkFor[name] || name;
  return <AnimatedArtwork artwork={artwork} size={size || 20} className={className} />;
}

const fills = {
  b: "var(--px-b)",
  l: "var(--px-l)",
  d: "var(--px-d)",
  a: "var(--px-a)",
  w: "var(--px-w)",
  k: "var(--px-k)",
};

// Pip, the Performance OS helper. A small blue pixel creature with an amber
// antenna that appears wherever the assistant is speaking.
const pip = [
  "......a.......",
  "......a.......",
  ".....aaa......",
  "....bbbbbb....",
  "..bbbbbbbbbb..",
  ".bbbbbbbbbbbb.",
  ".bbwwkbbwwkbb.",
  ".bbwwkbbwwkbb.",
  "bbbbbbbbbbbbbb",
  "bbaabbbbbbaabb",
  ".bbbbbkkbbbbb.",
  ".bbbbbbbbbbbb.",
  "..bbbbbbbbbb..",
  "...dd....dd...",
];
let pipCells;
export function Mascot({ size = 28, className = "" }) {
  pipCells ||= (() => {
    const out = [];
    pip.forEach((row, y) => {
      for (let x = 0; x < 14; x++) {
        const c = row[x];
        if (fills[c])
          out.push(<rect key={x + "-" + y} x={x} y={y} width={1.02} height={1.02} fill={c === "w" ? "#fff" : fills[c]} />);
      }
    });
    return out;
  })();
  return (
    <svg
      className={"pip " + className}
      viewBox="0 0 14 14"
      width={size}
      height={size}
      shapeRendering="crispEdges"
      aria-hidden="true"
      focusable="false"
    >
      {pipCells}
    </svg>
  );
}

// Initial avatars with a stable pastel per name. No photos are bundled.
const tints = ["blue", "amber", "green", "violet", "rose", "teal"];
export function Avatar({ name = "?", size = 32, className = "" }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((n) => n[0].toUpperCase())
    .join("");
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return (
    <span
      className={"avatar " + className}
      data-tint={tints[h % tints.length]}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.38) }}
      aria-hidden="true"
    >
      {initials}
    </span>
  );
}
