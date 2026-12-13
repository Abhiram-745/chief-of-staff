import { integrations } from "./app.js";

Deno.serve(integrations((name: string) => Deno.env.get(name) || ""));
