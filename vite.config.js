// Keep the authentication client independently cacheable across UI changes.
import { loadEnv } from "vite";
import { clientDefines } from "./scripts/dashboard-env.mjs";
export default ({ mode }) => ({
  // Never expand the whole VITE_ namespace into a client, including from
  // local .env files. The protected build uses the preflighted environment.
  envPrefix: [],
  define: clientDefines(
    process.env.VERCEL ? process.env : loadEnv(mode, process.cwd(), "VITE_"),
  ),
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("/node_modules/@supabase/")) return "supabase";
        },
      },
    },
  },
});
