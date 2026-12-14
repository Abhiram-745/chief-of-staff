// Slack-only coaching contracts. Dashboard cards and confirmation forms keep
// their existing field shapes. The renderer owns all formatting.
export const dmTasks = {
  conversation: "Answer the manager's actual question. Separate their observation from interpretations. Offer a workable plan for this conversation, including what to listen for after the opening.",
  meeting_prep: "Build a short 1:1 agenda around the manager's concern and any confirmed agreement. Give an opening, a curious follow-up and a way to close. With no meeting on file, help them prepare from their message.",
  feedback_opening: "Help the manager describe one observable event and its impact, invite the other account and negotiate one change. If specifics are missing, show which detail to fill in.",
  followups: "Review recorded follow-ups and work signals. Distinguish overdue dates from unknown progress. If there is no evidence, give a practical check the manager can run without claiming anything slipped.",
  weekly_digest: "Summarise what the available counts and follow-ups warrant checking this week. Identify a decision the manager can help with. State limits of coverage. Do not identify or compare employees.",
  roleplay: "Speak only as the direct report in a fictional practice conversation. Respond to the manager's latest words in 1–3 natural first-person sentences. Stay consistent with earlier turns. Ask for specifics or challenge an assumption without making up events, motives or personal history. No coaching tips.",
  practice_debrief: "Debrief this practice exchange. Identify one thing that landed, one wording risk and one better line the manager could actually say. Ground your observations in the manager's words.",
};
export const dmFields = (kind) => kind === "roleplay" ? { reply: 600 }
  : kind === "practice_debrief" ? { landed: 320, risk: 320, wording: 400 }
  : { headline: 120, approach: 500, listen_for: 420, wording: 500, next_steps: 260 };

export function dmPlaybook(kind, history = []) {
  if (kind === "roleplay" && history.some(turn => turn.role === "practice partner")) {
    return { reply: "What would you like me to do differently next time? It would help to agree on one change I can try." };
  }
  if (kind === "roleplay") return { reply: "Can you give me one example? I’d like to understand what you saw and what you wanted me to do differently." };
  if (kind === "practice_debrief") return {
    landed: history.some(turn => turn.role === "manager" && turn.text.includes("?"))
      ? "You asked a question, which gave the other person an opening to explain their view."
      : "Look back at your opening. Which detail could the other person recognise and respond to?",
    risk: "If your opening suggests why it happened, they may spend the conversation defending their intent.",
    wording: "Here’s what I noticed. What did it look like from your side?",
  };
  if (["followups", "weekly_digest"].includes(kind)) return {
    headline: "Start with one commitment that needs a decision",
    approach: "Pick an agreement with a date. Check what was promised, who owns it and what you have actually heard since then.",
    listen_for: "A missing update leaves progress uncertain. Ask whether the date still works and whether someone is waiting on a decision from you.",
    wording: "Where does this stand today? What would make the next step easier?",
    next_steps: ["Agree who will do what next and when you’ll check back."],
  };
  return {
    headline: kind === "meeting_prep" ? "Give the 1:1 one clear starting point" : "Open with an example they can respond to",
    approach: "Choose one recent moment. Describe what you saw or heard, then explain why it mattered to the work. If the impact is unclear, ask about it.",
    listen_for: "Give them room to explain what happened. Reflect back one detail before you suggest a fix. Their answer may change what you ask for.",
    wording: "Could we walk through what happened last time? I’d like to understand your side before we decide what to change.",
    next_steps: ["Ask what support would help.", "Agree on one small change to try and a time to see how it went."],
  };
}
