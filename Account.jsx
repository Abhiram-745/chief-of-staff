import { startTool, calendarHint } from "./coach/tools.js";
import {
  SetupSteps,
  WorkTool,
  externalProjects,
  sampleRoute,
} from "./coach/Work.jsx";
import { connectLink } from "./supabase/functions/_shared/taskLinks.js";
import { SessionGate } from "./Security.jsx";
import React, { useEffect, useState } from "react";
import { createClient } from "@supabase/supabase-js";
import {
  APP,
  teamId,
  PROJECT,
  uuid,
} from "./supabase/functions/_shared/pilot.js";

const installEnabled = externalProjects;

// Strip OAuth data before initializing Supabase Auth or rendering the page.
let connectionReturn, calendarRequest, destination;
if (/^#(settings|connections)=/.test(location.hash)) {
  const params = new URLSearchParams(location.hash.slice(1));
  history.replaceState(null, "", location.pathname);
  const key = params.has("settings") ? "settings" : "connections";
  const hint = params.get(key);
  if (!sampleRoute && params.size === 1 && hint?.length === 44)
    destination = { key, hint };
}
if (location.hash.startsWith("#calendar=")) {
  const hint = new URLSearchParams(location.hash.slice(1)).get("calendar");
  history.replaceState(null, "", location.pathname);
  if (installEnabled && !sampleRoute && hint?.length === 44)
    calendarRequest = hint;
}
if (/^#(slack|linear|todoist|tool)_state=/.test(location.hash)) {
  const params = new URLSearchParams(location.hash.slice(1));
  history.replaceState(null, "", location.pathname);
  const provider = params.has("tool_state")
    ? "tool"
    : params.has("linear_state")
      ? "linear"
      : params.has("todoist_state")
        ? "todoist"
        : "slack";
  const enabled =
    provider !== "linear" &&
    installEnabled &&
    params.getAll(provider + "_state").length === 1 &&
    params.getAll(provider + "_code").length === 1 &&
    params.size === 2;
  if (!sampleRoute && !enabled) {
    // Do not resume a grant started under an older preview configuration.
    sessionStorage.removeItem(provider + "Install");
  }
  if (!sampleRoute && enabled)
    connectionReturn = {
      provider,
      state: params.get(provider + "_state"),
      code: params.get(provider + "_code") || "",
    };
}
const manageSlack = (body) => client.functions.invoke("slack/admin", { body });

const url = import.meta.env.VITE_SUPABASE_URL;
const publishable = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
export const client =
  !sampleRoute &&
  url &&
  publishable &&
  url.replace(/\/$/, "") === PROJECT &&
  publishable.startsWith("sb_publishable_")
    ? createClient(url, publishable)
    : null;

function Form({ children, action, submit }) {
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        if (pending) return;
        setPending(true);
        setMessage("");
        try {
          const info = await submit(
            Object.fromEntries(new FormData(event.currentTarget)),
          );
          setMessage(info || "");
        } catch (error) {
          setMessage(error.message || "Please try again.");
        } finally {
          setPending(false);
        }
      }}
    >
      {children}
      {message && <p role="status">{message}</p>}
      <button className="blue" disabled={pending}>
        {pending ? "Please wait…" : action}
      </button>
    </form>
  );
}

