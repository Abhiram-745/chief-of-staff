import { playbook } from "../supabase/functions/_shared/pilot.js";

export const exercises = [
  [
    "blocker",
    playbook.blocker.title,
    "A launch is waiting for someone else’s input.",
    "What’s getting in the way, and what could I take off your plate?",
    playbook.blocker.next,
  ],
  [
    "feedback",
    playbook.feedback.title,
    "A commitment has slipped twice. Start with an observation and leave room for context.",
    "We agreed on a date and it moved twice. What happened from your perspective?",
    playbook.feedback.next,
  ],
  [
    "delegation",
    playbook.delegation.title,
    "A teammate is taking on a decision for the first time.",
    "What outcome are we aiming for, and which decisions would you like to own?",
    playbook.delegation.next,
  ],
];
