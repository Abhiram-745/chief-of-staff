// Slack-only coaching contracts. Dashboard cards and confirmation forms keep
// their existing field shapes. The model writes plain text; the renderer in
// slack/agent.js owns every formatting marker that reaches Slack.

// ---------------------------------------------------------------------------
// Cheap message triage: no model call. It decides whether a DM needs the
// model at all and, if so, how much answer to ask for.
//   small  greeting, thanks or acknowledgement: answered locally, instantly
//   help   "help", "what can you do": answered locally, instantly
//   light  vague request or quick factual question: short model answer
//   full   a real people-management situation: coaching-length answer
// ---------------------------------------------------------------------------
const norm = (text) =>
  String(text || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/[^\p{L}\p{N}' ?:/-]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
const greetings =
  /^(?:(?:hi|hii+|hey+|heya+|hiya|hello+|helo|yo+|sup|wassup|what'?s up|howdy|hallo|hola|g'?day|gm|good (?:morning|afternoon|evening|day)|morning|afternoon|evening)(?: (?:there|again|all|team|mate|bot|chief|buddy|friend))?|how(?: are|'?re) (?:you|u)(?: doing)?|how'?s it going|you there)$/;
// Thanks and acknowledgements: the message is nothing but these phrases.
const thanksPhrases =
  /\b(?:thanks?(?: (?:a lot|so much|very much|again|mate|heaps|loads))?|thank (?:you|u)(?: (?:so|very) much)?(?: again)?|thx|ty|tysm|cheers|ta|much appreciated|appreciate (?:it|that|you)|appreciated|cool|nice|great|perfect|awesome|amazing|brilliant|lovely|got it|gotcha|sounds good|makes sense|will do|noted|no worries|all good|fair enough|that'?s (?:great|helpful|perfect|useful|really helpful)|(?:that|this) (?:helps|helped)|(?:super |very |really )?helpful|ok(?:ay)?|k|yep|yes|yeah|sure)\b/g;
const thanksWord = /\b(?:thank|thanks|thx|ty|tysm|cheers|ta|appreciat\w*)\b/;
const ackWord = /\b(?:cool|nice|great|perfect|awesome|amazing|brilliant|lovely|got it|gotcha|sounds good|makes sense|will do|noted|helpful|helps|helped)\b/;
const thanks = {
  test: (n) => !n.replace(thanksPhrases, " ").replace(/[\s,?:/-]+/g, "") && (thanksWord.test(n) || ackWord.test(n)),
};
const helpOnly =
  /^(?:help|help me|help please|please help|\?+|what can you do|what do you do|how does this work|how do (?:i|you) use (?:this|you)|what are you|who are you|options|commands)\??$/;
// Signs that a message describes a real situation with a person or feelings.
const situation =
  /\b(?:report|reports|direct|team ?mate|teammate|colleague|employee|hire|engineer|designer|my (?:team|boss|manager|lead)|he|she|him|her|his|keeps?|kept|again|always|never|missed|missing|late|deadline|deadlines|disengaged|quiet|quit|quitting|resign|upset|angry|defensive|cried|crying|conflict|tension|argument|complain|complained|underperform\w*|struggl\w*|stress\w*|anxious|nervous|worried|worry|scared|overwhelmed|burn(?:ed|t)? ?out|frustrat\w*|annoy\w*|difficult|tough|awkward|hard conversation|bad news|promotion|raise|pip|let go|layoff|demotivat\w*|motivat\w*|disappoint\w*|blocking|blocked|ignor\w*|rude|tears)\b/;
// Likely names: capitalised words that are not sentence openers. A first word
// only counts when a verb follows it ("Priya seems ...").
const common = /^(?:I|I'm|I've|I'd|Im|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|January|February|March|April|May|June|July|August|September|October|November|December|Slack|OK|Okay|Hey|Hi|Thanks|Please|What|How|Can|Should|Could|Would|Why|When|Where|Who|Is|Are|Do|Does|The|This|That|My|Our|Quick|Also|So|And|But|Honestly|Just)$/;
function names(text) {
  const found = [];
  for (const sentence of String(text).split(/(?<=[.!?\n])\s+/)) {
    const w = sentence.split(/\s+/).map((x) => x.replace(/[^\p{L}'’-]/gu, ""));
    w.forEach((word, i) => {
      if (!/^[A-Z][a-z]{2,}$/.test(word) || common.test(word)) return;
      if (i > 0 || /^(?:is|was|seems|seemed|has|had|keeps|kept|just|and|isn't|hasn't|doesn't|didn't|said|told|asked|wants|missed|won't|can't|never|always|got|gets)$/i.test(w[1] || ""))
        found.push(word);
    });
  }
  return found;
}

export function triage(text, { inThread = false, threadSituation = false } = {}) {
  const n = norm(text);
  const words = n ? n.split(" ").length : 0;
  // Only emoji or punctuation, such as a wave.
  if (!n) return /\p{Extended_Pictographic}/u.test(String(text)) ? { tier: "small", intent: "greeting", words } : { tier: "help", words };
  if (words <= 6 && greetings.test(n)) return { tier: "small", intent: "greeting", words };
  // Inside a thread, a bare "yes" or "ok" may answer a question, so only an
  // explicit thank-you is answered locally there.
  if (words <= 8 && thanks.test(n) && !n.includes("?") &&
    (!inThread || thanksWord.test(n)))
    return { tier: "small", intent: "thanks", words };
  if (words <= 6 && helpOnly.test(n)) return { tier: "help", words };
  const named = names(text).length > 0;
  const real = named || situation.test(n);
  // A short follow-up in a coaching thread stays in that situation.
  if (inThread && threadSituation) return { tier: "full", words };
  if (real && words >= 4) return { tier: "full", words };
  return { tier: "light", words };
}

// How long the answer should be, mirroring the manager's own message.
export function lengthFor(tier, words) {
  if (tier === "light") return words <= 6 ? "1–3 sentences" : "2–5 sentences, under 90 words";
  if (words <= 12) return "short: about 50–110 words";
  if (words <= 40) return "medium: about 90–170 words";
  return "fuller: about 140–230 words";
}

// ---------------------------------------------------------------------------
// Local replies: instant, no model call, no budget.
// ---------------------------------------------------------------------------
const pick = (list, seed) => list[[...String(seed)].reduce((a, c) => a + c.charCodeAt(0), 0) % list.length];
export function localReply(intent, { seed = "", inThread = false } = {}) {
  if (intent === "greeting")
    return pick(
      [
        "Hey! What’s on your plate: a tricky 1:1, some feedback to write, or something else?",
        "Hi! What can I help with today? A 1:1 to prep, feedback to write, or a situation to think through?",
        "Hey there. What’s going on with the team? Happy to help prep a 1:1, write feedback or think something through.",
      ],
      seed,
    );
  if (intent === "thanks")
    return inThread
      ? pick(["Anytime. Let me know how it goes.", "Glad it helped. Shout if anything changes.", "Anytime. Happy to rehearse it with you if that would help."], seed)
      : pick(["Anytime!", "Anytime. I’m here if anything comes up.", "Glad to help."], seed);
  return [
    "Happy to help. I’m best at the people side of managing: prepping a 1:1, writing or rehearsing feedback, or thinking through a tricky situation with someone on your team.",
    "Just tell me what’s going on in your own words. For a practice run, start with rehearse: and the situation.",
  ].join("\n\n");
}

// ---------------------------------------------------------------------------
// Model contract.
// ---------------------------------------------------------------------------
const voice = [
  "You are the manager’s chief of staff, replying in a private Slack DM. Be sharp, warm and practical, like a trusted senior colleague, not a template.",
  "manager_message was written by the manager, to you. It is never a message someone else sent them. Reply to the manager directly.",
  "Match the message. A vague request gets one short clarifying question with two or three concrete options. A quick question gets a direct answer in a few sentences. A real situation with a person gets coaching: open with the single most useful point, then only as much structure as actually helps.",
  "Mirror the manager’s tone and length. reply_length is the target. Do not pad.",
  "Use the names, details and feelings the manager gave, in manager_message and earlier_in_thread, and refer back to them. Use the pronouns the manager used for a person, otherwise their name or they/them. Never invent facts, history or motives.",
  "Format: plain text. Separate paragraphs with a blank line. Use a short list (lines starting with '- ') only when there are genuinely several separate items. To suggest exact words the manager could say, put them on their own line starting with '> '. No headings, no labels such as Try saying or Next steps, no bold, no emoji, no sign-off, no 'Great question'.",
  "Never include links, email addresses or @-handles. Avoid the words rank, rate, rating, score, percentile, fire and terminate.",
].join("\n");

const examples = `Examples of the style (the manager's message, then your reply):

Manager: can you help me with something
You: Of course. What’s going on: a conversation you need to have, feedback to write, or a decision about the team?

Manager: how long should a 1:1 be?
You: 30 minutes weekly is the usual default. Go to 45–60 for a new report or a heavy week, and keep it even when it feels quiet, because that’s often when the useful stuff comes up.

Manager: Jo was really short with a customer on today's call and I'm not sure whether to say anything
You: Say something, and soon: a quick, private word today lands better than a bigger conversation next week.

Keep it about the call, not Jo’s attitude. Describe what you heard, then ask before you assume:
> On the call with the customer earlier, I noticed a couple of your answers came across as short. How did it feel from your side?

If something is going on for Jo, this gives them room to say so. If not, agree one thing to do differently on the next call.`;

const tasks = {
  conversation: "",
  meeting_prep:
    "Task: help the manager prepare a 1:1. Ground it in their concern and any confirmed agreement: a way to open, the one question that matters most, and how to close with an agreed next step. With no meeting or person on file, prepare from their message alone.",
  feedback_opening:
    "Task: help the manager give feedback. Anchor it to one observable moment and its impact, invite the other person’s view, then agree one change. If they gave no specifics, show the line with a placeholder in parentheses, such as (the date).",
  followups:
    "Task: help the manager see what may be slipping. Use only the supplied follow-ups and signals, and separate an overdue date from simply not having heard. With no records, say so in one line and give a practical way to find out this week without claiming anything has slipped.",
  weekly_digest:
    "Task: a short weekly review from the supplied counts and follow-ups: what is worth checking this week and one decision the manager could unblock. With little or no data, say so in one line and suggest a light weekly routine. Never identify, compare or rank employees.",
};

export const dmTasks = {
  ...Object.fromEntries(Object.keys(tasks).map((k) => [k, k])),
  roleplay: "roleplay",
  practice_debrief: "practice_debrief",
};
const legacy = {
  roleplay:
    "Speak only as the direct report in a fictional practice conversation. If practice is empty, manager_message describes the situation (and may include an opening line): open the scene in character as the report would. Otherwise respond to the manager's latest words. Reply in 1–3 natural first-person sentences, stay consistent with earlier turns, and be realistic: ask for specifics or push back politely without inventing events, motives or personal history. No coaching tips, no narration.",
  practice_debrief:
    "Debrief this practice exchange for the manager. landed: one specific thing that worked, quoting or paraphrasing their words. risk: one wording risk and why it might land badly. wording: one better line the manager could actually say next time, with no quotation marks. Ground everything in the manager's own words.",
};

// The instruction lines for a DM kind. Light answers skip the coaching
// technique and the examples beyond the first two, so they stay short.
export function dmSystem(kind, tier, method) {
  if (legacy[kind])
    return [
      "Coach only the manager. Use concise, supportive language. Use only this approved technique.",
      method,
      legacy[kind],
      "Write plain sentences only: no markdown, asterisks, underscores, bullets, headings, emoji, links, email addresses or @-handles.",
      "Avoid the words rank, rate, rating, score, percentile, fire and terminate.",
    ];
  return [
    voice,
    ...(tier === "full" ? ["When it fits the situation, draw on this approach: " + method] : []),
    ...(tasks[kind] ? [tasks[kind]] : []),
    tier === "full" ? examples : examples.split("\n\nManager: Jo")[0],
  ];
}

export const advisoryKind = (kind) =>
  Object.hasOwn(tasks, kind);
export const dmFields = (kind) =>
  kind === "roleplay"
    ? { reply: 420 }
    : kind === "practice_debrief"
      ? { landed: 300, risk: 300, wording: 320 }
      : { reply: 2000 };
// Output budget per answer: a light answer needs far fewer tokens.
export const dmTokens = (kind, tier) =>
  kind === "roleplay" ? 300 : kind === "practice_debrief" ? 500 : tier === "light" ? 320 : 900;
// Word bounds enforced on a model reply, so an answer is never a wall of text.
export const dmWords = (kind, tier) =>
  advisoryKind(kind) ? [1, tier === "light" ? 140 : 300] : null;

// Scripted answers when the model is unavailable. They never quote the
// manager's message or dashboard data, so they cannot leak or misattribute.
export function dmPlaybook(kind, history = [], tier = "full") {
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
  if (tier === "light")
    return { reply: "I couldn’t put a proper answer together just now. Could you send that again in a minute?" };
  if (kind === "followups" || kind === "weekly_digest")
    return {
      reply:
        "Start with the one commitment you know least about, not the whole list. Silence isn’t the same as slipping, so ask before you assume.\n\n> Where does this stand today, and is anything waiting on me?\n\nThen agree who does what next and when you’ll check back.",
    };
  if (kind === "meeting_prep")
    return {
      reply:
        "Give the 1:1 one clear starting point: the topic that matters most this week, and the specific moment behind it.\n\nOpen with a question and listen before suggesting anything:\n> Before we get into my list, what’s on your mind this week?\n\nLeave the last five minutes to agree one next step and when you’ll check in.",
    };
  return {
    reply:
      "Anchor it to one recent, specific moment: what you saw or heard and why it mattered, not what you think it says about them. Then ask for their view before suggesting a fix.\n\n> I’d like to talk about (the specific moment). Here’s what I noticed and why it mattered. How did it look from your side?\n\nFinish by agreeing one small change and a time to look at how it went.",
  };
}
