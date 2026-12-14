# Performance OS redesign

A full redesign of the web app (dashboard and main app), plus AI features that help managers and a refresh of the Slack Home tab. The visual direction takes its *feel* from the design reference (calm off-white canvas, one cobalt accent, heavy headlines, hairline cards, a deep-blue animated hero). All copy, the mascot ("Pip") and the pixel icons are our own. No reference assets or branding are used.

Screenshots: `before/` is the old UI and `after/` is the first redesign, both from `/demo` at 1440 px and 390 px, in light and dark. The later restyle below is not pictured here.

## Restyle: quieter, closer to the reference

The first redesign read as too loud. The restyle keeps every page, route, test hook and behaviour and changes only the look:

- **Tokens**: exact porcelain (light) and midnight (dark) values: white canvas on a cool `#f6f7f9` sidebar, ink `#11141b`, hairlines at 8% ink, one cobalt action colour (`#2546cb` / `#4268e7`), amber, green and red status inks, a 24px card radius on Home and 20px elsewhere, and one shared card shadow.
- **Fonts**: Geist and Geist Mono variable, self-hosted from `fonts/` and bundled by Vite (SIL OFL 1.1, see `fonts/OFL.txt`). No external font requests.
- **Type**: smaller and tighter: 36px page titles, 17px card titles, 13–14px body, monospace row numbers.
- **Buttons**: three kinds only: solid cobalt, outline and ghost, all pill-shaped at 38px (32px small).
- **Hero**: deep cobalt silk with film grain, drawn with CSS and SVG noise. The blurred orbs and glow are gone. The ask box is a white core in a frosted bezel, with glass suggestion chips.
- **Cards and rows**: hairline cards, a 3px cobalt edge on the focus card, 56px list rows with hairline separators, segmented pill tabs, neutral grey initials avatars and dot-plus-text status chips.
- **Icons**: the shared matte 3D object artwork (`icons/art`, with hover poses in `icons/hover`), bundled by Vite and drawn through `icons/ArtworkIcon.tsx`. Small controls (arrows, close, check, plus) are stroke icons that inherit the text colour. `icons/lucide.tsx` maps every icon name the app uses onto this set, so there is no lucide dependency. Icons play a short motion on hover or focus and stay still with reduced motion.
- **Home**: hero, then *Do this next* with follow-through, then *Next up* with your team, then four shortcut cards and recent activity (with an empty state). Upcoming 1:1s and the slipping digest stay one click away from the focus card, the shortcuts and the ask box.
- **Dark mode**: every dark override also applies when dark comes from the system setting.
- **Removed**: sparkle icons and "AI" labels on buttons, gradient borders, the coloured Slack chip, the rotated Slack mock and its shadow, and marketing copy on Connections. The private-coach strip is now a quiet list row.
- **Mobile**: focus-card buttons stack full width, Playbook techniques become compact rows and the Feedback studio chat sizes to its content.

## What changed

### Design system and shell
- New `theme.css` replaces `style.css`, `dashboard.css` and `workspace.css`. It has tokens for light and dark (follows the system setting, with a manual toggle saved in `pos-theme` only when the user picks a theme), Geist, hairline cards, status chips, monospace row numbers and segmented progress bars.
- Grouped left sidebar (Manage / Coach / Workspace) with a rounded workspace pill and a popover that fades and scales in. The active item is a pale blue pill and every item has a pixel icon. Below 920px the sidebar becomes a drawer behind a dimmed backdrop. A closed drawer is hidden from focus.
- Loading goes from a grey skeleton to "Loading your workspace…", then cards enter with a staggered blur, fade and rise. Reduced motion is respected.
- Dialogs fade and scale in, and become bottom sheets on phones.
- `coach/*.css` uses theme tokens instead of hard-coded colours, so the signed-in feed and the sample work in dark mode too.
- Our own pixel icon set, the Pip mascot, initials avatars and an SVG favicon (`Pixel.jsx`). The old webp/jpg artwork is removed.

### Structure
- **Home**: a cobalt hero (silk texture and grain) holds the "Ask Performance OS anything" box with glassy suggestion chips. Below it: *Do this next* (primary card), follow-through this week (big stat and day ladder), upcoming 1:1s, *What's slipping*, *Next up*, your team, shortcut cards (pixel icon, key badge, round arrow) and recent activity.
- **People**: a searchable card grid with goal, latest update, status chips, a prep brief and 1:1 actions.
- **1:1s**: Upcoming, Awaiting outcome and Completed, with one-click AI briefs.
- **Feedback studio**: scenarios, a live role-play chat with a stage bar, a debrief and a tone check.
- **Follow-ups**: notes to follow-ups, plus Open and Completed tabs.
- **Playbook**, **Routines**: restyled.
- **Connections**: Add to Slack with a Slack App Home preview (demo). Signed-in users keep the existing modal.
- Removed: the old Today page and the wave interactions.

### AI features
These run on the device in the demo workspace. With server coaching enabled they also use the existing protected `slack/coach` function, so keys never reach the client.
- **Ask box**: answers manager questions (prep, slipping, promises, who needs attention, feedback, delegation, agenda, person and search) from the manager's own snapshot.
- **One-click 1:1 prep brief**: what changed since last time, commitments, topics, a suggested opening and good questions.
- **Feedback role-play**: realistic replies, live hints, and a debrief with what worked, what to adjust and a stronger opening.
- **Notes to follow-ups**: pulls out each commitment with an owner and a due date for you to review before adding.
- **Weekly "what's slipping" digest**: overdue items, blockers, missed check-ins and stale goals.
- **Tone check** on feedback drafts, also inside the brief editor.
- Shared engine: `supabase/functions/_shared/assist.js`. Client wrapper: `ai.js`. Server kinds (`ask`, `slipping`, `tone`, `roleplay`, `debrief`) live in `responses.js` and `slack/app.js` and use the existing budget, safety filters and strict schemas. Notes and role-play transcripts never leave the device.

### Slack
- The App Home tab, bot cards and flow cards (`home.js`, `views.js`, `card.js`, `flow-cards.js`) are restyled to match within Block Kit's limits. No new scopes.

### Tests
- New: `tests/assist.test.js`, `tests/coach-kinds.test.js` and `tests/ai-client.test.js`. They cover demo fallbacks, the server merge and that notes are never sent.
- `scripts/smoke.mjs` is updated for the new Ask box label and the "What's slipping?" chip.
- `npm test` passes (123 tests). `npm run build`, `smoke:sample`, `smoke`, `smoke:pilot`, `smoke:work` and `smoke:todoist` all pass.

### Not touched
- Existing migrations, Slack scopes, secrets and `.env` files, `scripts/dashboard-env.mjs`, and the `envPrefix` in `vite.config.js`. Nothing was deployed.
