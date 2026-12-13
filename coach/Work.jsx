import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Plus,
  ArrowUpRight,
  ArrowRight,
  Check,
  ChevronRight,
  PanelLeft,
  Search,
  Clock3,
  CircleCheck,
  BellOff,
  AlertCircle,
  CalendarDays,
  RefreshCw,
  X,
} from "lucide-react";
import {
  attention,
  sourceLink,
} from "../supabase/functions/_shared/attention.js";
import { APP, uuid } from "../supabase/functions/_shared/pilot.js";
import {
  connectLink,
  todoistProject,
} from "../supabase/functions/_shared/taskLinks.js";
import { art } from "../Artwork.jsx";
import { QuietInbox } from "../Routines.jsx";
import { Composer } from "../Today.jsx";
import { browserZone } from "./Preferences.jsx";

// No client switch can enable a grant on its own. The server checks both the
// Slack pilot binding and the manager's read-only authorization on each check.
export const externalProjects =
  import.meta.env.VITE_SLACK_OAUTH_ENABLED === "true" &&
  (!import.meta.env.VITE_SLACK_APP_ID ||
    import.meta.env.VITE_SLACK_APP_ID === APP);
export const sampleRoute =
  location.pathname === "/sample" || location.pathname === "/sample/";
const when = (s) =>
  new Date(s).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
const day = (s) =>
  s
    ? new Date(s + "T12:00").toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : "No deadline";
const messages = {
  authorizing: [
    "Finish connecting Todoist",
    "Return to the tab where you started. If that tab is closed, cancel this attempt and start again.",
  ],
  stale: [
    "Updates delayed",
    "The last check is out of date. Tasks stay hidden until the next successful check.",
  ],
  stopped: [
    "Project checks paused",
    "Several checks failed. Try again when Todoist is available.",
  ],
  reconnect: [
    "Reconnect Todoist",
    "Your previous access has ended. Disconnect the old account here, then connect again.",
  ],
  permission: [
    "Project unavailable",
    "Check access and turn off sharing in Todoist. Retry or disconnect to choose another private project.",
  ],
  capacity: [
    "Project too large",
    "Use a private project with up to 100 open tasks. Incomplete results stay hidden.",
  ],
  revoking: [
    "Disconnect pending",
    "Checks and alerts have stopped. If this continues, revoke access in Todoist integrations.",
  ],
  checking: [
    "Checking the project",
    "Your first update will appear here after Todoist responds.",
  ],
};
const accessMessages = {
  permissions_required:
    "Todoist requires permissions outside this pilot. Access is paused. Ask the owner to review the connection.",
  read_only_config_required:
    "The workspace owner needs to enable read-only Todoist access in Composio.",
  access_required:
    "Composio couldn’t verify this workspace. Ask the owner to check its connection.",
  missing_key:
    "The workspace owner needs to set up Composio before you can connect.",
  paused: "Task connections are paused for this workspace.",
  unavailable: "Composio didn’t respond. Try again in a moment.",
  error:
    "Couldn’t check access. Try again or ask your workspace owner for help.",
};

