// Prevent accidentally publishing a demo-only build to a customer origin.
const origin = process.env.VITE_SUPABASE_URL?.replace(/\/$/, "");
if (
  origin !== "https://yqbpriwuamhopfjpanst.supabase.co" ||
  !process.env.VITE_SUPABASE_PUBLISHABLE_KEY?.startsWith("sb_publishable_")
) {
  throw Error(
    "Set the London public Supabase URL and publishable key in Vercel.",
  );
}
