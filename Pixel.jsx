import React from "react";

// Performance OS pixel artwork. Every glyph is drawn here on a 12×12 grid so
// the icon set is our own, scales crisply and follows the light/dark theme.
// b = accent, l = light accent, d = deep accent, a = amber, w = white, k = ink
const glyphs = {
  home: [
    "............",
    ".....bb.....",
    "....bbbb....",
    "...bbbbbb...",
    "..bbbbbbbb..",
    ".bbbbbbbbbb.",
    "..llllllll..",
    "..llllllll..",
    "..ll.aa.ll..",
    "..ll.aa.ll..",
    "..ll.aa.ll..",
    "............",
  ],
  team: [
    "............",
    ".......ll...",
    "..bb..llll..",
    ".bbbb.llll..",
    ".bbbb..ll...",
    "..bb........",
    "......llll..",
    ".bbbb.lllll.",
    "bbbbbblllll.",
    "bbbbbblllll.",
    "bbbbbb......",
    "............",
  ],
  calendar: [
    "..a.....a...",
    ".bbbbbbbbbb.",
    ".bbbbbbbbbb.",
    ".llllllllll.",
    ".lbblbblbbl.",
    ".lbblbblbbl.",
    ".llllllllll.",
    ".lbblaalbbl.",
    ".lbblaalbbl.",
    ".llllllllll.",
    "............",
    "............",
  ],
  chat: [
    "............",
    ".bbbbbbb....",
    ".bbbbbbb....",
    ".bwbwbwb....",
    ".bbbbbbb....",
    ".bb..aaaaaa.",
    ".b...aaaaaa.",
    ".....awawaa.",
    ".....aaaaaa.",
    "........aa..",
    ".........a..",
    "............",
  ],
  flag: [
    "............",
    ".dbbbbbb....",
    ".dbbbbbbbb..",
    ".dbbwbbbbb..",
    ".dbbbbbbbb..",
    ".dbbbbbb....",
    ".d..........",
    ".d..........",
    ".d..........",
    ".d..........",
    "aaa.........",
    "............",
  ],
  library: [
    "............",
    ".bb.ll......",
    ".bb.ll..aa..",
    ".ww.ww..aa..",
    ".bb.ll.aa...",
    ".bb.ll.aa...",
    ".bb.llaa....",
    ".bb.llaa....",
    ".ww.wwww....",
    ".bb.llaa....",
    "dddddddddd..",
    "............",
  ],
  connections: [
    "............",
    "...b..b.....",
    "...b..b.....",
    "..bbbbbb....",
    "..bbbbbb....",
    "..bblbbb....",
    "...bbbb.....",
    "....bb......",
    "....aa......",
    ".....aaa....",
    ".......aaa..",
    "............",
  ],
  settings: [
    ".....bb.....",
    "..b.bbbb.b..",
    ".bbbbbbbbbb.",
    "..bbbllbbb..",
    ".bbbl..lbbb.",
    "bbbl....lbbb",
    "bbbl....lbbb",
    ".bbbl..lbbb.",
    "..bbbllbbb..",
    ".bbbbbbbbbb.",
    "..b.bbbb.b..",
    ".....bb.....",
  ],
  spark: [
    "....b.......",
    "....b.......",
    "...bbb......",
    "..bbbbb.....",
    "bbbbwbbbb...",
    "..bbbbb.....",
    "...bbb...a..",
    "....b...aaa.",
    "....b....a..",
    "............",
    "............",
    "............",
  ],
  approval: [
    "....bbbb....",
    "..bbbbbbbb..",
    ".bbbbbbbbbb.",
    ".bbbbbbbbbb.",
    ".bbbbbbbbwb.",
    ".bwbbbbbwbb.",
    ".bbwbbbwbbb.",
    "..bbwbwbbb..",
    "..bbbwbbbb..",
    "...bbbbbb...",
    "....bbbb....",
    ".....bb.....",
  ],
  layers: [
    "............",
    ".........aa.",
    ".........aa.",
    "......ll.aa.",
    "......ll.aa.",
    "...bb.ll.aa.",
    "...bb.ll.aa.",
    "bb.bb.ll.aa.",
    "bb.bb.ll.aa.",
    "bb.bb.ll.aa.",
    "dddddddddddd",
    "............",
  ],
  grid: [
    "............",
    ".bbbb.llll..",
    ".bbbb.llll..",
    ".bbbb.llll..",
    ".bbbb.llll..",
    "............",
    ".llll.aaaa..",
    ".llll.aaaa..",
    ".llll.aaaa..",
    ".llll.aaaa..",
    "............",
    "............",
  ],
  idea: [
    "....aaaa....",
    "...aaaaaa...",
    "..aaawaaaa..",
    "..aawaaaaa..",
    "..aaaaaaaa..",
    "...aaaaaa...",
    "....aaaa....",
    "....bbbb....",
    "....llll....",
    "....bbbb....",
    ".....bb.....",
    "............",
  ],
  bell: [
    ".....aa.....",
    "....bbbb....",
    "...bbbbbb...",
    "...bbbwbb...",
    "...bbbbbb...",
    "...bbbbbb...",
    "..bbbbbbbb..",
    ".bbbbbbbbbb.",
    ".llllllllll.",
    ".....aa.....",
    "............",
    "............",
  ],
  invite: [
    "............",
    "...bbb......",
    "..bbbbb.....",
    "..bbbbb..a..",
    "...bbb...a..",
    ".......aaaaa",
    "..lllll..a..",
    ".lllllll.a..",
    ".lllllll....",
    ".lllllll....",
    "............",
    "............",
  ],
  notes: [
    "............",
    ".llllllll...",
    ".lbbbbbbl...",
    ".llllllll...",
    ".lbbbbbll...",
    ".llllllll.a.",
    ".lbbbbll.aa.",
    ".lllllll.aa.",
    ".lbbbll.aa..",
    ".llllll.a...",
    ".........k..",
    "............",
  ],
};
const glyphNames = {
  people: "team",
  oneonones: "calendar",
  studio: "chat",
  followups: "flag",
  playbook: "library",
  plug: "connections",
  shield: "approval",
  chart: "layers",
};
const fills = {
  b: "var(--px-b)",
  l: "var(--px-l)",
  d: "var(--px-d)",
  a: "var(--px-a)",
  w: "var(--px-w)",
  k: "var(--px-k)",
};
function cells(rows) {
  const out = [];
  rows.forEach((row, y) => {
    let x = 0;
    while (x < 12) {
      const c = row[x];
      if (!fills[c]) {
        x++;
        continue;
      }
      let w = 1;
      while (x + w < 12 && row[x + w] === c) w++;
      out.push(
        <rect key={x + "-" + y} x={x} y={y} width={w} height={1} fill={fills[c]} />,
      );
      x += w;
    }
  });
  return out;
}
const cache = {};
export function Pixel({ name, size, className = "" }) {
  const key = glyphNames[name] || name;
  const rows = glyphs[key] || glyphs.spark;
  cache[key] ||= cells(rows);
  return (
    <svg
      className={"px " + className}
      viewBox="0 0 12 12"
      width={size}
      height={size}
      shapeRendering="crispEdges"
      aria-hidden="true"
      focusable="false"
      data-glyph={key}
    >
      {cache[key]}
    </svg>
  );
}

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
