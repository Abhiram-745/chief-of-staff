// Server-only synthetic diagnostic. No user-controlled job, URL, command or data.
const endpoint = "https://api.instabox.sh/v1";
const job = {
  argv: [
    "python3",
    "-I",
    "-c",
    "tasks = [(1, False), (2, True), (3, False)]\nprint(sum(day <= 2 and not done for day, done in tasks))",
  ],
  timeoutSeconds: 5,
};

export async function runDiagnostic(key, send = fetch) {
  if (!key) return "unconfigured";
  async function request(path, method = "GET", body, headers = {}) {
    const response = await send(endpoint + path, {
      method,
      redirect: "error",
      signal: AbortSignal.timeout(10000),
      headers: {
        "X-API-Key": key,
        "Content-Type": "application/json",
        ...headers,
      },
      body: body && JSON.stringify(body),
    });
    if (!response.ok) throw new Error("provider");
    return response.json();
  }
  async function wait(op, type, machine) {
    if (typeof op.id !== "string" || !/^op_[A-Za-z0-9_-]+$/.test(op.id))
      return false;
    let current = op;
    for (let i = 0; i <= 5; i++) {
      if (
        current.id !== op.id ||
        current.machineId !== machine ||
        current.type !== type
      )
        return false;
      if (current.state === "succeeded") return true;
      if (!["queued", "running"].includes(current.state) || i === 5)
        return false;
      current = await request("/operations/" + op.id + "?wait=6s");
    }
  }
  let stage = "usage";
  let machine;
  let result;
  try {
    const usage = await request("/usage");
    if (
      usage.org?.tier !== "free" ||
      usage.machines !== 0 ||
      usage.snapshots !== 0 ||
      usage.limits?.maxMachines !== 1
    )
      return "blocked";
    stage = "create";
    const nonce = crypto.randomUUID();
    const op = await request(
      "/machines",
      "POST",
      {
        name: "chief-check-" + nonce,
        templateId: "agent-browser",
        failFast: true,
        deleteAfterSeconds: 120,
        vault: false,
        secrets: [],
        envSecrets: [],
        networkPolicy: {
          outbound: "restricted",
          allowDomains: [],
          allowCidrs: [],
        },
      },
      { "Idempotency-Key": nonce },
    );
    if (
      op.type !== "create" ||
      typeof op.machineId !== "string" ||
      !/^m_[A-Za-z0-9_-]+$/.test(op.machineId)
    )
      return "create_unconfirmed";
    machine = op.machineId;
    stage = "start";
    if (!(await wait(op, "create", machine))) throw new Error("startup");
    stage = "execute";
    const output = await request("/machines/" + machine + "/exec", "POST", job);
    result =
      output.exitCode === 0 &&
      output.truncated === false &&
      output.timedOut === false &&
      output.stdout.trim() === "1"
        ? "passed"
        : "job_failed";
  } catch {
    result = stage + "_unconfirmed";
  } finally {
    if (machine) {
      try {
        const deletion = await request(
          "/machines/" + machine,
          "DELETE",
          undefined,
          {
            "Idempotency-Key": crypto.randomUUID(),
            "X-Confirm-Delete": machine,
          },
        );
        if (!(await wait(deletion, "delete", machine)))
          result = "cleanup_unconfirmed";
      } catch {
        result = "cleanup_unconfirmed";
      }
    }
  }
  return result;
}

async function sameBearer(header, secret) {
  if (!secret || !header) return false;
  const digest = async (value) =>
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
    );
  const [actual, expected] = await Promise.all([
    digest(header),
    digest("Bearer " + secret),
  ]);
  let diff = 0;
  for (let i = 0; i < actual.length; i++) diff |= actual[i] ^ expected[i];
  return diff === 0;
}

// The gateway can exchange server keys for a different bearer. Verify the
// forwarded token as the caller, never as the function's own service role.
async function isOperator(header, env, send) {
  if (await sameBearer(header, env("SUPABASE_SERVICE_ROLE_KEY"))) return true;
  const url = env("SUPABASE_URL");
  const anon = env("SUPABASE_ANON_KEY");
  if (!url || !anon || !header?.startsWith("Bearer ")) return false;
  try {
    const response = await send(url + "/rest/v1/rpc/instabox_operator", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(4000),
      headers: {
        authorization: header,
        apikey: anon,
        "content-type": "application/json",
      },
      body: "{}",
    });
    return response.ok && (await response.json()) === true;
  } catch {
    return false;
  }
}

export async function diagnosticHandler(req, env, send = fetch) {
  const reply = (status, result) =>
    Response.json(
      { result },
      { status, headers: { "Cache-Control": "no-store" } },
    );
  if (
    req.method !== "POST" ||
    req.headers.has("origin") ||
    !(await isOperator(req.headers.get("authorization"), env, send))
  )
    return reply(403, "forbidden");
  if (
    new URL(req.url).search ||
    req.headers.get("x-chief-job") !== "synthetic-review"
  )
    return reply(400, "invalid");
  // Edge runtimes may provide an empty stream for a bodyless POST.
  if (req.body) {
    const reader = req.body.getReader();
    try {
      if (!(await reader.read()).done) {
        await reader.cancel();
        return reply(400, "invalid");
      }
    } catch {
      return reply(400, "invalid");
    }
  }
  if (env("INSTABOX_SMOKE_ENABLED") !== "true") return reply(409, "disabled");
  const result = await runDiagnostic(
    env("INSTABOX_API_KEY") || env("instabox_api_key"),
    send,
  );
  return reply(
    result === "passed" ? 200 : result === "blocked" ? 409 : 502,
    result,
  );
}
