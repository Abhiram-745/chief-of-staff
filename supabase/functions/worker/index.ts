import { createWorker } from "./app.js";

declare const EdgeRuntime: { waitUntil(task: Promise<unknown>): void };
Deno.serve(
  createWorker(
    (key: string) => Deno.env.get(key) || "",
    (task: Promise<unknown>) => EdgeRuntime.waitUntil(task),
  ),
);
