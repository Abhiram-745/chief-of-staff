// One entry point for the dashboard's assistant features. Everything is
// computed on this device from the manager's own snapshot. When a protected
// build enables server coaching, the Edge function adds model-written prose
// using the same manager's data on the server; keys never reach the browser.
import * as local from "./supabase/functions/_shared/assist.js";

export function createAI({ client, space, inbox, revision }) {
  const remote = Boolean(client && space && inbox?.pilot && inbox?.serverCoach);
  async function call(kind, body) {
    if (!remote) return null;
    try {
      const { data, error } = await client.functions.invoke("slack/coach", {
        body: { target: space.company_id, revision: revision?.(), kind, ...body },
        timeout: 25000,
      });
      if (error || !data?.suggestion) return null;
      return data;
    } catch {
      return null;
    }
  }
  const device = { source: "device", via: "On this device · private" };
  const tag = (data) =>
    data && data.source === "openai"
      ? { source: "model", via: "AI · " + data.label }
      : device;
  return {
    remote,
    async ask(question, snapshot, today) {
      const base = local.answer(question, snapshot, today);
      const data = await call("ask", { input: question.slice(0, 400) });
      const s = data?.suggestion;
      return {
        ...base,
        ...(s?.answer ? { text: s.answer + (s.next ? " " + s.next : "") } : {}),
        ...tag(data),
      };
    },
    async slipping(snapshot, today) {
      const base = local.slipping(snapshot, today);
      const data = await call("slipping", { input: "" });
      const s = data?.suggestion;
      return { ...base, ...(s?.summary ? { summary: s.summary } : {}), ...tag(data) };
    },
    prepBrief(snapshot, person, today) {
      const brief = local.prepBrief(snapshot, person, today);
      return brief && { ...brief, ...device };
    },
    async tone(text) {
      const base = local.toneCheck(text);
      if (!base) return null;
      const data = await call("tone", { input: text.slice(0, 1200) });
      const s = data?.suggestion;
      return {
        ...base,
        ...(s?.summary ? { summary: s.summary } : {}),
        ...(s?.rewrite ? { rewrite: s.rewrite, template: false } : {}),
        ...tag(data),
      };
    },
    async roleplay(scenario, history, message) {
      const base = local.roleplayTurn(scenario, history, message);
      const data = await call("practice_turn", {
        scenario,
        input: message.slice(0, 600),
        history: history.slice(-12).map(({ role, text }) => ({ role, text: text.slice(0, 400) })),
      });
      const s = data?.suggestion;
      return {
        ...base,
        ...(s?.reply ? { reply: s.reply } : {}),
        ...(s?.tip ? { hint: { ...base.hint, tip: s.tip } } : {}),
        ...tag(data),
      };
    },
    async debrief(scenario, history) {
      const base = local.debrief(scenario, history);
      const data = await call("debrief", {
        scenario,
        input: "",
        history: history.slice(-12).map(({ role, text }) => ({ role, text: text.slice(0, 400) })),
      });
      const s = data?.suggestion;
      return {
        ...base,
        ...(s?.worked ? { worked: [s.worked] } : {}),
        ...(s?.adjust ? { adjust: [s.adjust] } : {}),
        ...(s?.retry ? { retry: s.retry } : {}),
        ...tag(data),
      };
    },
    notes(notes, snapshot, today, person) {
      return local.notesToFollowups(notes, snapshot, today, person);
    },
  };
}
export const { scenarios, scenarioById } = local;
