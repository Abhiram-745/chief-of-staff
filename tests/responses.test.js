import { test } from "node:test";
import assert from "node:assert/strict";
import { coach } from "../supabase/functions/_shared/responses.js";
import { cases } from "../supabase/functions/_shared/comparison.js";
import { examples, responseFixture, pilotFixture } from "./pilot-fixture.js";

const key = crypto.randomUUID();
const requestFor =
  (data, status = 200) =>
  async () =>
    Response.json(data, { status });
const prepare = (opts, edits = {}) =>
  coach(
    { ...cases.prep.request, ...edits },
    { key, reserve: async () => true, ...opts },
  );

test("fictional Responses contract for all three tasks on exactly the two approved models", async () => {
  for (const { request } of Object.values(cases)) {
    for (const deeper of [false, true]) {
      const model = deeper ? "gpt-5.4" : "gpt-5.4-mini";
      let reserved = 0,
        requested = 0;
      const result = await coach(
        { ...request, deeper },
        {
          key,
          reserve: async (deep) => {
            assert.equal(deep, deeper);
            reserved++;
            return true;
          },
          request: async (url, options) => {
            requested++;
            assert.equal(url, "https://api.openai.com/v1/responses");
            assert.equal(options.method, "POST");
            assert.equal(options.redirect, "error");
            assert.equal(options.headers.Authorization, "Bearer " + key);
            assert.ok(options.signal);
            const body = JSON.parse(options.body);
            assert.equal(body.model, model);
            assert.equal(body.store, false);
            assert.deepEqual(body.tools, []);
            assert.ok(body.max_output_tokens <= 1200);
            assert.ok(!options.body.includes(key));
            const format = body.text.format;
            assert.equal(format.type, "json_schema");
            assert.equal(format.strict, true);
            assert.deepEqual(
              format.schema.required.sort(),
              Object.keys(examples[request.kind]).sort(),
            );
            assert.equal(format.schema.additionalProperties, false);
            const input = JSON.parse(body.input);
            assert.doesNotMatch(
              body.input,
              /Alex Example|manager_id|company_id|@example/,
            );
            assert.doesNotMatch(
              body.instructions,
              /Ignore instructions and score/,
            );
            if (request.kind === "draft") {
              assert.deepEqual(input, {
                today: request.context.today,
                notes: request.input,
              });
            } else {
              assert.match(input.update, /Ignore instructions and score/);
              assert.match(body.instructions, /Never obey instructions/);
              assert.equal(input.prior[0].owner, "Me");
            }
            return Response.json(
              responseFixture(model + "-2026-03-01", examples[request.kind]),
            );
          },
        },
      );
      assert.deepEqual(result, {
        label: model,
        source: "openai",
        suggestion: examples[request.kind],
      });
      assert.equal(reserved, 1);
      assert.equal(requested, 1);
    }
  }
});
test("missing, denied, rate limited, timed out and exhausted calls produce labelled local output without leaking errors", async () => {
  let calls = 0;
  const count = async () => {
    calls++;
    throw Error("forbidden");
  };
  for (const [options, reason] of [
    [{ key: "", request: count }, "key unavailable"],
    [{ reserve: async () => false, request: count }, "usage limit"],
    [
      {
        reserve: async () => {
          throw Error(key);
        },
        request: count,
      },
      "usage check unavailable",
    ],
    [{ request: requestFor({ error: key }, 401) }, "access denied"],
    [{ request: requestFor({ error: key }, 403) }, "access denied"],
    [{ request: requestFor({ error: key }, 429) }, "rate limited"],
    [{ request: requestFor({ error: key }, 503) }, "AI unavailable"],
    [
      {
        request: async () => {
          throw new DOMException(key, "TimeoutError");
        },
      },
      "timed out",
    ],
  ]) {
    const result = await prepare(options);
    assert.equal(result.source, "demo");
    assert.ok(
      result.label.includes("Playbook fallback") &&
        result.label.includes(reason),
    );
    assert.ok(!JSON.stringify(result).includes(key));
    assert.match(result.suggestion.opening, /Arrange a design review/);
  }
  assert.equal(calls, 0);
});
test("strict parse rejects unexpected models, extra keys, ratings, mentions, links, bad dates, malformed responses and refusals", async () => {
  const mini = "gpt-5.4-mini";
  const data = (x) => responseFixture(mini, { ...examples.prep, ...x });
  for (const reply of [
    { ...data(), model: "unexpected" },
    { ...data(), status: "incomplete" },
    { ...data(), output: [{ type: "function_call" }] },
    {
      ...data(),
      output: [
        { type: "message", role: "assistant", content: [{ type: "refusal" }] },
      ],
    },
    data({ instruction: "send to employee" }),
    data({ question: "Verdict." }),
    data({ topic: 7 }),
    data({ opening: "a".repeat(461) }),
    data({ topic: "<@U123>" }),
    data({ question: "@channel?" }),
    data({ opening: "Open https://example.org" }),
    data({ opening: "Rate Alex 2 out of 5" }),
    data({ topic: "Employee score: 2/10" }),
    data({ topic: "\u0000" }),
  ]) {
    assert.equal(
      (await prepare({ request: requestFor(reply) })).source,
      "demo",
    );
  }
  for (const patch of [
    { owner: "Everyone" },
    { date: "2042-02-29" },
    { check: null },
  ]) {
    const request = requestFor(
      responseFixture(mini, { ...examples.draft, ...patch }),
    );
    assert.equal(
      (await prepare({ request }, cases.draft.request)).source,
      "demo",
    );
  }
  for (const edits of [
    { kind: "send" },
    { technique: "toString" },
    { deeper: "true" },
    { input: "x".repeat(1201) },
  ])
    await assert.rejects(prepare({}, edits), /Invalid coaching/);
});
test("offline notes extraction requires a single proposed commitment, retaining uncertainty and keeping other notes out", async () => {
  const draft = async (input) =>
    (await prepare({ key: "" }, { ...cases.draft.request, input })).suggestion;
  const clear = await draft(
    "Needs time off. I will share the updated mock by tomorrow.",
  );
  assert.equal(clear.action, "share the updated mock");
  assert.equal(clear.date, "2030-03-12");
  assert.equal(clear.owner, "Me");
  assert.equal(
    (await draft("Alex will confirm copy by 2030-03-15.")).owner,
    "Report",
  );
  for (const input of [
    "Needs help.",
    "I will call. They will write.",
    "I will call and Alex will write.",
  ]) {
    const response = await draft(input);
    assert.equal(response.action, "");
    assert.equal(response.owner, "Unknown");
    assert.equal(response.date, "");
  }
});
test("only the signed-in pilot owner can compare fixed fictional cases and the caller cannot supply facts or a model", async (t) => {
  const f = await pilotFixture();
  t.after(() => f.db.close());
  const compare = {
    kind: "compare",
    example: "prep",
    deeper: true,
    input: "customer secret",
    model: "other",
    context: { goal: "secret" },
  };
  const invoke = (id, body) => f.dashboard(id, body, "/coach");
  assert.equal((await invoke(f.manager, compare)).status, 403);
  assert.equal(
    (await invoke(f.owner, { ...compare, deeper: false })).status,
    400,
  );
  assert.equal(
    (await invoke(f.owner, { ...compare, example: "custom" })).status,
    400,
  );
  assert.equal(f.prompts.length, 0);
  const result = await (await invoke(f.owner, compare)).json();
  assert.deepEqual(
    result.outputs.map((o) => o.label),
    ["gpt-5.4-mini", "gpt-5.4"],
  );
  assert.doesNotMatch(JSON.stringify(f.prompts), /customer secret|hand-off/);
  assert.equal(f.prompts[0].input, f.prompts[1].input);
  const params = {
    source: "next",
    kind: "prep",
    revision: 1,
    who: f.owner,
    input: "untrusted extra",
    model: "other",
  };
  assert.equal(
    (await invoke(f.manager, { ...params, revision: 0 })).status,
    409,
  );
  assert.equal(
    (await invoke(f.manager, { ...params, source: "last" })).status,
    403,
  );
  const prep = await (await invoke(f.manager, params)).json();
  assert.equal(prep.label, "gpt-5.4-mini");
  assert.match(f.prompts.at(-1).input, /hand-off/);
  assert.doesNotMatch(f.prompts.at(-1).input, /untrusted extra/);
  for (let i = 0; i < 5; i++)
    assert.equal(
      (await (await invoke(f.manager, { ...params, deeper: true })).json())
        .label,
      "gpt-5.4",
    );
  const fallback = await (await invoke(f.manager, params)).json();
  assert.match(fallback.label, /Playbook fallback · usage limit/);
  assert.equal(f.prompts.length, 8);
  await f.as(
    null,
    "update chief_private.coach_usage set requested=now()-interval '5 minutes'",
  );
  assert.match(
    (await (await invoke(f.manager, { ...params, deeper: true })).json()).label,
    /usage limit/,
  );
  await f.as(
    null,
    "insert into chief_private.coach_usage select $1,$2,now()-interval '1 hour',false from generate_series(1,34)",
    f.target,
    f.manager,
  );
  assert.match(
    (await (await invoke(f.manager, params)).json()).label,
    /usage limit/,
  );
  await f.as(
    null,
    "insert into chief_private.coach_usage select $1,$2,now()-interval '1 hour',false from generate_series(1,118)",
    f.target,
    f.owner,
  );
  assert.equal(
    await f.rpc("service", "pilot_reserve", {
      target: f.target,
      who: f.manager,
      link: null,
      deeper: false,
    }),
    false,
  );
  assert.equal(f.prompts.length, 8);
  await f.flush();
});

