// The only browser handoff is the provider's hosted consent screen. Never
// navigate to a custom redirect supplied by an account, a task or a model.
export function connectLink(raw) {
  try {
    const u = new URL(raw);
    if (
      u.origin === "https://connect.composio.dev" &&
      !u.username &&
      !u.password &&
      !u.hash &&
      !u.search &&
      /^\/link\/[A-Za-z0-9_-]{6,512}$/.test(u.pathname)
    )
      return u.href;
  } catch {}
  return null;
}
export const taskId = (s) =>
  typeof s === "string" && /^[a-zA-Z0-9]{6,64}$/.test(s);

export function todoistProject(value) {
  if (typeof value !== "string" || value.length > 500) return null;
  const input = value.trim();
  if (taskId(input)) return input;
  try {
    const u = new URL(input);
    if (
      u.origin !== "https://app.todoist.com" ||
      u.username ||
      u.password ||
      u.search ||
      u.hash
    )
      return null;
    const id = u.pathname.match(
      /^\/app\/project\/(?:[\w%-]+-)?([a-zA-Z0-9]{6,64})\/?$/,
    )?.[1];
    return id || null;
  } catch {
    return null;
  }
}
