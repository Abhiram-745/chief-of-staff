import { APP } from "../_shared/pilot.js";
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

const MAX_PAGES = 4;
// Our own replies carry this app's id. Other apps and people are ignored, so
// no third-party text can reach the model. No auth.test round trip per turn.
const ours = (row) => !!row.bot_id && (row.app_id === APP || row.bot_profile?.app_id === APP);
// A practice partner reply is rendered as a quoted line; keep only the quote.
const spoken = (text) => text.match(/“([^”]{1,600})”/)?.[1] || "";

// Reads the signed job's DM thread up to its own message. The text is held in
// memory for this one job and is never written anywhere. Throws when the
// thread cannot be read; the caller replies politely instead.
export async function readTurn(s, job) {
  const { thread, message, actor, channel } = job.data;
  const history = [], recent = [];
  let active = false, capture = false, current, cursor, pages = 0;
  const seen = new Set();
  do {
    const page = await s.call("conversations.replies", {
      channel, ts: thread, latest: message, inclusive: true, limit: 15,
      ...(cursor && { cursor }),
    });
    if (!Array.isArray(page?.messages)) throw Error("Thread unavailable");
    for (const row of page.messages) {
      if (row?.type !== "message" || row.hidden || row.subtype && row.subtype !== "bot_message" ||
        row.ts !== thread && row.thread_ts !== thread || typeof row.text !== "string") continue;
      const manager = row.user === actor && !row.bot_id && !row.subtype;
      const bot = !manager && ours(row);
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
      if (manager && /^(?:debrief|end|stop)\W*$/i.test(line)) {
        active = false;
        continue;
      }
      if (/^(?:save:|link\b|menu$|help$)/i.test(line)) continue;
      if (active) {
        const text = manager ? line.replace(/^rehearse:\s*/i, "Situation: ") : spoken(line);
        if (text) history.push({ role: manager ? "manager" : "practice partner", text: text.slice(0, 450) });
        if (history.length > 8) history.splice(1, 1);
      } else {
        recent.push({ role: manager ? "manager" : "coach", text: line.slice(0, manager ? 450 : 700) });
        if (recent.length > 4) recent.splice(1, 1);
      }
    }
    cursor = page.response_metadata?.next_cursor;
    if (cursor && (seen.has(cursor) || ++pages >= MAX_PAGES)) throw Error("Invalid thread page");
    seen.add(cursor);
  } while (!current && cursor);
  if (!current) throw Error("Message unavailable");
  return { input: current, active, history, capture, recent };
}
