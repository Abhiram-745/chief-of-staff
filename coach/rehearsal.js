// Local, deterministic coaching. Only these signals can cross the optional
// server-side role-play boundary. Keep the manager's words out of the payload.
export function signals(opening) {
  return {
    asks: opening.includes("?"),
    offers: /help|support|take off|from me|off your plate|what can i/i.test(
      opening,
    ),
  };
}
export function rehearse(opening) {
  const { asks, offers } = signals(opening);
  return {
    reply: asks
      ? "I got the copy. I’m actually waiting on Design to confirm the final layout. Could you help me get a reviewer?"
      : "The copy came through. Can I explain what changed?",
    tip: !asks
      ? "Try an open question before proposing a fix."
      : !offers
        ? "Ask what support Maya wants before offering a solution."
        : "Reflect the new blocker back. Agree who will ask Design and when you will check in.",
  };
}
