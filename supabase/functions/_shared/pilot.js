// Public identifiers, never credentials. A second company gate lives in Postgres.
export const PROJECT = "https://yqbpriwuamhopfjpanst.supabase.co";
export const teamId = /^T[A-Z0-9]{1,31}$/;
export const APP = "A0CRZ0Z6BC6";
export const SCOPES = [
  "commands",
  "chat:write",
  "im:history",
  "assistant:write",
  "im:write",
  "users:read",
  "users:read.email",
];
export const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

// The same reviewed exercises drive the dashboard, Slack and model instructions.
export const playbook = {
  blocker: {
    title: "Work through a blocker",
    method:
      "Check what is getting in the way before offering to remove one obstacle.",
    question: "Which part needs a decision or support from me?",
    next: "Agree who will ask for help and when to check back.",
  },
  feedback: {
    title: "Give difficult feedback",
    method:
      "Name a specific observation, check its impact and invite the other perspective before suggesting a change.",
    question: "What happened from your perspective, and what am I missing?",
    next: "Agree what needs to change and what support you can offer.",
  },
  delegation: {
    title: "Delegate with clarity",
    method:
      "Agree the outcome, name the decision the other person can make and set a check-in.",
    question: "Which decisions do you want to own, and when should I step in?",
    next: "Confirm decision rights, a check-in date and when to escalate.",
  },
};