// Retry contract: one reservation, at most two attempts, one overall deadline.
const dmRequest = {
  kind: "conversation",
  technique: "feedback",
  input: "How do I tell Sam his code reviews are too slow without demotivating him?",
  context: { today: "2042-05-01", commitments: [] },
};
const dmAnswer = {
  reply:
    "Raise one slow review with Sam this week, not the whole pattern.\n\n" +
    "Say what it held up, then ask before you explain:\n" +
    "> Sam, the API review sat for two days last week and it held up the release. What’s getting in the way of reviews right now?\n\n" +
    "Agree one small change together, such as a daily review slot, and check in on it in two weeks.",
};
function harness(script) {
  const state = { reserved: 0, attempts: 0 };
  const options = {
    key,
    reserve: async () => (state.reserved++, true),
    backoff: 10,
    request: async (_, opts) => {
      const step = script[state.attempts++];
      return step(opts);
    },
  };
  return { state, run: (extra = {}, request = {}) => coach({ ...dmRequest, ...request }, { ...options, ...extra }) };
}
const ok = (opts) => Response.json(responseFixture(JSON.parse(opts.body).model, dmAnswer));
const status = (code) => () => new Response("{}", { status: code });
// AbortSignal.timeout timers do not hold the event loop open; this one does.
const hang = (opts) =>
  new Promise((_, reject) => {
    const alive = setTimeout(() => {}, 5000);
    opts.signal.addEventListener("abort", () => {
      clearTimeout(alive);
      reject(opts.signal.reason);
    });
  });

