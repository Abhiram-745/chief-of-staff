# Pythe design language (observed Dec 14 2026)

## Files in this pack
- **screenshots/**: about 160 JPGs at 1920x1072 (a few crops show a terminal tooltip at the bottom; ignore it).
  - `NN-page-loading-1..10`: entry-animation frames about 0.4 s apart.
  - `settled-top` and `scroll-N`: the full page.
  - Pages: 01 dashboard, 10 plan, 11 hq, 12 canvas, 13 library, 14 connectors, 15 deploy, 16 fellow, 17 admin.
  - 20 workspaces dropdown, 21 and 23 hover states, 22 hero orbs close-up (plus a 2x zoom).
  - 30-33 dark theme, 40 tips popover, 50-51 narrow width (532 px).
- **pythe-walkthrough.mp4**: about 9.5 min of screen recording of the whole walkthrough. Use it for motion, timing and the drifting hero.

## Layout
A pale off-white page with a light left sidebar, grouped into labelled sections (Build / Workspace / Access). A rounded white workspace pill sits at the top, and the active nav item is a pale blue pill. Content sits in a centred column of large cards.

## Colour
Mostly white and cool grey, with ONE strong royal/cobalt blue for primary buttons, the hero and active states. There are small orange and amber accents: a pixel-style mascot avatar and "needs attention" dots. Status chips are pastel. Dark theme uses dark navy and charcoal surfaces with the same blue.

## Type
A clean, tight grotesque sans (Geist is already in the repo and is a good fit).
- Headlines are large and heavy. The hero has a lighter, faded second line.
- Body text is small and grey.
- Stats are huge numbers (a big "0%").
- Row numbers (01, 02, 03) are monospace.

## Cards
- Large radius (16-20 px), hairline borders and very soft shadows.
- The primary card has a blue outline.
- Shortcut cards carry a small pixel-style icon, a keyboard-shortcut badge (H, C, L, R) and a circular arrow button.
- Stage progress shows as a segmented bar.

## Hero
A deep blue panel with animated, flowing light waves and blurred orbs (a silk or nebula texture) that keep drifting. A white input pill with a glowing border sits inside it ("Ask ... anything"), with glassy suggestion chips below.

## Motion
- Loading goes grey skeleton → "Loading your workspace…" → hero and cards blur-and-fade in with a slight upward rise, staggered.
- Hover gives a subtle grey fill.
- Popovers and dropdowns fade and scale in.
