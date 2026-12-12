import { signals, rehearse } from "../../../coach/rehearsal.js";

// Server-only injection point for a future approved model. No deployed
// route, provider SDK, API key or network access in the demo. The provider
// has one job: play the fictional teammate. It cannot return actions.
export async function rehearseFixture(opening, provider) {
  const scripted = { ...rehearse(opening), source: "scripted" };
  if (!provider) return scripted;
  try {
    const result = await provider.reply({
      role: "Maya in a fictional 1:1. You received the copy and need a Design reviewer. Respond in one sentence.",
      ...signals(opening),
    });
    if (
      !result ||
      Object.keys(result).length !== 1 ||
      typeof result.reply !== "string" ||
      !result.reply.trim() ||
      result.reply.length > 320
    )
      return scripted;
    return { ...scripted, reply: result.reply.trim(), source: "model" };
  } catch {
    return scripted;
  }
}