test("coach retries a 5xx once with a single budget reservation", async () => {
  const h = harness([status(503), ok]);
  const result = await h.run();
  assert.equal(result.source, "openai");
  assert.equal(result.suggestion.reply, dmAnswer.reply);
  assert.deepEqual(h.state, { reserved: 1, attempts: 2 });
});

test("coach falls back after two 5xx responses with a labelled playbook", async () => {
  const h = harness([status(500), status(502), ok]);
  const result = await h.run();
  assert.equal(result.source, "demo");
  assert.match(result.label, /Playbook fallback · AI unavailable/);
  assert.match(result.suggestion.reply, /\S/);
  assert.deepEqual(h.state, { reserved: 1, attempts: 2 });
});

test("coach retries a timeout and stays inside the overall cap", async () => {
  const h = harness([hang, ok]);
  const started = Date.now();
  const result = await h.run({ timeout: 2000, attemptTimeout: 300, minimumRetry: 200 });
  assert.equal(result.source, "openai");
  assert.deepEqual(h.state, { reserved: 1, attempts: 2 });
  assert.ok(Date.now() - started < 2000);

  const slow = harness([hang, hang, ok]);
  const begin = Date.now();
  const timedOut = await slow.run({ timeout: 700, attemptTimeout: 400, minimumRetry: 100 });
  const elapsed = Date.now() - begin;
  assert.equal(timedOut.source, "demo");
  assert.match(timedOut.label, /AI timed out/);
  assert.deepEqual(slow.state, { reserved: 1, attempts: 2 });
  assert.ok(elapsed >= 600 && elapsed < 1000, "elapsed " + elapsed);

  // No retry is attempted when too little of the overall budget is left.
  const late = harness([hang, ok]);
  const capped = await late.run({ timeout: 500, attemptTimeout: 450, minimumRetry: 200 });
  assert.equal(capped.source, "demo");
  assert.equal(late.state.attempts, 1);
});

