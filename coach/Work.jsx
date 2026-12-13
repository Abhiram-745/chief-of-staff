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
import { PROJECT, uuid } from "../supabase/functions/_shared/pilot.js";
import { art } from "../Artwork.jsx";
import { QuietInbox } from "../Routines.jsx";
import { Composer } from "../Today.jsx";
import { browserZone } from "./Preferences.jsx";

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
  stale: [
    "Updates delayed",
    "The last check failed. We’ve hidden the old tasks and will retry automatically.",
  ],
  stopped: [
    "Project checks paused",
    "Several checks failed. Retry when Linear is available.",
  ],
  reconnect: [
    "Reconnect Linear",
    "The previous authorization is no longer valid. Connect again to resume.",
  ],
  permission: [
    "Project unavailable",
    "Check your access in Linear, then retry or disconnect and choose another project.",
  ],
  capacity: [
    "Project too large",
    "Choose a project with up to 100 issues. Partial results won’t trigger a card.",
  ],
  revoking: [
    "Disconnect pending",
    "Checks and alerts are off. Verify revocation in Linear if this persists.",
  ],
  checking: [
    "Checking the project",
    "Once Linear responds, your first update will appear on Today.",
  ],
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
    const result = await client.functions.invoke("slack/linear", {
      body: { target, action, ...params },
      timeout: 18000,
    });
    if (result.error || !result.data) throw Error();
    if (action === "start") {
      const url = new URL(result.data.url);
      if (
        url.origin !== "https://linear.app" ||
        url.pathname !== "/oauth/authorize" ||
        url.searchParams.get("scope") !== "read" ||
        url.searchParams.get("redirect_uri") !==
          PROJECT + "/functions/v1/slack/linear/callback" ||
        url.searchParams.get("code_challenge_method") !== "S256" ||
        !uuid.test(url.searchParams.get("state"))
      )
        throw Error();
      sessionStorage.setItem(
        "linearInstall",
        JSON.stringify({
          target,
          owner: space.manager_id,
          state: url.searchParams.get("state"),
          expires: Date.now() + 300000,
        }),
      );
      location.assign(url.href);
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
    data,
    error,
    enabled,
    refresh,
    connect,
    review,
    canStart: import.meta.env.VITE_SLACK_OAUTH_ENABLED === "true",
    loading: enabled && !error && !data,
  };
}

