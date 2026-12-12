import { diagnosticHandler } from "./provider.js";
Deno.serve((request) =>
  diagnosticHandler(request, (name: string) => Deno.env.get(name))
);
