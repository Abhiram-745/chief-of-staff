import { createApp } from "./app.js";

declare const EdgeRuntime: { waitUntil(task: Promise<unknown>): void };

Deno.serve(
  createApp(
    (key: string) => Deno.env.get(key) || "",
    (task: Promise<unknown>) => EdgeRuntime.waitUntil(task),
  ),
);