export function SetupSteps({ active, linked, source }) {
  const steps = [
    "Connect Slack",
    "Pair account",
    "Connect Linear",
    "Pick project",
  ];
  const current = !active
    ? 0
    : !linked
      ? 1
      : !source ||
          ["disconnected", "reconnect", "revoking"].includes(source.status)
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
    if (data?.status === "disconnected" || data?.status === "reconnect") {
      ready(null);
      work
        .connect("status")
        .then((r) => {
          if (live) ready(r.enabled === true);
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
    if (
      action === "disconnect" &&
      !confirm(
        "Stop project checks and revoke this Linear connection? Saved 1:1s stay private and unchanged.",
      )
    )
      return;
    setBusy(true);
    say("");
    try {
      if (action === "select" && zone !== inbox.preferences.zone)
        await inbox.preferencesSave({ ...inbox.preferences, zone });
      await work.connect(action, details);
    } catch {
      say(
        action === "retry"
          ? "Wait a minute between manual checks, then retry."
          : action === "select"
            ? "Check your Linear project link or project ID, then try again."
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
  const grant = status === "disconnected" || status === "reconnect";
  return (
    <div className="workTool">
      <h3>
        <span className="linearLogo" aria-hidden="true" />
        Linear <small>Read only</small>
      </h3>
      {messages[status] && (
        <p role="status">
          <b>{messages[status][0]}.</b> {messages[status][1]}
        </p>
      )}
      {grant ? (
        <>
          <p>
            Linear grants read access across your account. Chief of Staff checks
            one project you choose. It never edits issues.
          </p>
          {configured === "error" ? (
            <p role="alert">
              Can’t check authorization.{" "}
              <button onClick={() => again(attempt + 1)}>Try again</button>
            </p>
          ) : configured === true ? (
            <button
              className="blue"
              disabled={busy}
              onClick={() => run("start")}
            >
              {status === "reconnect" ? "Reconnect Linear" : "Connect Linear"}{" "}
              <ArrowUpRight />
            </button>
          ) : (
            <small role="status">
              {configured === null
                ? "Checking authorization…"
                : "Linear isn’t enabled for this workspace. Ask your workspace owner to finish setup."}
            </small>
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
            Linear project link or ID
            <input
              autoComplete="off"
              maxLength={500}
              required
              placeholder="https://linear.app/…/project/…"
              value={project}
              onChange={(e) => setProject(e.target.value)}
            />
          </label>
          <small>
            Paste the project URL from Linear. Choose a project with 100 issues
            or fewer.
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
            Send me private Slack cards for blockers and missed deadlines
          </label>
          <small>
            Off by default. Review quiet hours in Notifications. Project checks
            run every five minutes while active.
          </small>
          <button className="blue" disabled={!project.trim() || busy}>
            {busy ? "Checking…" : "Check this project"}
          </button>
        </form>
      ) : null}
      {data.project && (
        <p>
          <b>{data.project}</b>
          {data.checked && <small>Last checked {when(data.checked)}</small>}
        </p>
      )}
      {status === "live" && (
        <button className="blue" onClick={close}>
          View Today <ArrowRight />
        </button>
      )}
      {["stale", "stopped", "permission", "live"].includes(status) &&
        (data.retryAfter && new Date(data.retryAfter).getTime() > Date.now() ? (
          <small>Linear requested a pause until {when(data.retryAfter)}.</small>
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
          Disconnect Linear
        </button>
      )}
      {status === "revoking" && !data.next && (
        <button disabled={busy} onClick={() => run("disconnect")}>
          Retry disconnect
        </button>
      )}
      {message && <p role="alert">{message}</p>}
    </div>
  );
}

export function ProjectAlerts({ work }) {
  const [pending, setPending] = useState(null),
    [error, warn] = useState(false);
  const data = work?.data;
  if (
    !data?.paired ||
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
        pause apply. Resolving a card leaves Linear unchanged.
      </small>
      {pending !== null && <small role="status">Saving…</small>}
      {error && <p role="alert">Couldn’t save this change. Try again.</p>}
    </div>
  );
}

function Source({ facts }) {
  const url = sourceLink(facts.url);
  return url ? (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="sourceLink"
    >
      {facts.key} <ArrowUpRight />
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
        Owner · {item.facts.owner}　
        {item.facts.due ? "Due · " + day(item.facts.due) : "No deadline"}
      </small>
      <p>
        {item.change}. {advice.impact}
      </p>
      <div className="workAdvice">
        {art("spark")}
        <span>{advice.method}</span>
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
          Only you can see this draft. Saving won’t send a message or change
          Linear.
        </small>
      )}
      {itemStatus(item) && <p role="status">{itemStatus(item)}</p>}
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
        <button disabled={busy} onClick={() => run("snooze")}>
          Snooze 24h
        </button>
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
  const { impact, next } = attention(item, technique);
  const { facts: f } = item;
  return (
    <div className="attentionCard">
      <div className="riskLine">
        <span className={"flag " + item.kind}>
          {item.kind === "overdue" ? "Overdue" : "Blocked"}
        </span>
        <span>{project}</span>
        <Source facts={f} />
      </div>
      <h3>{f.title}</h3>
      <div className="workMeta">
        <span title="Owner">{f.owner}</span>
        <span>{f.due ? "Due " + day(f.due) : "No deadline"}</span>
      </div>
      <p>
        {item.change}. {impact}
      </p>
      <div className="actionLine">
        <div className="workAdvice">
          {art("spark")}
          <span>{next}</span>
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
  const all = data?.items || [];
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
      : messages[state];
  const pendingApproval = data && !data.installed && !work.canStart;
  const needsSetup = data && !data.project && !check;
  const connect = () => show("connect");
  const empty = !(
    count +
    upcoming.length +
    later.length +
    future.length +
    complete.length +
    done.length
  );
  const attached = state === "live";
  const projectUrl = /^https:\/\/linear\.app\/[a-zA-Z0-9_-]+\/project\//.test(
    data?.projectUrl,
  )
    ? data.projectUrl
    : null;
  return (
    <div className="managerDay">
      <div className="dayBar">
        <button
          className={"navTrigger" + (collapsed ? " expanded" : "")}
          aria-label="Toggle navigation"
          onClick={toggleNav}
        >
          <PanelLeft />
        </button>
        <h1>Today</h1>
        <span>
          {today.toLocaleDateString("en-GB", {
            weekday: "long",
            day: "numeric",
            month: "long",
          })}
        </span>
        <button
          className="daySearch"
          aria-label="Search or log an update"
          aria-expanded={search}
          onClick={() => setSearch(!search)}
        >
          {search ? <X /> : <Search />}
          <span>Search or log</span>
        </button>
      </div>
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
            Checking your project…
          </p>
        )}
        {(error || inbox.error) && (
          <div className="dayState" role="alert">
            <AlertCircle />
            Couldn’t check for updates.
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
            Notifications and project checks are paused.
            <button onClick={() => show("inbox")}>Review pause</button>
          </div>
        )}
        {needsSetup && (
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
                  ? "You can prepare a 1:1 while workspace access is being approved."
                  : "Get a private card when a commitment is blocked or overdue."}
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
          !needsSetup &&
          (!empty || attached) && (
            <div className="dayState">
              <CircleCheck />
              <span>
                <b>
                  {attached && !all.length
                    ? "No issues in this project"
                    : "You’re up to date"}
                </b>
                <small>
                  {attached
                    ? "No new issues need your attention. Checked " +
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
            <Source facts={i.facts} />
          </div>
        ))}
        {!!later.length && (
          <div className="taskWrap nextUp">{taskList(later, true)}</div>
        )}
        {!future.length && !later.length && !upcoming.length && (
          <div className="dayState">
            <CalendarDays />
            Nothing scheduled yet.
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
                  ? "Resolved for you · Linear unchanged"
                  : "Completed in Linear"}{" "}
                · {i.facts.owner}
              </small>
            </span>
            <Source facts={i.facts} />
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
            Completed tasks and resolved cards will appear here.
          </div>
        )}
      </Section>
    </div>
  );
}