export function useWork(client, space, inbox) {
  const target = space?.company_id;
  const [data, set] = useState(null);
  const [error, warn] = useState(false);
  const sequence = useRef(0);
  const enabled = Boolean(target && inbox.pilot);
  const refresh = useCallback(async () => {
    if (!enabled) return;
    const n = ++sequence.current;
    try {
      const result = await client.rpc("work_today", { target });
      if (n !== sequence.current) return;
      if (result.error || !Array.isArray(result.data?.items)) throw Error();
      set(result.data);
      warn(false);
    } catch {
      if (n === sequence.current) {
        set(null);
        warn(true);
      }
    }
  }, [enabled, client, target]);
  useEffect(() => {
    if (!enabled) {
      set(null);
      warn(false);
      return;
    }
    refresh();
    const check = () => {
      if (!document.hidden) refresh();
    };
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    const timer = setInterval(
      check,
      data?.status === "checking" || data?.status === "revoking" ? 4000 : 15000,
    );
    return () => {
      sequence.current++;
      clearInterval(timer);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [enabled, refresh, data?.status]);
  async function connect(action, params = {}) {
    if (!enabled || !externalProjects)
      throw Error("Task connections are disabled");
    const result = await client.functions.invoke("slack/todoist", {
      body: { target, action, ...params },
      timeout: 18000,
    });
    if (result.error || !result.data) throw Error();
    if (action === "start") {
      const url = connectLink(result.data.url);
      if (!url || !uuid.test(result.data.state)) throw Error();
      sessionStorage.setItem(
        "todoistInstall",
        JSON.stringify({
          target,
          owner: space.manager_id,
          state: result.data.state,
          expires: Date.now() + 300000,
        }),
      );
      location.assign(url);
    } else if (action !== "status") await refresh();
    return result.data;
  }
  async function review(item, operation, body) {
    const r = await client.rpc("work_review", {
      target,
      item_id: item.id,
      expected: item.version,
      operation,
      body,
    });
    await refresh();
    return r.data === true && !r.error;
  }
  return {
    data: enabled ? data : null,
    error: enabled && error,
    enabled,
    refresh,
    connect,
    review,
    owner: Boolean(target && space.companies?.owner_id === space.manager_id),
    canStart: externalProjects,
    loading: enabled && !error && !data,
  };
}

export function SetupSteps({ active, linked, source }) {
  const steps = externalProjects
    ? ["Workspace", "Pair Slack", "Todoist", "Project"]
    : ["Connect Slack", "Pair account"];
  const current = !active
    ? 0
    : !linked
      ? 1
      : !source ||
          ["disconnected", "authorizing", "reconnect", "revoking"].includes(
            source.status,
          )
        ? 2
        : source.status === "select"
          ? 3
          : 4;
  return (
    <ol className="setupSteps" aria-label="Connection steps">
      {steps.map((s, i) => (
        <li
          key={s}
          data-complete={i < current}
          aria-current={i === current ? "step" : undefined}
        >
          <span>{i < current ? <Check /> : i + 1}</span>
          {s}
        </li>
      ))}
    </ol>
  );
}
export function WorkTool({ work, inbox, close }) {
  if (!externalProjects) return null;
  const { data, error } = work;
  const [project, setProject] = useState("");
  const [alerts, setAlerts] = useState(false);
  const [busy, setBusy] = useState(false);
  const [configured, ready] = useState(null);
  const [attempt, again] = useState(0);
  const [message, say] = useState("");
  const [zone, setZone] = useState(inbox.preferences?.zone || browserZone);
  useEffect(() => {
    let live = true;
    if (data?.status === "disconnected") {
      ready(null);
      work
        .connect("status")
        .then((r) => {
          if (live) ready(r.enabled === true ? "ready" : r.reason || "error");
        })
        .catch(() => {
          if (live) ready("error");
        });
    }
    return () => {
      live = false;
    };
  }, [data?.status, attempt]);
  async function run(action, details) {
    if (busy) return;
    if (action === "select" && !todoistProject(details.project)) {
      say(
        "Paste a project link from app.todoist.com or its alphanumeric project ID.",
      );
      return;
    }
    if (
      action === "disconnect" &&
      !confirm(
        "Stop checks, clear this project’s drafts and revoke Todoist access? Your 1:1 notes will stay private and unchanged.",
      )
    )
      return;
    setBusy(true);
    say("");
    try {
      if (action === "select" && zone !== inbox.preferences?.zone)
        await inbox.preferencesSave({ ...inbox.preferences, zone });
      await work.connect(action, details);
    } catch {
      say(
        action === "retry"
          ? "Wait a minute between manual checks, then retry."
          : action === "select"
            ? "Check your project link and time zone, then try again."
            : "Couldn’t update the connection. Check access and try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  if (error)
    return (
      <p role="alert">
        Couldn’t load project status.{" "}
        <button onClick={work.refresh}>Try again</button>
      </p>
    );
  if (!data) return <p role="status">Loading project…</p>;
  const { status } = data;
  const grant = status === "disconnected";
  const paused = inbox.preferences?.paused;
  return (
    <div className="workTool">
      <h3>
        <span className="todoistMark" aria-hidden="true">
          <Check />
        </span>
        Todoist <small>Read only</small>
      </h3>
      {messages[status] && (
        <p role="status">
          <b>{messages[status][0]}.</b> {messages[status][1]}
        </p>
      )}
      {grant ? (
        <>
          <p>
            Connect through Composio. Todoist grants account-wide read access.
            Chief checks one private project you choose. Use fictional tasks for
            this pilot.
          </p>
          {configured === "ready" ? (
            <button
              className="blue"
              disabled={busy}
              onClick={() => run("start")}
            >
              {busy ? "Connecting…" : "Connect Todoist"} <ArrowUpRight />
            </button>
          ) : configured === null ? (
            <small role="status">Checking read-only access…</small>
          ) : (
            <div className="workUnavailable" role="status">
              <p>{accessMessages[configured] || accessMessages.error}</p>
              <button onClick={() => again(attempt + 1)}>
                <RefreshCw />
                Retry access check
              </button>
            </div>
          )}
        </>
      ) : status === "select" ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            run("select", { project, alerts });
          }}
        >
          <label>
            Todoist project link or ID
            <input
              autoComplete="off"
              maxLength={500}
              required
              placeholder="https://app.todoist.com/app/project/…"
              value={project}
              aria-invalid={!!message}
              aria-describedby={message ? "project-invalid" : undefined}
              onChange={(e) => {
                setProject(e.target.value);
                say("");
              }}
            />
          </label>
          {message && (
            <p id="project-invalid" role="alert">
              {message}
            </p>
          )}
          <small>
            Copy a private project link from Todoist. Use up to 100 open
            fictional tasks. Shared projects and the Inbox are excluded.
          </small>
          <label>
            Deadline time zone
            <select value={zone} onChange={(e) => setZone(e.target.value)}>
              {[
                ...new Set([
                  zone,
                  "UTC",
                  ...(Intl.supportedValuesOf?.("timeZone") || []),
                ]),
              ].map((z) => (
                <option key={z}>{z}</option>
              ))}
            </select>
          </label>
          <label className="shareField">
            <input
              type="checkbox"
              checked={alerts}
              onChange={(e) => setAlerts(e.target.checked)}
            />
            Send me a private Slack card for blockers, overdue tasks and dates
            that move later
          </label>
          <small>
            Add the label <b>blocked</b> in Todoist to flag a blocker. Dates use
            your selected time zone. No messages go to staff.
          </small>
          <small>
            {data.automatic
              ? "Checks run about every five minutes. Quiet hours apply."
              : "Automatic checks are off. Use Check again here after a change."}
          </small>
          {paused && (
            <p role="status">
              Resume project checks in Notifications before continuing.
            </p>
          )}
          <button
            className="blue"
            disabled={!project.trim() || !zone || busy || paused}
          >
            {busy ? "Checking…" : "Check this project"}
          </button>
        </form>
      ) : null}
      {data.project && (
        <p>
          <b>{data.project}</b>
          {data.checked && (
            <small>Last successful check · {when(data.checked)}</small>
          )}
          {status === "live" && (
            <small>
              {data.items.length === 1
                ? "1 open task"
                : data.items.length + " open tasks"}{" "}
              ·{" "}
              {data.alerts
                ? "Private Slack cards on"
                : "Private Slack cards off"}
            </small>
          )}
          <small>
            {paused
              ? "Paused in Notifications."
              : data.automatic
                ? "Automatic checks every five minutes."
                : "Manual checks only. Use Check again after a change."}
          </small>
        </p>
      )}
      {status === "live" && (
        <button className="blue" onClick={close}>
          View Today <ArrowRight />
        </button>
      )}
      {!paused &&
        ["stale", "stopped", "permission", "live", "capacity"].includes(
          status,
        ) &&
        (data.retryAfter && new Date(data.retryAfter).getTime() > Date.now() ? (
          <small>Checks resume after {when(data.retryAfter)}.</small>
        ) : (
          <button disabled={busy} onClick={() => run("retry")}>
            <RefreshCw />
            Check again
          </button>
        ))}
      {!grant && status !== "revoking" && (
        <button
          className="disconnect"
          disabled={busy}
          onClick={() => run("disconnect")}
        >
          {status === "authorizing"
            ? "Cancel connection"
            : "Disconnect Todoist"}
        </button>
      )}
      {status === "revoking" && !data.next && (
        <button disabled={busy} onClick={() => run("disconnect")}>
          Retry disconnect
        </button>
      )}
      {message && status !== "select" && <p role="alert">{message}</p>}
    </div>
  );
}

export function ProjectAlerts({ work }) {
  if (!externalProjects) return null;
  const [pending, setPending] = useState(null),
    [error, warn] = useState(false);
  const data = work?.data;
  if (
    !data?.paired ||
    data.provider !== "todoist" ||
    !data.project ||
    ["revoking", "reconnect"].includes(data.status)
  )
    return null;
  return (
    <div className="workTool">
      <label className="shareField">
        <input
          type="checkbox"
          checked={pending ?? Boolean(data.alerts)}
          disabled={pending !== null}
          onChange={async (e) => {
            const alerts = e.target.checked;
            setPending(alerts);
            warn(false);
            try {
              await work.connect("alerts", { alerts });
            } catch {
              warn(true);
            } finally {
              setPending(null);
            }
          }}
        />
        Private Slack cards for {data.project}
      </label>
      <small>
        At most one new card every four hours. Quiet hours, daily digest and
        pause apply. Resolving a card leaves Todoist unchanged.
      </small>
      {pending !== null && <small role="status">Saving…</small>}
      {error && <p role="alert">Couldn’t save this change. Try again.</p>}
    </div>
  );
}

export function TaskEvidence({ facts }) {
  return (
    <div className="taskEvidence">
      <small>Fictional task · {facts.key}</small>
      <h3>{facts.title}</h3>
      <p>{facts.evidence}</p>
      <dl>
        {[
          ["Status", facts.state],
          ["Owner", facts.owner],
          ["Due", day(facts.due)],
        ].map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
function Source({ facts, show }) {
  if (facts.fictional)
    return show ? (
      <button
        className="sourceLink"
        aria-label={"View sample evidence for " + facts.key}
        onClick={() => show("evidence", undefined, { facts })}
      >
        {facts.key}
        <ChevronRight />
      </button>
    ) : (
      <details className="sampleEvidence">
        <summary>Fictional task · {facts.key}</summary>
        <p>{facts.evidence}</p>
      </details>
    );
  if (!externalProjects || facts.provider !== "todoist") return null;
  const url = sourceLink(facts.url, facts.provider);
  return url ? (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="sourceLink"
    >
      Open Todoist <ArrowUpRight />
    </a>
  ) : null;
}
function itemStatus(item) {
  if (item.sent === "sent") return "Message sent as approved";
  if (item.sent === "unknown")
    return "Delivery unconfirmed. Check Slack first.";
  if (item.sent === "failed") return "Message failed. Check the recipient.";
  if (item.sent === "sending") return "Sending approved message…";
  if (item.approved) return "Private draft approved";
  if (item.draft) return "Private draft saved";
  if (item.delivery === "unknown")
    return "Card delivery unconfirmed. Check Slack.";
  if (item.delivery === "failed")
    return "Card unavailable. Check Slack in Connections.";
  return "";
}
export function WorkReview({ work, item, technique, close }) {
  const advice = attention(item, technique);
  const [body, write] = useState(item.draft || advice.draft);
  const [busy, setBusy] = useState(false),
    [error, warn] = useState(false);
  const latest = work.data?.items.find((i) => i.id === item.id);
  if (!busy && latest?.version !== item.version)
    return (
      <p role="alert">
        The task or your access changed. Close this view to check Today again.
      </p>
    );
  async function run(operation) {
    setBusy(true);
    warn(false);
    try {
      if (
        await work.review(
          item,
          operation,
          operation === "edit" ? body.trim() : null,
        )
      )
        return close();
      warn(true);
    } catch {
      warn(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="workReview">
      <Source facts={item.facts} />
      <h3>{item.facts.title}</h3>
      <small>
        Owner · {item.facts.owner} ·{" "}
        {item.facts.due ? "Due · " + day(item.facts.due) : "No deadline"}
      </small>
      <p>
        {item.change}. {advice.impact}
      </p>
      <div className="workAdvice">
        {art("spark")}
        <span>
          {advice.method}
          {advice.credit && (
            <small>
              {advice.credit} · {advice.question}
            </small>
          )}
        </span>
      </div>
      {(!item.sent || item.draft) && (
        <label>
          {item.sent ? "Reviewed wording" : "Private draft"}
          <textarea
            disabled={busy || Boolean(item.sent)}
            maxLength={900}
            spellCheck={false}
            rows={5}
            value={body}
            onChange={(e) => write(e.target.value)}
          />
        </label>
      )}
      {!item.sent && (
        <small>
          {work.local
            ? "This practice draft stays on this page. No messages are sent."
            : "Only you can see this draft. Saving won’t send a message or change the task."}
        </small>
      )}
      {item.draft && body.trim() !== item.draft ? (
        <p role="status">Unsaved edits · Save to replace the previous draft.</p>
      ) : (
        itemStatus(item) && <p role="status">{itemStatus(item)}</p>
      )}
      <div className="workActions">
        {!item.sent && (
          <button
            className="blue"
            disabled={busy || !body.trim() || body.trim() === item.draft}
            onClick={() => run("edit")}
          >
            Save draft
          </button>
        )}
        {(!item.snoozed || new Date(item.snoozed) <= new Date()) && (
          <button disabled={busy} onClick={() => run("snooze")}>
            Snooze 24h
          </button>
        )}
        <button disabled={busy} onClick={() => run("resolve")}>
          Mark resolved
        </button>
      </div>
      {error && (
        <p role="alert">
          Couldn’t update this task. Check the latest version and retry.
        </p>
      )}
    </div>
  );
}

function ProjectCard({ item, project, show, technique }) {
  const { impact, next, question } = attention(item, technique);
  const { facts: f } = item;
  return (
    <div className="attentionCard">
      <div className="riskLine">
        <span className={"flag " + item.kind}>
          {item.kind === "overdue"
            ? "Overdue"
            : item.kind === "slipped"
              ? "Date moved"
              : "Blocked"}
        </span>
        <span>{project}</span>
        <Source facts={f} show={show} />
      </div>
      <h3>{f.title}</h3>
      <div className="workMeta">
        <span>Owner · {f.owner}</span>
        <span>{f.due ? "Due " + day(f.due) : "No deadline"}</span>
      </div>
      <p>
        {item.change}. {impact}
      </p>
      <div className="actionLine">
        <div className="workAdvice">
          {art("spark")}
          <span>
            {f.provider === "todoist" && <b>{question} </b>}
            {next}
          </span>
        </div>
        <button
          className="blue"
          onClick={() => show("work", undefined, { item })}
        >
          {item.sent ? "Review details" : "Review draft"}
          <ArrowRight />
        </button>
      </div>
      {itemStatus(item) && <small role="status">{itemStatus(item)}</small>}
    </div>
  );
}

function Section({ title, count, children, action }) {
  return (
    <section aria-label={title} className="todaySection">
      <div className="daySectionTop">
        <h2>
          {title}
          <span>{count}</span>
        </h2>
        {action}
      </div>
      <div className="todayRows">{children}</div>
    </section>
  );
}

export function ManagerToday({
  work,
  inbox,
  coachEntry,
  today,
  people,
  tasks,
  plan,
  openTasks,
  next,
  past,
  future,
  show,
  prepare,
  label,
  time,
  taskList,
  toggleNav,
  collapsed,
  sync,
}) {
  const [search, setSearch] = useState(false);
  const field = useRef(null);
  useEffect(() => {
    if (search) field.current?.querySelector("textarea")?.focus();
  }, [search]);
  const { data, error, loading } = work;
  const sample = data?.fictional === true;
  const selected = externalProjects && data?.provider === "todoist";
  const all = sample
    ? data.items
    : selected
      ? data.items.filter((i) => i.facts.provider === "todoist")
      : [];
  const hasProject = Boolean((sample || selected) && data?.project);
  const resolved = (i) => i.resolved || i.kind === "done";
  const snoozed = (i) => i.snoozed && new Date(i.snoozed) > today;
  const risks = all.filter(
    (i) => !resolved(i) && !snoozed(i) && i.kind !== "upcoming",
  );
  const upcoming = all.filter(
    (i) => !resolved(i) && (snoozed(i) || i.kind === "upcoming"),
  );
  const done = all.filter(resolved);
  const localDue = openTasks.filter((t) => t.date <= plan.today);
  const later = openTasks.filter((t) => t.date > plan.today);
  const complete = tasks.filter((t) => t.done);
  const prep = () =>
    next ? prepare(next) : people.length ? show("new", 0) : show("add");
  const routines =
    Number(plan.prep === "Agent" && plan.drafts.length > 0) +
    Number(
      plan.review === "Agent" && plan.due.length + plan.completed.length > 0,
    );
  const count =
    risks.length +
    localDue.length +
    past.length +
    (inbox.unread ? 1 : 0) +
    routines;
  const state = data?.status;
  const check =
    inbox.preferences?.paused && ["checking", "stale"].includes(state)
      ? null
      : sample
        ? {
            checking: [
              "Checking sample tasks",
              "Waiting for the local test worker.",
            ],
            stale: [
              "Updates delayed",
              "The last sample check failed. Old tasks are hidden until a successful retry.",
            ],
            permission: [
              "Project unavailable",
              "Sample access was withdrawn. No task details are shown.",
            ],
            stopped: [
              "Project checks paused",
              "The local worker reached its retry limit.",
            ],
            reconnect: [
              "Reconnect needed",
              "The test source was disconnected. No task details are shown.",
            ],
          }[state]
        : externalProjects
          ? messages[state]
          : null;
  const pendingApproval =
    data && !data.installed && (!work.canStart || !work.owner);
  const needsSetup =
    data &&
    !hasProject &&
    !check &&
    !sample &&
    (!data.paired || externalProjects);
  const connect = () => show("connect");
  const empty = !(
    count +
    upcoming.length +
    later.length +
    future.length +
    complete.length +
    done.length
  );
  const attached = hasProject && ["live", "sample"].includes(state);
  const projectUrl =
    selected &&
    /^https:\/\/app\.todoist\.com\/app\/project\/[a-zA-Z0-9]{6,64}$/.test(
      data?.projectUrl,
    )
      ? data.projectUrl
      : null;
  return (
    <div className="managerDay">
      <div className="dayBar">
        {!work.local && (
          <button
            className={"navTrigger" + (collapsed ? " expanded" : "")}
            aria-label="Toggle navigation"
            onClick={toggleNav}
          >
            <PanelLeft />
          </button>
        )}
        <h1 tabIndex={-1}>Today</h1>
        <span>
          {today.toLocaleDateString("en-GB", {
            weekday: "long",
            day: "numeric",
            month: "long",
          })}
        </span>
        {!work.local && (
          <button
            className="daySearch"
            aria-label="Search or log an update"
            aria-expanded={search}
            onClick={() => setSearch(!search)}
          >
            {search ? <X /> : <Search />}
            <span>Search or log</span>
          </button>
        )}
      </div>
      {sample && !work.local && (
        <p className="fictionalTag">Fictional tasks · Local test only</p>
      )}
      {search && (
        <div ref={field} className="dayComposer">
          <Composer
            {...{ people, openTasks, show, prep, next, label, time }}
            today={plan.today}
          />
        </div>
      )}
      {sync === "saving" && <small role="status">Saving…</small>}
      <Section title="Needs attention" count={count}>
        {(loading || (!inbox.rows && !inbox.error)) && (
          <p className="dayState" role="status">
            Checking for updates…
          </p>
        )}
        {(error || inbox.error) && (
          <div className="dayState" role="alert">
            <AlertCircle />
            <span>Couldn’t check for updates.</span>
            <button
              onClick={() => {
                work.refresh();
                inbox.refresh();
              }}
            >
              Try again
            </button>
          </div>
        )}
        {check && (
          <div className="dayState" role="status">
            <AlertCircle />
            <span>
              <b>{check[0]}</b>
              <small>{check[1]}</small>
            </span>
            <button onClick={connect}>Check status</button>
          </div>
        )}
        {inbox.preferences?.paused && (
          <div className="dayState">
            <BellOff />
            <span>
              {hasProject
                ? "Notifications and project checks are paused."
                : "Private notifications are paused."}
            </span>
            <button onClick={() => show("inbox")}>Review pause</button>
          </div>
        )}
        {needsSetup && (empty || data.installed) && (
          <div className="dayState setupNudge">
            {art("connections")}
            <span>
              <b>
                {pendingApproval
                  ? "Slack setup is pending"
                  : data.paired
                    ? "Choose a work project"
                    : data.installed
                      ? "Pair your Slack account"
                      : "Start with Slack"}
              </b>
              <small>
                {pendingApproval
                  ? work.owner
                    ? "Prepare a 1:1 now or check what’s left to connect Slack."
                    : "Your company owner connects Slack. You can prepare a 1:1 now."
                  : data.paired
                    ? "Connect a private Todoist project to see blockers and date changes here."
                    : "Get a private recommendation in Slack when a commitment slips."}
              </small>
            </span>
            <button className="outline" onClick={connect}>
              {pendingApproval
                ? "Check status"
                : data.installed
                  ? "Continue setup"
                  : "Get started"}{" "}
              <ArrowRight />
            </button>
          </div>
        )}
        {!work.enabled && !inbox.error && inbox.rows && empty && (
          <div className="dayState">
            {art("calendar")}
            <span>
              <b>Start with your next 1:1</b>
              <small>Slack and project checks need company approval.</small>
            </span>
            <button onClick={prep}>
              {people.length ? "Plan a 1:1" : "Add a person"}
            </button>
          </div>
        )}
        {risks.map((item) => (
          <ProjectCard
            key={item.id}
            item={item}
            project={data.project}
            show={show}
            technique={inbox.preferences?.technique}
          />
        ))}
        {past.map((m) => (
          <button className="agendaRow" key={m.id} onClick={() => prepare(m)}>
            <Clock3 />
            <span>
              <b>1:1 with {people[m.person].name}</b>
              <small>{label(m.date)} · Record what you agreed</small>
            </span>
            <ChevronRight />
          </button>
        ))}
        {!!localDue.length && (
          <div className="taskWrap nextUp">{taskList(localDue, true)}</div>
        )}
        {coachEntry}
        <QuietInbox plan={plan} show={show} />
        {!count &&
          !inbox.unread &&
          !inbox.preferences?.paused &&
          !loading &&
          !check &&
          !error &&
          !inbox.error &&
          !(needsSetup && (empty || data.installed)) &&
          (!empty || attached || (data?.paired && !externalProjects)) && (
            <div className="dayState">
              <CircleCheck />
              <span>
                <b>
                  {attached && !all.length
                    ? "No tasks in this project"
                    : "You’re up to date"}
                </b>
                <small>
                  {attached
                    ? !sample && !all.length
                      ? "Add a fictional task in Todoist, then " +
                        (data.automatic
                          ? "wait for the next check."
                          : "check again in Connections.")
                      : "No blockers or missed dates. Checked " +
                        when(data.checked) +
                        "."
                    : "No follow-ups need attention right now."}
                </small>
              </span>
              {attached && projectUrl && (
                <a href={projectUrl} target="_blank" rel="noreferrer">
                  View project <ArrowUpRight />
                </a>
              )}
            </div>
          )}
      </Section>
      <Section
        title="Upcoming"
        count={future.length + upcoming.length + later.length}
        action={
          people.length > 0 && (
            <button onClick={() => show("new", 0)}>
              <Plus />
              New 1:1
            </button>
          )
        }
      >
        {future.map((m) => (
          <button
            key={m.id}
            className="agendaRow focusCard"
            aria-label={
              m === next
                ? m.brief
                  ? "Edit draft"
                  : "Prepare brief"
                : undefined
            }
            onClick={() => prepare(m)}
          >
            <CalendarDays />
            <span>
              <b>1:1 with {people[m.person].name}</b>
              <small>
                {label(m.date)} · {time(m.start)} · {m.minutes} min
              </small>
              {people[m.person].update && (
                <small className="lastUpdate">{people[m.person].update}</small>
              )}
            </span>
            <strong>{m.brief ? "Edit draft" : "Prepare brief"}</strong>
          </button>
        ))}
        {upcoming.map((i) => (
          <div className="agendaRow" key={i.id}>
            <Clock3 />
            <span>
              <b>{i.facts.title}</b>
              <small>
                {i.facts.owner} ·{" "}
                {snoozed(i)
                  ? "Snoozed until " + when(i.snoozed)
                  : i.facts.due
                    ? "Due " + day(i.facts.due)
                    : "No deadline"}
              </small>
            </span>
            {snoozed(i) && selected ? (
              <button
                className="sourceLink"
                onClick={() => show("work", undefined, { item: i })}
              >
                Review <ChevronRight />
              </button>
            ) : (
              <Source facts={i.facts} show={show} />
            )}
          </div>
        ))}
        {!!later.length && (
          <div className="taskWrap nextUp">{taskList(later, true)}</div>
        )}
        {!future.length && !later.length && !upcoming.length && (
          <div className="dayState">
            <CalendarDays />
            <span>Nothing scheduled yet.</span>
            {!people.length && (
              <button onClick={prep}>Add direct report</button>
            )}
          </div>
        )}
      </Section>
      <Section title="Done" count={done.length + complete.length}>
        {done.map((i) => (
          <div className="agendaRow" key={i.id}>
            <CircleCheck />
            <span>
              <b>{i.facts.title}</b>
              <small>
                {i.resolved
                  ? "Resolved for you"
                  : sample
                    ? "Sample task completed"
                    : "Completed in Todoist"}{" "}
                · {i.facts.owner}
              </small>
            </span>
            <Source facts={i.facts} show={show} />
          </div>
        ))}
        {complete.map((t) => (
          <button
            key={t.id}
            className="agendaRow"
            onClick={() => show("task", t.person, { task: t.id })}
          >
            <CircleCheck />
            <span>
              <b>{t.text}</b>
              <small>{people[t.person].name} · Follow-up complete</small>
            </span>
            <ChevronRight />
          </button>
        ))}
        {!complete.length && !done.length && (
          <div className="dayState">
            <CircleCheck />
            <span>Completed tasks and resolved cards will appear here.</span>
          </div>
        )}
      </Section>
    </div>
  );
}
