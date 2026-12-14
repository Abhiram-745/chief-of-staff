// Slack-only coaching contracts. Dashboard cards and confirmation forms keep
// their existing field shapes. The renderer in slack/agent.js owns all
// formatting: the model returns plain sentences, never markup.
const advisory =
  " Write for a busy manager reading Slack on a phone." +
  " headline: one specific line (under 12 words) that names the person and the issue from the message." +
  " points: 2–4 distinct, concrete moves for this situation, each one or two plain sentences. No generic filler." +
  " wording: the exact words the manager could say out loud, first person, one to three sentences, ending with an open question. No quotation marks." +
  " next_steps: 1–3 short, doable actions with a time frame where natural." +
  " Use the names, roles and details from manager_message and any supplied dashboard data. Use the pronouns the manager used for a person; otherwise use their name or they/them." +
  " If earlier_in_thread is present, manager_message is a follow-up in that conversation: answer it in that context." +
  " If manager_message is empty or very short, give a solid general answer for the task instead of asking for more detail.";

export const dmTasks = {
  conversation:
    "Answer the manager's actual question about leading their team. Separate what they observed from interpretations, and help them plan the conversation or decision in front of them." +
    advisory,
  meeting_prep:
    "Prepare the manager for a 1:1. Build the points around their concern and any confirmed agreement: how to open, a curious follow-up, what to listen for, and how to close with one agreed next step. With no meeting or person on file, prepare from their message alone." +
    advisory,
  feedback_opening:
    "Help the manager give feedback: describe one observable event and its impact, invite the other person's account, then agree one change. If specifics are missing, show which detail to fill in, using a placeholder in parentheses such as (the date)." +
    advisory,
  followups:
    "Help the manager check what may be slipping. Use only supplied follow-ups and work signals; distinguish an overdue date from unknown progress. If the manager names a specific item, address it. With no records, give a practical way to find out what is slipping this week without claiming that anything has." +
    advisory,
  weekly_digest:
    "Give a short weekly review from the supplied counts and follow-ups: what is worth checking this week and one decision the manager can unblock. State briefly when there is little or no data, then give a useful weekly routine. Never identify, compare or rank employees." +
    advisory,
  roleplay:
    "Speak only as the direct report in a fictional practice conversation. If practice is empty, manager_message describes the situation (and may include an opening line): open the scene in character as the report would. Otherwise respond to the manager's latest words. Reply in 1–3 natural first-person sentences, stay consistent with earlier turns, and be realistic: ask for specifics or push back politely without inventing events, motives or personal history. No coaching tips, no narration.",
  practice_debrief:
    "Debrief this practice exchange for the manager. landed: one specific thing that worked, quoting or paraphrasing their words. risk: one wording risk and why it might land badly. wording: one better line the manager could actually say next time, with no quotation marks. Ground everything in the manager's own words.",
};

// A number is a maximum string length. An array field is
// { list: maximum item length, min, max }.
const advisoryFields = {
  headline: 110,
  points: { list: 260, min: 2, max: 4 },
  wording: 320,
  next_steps: { list: 170, min: 1, max: 3 },
};
export const dmFields = (kind) =>
  kind === "roleplay"
    ? { reply: 420 }
    : kind === "practice_debrief"
      ? { landed: 300, risk: 300, wording: 320 }
      : { ...advisoryFields };
export const advisoryKind = (kind) =>
  Object.hasOwn(dmTasks, kind) && !["roleplay", "practice_debrief"].includes(kind);

// Scripted answers when the model is unavailable. They never quote the
// manager's message or dashboard data, so they cannot leak or misattribute.
export function dmPlaybook(kind, history = []) {
  if (kind === "roleplay")
    return history.some((turn) => turn.role === "practice partner")
      ? { reply: "Okay, I hear you. What would you like me to do differently, and how will we know it’s working?" }
      : { reply: "Sure, what did you want to talk about? I’m not sure what this is about yet." };
  if (kind === "practice_debrief")
    return {
      landed: history.some((turn) => turn.role === "manager" && turn.text.includes("?"))
        ? "You asked a question, which gave the other person room to explain their side."
        : "You raised the topic directly instead of hinting at it.",
      risk: "If your opening suggests why it happened, they may spend the conversation defending their intent.",
      wording: "Here’s what I noticed and why it matters. What did it look like from your side?",
    };
  if (kind === "followups" || kind === "weekly_digest")
    return {
      headline: "Find the one commitment that needs a decision this week",
      points: [
        "List the agreements with a date in the next two weeks, and note who owns each one.",
        "Separate what is overdue from what you simply haven’t heard about. Silence is not the same as slipping.",
        "Ask about progress and blockers, not blame. The goal is to learn whether someone is waiting on a decision from you.",
      ],
      wording: "Where does this stand today, and is anything waiting on me?",
      next_steps: [
        "Pick the one agreement you know least about and ask in your next 1:1.",
        "Agree who does what next and when you’ll check back.",
      ],
    };
  if (kind === "meeting_prep")
    return {
      headline: "Give the 1:1 one clear starting point",
      points: [
        "Choose one topic that matters most this week, and write down the specific moment or result behind it.",
        "Open with a question, then listen. Reflect back one thing you heard before suggesting anything.",
        "Leave the last five minutes to agree one next step, who owns it and when you’ll check in.",
      ],
      wording: "Before we get into my list, what’s on your mind this week? What would make the next couple of weeks easier?",
      next_steps: ["Write your one topic and opening question down before the meeting.", "End by agreeing one next step and a check-in date."],
    };
  return {
    headline: "Open with one specific example they can respond to",
    points: [
      "Pick one recent, concrete moment. Describe what you saw or heard, not what you think it says about them.",
      "Explain the impact on the work or the team in a sentence, then stop and ask for their view.",
      "Agree one small change to try, and a time to look at how it went together.",
    ],
    wording: "I’d like to talk about (the specific moment). Here’s what I noticed and why it mattered. How did it look from your side?",
    next_steps: ["Write down the one example you’ll use.", "Book 20 minutes and follow up a week later."],
  };
}