function SignIn({ demo }) {
  const [signup, setSignup] = useState(false);
  return (
    <>
      <h1>{signup ? "Create your account" : "Welcome back"}</h1>
      <p>Plan your next 1:1 and keep track of the commitments you made.</p>
      <Form
        key={signup}
        action={signup ? "Create account" : "Sign in"}
        submit={async (fields) => {
          const { error } = signup
            ? await client.auth.signUp({
                ...fields,
                options: { emailRedirectTo: location.origin },
              })
            : await client.auth.signInWithPassword(fields);
          if (error)
            throw Error(
              signup
                ? "Couldn’t register. Check your email and password and try again."
                : "Sign-in failed. Check your email, password and confirmation status.",
            );
          return signup
            ? "Check your email to confirm your account, then sign in here."
            : "";
        }}
      >
        <label>
          Work email
          <input required name="email" type="email" autoComplete="email" />
        </label>
        <label>
          Password
          <input
            required
            name="password"
            type="password"
            minLength={signup ? 8 : 1}
            autoComplete={signup ? "new-password" : "current-password"}
          />
        </label>
      </Form>
      <button onClick={() => setSignup(!signup)}>
        {signup ? "Already registered? Sign in" : "Create an account"}
      </button>
      {location.pathname === "/demo" && (
        <button onClick={demo}>Try the demo</button>
      )}
    </>
  );
}
export function Invite({ company }) {
  const [code, setCode] = useState("");
  return (
    <Form
      action="Create invite"
      submit={async ({ recipient }) => {
        setCode("");
        const { data, error } = await client.rpc("invite_manager", {
          target: company,
          recipient,
        });
        if (error)
          throw Error(
            "Couldn’t create an invitation. Check your email entry and access.",
          );
        setCode(data);
      }}
    >
      <label>
        Manager’s email
        <input
          type="email"
          name="recipient"
          required
          onChange={() => setCode("")}
        />
      </label>
      {code && (
        <label>
          Share this code privately. It expires in 48 hours.
          <input readOnly value={code} onFocus={(e) => e.target.select()} />
        </label>
      )}
    </Form>
  );
}
export function Account({ Dashboard }) {
  const [user, setUser] = useState(undefined);
  const [demo, setDemo] = useState(false);
  useEffect(() => {
    if (!client) return;
    const { data } = client.auth.onAuthStateChange((event, session) => {
      setUser(session?.user?.id || null);
      if (session) setDemo(false);
    });
    return () => data.subscription.unsubscribe();
  }, []);
  if (!client && location.pathname !== "/demo")
    return (
      <Shell>
        <h1>Workspace unavailable</h1>
        <p role="alert">
          The dashboard connection needs to be configured. Ask your workspace
          owner to check the preview settings.
        </p>
      </Shell>
    );
  if (!client || demo)
    return <Dashboard exitDemo={client ? () => setDemo(false) : null} />;
  if (user)
    return (
      <SessionGate key={user} client={client} user={user} Shell={Shell}>
        <Workspaces user={user} Dashboard={Dashboard} />
      </SessionGate>
    );
  return (
    <Shell>
      {user === undefined ? "Loading…" : <SignIn demo={() => setDemo(true)} />}
    </Shell>
  );
}
function Shell({ children }) {
  return (
    <div className="account">
      <section>
        <div className="brand">
          <span className="mark">
            <i />
            <i />
            <i />
          </span>
          Chief of Staff
        </div>
        {children}
      </section>
    </div>
  );
}
function Workspaces({ user, Dashboard }) {
  const [spaces, setSpaces] = useState(null);
  const [selected, select] = useState(null);
  const [join, setJoin] = useState(false);
  const [error, setError] = useState(false);
  const [landing, setLanding] = useState(null);
  async function load(preferred) {
    setError(false);
    setSpaces(null);
    select(null);
    const { data, error } = await client
      .from("manager_spaces")
      .select("*,companies(name,owner_id)")
      .eq("manager_id", user);
    if (error) {
      setError(true);
      return;
    }
    if (destination) {
      const { key, hint } = destination;
      destination = null;
      for (const row of data) {
        if ((await calendarHint(row.company_id, user)) !== hint) continue;
        preferred = row.company_id;
        setLanding({
          company: preferred,
          panel: key === "settings" ? "inbox" : "connect",
        });
        break;
      }
    }
    if (calendarRequest) {
      const hint = calendarRequest;
      calendarRequest = null;
      try {
        for (const row of data) {
          if ((await calendarHint(row.company_id, user)) !== hint) continue;
          await startTool(client, row.company_id, user, "googlecalendar");
          return;
        }
        setOutcome("Use the company account paired with this Slack identity.");
      } catch {
        setOutcome(
          "Calendar access is unavailable. Check Connections and retry.",
        );
      }
    }
    setSpaces(data);
    if (preferred) select(preferred);
    else if (data.length === 1 && preferred !== null)
      select(data[0].company_id);
  }
  const [outcome, setOutcome] = useState("");
  useEffect(() => {
    async function resume() {
      if (!connectionReturn) return load();
      const { provider, ...result } = connectionReturn;
      connectionReturn = null;
      const todoist = provider === "todoist";
      const tool = provider === "tool";
      let target;
      try {
        const pending = JSON.parse(
          sessionStorage.getItem(provider + "Install"),
        );
        sessionStorage.removeItem(provider + "Install");
        if (
          !pending ||
          !uuid.test(pending.state) ||
          !uuid.test(result.state) ||
          !uuid.test(pending.target) ||
          pending.owner !== user ||
          !(pending.expires > Date.now())
        )
          throw Error();
        target = pending.target;
        const body = {
          action: "finish",
          target,
          challenge: result.state,
          state: pending.state,
          code: result.code,
        };
        const { data, error } = tool
          ? await client.functions.invoke("composio/connect", {
              body: { ...body, provider: pending.provider },
              timeout: 20000,
            })
          : todoist
            ? await client.functions.invoke("slack/todoist", {
                body,
                timeout: 18000,
              })
            : await manageSlack(body);
        if (error) throw error;
        setOutcome(
          data.connected
            ? tool
              ? pending.provider === "googlecalendar"
                ? "Calendar connected. Check Slack to confirm your recurring 1:1s."
                : "Tool connected. Review access below."
              : todoist
                ? "Todoist connected. Choose a private project below."
                : "Workspace connected. People in this Slack workspace can message the bot."
            : "Connection cancelled.",
        );
      } catch {
        setOutcome(
          tool
            ? "Couldn’t confirm access. Check the account and retry from Connections."
            : todoist
              ? "Couldn’t verify Todoist access. Cancel any pending connection and try again in one tab."
              : "Slack installation failed. Check the workspace and start again.",
        );
      }
      await load(target);
    }
    resume();
  }, []);
  // RLS is authoritative. Remove a cached dashboard after access is withdrawn.
  useEffect(() => {
    if (!selected) return;
    let live = true,
      checking = false;
    async function check() {
      if (document.hidden || checking) return;
      checking = true;
      const { data, error } = await client
        .from("manager_spaces")
        .select("company_id")
        .eq("manager_id", user)
        .eq("company_id", selected);
      checking = false;
      if (live && !error && data.length === 0) load(null);
    }
    const tick = setInterval(check, 60000);
    document.addEventListener("visibilitychange", check);
    return () => {
      live = false;
      clearInterval(tick);
      document.removeEventListener("visibilitychange", check);
    };
  }, [selected, user]);
  const current = spaces?.find((s) => s.company_id === selected);
  if (current)
    return (
      <Dashboard
        key={selected}
        space={current}
        slackOutcome={outcome}
        slackLanding={landing?.company === selected ? landing.panel : null}
        clearOutcome={() => {
          setOutcome("");
          setLanding(null);
        }}
        switchSpace={() => load(null)}
        reload={() => load(selected)}
      />
    );
  return (
    <Shell>
      {error ? (
        <>
          <p>Couldn’t load workspaces.</p>
          <button onClick={() => load()}>Retry</button>
        </>
      ) : !spaces ? (
        "Loading…"
      ) : (
        <>
          <h1>{spaces.length ? "Workspaces" : "Set up your workspace"}</h1>
          {spaces.map((space) => (
            <button
              key={space.company_id}
              className="row"
              onClick={() => select(space.company_id)}
            >
              {space.companies.name}
            </button>
          ))}
          <div className="tabs">
            <button
              className={!join ? "selected" : ""}
              onClick={() => setJoin(false)}
            >
              Create company
            </button>
            <button
              className={join ? "selected" : ""}
              onClick={() => setJoin(true)}
            >
              Join by code
            </button>
          </div>
          <Form
            key={join}
            action={join ? "Join workspace" : "Create workspace"}
            submit={async (fields) => {
              const { data, error } = await client.rpc("join_company", {
                company_name: null,
                ...fields,
              });
              if (error)
                throw new Error(
                  join
                    ? "Check the code and use the invited email address."
                    : "Could not create workspace. Check your entries and retry.",
                );
              await load(data);
            }}
          >
            <label>
              Your name
              <input
                required
                name="manager_name"
                maxLength={100}
                pattern=".*\S.*"
              />
            </label>
            {join ? (
              <label>
                Invitation code
                <input required name="invitation" />
              </label>
            ) : (
              <label>
                Company name
                <input
                  required
                  name="company_name"
                  maxLength={100}
                  pattern=".*\S.*"
                />
              </label>
            )}
            <p>
              Each manager has a private dashboard. Colleagues can’t read your
              notes.
            </p>
          </Form>
        </>
      )}
      <button onClick={() => client.auth.signOut({ scope: "local" })}>
        Sign out
      </button>
    </Shell>
  );
}

