/** Shared, transparent matte 3D artwork, bundled by Vite. Keep real service logos outside this family. */
const files = import.meta.glob('./art/*.webp', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;

export const artworkNames = ["research", "customer", "tools", "opportunity", "roadmap", "stages", "task-detail", "weekly-review", "canvas", "layers", "connections", "calendar", "team", "specialists", "computer", "approval", "text", "sticky", "flowchart", "chart", "table", "kanban", "timeline", "frame", "image", "document", "folder", "quote", "branch", "experiment", "balance", "slides", "home", "chat", "library", "settings", "bell", "microphone", "send", "attachment", "upload", "download", "trash", "edit", "globe", "clock", "idea", "rocket", "lock", "eye", "grid", "company", "database", "terminal", "billing", "warning", "play", "cursor", "filter", "compass", "moon", "sun", "hand", "spark", "flag", "cloud", "camera", "phone", "save", "pin", "heart", "award", "announcement", "currency", "power", "info", "hourglass", "search-document", "coffee", "cookie", "copy", "mail", "lightning"] as const;

export type ArtworkName = typeof artworkNames[number];

export const iconArtwork = Object.fromEntries(
  artworkNames.map((name) => [name, files[`./art/${name}.webp`]]),
) as Readonly<Record<ArtworkName, string>>;
