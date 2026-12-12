import React from "react";

// Match each alternate pose to the resting icon's visible footprint.
const hoverScale = {
  home: 1.096,
  team: 1.043,
  calendar: 1.1,
  chat: 1.072,
  flag: 1.08,
  grid: 1.076,
  library: 1.076,
  approval: 1.144,
  layers: 1.091,
  idea: 1.072,
  spark: 1.084,
  settings: 1.094,
  connections: 1.051,
};

export function art(name) {
  const size = 24 * hoverScale[name];
  const offset = (24 - size) / 2;
  return (
    <svg
      className="pythe-3d-icon"
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
    >
      <image
        className="im-base"
        href={"/" + name + "-v1.webp"}
        width="24"
        height="24"
      />
      <image
        className="im-hover"
        href={"/icons/hover/" + name + "-hover-v2.webp"}
        x={offset}
        y={offset}
        width={size}
        height={size}
      />
    </svg>
  );
}