export function Slack() {
  return (
    <span className="slack" aria-hidden="true">
      <i />
      <i />
      <i />
      <i />
    </span>
  );
}

export function SlackInbox({
  company,
  companyName,
  manager,
  coaching,
  work,
  close,
  people,
  open,
  owner,
  outcome,
}) {
  const [activity, setActivity] = useState([]);
  const [setup, setSetup] = useState(null);
  const available = setup?.enabled && teamId.test(setup?.team || "");
  const [install, setInstall] = useState(null);
  const approved = coaching.pilot && (!install || teamId.test(install.team));
  const active = approved && install && !install.revoking;
  const slackUrl =
    active &&
    "https://slack.com/app_redirect?" +
      new URLSearchParams({ app: APP, team: install.team });
  async function manage(action) {
    if (
      action === "disconnect" &&
      !confirm(
        "Disconnect Slack for everyone in this company? All account links will be removed. Existing saved items will remain.",
      )
    )
      return;
    setBusy(true);
    try {
      const { data, error } = await manageSlack({ action, target: company });
      if (error) throw error;
      if (action === "start") {
        const url = connectLink(data.url);
        if (!url || !uuid.test(data.state)) throw Error();
        sessionStorage.setItem(
          "slackInstall",
          JSON.stringify({
            target: company,
            owner: manager,
            expires: Date.now() + 300000,
            state: data.state,
          }),
        );
        location.assign(url);
      } else await refresh();
    } catch {
      await refresh();
      setNotice(
        action === "start"
          ? "Unable to start installation. Check your access and try again."
          : "Could not confirm revocation. Retry disconnect.",
      );
    }
  }
  const [linked, setLinked] = useState(null);
  const choosing =
    externalProjects && active && linked && work.data?.status === "select";
  const [inbox, setInbox] = useState([]);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(true);
  async function refresh() {
    setBusy(true);
    try {
      const [events, status, link, items] = await Promise.all([
        owner ? client.rpc("admin_activity", { target: company }) : null,
        client.rpc("install_status", { target: company }),
        client
          .from("slack_links")
          .select("actor")
          .eq("company_id", company)
          .maybeSingle(),
        client
          .from("slack_inbox")
          .select("id,excerpt")
          .eq("company_id", company)
          .order("created_at", { ascending: false }),
      ]);
      if (link.error || items.error || status.error) throw Error();
      if (owner && !status.data && coaching.pilot && installEnabled) {
        const check = await manageSlack({ action: "status", target: company });
        setSetup(check.error ? { reason: "unavailable" } : check.data);
      } else setSetup(null);
      setActivity(events?.error ? null : events?.data || []);
      setInstall(status.data);
      work.refresh();
      setLinked(Boolean(link.data?.actor));
      setInbox(items.data);
      setNotice("");
    } catch {
      setInstall(null);
      setLinked(null);
      setActivity([]);
      setInbox([]);
      setNotice("Couldn’t check Slack. Check your connection and refresh.");
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    refresh();
  }, [company]);
  useEffect(() => {
    if (!active || linked !== false) return;
    let live = true;
    const check = async () => {
      if (document.hidden) return;
      const { data, error } = await client
        .from("slack_links")
        .select("actor")
        .eq("company_id", company)
        .maybeSingle();
      if (live && !error && data?.actor) {
        work.refresh();
        setLinked(true);
      }
    };
    const interval = setInterval(check, 5000);
    window.addEventListener("focus", check);
    return () => {
      live = false;

      clearInterval(interval);
      window.removeEventListener("focus", check);
    };
  }, [company, Boolean(active), linked]);
  async function connect() {
    if (
      linked &&
      !confirm(
        "Unlink your Slack account and stop private Slack updates? Saved items stay in your workspace.",
      )
    )
      return;
    setBusy(true);
    setNotice("");
    if (linked) {
      const { error } = await client
        .from("slack_links")
        .delete()
        .eq("company_id", company);
      if (error) {
        setBusy(false);
        setNotice("Disconnect failed.");
        return;
      }
      await refresh();
    }
  }
  return (
    <>
      {linked !== null && (
        <SetupSteps active={active} linked={linked} source={work.data} />
      )}
      {choosing && (
        <p className="projectReady" role="status">
          {"Todoist connected. Choose a private project below."}
        </p>
      )}
      {!choosing && (
        <>
          <div className="connection">
            <b>{companyName}</b>
            {outcome &&
              !outcome.startsWith("Todoist connected.") &&
              !(linked && outcome.startsWith("Workspace connected.")) && (
                <p role="status">{outcome}</p>
              )}
            {linked === null ? (
              <p>{busy ? "Checking connection…" : "Status unavailable"}</p>
            ) : (
              <>
                <small className={active ? "pilotConnected" : undefined}>
                  {active
                    ? "Slack connected · " + install.team
                    : install
                      ? approved
                        ? "Disconnect pending"
                        : "Workspace outside this pilot"
                      : "No workspace connected"}
                </small>
                {owner &&
                  (install && approved ? (
                    <button
                      disabled={busy}
                      onClick={() => manage("disconnect")}
                    >
                      {active ? "Disconnect workspace" : "Retry disconnect"}
                    </button>
                  ) : setup?.reason === "pending" && approved ? (
                    <>
                      <p>
                        Finish Slack consent in the original tab. If you closed
                        it or the link expired, cancel before starting again.
                      </p>
                      <button disabled={busy} onClick={() => manage("cancel")}>
                        Cancel Slack connection
                      </button>
                    </>
                  ) : available && approved ? (
                    <button
                      className="outline slackLaunch"
                      disabled={busy}
                      onClick={() => manage("start")}
                    >
                      <Slack /> Add to Slack
                    </button>
                  ) : (
                    <p>
                      {approved
                        ? setup?.reason === "permissions_required"
                          ? "Slackbot requires additional permissions. Keep the connection paused and review the app configuration."
                          : setup?.reason === "bot_config_required"
                            ? "Check the Slackbot configuration in Composio. Use your own app and only the seven reviewed bot permissions."
                            : setup?.reason === "access_required" ||
                                setup?.reason === "unavailable"
                              ? "Couldn’t verify the Slackbot connection. Check the workspace setup, then refresh."
                              : "Installation is paused until the sandbox is ready. You can still prepare private 1:1s on Today."
                        : "This workspace needs approval before you can add Slack. Ask your workspace owner about access."}
                    </p>
                  ))}
                {owner && !install && approved && available && (
                  <p>
                    Connect via Composio. Choose only the approved workspace{" "}
                    <strong>{setup.team}</strong>. Check the agent, messaging
                    and profile scopes. The only user scope is emoji:read,
                    which lists custom emoji names. Decline channel history
                    and any other user scope.
                  </p>
                )}
                {owner && (
                  <details>
                    <summary>Company activity</summary>
                    <small>
                      Only workspace connections, access changes and invitations
                      appear here. Your coaching notes stay private.
                    </small>
                    {activity === null ? (
                      <p>Activity unavailable. Refresh to retry.</p>
                    ) : activity.length ? (
                      <ol className="activity">
                        {activity.map(({ kind, occurred_at }, i) => (
                          <li key={i}>
                            <span>
                              {
                                {
                                  connected: "Slack connected",
                                  disconnect_requested: "Disconnect requested",
                                  disconnected: "Slack disconnected",
                                  invite_issued: "Manager invite issued",
                                  invite_cancelled: "Manager invite cancelled",
                                  access_paused: "Manager access suspended",
                                  access_restored: "Manager access restored",
                                }[kind]
                              }
                            </span>
                            <time dateTime={occurred_at}>
                              {new Date(occurred_at).toLocaleString()}
                            </time>
                          </li>
                        ))}
                      </ol>
                    ) : (
                      <p>No recent activity.</p>
                    )}
                  </details>
                )}
                {!owner && !install && (
                  <p>
                    Your company owner can connect Slack when installation is
                    enabled.
                  </p>
                )}
                {active && (
                  <>
                    <h3>
                      {linked
                        ? "Your Slack account is linked"
                        : "Message the bot in Slack"}
                    </h3>
                    {linked ? (
                      <p>
                        Use <strong>/chief</strong> or the Home tab to prepare
                        a 1:1, rehearse feedback, see what is slipping, or
                        capture notes. Only messages starting with{" "}
                        <strong>save:</strong> are saved here.
                      </p>
                    ) : (
                      <p>
                        Message the bot in Slack. Being in this workspace is
                        enough. Performance OS opens a private account from
                        your Slack identity. No email sign-up.
                      </p>
                    )}
                  </>
                )}
              </>
            )}
          </div>
          <div className="actions">
            {slackUrl && (
              <a
                className={linked ? "outline slackLaunch" : "blue slackLaunch"}
                href={slackUrl}
                target="_blank"
                rel="noreferrer"
              >
                <Slack /> Open in Slack
              </a>
            )}
            <button disabled={busy} onClick={refresh}>
              {busy ? "Loading…" : "Refresh"}
            </button>
            {active && linked && (
              <button disabled={busy} className="outline" onClick={connect}>
                Unlink my account
              </button>
            )}
          </div>
          {notice && <p role="alert">{notice}</p>}
        </>
      )}
      {externalProjects &&
        ((active && linked) || work.data?.status === "revoking") &&
        !work.data?.fictional && (
          <WorkTool work={work} inbox={coaching} close={close} />
        )}
      {work.data?.fictional ? (
        <div className="sampleLink">
          <b>Fictional project · local test</b>
          <p>
            {work.data.status === "live"
              ? "Sample checks are running locally."
              : "Sample checks are unavailable. Retry the local test when access is restored."}
          </p>
          <button onClick={work.refresh}>Check sample again</button>
        </div>
      ) : null}
      {inbox.length > 0 && (
        <>
          <h3>Saved updates</h3>
          <p>
            {people.length
              ? "Review each update before adding it to someone’s 1:1. Deleting an inbox item keeps any copies you already saved to a profile."
              : "Add a direct report in People to use an update in a 1:1."}
          </p>
        </>
      )}
      {inbox.map((item) => (
        <form
          key={item.id}
          className="lesson"
          onSubmit={(e) => {
            e.preventDefault();
            open(Number(e.target.elements.person.value), item.excerpt, "slack");
          }}
        >
          <p>{item.excerpt}</p>
          {people.length > 0 && (
            <label>
              Prepare a conversation with
              <select required name="person" defaultValue="">
                <option value="" disabled>
                  Choose a person
                </option>
                {people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button
            disabled={busy}
            type="button"
            onClick={async () => {
              setBusy(true);
              const { error } = await client
                .from("slack_inbox")
                .delete()
                .eq("id", item.id);
              if (error) {
                setBusy(false);
                setNotice("Unable to delete update.");
              } else await refresh();
            }}
          >
            Delete from inbox
          </button>
          {people.length > 0 && (
            <button disabled={busy} className="blue">
              Review update
            </button>
          )}
        </form>
      ))}
    </>
  );
}
