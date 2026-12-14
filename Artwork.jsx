import React from "react";
import { Pixel } from "./Pixel.jsx";

// Legacy entry point used across the dashboard. Every glyph is our own pixel
// artwork from Pixel.jsx; no bitmap icon assets are loaded.
export function art(name) {
  return <Pixel name={name} className="art" />;
}
