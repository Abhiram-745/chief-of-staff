export const dm = (v) => typeof v === "string" && /^D[A-Z0-9]{1,31}$/.test(v);
export const timestamp = (v) => typeof v === "string" && /^\d{6,16}\.\d{1,9}$/.test(v);

// Scope originates only in the signed event, is carried by its fenced job,
// and never comes from model output, message text or interaction metadata.
export function threadReadAllowed(scope, body) {
  return dm(scope?.channel) && timestamp(scope.thread) && timestamp(scope.message) &&
    body.channel === scope.channel && body.ts === scope.thread && body.latest === scope.message &&
    body.inclusive === true && body.limit === 15 &&
    (body.cursor === undefined || (typeof body.cursor === "string" && body.cursor.length <= 500)) &&
    Object.keys(body).every(k => ["channel","ts","latest","inclusive","limit","cursor"].includes(k));
}

export async function readTurn(s, job) {
  const { channel, thread, message, actor } = job.data;
  const history = [];
  const identity = await s.call("auth.test", {});
  if (identity.team_id !== job.data.team) throw Error("Workspace changed");
  let active = false, capture = false, current, cursor;
  const seen = new Set();
  do {
    const page = await s.call("conversations.replies", {
      channel, ts: thread, latest: message, inclusive: true, limit: 15,
      ...(cursor && { cursor }),
    });
    for (const row of page.messages || []) {
      if (row.type !== "message" || row.hidden || row.subtype && row.subtype !== "bot_message" ||
        row.ts !== thread && row.thread_ts !== thread || typeof row.text !== "string") continue;
      const manager = row.user === actor && !row.bot_id && !row.subtype;
      const bot = row.user === identity.user_id || row.bot_id === identity.bot_id && !!row.bot_id;
      if (!manager && !bot) continue;
      const line = row.text.trim().slice(0, 3000);
      if (row.ts === message && manager) {
        current = line;
        break;
      }
      if (row.ts === thread && manager && line === "Capture notes from a 1:1") capture = true;
      if (manager && (/^rehearse:/i.test(line) || line === "Rehearse tough feedback")) {
        active = true;
        history.length = 0;
      }
      if (manager && /^(debrief|end|stop)$/i.test(line)) active = false;
      if (active && !/^(save:|link\b)/i.test(line)) {
        history.push({ role: manager ? "manager" : "practice partner", text: line.slice(0, 450) });
        if (history.length > 8) history.splice(1, 1);
      }
    }
    cursor = page.response_metadata?.next_cursor;
    if (cursor && seen.has(cursor)) throw Error("Invalid thread page");
    seen.add(cursor);
  } while (!current && cursor);
  if (!current) throw Error("Message unavailable");
  return { input: current, active, history, capture };
}