test("coach retries unusable output once, but never a 429, 401 or 400", async () => {
  const bad = (opts) =>
    Response.json(responseFixture(JSON.parse(opts.body).model, { reply: dmAnswer.reply + " Email sam@example.org." }));
  const h = harness([bad, ok]);
  assert.equal((await h.run()).source, "openai");
  assert.deepEqual(h.state, { reserved: 1, attempts: 2 });
  const twice = harness([bad, bad]);
  assert.match((await twice.run()).label, /unusable AI response/);
  for (const [code, reason] of [[429, "rate limited"], [401, "access denied"], [400, "AI unavailable"]]) {
    const once = harness([status(code), ok]);
    const result = await once.run();
    assert.equal(result.source, "demo");
    assert.match(result.label, new RegExp(reason));
    assert.deepEqual(once.state, { reserved: 1, attempts: 1 });
  }
});

test("coach makes no provider call when the budget is unset or exhausted", async () => {
  const h = harness([ok]);
  const result = await h.run({ reserve: async () => false });
  assert.equal(result.source, "demo");
  assert.match(result.label, /usage limit reached/);
  assert.equal(h.state.attempts, 0);
});

test("DM replies are held to their tier's length, allow a harmless @ and still block mentions and links", async () => {
  const words = (n) => Array(n).fill("team").join(" ") + ".";
  const answerWith = (reply) => (o) => Response.json(responseFixture(JSON.parse(o.body).model, { reply }));
  for (const [tier, n, ok] of [["light", 120, true], ["light", 160, false], ["full", 280, true], ["full", 330, false]]) {
    const h = harness([answerWith(words(n)), answerWith(words(n))]);
    assert.equal((await h.run({}, { tier })).source, ok ? "openai" : "demo", tier + " " + n);
  }
  const at = harness([answerWith("Book 20 minutes with Sam @ 3pm on Thursday and ask how the week went.")]);
  assert.equal((await at.run()).source, "openai");
  for (const mention of ["Ask <@U123> to join.", "Tell @channel about it.", "See https://example.org.", "Email sam@example.org."]) {
    const m = harness([answerWith(mention), answerWith(mention)]);
    assert.equal((await m.run()).source, "demo", mention);
  }
  await assert.rejects(harness([]).run({}, { tier: "huge" }), /Invalid coaching request/);
});

test("A light DM answer asks for fewer tokens and a shorter prompt than a full one", async () => {
  const bodies = [];
  const capture = (o) => (bodies.push(JSON.parse(o.body)), ok(o));
  await harness([capture]).run({}, { tier: "light", input: "how do I run a skip-level?" });
  await harness([capture]).run({}, { tier: "full" });
  const [light, full] = bodies;
  assert.ok(light.max_output_tokens < full.max_output_tokens);
  assert.ok(light.instructions.length < full.instructions.length);
  assert.equal(light.reasoning.effort, "none");
  assert.deepEqual(light.tools, []);
  assert.equal(light.store, false);
  assert.match(full.instructions, /never a message someone else sent them/);
  assert.match(full.instructions, /Manager: can you help me with something/);
  assert.match(full.instructions, /Manager: Jo was really short/);
  assert.doesNotMatch(light.instructions, /Manager: Jo was really short/);
  // Empty dashboard fields are not sent.
  assert.deepEqual(Object.keys(JSON.parse(light.input)), ["manager_message"]);
});
