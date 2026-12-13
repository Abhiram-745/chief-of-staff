import { connectLink } from "../supabase/functions/_shared/taskLinks.js";
import { uuid } from "../supabase/functions/_shared/pilot.js";
export async function startTool(client, target, owner, provider, resource) {
  const { data, error } = await client.functions.invoke("composio/connect", {
    body: { action: "start", target, provider, resource },
    timeout: 20000,
  });
  const url = connectLink(data?.url);
  if (error || !url || !uuid.test(data?.state))
    throw Error("Consent unavailable");
  sessionStorage.setItem(
    "toolInstall",
    JSON.stringify({
      target,
      owner,
      provider,
      state: data.state,
      expires: Date.now() + 300000,
    }),
  );
  location.assign(url);
}
export async function calendarHint(company, member) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(company + ":" + member),
  );
  return btoa(String.fromCharCode(...new Uint8Array(digest)));
}
