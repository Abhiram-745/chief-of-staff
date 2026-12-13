import { build } from "vite";
import { readFileSync, readdirSync } from "node:fs";
const api = "https://yqbpriwuamhopfjpanst.supabase.co";
const origin = "http://127.0.0.1:5199";
const headers = Object.fromEntries(
  JSON.parse(readFileSync("vercel.json")).headers[0].headers.map((h) => [
    h.key,
    h.value,
  ]),
);
const surfaces = new Map();
export function browserFixture(serverCoach = false, slack = true) {
  const key = JSON.stringify([serverCoach, slack]);
  if (!surfaces.has(key)) surfaces.set(key, createFixture(serverCoach, slack));
  return surfaces.get(key);
}
async function createFixture(serverCoach, slack) {
  const bundle = await build({
    configFile: false,
    envFile: false,
    envPrefix: "CHIEF_SMOKE_PUBLIC_",
    define: {
      "import.meta.env.VITE_SERVER_COACH_ENABLED": JSON.stringify(
        String(serverCoach),
      ),
      "import.meta.env.VITE_SLACK_OAUTH_ENABLED": JSON.stringify(String(slack)),
      "import.meta.env.VITE_SUPABASE_URL": JSON.stringify(api),
      "import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY": JSON.stringify(
        "sb_publishable_fixture",
      ),
    },
    build: { write: false },
    logLevel: "error",
  });
  const assets = new Map(
    bundle.output.map((f) => ["/" + f.fileName, f.code ?? f.source]),
  );
  for (const name of readdirSync("public", { recursive: true }).filter((path) =>
    /\.(jpg|webp|svg)$/.test(path),
  )) {
    assets.set("/" + name, readFileSync("public/" + name));
  }
  function serve(route, path) {
    const app = ["/", "/today", "/sample", "/demo", "/tools/coaching"].includes(
      path,
    );
    const body = assets.get(app ? "/index.html" : path);
    if (!body) return route.fulfill({ status: 404 });
    return route.fulfill({
      headers,
      body: typeof body === "string" ? body : Buffer.from(body),
      contentType: app
        ? "text/html"
        : path.endsWith(".css")
          ? "text/css"
          : path.endsWith(".js")
            ? "application/javascript"
            : path.endsWith(".svg")
              ? "image/svg+xml"
              : path.endsWith(".webp")
                ? "image/webp"
                : path.endsWith(".jpg")
                  ? "image/jpeg"
                  : "font/woff2",
    });
  }

  return serve;
}
export { api, origin };
