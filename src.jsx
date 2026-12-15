import {
  InboxNotice,
  PrivateInbox,
  canScheduleReminder,
  usePrivateInbox,
} from "./coach/Inbox.jsx";
import { CoachEntry, CoachPanel, useDemoCoach } from "./coach/Coach.jsx";
import { Assistant, CompareCoaching } from "./coach/Assistant.jsx";
import { Security } from "./Security.jsx";
import { Drafts, Digest, Routines, Playbook } from "./Routines.jsx";
import { nextOccurrence, reviewPlan } from "./routines.js";
import { recordOutcome, carryForward, shareText } from "./workflow.js";
import { Account, client, Invite, Slack, SlackInbox } from "./Account.jsx";
import { suggestOpening } from "./coach/opening.js";
import React, { useState, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import {
  PanelLeft,
  Plus,
  X,
  ChevronRight,
  ArrowRight,
  ChevronsUpDown,
  Check,
  Pencil,
  RotateCcw,
  Trash2,
  LogOut,
  Menu,
  Moon,
  Sun,
  Lock,
  RefreshCcw,
  Info,
} from "./icons/lucide";
// Geist and Geist Mono, self-hosted (SIL OFL 1.1, see fonts/OFL.txt).
import "./fonts/fonts.css";
import "./icons/icons.css";
import "./theme.css";
import { Today, Hero, Composer, greeting, SlippingCard, SlipList, TeamCard, Shortcuts, useTheme } from "./Home.jsx";
import { PageHead, PeoplePage, OneOnOnes, PrepBrief, NotesToFollowups, ConnectionsPage, SlackMark } from "./Pages.jsx";
import { Studio, ToneCheck } from "./Studio.jsx";
import { createAI } from "./ai.js";
import { slipping } from "./supabase/functions/_shared/assist.js";
import { Avatar, Mascot, Pixel } from "./Pixel.jsx";
import {
  ManagerToday,
  TaskEvidence,
  sampleRoute,
  WorkReview,
  ProjectAlerts,
  useWork,
} from "./coach/Work.jsx";
import "./coach/work.css";
import { Sample } from "./coach/Sample.jsx";
import { art } from "./Artwork.jsx";

// Apply a saved theme before the first paint.
try {
  const saved = localStorage.getItem("pos-theme");
  if (saved === "light" || saved === "dark") document.documentElement.dataset.theme = saved;
} catch {
  /* Follow the system theme. */
}

function day(offset = 0) {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}
function label(date) {
  if (date === day()) return "Today";
  if (date === day(1)) return "Tomorrow";
  return new Date(date + "T12:00").toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: date.slice(0, 4) === day().slice(0, 4) ? undefined : "numeric",
  });
}
function time(value) {
  return new Date(day() + "T" + value).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
  });
}
const team = [
  [
    "Maya Chen",
    "Product Designer",
    "I’ve finished the onboarding screens. Still waiting on copy for the final step.",
    "Hand off the onboarding flow by Thursday.",
    "09:12",
  ],
  [
    "Daniel Reed",
    "Engineering Lead",
    "The API migration is on track. I could use a second reviewer for the rollout plan.",
    "Complete the API migration this sprint.",
    "09:05",
  ],
  [
    "Sofia Park",
    "Product Manager",
    "Customer interviews are wrapped. I’ll share the top three themes this afternoon.",
    "Share research findings with the product team.",
    "08:54",
  ],
  [
    "James Wilson",
    "Growth Lead",
    "The first experiment is live. We need to settle on a success metric.",
    "Agree on a metric for the acquisition test.",
    "08:42",
  ],
  [
    "Amara Davis",
    "Customer Success",
    "The pilot team wants another training session before they expand.",
    "Prepare a rollout plan for the pilot team.",
    "08:20",
  ],
];
const initial = {
  people: team.map(([name, role, update, goal, posted], id) => ({
    name,
    role,
    update,
    goal,
    posted,
    id,
  })),
  meetings: [
    {
      id: "first",
      person: 0,
      date: day(new Date().getHours() >= 10 ? 1 : 0),
      start: "10:30",
      minutes: 30,
    },
    { id: "second", person: 1, date: day(1), start: "14:00", minutes: 30 },
  ],
  tasks: [
    ["Review the API rollout plan", 1, 0],
    ["Share feedback on the research brief", 2, 0],
    ["Confirm the pilot training date", 4, 1],
  ].map(([text, person, offset], id) => ({
    text,
    person,
    date: day(offset),
    id,
    owner: "Me",
  })),
};
const key = "chief-demo-v1";
const nav = [
  ["Manage", [["Home", "home"], ["People", "team"], ["1:1s", "calendar"], ["Follow-ups", "flag"]]],
  ["Coach", [["Feedback studio", "chat"], ["Playbook", "library"]]],
  ["Workspace", [["Routines", "routines"], ["Connections", "connections"]]],
];
const subtitles = {
  People: "Goals, updates and open commitments for everyone you manage.",
  "1:1s": "Prepare, hold and close the loop on every conversation.",
  "Follow-ups": "Every commitment from your 1:1s, with an owner and a date.",
  "Feedback studio": "Rehearse hard conversations with a realistic teammate, then get a debrief.",
  Playbook: "Short, proven techniques to practise before you need them.",
  Routines: "Choose what Performance OS prepares for you, and when.",
  Connections: "Connect Slack to get prep, follow-ups and your digest in a private DM.",
};
function demoAvatar(id, size = 32, name) {
  return <Avatar name={name || "Alex Morgan"} size={size} />;
}
function Modal({ title, close, children, saving }) {
  const ref = useRef();
  useEffect(() => {
    const el = ref.current;
    const trigger = document.activeElement;
    el.showModal();
    return () => {
      el.close();
      // Return keyboard users to the action that opened this dialog.
      if (trigger?.getClientRects().length && trigger !== document.body)
        trigger.focus({ preventScroll: true });
      else
        (
          document.querySelector("main h1[tabindex]") ||
          document.querySelector('main [aria-label="Toggle navigation"]')
        )?.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
      aria-label={title}
    >
      <section inert={saving ? "" : undefined}>
        <div className="line">
          <h2>{title}</h2>
          <button aria-label="Close" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </section>
    </dialog>
  );
}
function App({
  space,
  switchSpace,
  reload,
  exitDemo,
  slackOutcome,
  slackLanding,
  clearOutcome,
}) {
  const [today, setToday] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setToday(new Date()), 30000);
    return () => clearInterval(timer);
  }, []);
  const manager = space?.display_name || "Alex Morgan";
  const [sync, setSync] = useState("idle");
  const revision = useRef(space?.revision);
  function avatar(id, size = 32) {
    const name = id === null || id === 5 || !people[id] ? manager : people[id].name;
    return <Avatar name={name} size={size} />;
  }
  const [data, setData] = useState(() =>
    space ? space.dashboard : JSON.parse(localStorage.getItem(key)) || initial,
  );
  const [recent, setRecent] = useState(null);
  const inbox = usePrivateInbox(client, space?.company_id, data);
  const work = useWork(client, space, inbox);
  const coach = useDemoCoach(!space);
  const coachEntry = space ? (
    <InboxNotice inbox={inbox} open={() => show("inbox")} />
  ) : (
    coach && <CoachEntry coach={coach} open={() => show("coach")} />
  );
  const [page, setPage] = useState("Home");
  const [pageOpts, setPageOpts] = useState({});
  const [theme, cycleTheme] = useTheme();
  const [booting, setBooting] = useState(true);
  const [menu, setMenu] = useState(false);
  useEffect(() => {
    // A brief skeleton, then a staggered entry, like opening a workspace.
    const timer = setTimeout(() => setBooting(false), space ? 0 : 420);
    return () => clearTimeout(timer);
  }, []);
  const [panel, setPanel] = useState(
    slackOutcome
      ? { type: "connect", outcome: slackOutcome }
      : slackLanding
        ? { type: slackLanding }
        : null,
  );
  // Slack and the dashboard use the same optimistic revision. Never swap a
  // snapshot under an open editor or an in-flight save.
  useEffect(() => {
    if (!space || panel || sync !== "idle" || !inbox.pilot) return;
    let live = true,
      reading = false;
    async function refresh() {
      if (document.hidden || reading) return;
      reading = true;
      const before = revision.current;
      const { data: rows, error } = await client
        .from("manager_spaces")
        .select("dashboard,revision")
        .eq("manager_id", space.manager_id)
        .eq("company_id", space.company_id)
        .gt("revision", before);
      reading = false;
      if (
        !live ||
        error ||
        before !== revision.current ||
        !(rows?.[0]?.revision > before)
      )
        return;
      revision.current = rows[0].revision;
      setData(rows[0].dashboard);
      setRecent(null);
      inbox.refresh();
    }
    refresh();
    const timer = setInterval(refresh, 15000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      live = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [space, panel, sync, inbox.pilot, inbox.refresh]);
  const [hidden, toggle] = useState(false);
  const [narrow, setNarrow] = useState(
    () => matchMedia("(max-width: 920px)").matches,
  );
  const drawer = narrow && hidden;
  const rail = useRef(null);
  useEffect(() => {
    const viewport = matchMedia("(max-width: 920px)");
    const resize = () => {
      setNarrow(viewport.matches);
      toggle(false);
    };
    viewport.addEventListener("change", resize);
    return () => viewport.removeEventListener("change", resize);
  }, []);
  useEffect(() => {
    if (!drawer || panel) return;
    const nav = rail.current;
    const options = () =>
      [...nav.querySelectorAll("button:not([disabled])")].filter(
        (b) => b.getClientRects().length,
      );
    options()[0]?.focus();
    const keyboard = (e) => {
      if (e.key === "Escape") {
        toggle(false);
        return;
      }
      if (e.key !== "Tab") return;
      const buttons = options();
      const [from, to] = e.shiftKey
        ? [buttons[0], buttons.at(-1)]
        : [buttons.at(-1), buttons[0]];
      if (document.activeElement === from) {
        e.preventDefault();
        to?.focus();
      }
    };
    document.addEventListener("keydown", keyboard);
    return () => {
      document.removeEventListener("keydown", keyboard);
      if (!document.querySelector("dialog[open]"))
        document
          .querySelector('main [aria-label="Toggle navigation"]')
          ?.focus({ preventScroll: true });
    };
  }, [drawer, panel]);
  const [filter, setFilter] = useState("Open");
  const [search, setSearch] = useState("");
  const [warning, warn] = useState("");
  const { people, tasks, meetings } = data;
  const plan = reviewPlan(data, today, panel?.type);
  const ai = React.useMemo(
    () => createAI({ client, space, inbox, revision: () => revision.current }),
    [space, inbox.pilot, inbox.serverCoach],
  );
  const digest = React.useMemo(() => slipping(data, plan.today), [data, plan.today]);
  const openTasks = tasks
    .filter((t) => !t.done)
    .sort((a, b) => a.date.localeCompare(b.date));
  const due = openTasks.filter((t) => t.date <= day());
  const highlighted = openTasks.find(
    (t) => t.id === recent && !due.includes(t),
  );
  const visibleTasks = due.length
    ? [...due, ...(highlighted ? [highlighted] : [])]
    : [
        ...(highlighted ? [highlighted] : []),
        ...openTasks.filter((t) => t !== highlighted),
      ].slice(0, 3);
  const overdue = due.filter((t) => t.date < day()).length;
  const upcoming = meetings
    .filter((m) => !m.finished)
    .sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
  const future = upcoming.filter(
    (m) =>
      new Date(m.date + "T" + m.start).getTime() + m.minutes * 60000 >
      Date.now(),
  );
  const past = upcoming.slice(0, upcoming.length - future.length);
  const next = future[0];
  const person = people[panel?.person];
  const meeting = meetings.find((m) => m.id === panel?.meeting);
  const agenda = meeting
    ? openTasks.filter((t) => t.person === meeting.person)
    : [];
  const task = tasks.find((t) => t.id === panel?.task);
  const recap =
    task?.meetingId &&
    meetings.find((m) => m.id === task.meetingId && m.finished);
  const close = () => {
    clearOutcome?.();
    setPanel(null);
  };
  function go(where, opts = {}) {
    setPage(where === "Today" ? "Home" : where);
    setPageOpts(opts);
    setMenu(false);
    close();
    toggle(false);
    window.scrollTo(0, 0);
  }
  async function persist(state) {
    setSync("saving");
    try {
      const { data: version, error } = await client.rpc("save_dashboard", {
        target: space.company_id,
        expected: revision.current,
        payload: state,
      });
      if (error) throw error;
      revision.current = version;
      setSync("idle");
    } catch {
      setSync("failed");
    }
  }
  function save(change) {
    const state = { ...data, ...change };
    setData(state);
    if (space) return persist(state);
    try {
      localStorage.setItem(key, JSON.stringify(state));
      warn("");
    } catch {
      warn("Browser storage is full. Changes will only last for this session.");
    }
  }
  function show(type, id, extra = {}) {
    if (drawer) toggle(false);
    setPanel({ type, person: id, ...extra });
  }
  function prepare(m, slack = false, suggestion, technique) {
    show("brief", m.person, { meeting: m.id, slack, suggestion, technique });
  }
  function finish(e) {
    e.preventDefault();
    const form = Object.fromEntries(new FormData(e.target));
    if (inbox.pilot && !form.keepNotes) form.notes = "";
    const { recap: updated, task: follow } = recordOutcome(
      meeting,
      panel.brief,
      form,
      crypto.randomUUID(),
    );
    const repeat = nextOccurrence(meeting, meetings, new Date());
    const revised = meetings.map((m) => (m === meeting ? updated : m));
    if (repeat) revised.push({ ...repeat, id: crypto.randomUUID() });
    save({
      meetings: revised,
      tasks: [follow, ...tasks],
    });
    setFilter("Open");
    go("Today");
    setRecent(follow.id);
  }
  function taskList(items, showActions = false) {
    if (!items.length) return <p className="empty">No follow-ups here.</p>;
    return (
      <div className="list">
        {items.map((t) => (
          <div
            className={showActions ? "taskGroup dsh-row" : "taskGroup"}
            key={t.id}
          >
            <div className="task">
              <button
                role="checkbox"
                aria-checked={!!t.done}
                aria-label={"Complete " + t.text}
                className="box"
                onClick={() =>
                  save({
                    tasks: tasks.map((v) =>
                      v === t
                        ? {
                            ...t,
                            done: !t.done,
                            completed: t.done ? undefined : day(),
                          }
                        : v,
                    ),
                  })
                }
              >
                {t.done && <Check />}
              </button>
              <button
                className="taskBody"
                onClick={() => show("task", t.person, { task: t.id })}
              >
                {showActions ? (
                  <span className="taskSummary">
                    <span className="dsh-row-title">{t.text}</span>
                    <span className="dsh-row-meta">
                      <span>
                        {t.owner === "Report"
                          ? "Owner · " + people[t.person].name
                          : people[t.person].name + " · Owned by me"}
                      </span>
                      <span className={t.date <= day() ? "taskSoon" : ""}>
                        {t.date < day() ? "Overdue · " : ""}
                        {label(t.date)}
                      </span>
                    </span>
                  </span>
                ) : (
                  <>
                    <span className={t.done ? "strike" : ""}>
                      {t.text}
                      <small>
                        Owner ·{" "}
                        {t.owner === "Report" ? people[t.person].name : "Me"}
                      </small>
                    </span>
                    <span className="who">
                      {avatar(t.person, 23)}
                      {people[t.person].name.split(" ")[0]}
                    </span>
                    <span
                      className={
                        "due " + (t.date <= day() && !t.done ? "soon" : "")
                      }
                    >
                      {!t.done && t.date < day() && <strong>Overdue · </strong>}
                      {label(t.date)}
                    </span>
                  </>
                )}
                <ChevronRight />
              </button>
            </div>
            {showActions && (
              <div className="taskTools">
                {recent === t.id && (
                  <small role="status">
                    {sync === "saving" ? "Saving…" : "Follow-up saved"}
                  </small>
                )}
                {space &&
                  canScheduleReminder(
                    t,
                    meetings,
                    inbox.rows,
                    inbox.preferences?.zone || undefined,
                  ) && (
                    <button
                      aria-label={"Set reminder for " + t.text}
                      onClick={() =>
                        show("inbox", undefined, { reminderId: t.id })
                      }
                    >
                      Set reminder
                    </button>
                  )}
                <button onClick={() => show("carry", t.person, { task: t.id })}>
                  Carry forward
                </button>
                <button onClick={() => show("share", t.person, { task: t.id })}>
                  Share…
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    );
  }
  function meetingRow(m) {
    return (
      <button key={m.id} className="row" onClick={() => prepare(m)}>
        {avatar(m.person, 38)}
        <span>
          <b>{people[m.person].name}</b>
          <small>
            {label(m.date)} · {time(m.start)} · {m.minutes} min
          </small>
        </span>
        {m.finished ? "Recap" : m.brief ? "Open brief" : "Prepare"}
        <ChevronRight />
      </button>
    );
  }
  function updates(slack = false) {
    return (
      <div className="list">
        {people.map((p) => (
          <button
            className="row update"
            onClick={() => show("excerpt", p.id)}
            key={p.id}
          >
            {avatar(p.id, 38)}
            <span>
              <b>{p.name}</b>
              {p.posted && <em>{time(p.posted)}</em>}
              <small>{p.update || "Add an update"}</small>
            </span>
            {slack ? "Prepare a conversation" : null}
            <ChevronRight />
          </button>
        ))}
      </div>
    );
  }
  function newMeeting(id = 0) {
    show("new", id);
  }
  const addPerson = (
    <button className="outline" onClick={() => show("add")}>
      <Plus />
      Add person
    </button>
  );
  const pageButton = !people.length ? (
    addPerson
  ) : (
    <button className="outline" onClick={() => newMeeting()}>
      <Plus />
      New 1:1
    </button>
  );
  const profile = person && (
    <div className="identity">
      {avatar(person.id, 42)}
      <div>
        <b>{person.name}</b>
        <small>{person.role}</small>
      </div>
    </div>
  );
  const practice = (
    <>
      <h3>Start with the facts</h3>
      <p>
        Describe the specific update or commitment. Check what you might be
        missing before drawing a conclusion.
      </p>
      <h3>Ask about support</h3>
      <p>
        “What’s getting in the way? What could I take off your plate?” Give them
        room to answer.
      </p>
      <h3>Agree on one action</h3>
      <p>Choose an owner and a date together. Check back at the next 1:1.</p>
    </>
  );
  if (sync === "failed")
    return (
      <article>
        <h2>Changes couldn’t be saved</h2>
        <p>
          Check your connection and retry. If another tab changed this
          workspace, reload to discard the unsaved changes.
        </p>
        <button className="blue" onClick={() => persist(data)}>
          Retry
        </button>
        <button onClick={reload}>Discard and reload</button>
      </article>
    );
  const owner = space && space.companies.owner_id === space.manager_id;
  const company = space?.companies.name || "Demo workspace";
  const slackTitle = space ? "Slack inbox" : "Slack sandbox";
  const dueNow = openTasks.filter((t) => t.date <= day());
  const headline = dueNow.length
    ? dueNow.length +
      " follow-up" +
      (dueNow.length === 1 ? "" : "s") +
      (overdue ? (dueNow.length === 1 ? " needs" : " need") + " you today." : " due today.")
    : next
      ? "Your next 1:1 is with " + people[next.person].name.split(" ")[0] + "."
      : people.length
        ? "Your follow-ups are up to date."
        : "Let’s set up your team.";
  const dateLine = today.toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
  const row = (name, icon, onClick, extra = {}) => (
    <button
      key={name}
      className="shell-row"
      data-active={page === name && !extra.modal}
      aria-current={page === name && !extra.modal ? "page" : undefined}
      aria-label={extra.label}
      onClick={() => {
        toggle(false);
        onClick ? onClick() : go(name);
      }}
    >
      <span className="shell-row-icon">
        <Pixel name={icon} />
      </span>
      <span className="rowText">{extra.text || name}</span>
      {extra.count > 0 && (
        <span className="count" aria-label={extra.count + " unread"}>
          {extra.count}
        </span>
      )}
    </button>
  );
  const prep = () =>
    next ? prepare(next) : people.length ? show("new", 0) : show("add");
  const homeShortcuts = [
    ["P", "calendar", "Prep a 1:1", "A brief from your past notes and open commitments", future.length ? future.length + " upcoming" : null, () => (next ? show("prepbrief", next.person) : prep()), "blue"],
    ["F", "chat", "Feedback studio", "Rehearse a hard conversation, then get a debrief", "4 scenarios", () => go("Feedback studio"), "amber"],
    ["N", "notes", "Notes to follow-ups", "Paste 1:1 notes, get owners and dates", openTasks.length + " open", () => go("Follow-ups", { notes: true }), "green"],
    ["W", "layers", "Weekly digest", "What’s slipping and what got done", digest.items.length ? digest.items.length + " to review" : null, () => show("digest"), "amber"],
  ];
  return (
    <div
      inert={sync === "saving" ? "" : undefined}
      aria-busy={sync === "saving"}
      className={"app " + (hidden ? "toggle" : "")}
    >
      <aside
        ref={rail}
        className="shell-rail"
        aria-label="Workspace navigation"
      >
        <div className="brand">
          <Mascot size={28} />
          <span>Performance OS</span>
          <button
            className="shell-icon-btn collapseRail"
            aria-label="Collapse sidebar"
            title="Collapse sidebar"
            onClick={() => toggle(!hidden)}
          >
            <PanelLeft />
          </button>
        </div>
        <div className="workspaceWrap">
          {space ? (
            <button
              className="workspace"
              aria-label="Switch workspace"
              onClick={switchSpace}
            >
              <span className="wsMark">{space.companies.name[0]}</span>
              <div>
                <b>{space.companies.name}</b>
                <small>{owner ? "Company owner" : "Manager"}</small>
              </div>
              <ChevronsUpDown />
            </button>
          ) : (
            <button
              className="workspace"
              aria-label="Demo workspace options"
              aria-expanded={menu}
              onClick={() => setMenu(!menu)}
            >
              <span className="wsMark">D</span>
              <div>
                <b>Demo workspace</b>
                <small>Fictional team</small>
              </div>
              <ChevronsUpDown />
            </button>
          )}
          {menu && !space && (
            <WorkspaceMenu
              close={() => setMenu(false)}
              about={() => show("help")}
              reset={() => show("reset")}
              exitDemo={exitDemo}
              people={people.length}
            />
          )}
        </div>
        <nav>
          {nav.map(([group, items]) => (
            <React.Fragment key={group}>
              <h4 className="shell-label">{group}</h4>
              {items.map(([name, icon]) =>
                name === "Connections" && space
                  ? row(name, icon, () => show("connect"), { modal: true })
                  : row(name, icon),
              )}
              {group === "Workspace" &&
                space &&
                row("Notifications", "bell", () => show("inbox"), {
                  modal: true,
                  label: "Notifications",
                  count: inbox.unread,
                })}
            </React.Fragment>
          ))}
          {space && (
            <>
              <h4 className="shell-label">Access</h4>
              {row("Security", "approval", () => show("security"), { modal: true })}
              {owner && row("Invite manager", "invite", () => show("invite"), { modal: true })}
            </>
          )}
        </nav>
        <div className="bottom">
          <div className="railTools">
            <button
              className="shell-icon-btn"
              title="Add person"
              aria-label="Add direct report"
              onClick={() => show("add")}
            >
              <Plus />
            </button>
            <button
              className="shell-icon-btn"
              title="Weekly digest"
              aria-label="Review this week"
              onClick={() => show("digest")}
            >
              <Pixel name="layers" />
            </button>
            <button
              className="shell-icon-btn themeToggle"
              title="Switch theme"
              aria-label="Switch theme"
              data-theme-mode={theme}
              onClick={cycleTheme}
            >
              <Moon className="moon" />
              <Sun className="sun" />
            </button>
            <button
              className="shell-icon-btn"
              title="Routine settings"
              aria-label="Routine settings"
              onClick={() => go("Routines")}
            >
              <Pixel name="settings" />
            </button>
          </div>
          <div className="identity">
            {avatar(space ? null : 5, 32)}
            <div>
              <b>{manager}</b>
              <small>{space?.companies.name || "Product Lead · Demo"}</small>
            </div>
            {(space || exitDemo) && (
              <button
                className="shell-icon-btn"
                aria-label={space ? "Sign out" : "Back to sign in"}
                title={space ? "Sign out" : "Back to sign in"}
                onClick={
                  space
                    ? () => client.auth.signOut({ scope: "local" })
                    : exitDemo
                }
              >
                <LogOut />
              </button>
            )}
          </div>
        </div>
      </aside>
      {hidden && (
        <button
          className="shade"
          tabIndex={-1}
          aria-label="Close navigation"
          onClick={() => toggle(false)}
        />
      )}
      <main
        className="shell-canvas"
        data-inset="true"
        inert={drawer ? "" : undefined}
      >
        <div className="topbar">
          <button
            className="shell-icon-btn"
            aria-label="Toggle navigation"
            onClick={() => toggle(!hidden)}
          >
            {narrow ? <Menu /> : <PanelLeft />}
          </button>
          <span className="topBrand">
            <Mascot size={22} />
            Performance OS
          </span>
          {sync === "saving" && page !== "Home" && (
            <small role="status">Saving…</small>
          )}
        </div>
        {booting ? (
          <Skeleton />
        ) : (
          <article className={"page" + (page === "Home" ? " home" : "")} data-page={page}>
            {warning && <p role="alert">{warning}</p>}
            {page !== "Home" &&
              coach?.state?.reminder &&
              !coach.state.completedAt &&
              coachEntry}
            {page === "Home" ? (
              <>
                <Hero
                  label="Home"
                  eyebrow={
                    <>
                      <b>{space ? company : "Demo"}</b>
                      <span aria-hidden>/</span>Home
                      <em>
                        <span aria-hidden>·</span> {dateLine}
                      </em>
                    </>
                  }
                  actions={
                    <span className="heroActions">
                      {sync === "saving" && (
                        <span role="status" className="heroStatus">
                          Saving…
                        </span>
                      )}
                      <button
                        type="button"
                        className="heroIcon"
                        aria-label={slackTitle}
                        title={slackTitle}
                        onClick={() => show(space ? "connect" : "slack")}
                      >
                        <SlackMark />
                      </button>
                    </span>
                  }
                >
                  <h1 className="heroTitle" tabIndex={-1}>
                    {greeting(today, manager)}
                    <span>{headline}</span>
                  </h1>
                  <Composer
                    {...{ people, show, go, prepare, ai, next }}
                    snapshot={data}
                    today={plan.today}
                  />
                </Hero>
                {space ? (
                  <>
                    <Shortcuts items={homeShortcuts} />
                    <ManagerToday
                      embedded
                      {...{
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
                        sync,
                      }}
                      toggleNav={() => toggle(!hidden)}
                      collapsed={hidden}
                    />
                    <div className="grid even">
                      <SlippingCard digest={digest} show={show} go={go} i={4} />
                      <TeamCard people={people} openTasks={openTasks} show={show} label={label} i={5} />
                    </div>
                  </>
                ) : (
                  <Today
                    coachEntry={coachEntry}
                    {...{
                      people,
                      tasks,
                      meetings,
                      plan,
                      openTasks,
                      visibleTasks,
                      due,
                      overdue,
                      next,
                      past,
                      future,
                      go,
                      show,
                      prepare,
                      label,
                      time,
                      taskList,
                      digest,
                    }}
                    follow={() => {
                      setFilter("Open");
                      go("Follow-ups");
                    }}
                  />
                )}
              </>
            ) : (
              <>
                <PageHead
                  title={page}
                  sub={subtitles[page]}
                  eyebrow={
                    ["Routines", "Playbook", "Feedback studio"].includes(page)
                      ? space
                        ? "Private workspace"
                        : "Demo · This browser"
                      : undefined
                  }
                >
                  {page === "Follow-ups" && people.length ? (
                    <button className="outline" onClick={() => show("task", 0)}>
                      <Plus />
                      Add follow-up
                    </button>
                  ) : page === "People" ? (
                    addPerson
                  ) : page === "1:1s" ? (
                    pageButton
                  ) : null}
                </PageHead>
                {page === "People" && (
                  <PeoplePage
                    {...{ people, meetings, openTasks, show, label, time, search, setSearch }}
                    today={plan.today}
                  />
                )}
                {page === "1:1s" && (
                  <OneOnOnes {...{ future, past, meetings, people, prepare, show, label, time }} />
                )}
                {page === "Follow-ups" && (
                  <>
                    {people.length > 0 && (
                      <NotesToFollowups
                        key={pageOpts.notes ? "open" : "closed"}
                        open={pageOpts.notes}
                        {...{ ai, people, tasks, save }}
                        snapshot={data}
                        today={plan.today}
                        onDone={() => setFilter("Open")}
                      />
                    )}
                    <section className="card listCard rise" style={{ "--i": 2 }}>
                      <div className="cardHead">
                        <div className="tabs" role="tablist">
                          {["Open", "Completed"].map((f) => (
                            <button
                              key={f}
                              className={filter === f ? "selected" : ""}
                              onClick={() => setFilter(f)}
                            >
                              {f}
                              <span className="count">
                                {f === "Open" ? openTasks.length : tasks.length - openTasks.length}
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                      {taskList(
                        filter === "Open" ? openTasks : tasks.filter((t) => t.done),
                        filter === "Open",
                      )}
                    </section>
                  </>
                )}
                {page === "Feedback studio" && (
                  <Studio ai={ai} initial={pageOpts.scenario} />
                )}
                {page === "Routines" && (
                  <Routines plan={plan} data={data} save={save} show={show} />
                )}
                {page === "Playbook" && (
                  <Playbook
                    data={data}
                    save={save}
                    future={future}
                    prepare={prepare}
                    go={go}
                  />
                )}
                {page === "Playbook" &&
                  location.pathname === "/tools/coaching" &&
                  inbox.serverCoach &&
                  inbox.pilot &&
                  owner && <CompareCoaching coach={inbox.coach} />}
                {page === "Connections" && !space && (
                  <ConnectionsPage openSandbox={() => show("slack")} />
                )}
              </>
            )}
          </article>
        )}
      </main>
      {panel && (
        <Modal
          key={panel.type}
          saving={sync === "saving"}
          title={
            {
              security: "Security & access",
              drafts: "Private 1:1 prep",
              digest: "Weekly digest",
              add: "Add a direct report",
              invite: "Invite a manager",
              connect: "Connections",
              work: "Review task",
              evidence: "Sample evidence",
              profile: "Team member",
              brief: meeting?.finished ? "Conversation recap" : "1:1 brief",
              prepbrief: "Prep brief",
              task: task ? "Edit follow-up" : "New follow-up",
              new: "New 1:1",
              slack: "Slack sandbox",
              excerpt: "Prepare a conversation",
              edit: "Correct context",
              finish: "Agree a follow-up",
              share: "Share a follow-up",
              carry: "Carry forward",
              help: "About this demo",
              reset: "Reset demo?",
              coach: "Private 1:1 coach",
              inbox: "Notifications",
            }[panel.type]
          }
          close={close}
        >
          {panel.type === "evidence" && panel.facts?.fictional && (
            <TaskEvidence facts={panel.facts} />
          )}
          {panel.type === "work" && space && (
            <WorkReview
              work={work}
              item={panel.item}
              technique={inbox.preferences?.technique}
              close={close}
            />
          )}
          {panel.type === "inbox" && space && <ProjectAlerts work={work} />}
          {panel.type === "inbox" && space && (
            <PrivateInbox
              reminderId={panel.reminderId}
              {...{ inbox, people, meetings, tasks, prepare, show }}
              revision={revision.current}
            />
          )}
          {panel.type === "coach" && coach && <CoachPanel coach={coach} />}
          {panel.type === "prepbrief" && person && (
            <PrepBrief
              {...{ ai, meetings, prepare, show, inbox }}
              snapshot={data}
              person={person.id}
              today={plan.today}
              revision={revision.current}
            />
          )}
          {panel.type === "security" && space && (
            <Security
              client={client}
              company={space.company_id}
              owner={space.companies.owner_id === space.manager_id}
              invite={() => show("invite")}
            />
          )}
          {panel.type === "drafts" && (
            <Drafts plan={plan} people={people} prepare={prepare} go={go} />
          )}
          {panel.type === "digest" && (
            <>
              <div className="digestLead">
                <span className="eyebrow">
                  <Pixel name="chart" /> What’s slipping
                </span>
                <p className="slipHead">{digest.headline}</p>
                <p className="sub">{digest.summary}</p>
                <SlipList
                  digest={{ ...digest, items: digest.items.filter((item) => item.task === undefined) }}
                  show={show}
                  limit={6}
                  quiet="No blockers, missed check-ins or stale goals."
                />
              </div>
              <Digest plan={plan} people={people} show={show} go={go} />
            </>
          )}
          {panel.type === "add" && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const fields = Object.fromEntries(new FormData(e.target));
                const person = {
                  id: people.length,
                  name: fields.name.trim(),
                  role: fields.role.trim(),
                  goal: fields.goal.trim(),
                  update: "",
                };
                save({ people: [...people, person] });
                setSearch("");
                show("profile", person.id);
              }}
            >
              <label>
                Name
                <input name="name" maxLength={100} required pattern=".*\S.*" />
              </label>
              <label>
                Role
                <input name="role" maxLength={100} required pattern=".*\S.*" />
              </label>
              <label>
                Agreed goal
                <textarea maxLength={1200} name="goal" />
              </label>
              <button className="blue">Add person</button>
            </form>
          )}
          {panel.type === "invite" && <Invite company={space.company_id} />}
          {panel.type === "connect" && (
            <SlackInbox
              manager={space.manager_id}
              coaching={inbox}
              work={work}
              close={() => go("Today")}
              company={space.company_id}
              companyName={space.companies.name}
              people={people}
              owner={space.companies.owner_id === space.manager_id}
              outcome={panel.outcome}
              open={(person, excerpt, source) =>
                show("excerpt", person, { excerpt, source })
              }
            />
          )}
          {panel.type === "help" && (
            <>
              <p>
                This phase-one demo uses fictional updates and a sample coaching
                playbook. Briefs are generated from templates. Try a Slack
                update, correct the context, then record an agreed action.
              </p>
              <p>
                Changes stay in this browser. Use fictional information only. No
                messages are sent.
              </p>
              <button className="outline" onClick={() => show("reset")}>
                <RotateCcw />
                Reset demo
              </button>
            </>
          )}
          {panel.type === "reset" && (
            <>
              <p>
                Replace all demo changes in this browser with the original
                examples?
              </p>
              <button
                className="blue"
                onClick={() => {
                  coach?.send({ type: "reset" });
                  save(initial);
                  setFilter("Open");
                  setSearch("");
                  go("Today");
                }}
              >
                Reset demo
              </button>
            </>
          )}
          {panel.type === "slack" && (
            <>
              <p>
                Fictional Slack updates. Choose one to prepare a private
                conversation. Nothing is sent.
              </p>
              {updates(true)}
            </>
          )}
          {panel.type === "profile" && (
            <>
              {profile}
              <h3>Agreed goal</h3>
              <p>{person.goal || "No goal saved."}</p>
              <h3>Latest update</h3>
              <p>{person.update || "No update saved."}</p>
              {person.update && (
                <>
                  <small>
                    {{
                      slack: "Reviewed Slack save",
                      preview: "Manual preview",
                      manual: "Manager entry",
                    }[person.source] || "Saved context"}
                    {person.updated && " · " + label(person.updated)}
                  </small>
                  <button
                    onClick={() => {
                      if (
                        !confirm(
                          "Clear this profile update? Saved drafts, recaps and inbox items stay unchanged.",
                        )
                      )
                        return;
                      save({
                        people: people.map((p) =>
                          p === person
                            ? {
                                ...p,
                                update: "",
                                source: undefined,
                                updated: undefined,
                              }
                            : p,
                        ),
                      });
                    }}
                  >
                    Clear update
                  </button>
                </>
              )}
              <button
                className="outline"
                onClick={() => show("edit", person.id)}
              >
                <Pencil />
                Correct context
              </button>
              <h3>Open follow-ups</h3>
              {taskList(openTasks.filter((t) => t.person === person.id))}
              <h3>1:1s</h3>
              {meetings.filter((m) => m.person === person.id).map(meetingRow)}
              <button className="blue" onClick={() => newMeeting(person.id)}>
                Schedule 1:1
              </button>
            </>
          )}
          {["edit", "excerpt"].includes(panel.type) && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const form = Object.fromEntries(new FormData(e.target));
                const changed = {
                  ...person,
                  goal: form.goal.trim(),
                  update: form.update.trim(),
                  ...(form.update.trim() !== person.update || panel.source
                    ? { source: panel.source || "manual", updated: day() }
                    : {}),
                };
                const target =
                  meeting || future.find((m) => m.person === person.id);
                const create = !target && panel.type === "excerpt";
                const draft = {
                  person: person.id,
                  id: crypto.randomUUID(),
                  date: day(),
                  start: today.toTimeString().slice(0, 5),
                  minutes: 30,
                };
                // A context correction may regenerate suggestions, never a manager's saved draft.
                save({
                  people: people.map((p) => (p === person ? changed : p)),
                  meetings: create ? [...meetings, draft] : meetings,
                });
                if (panel.type === "excerpt" || meeting)
                  prepare(
                    target || draft,
                    (panel.type === "excerpt" && panel.source !== "manual") ||
                      panel.slack,
                  );
                else show("profile", person.id);
              }}
            >
              {profile}
              <label>
                {space || panel.source === "manual"
                  ? "Manager update"
                  : "Slack sandbox excerpt"}
                <textarea
                  name="update"
                  maxLength={4000}
                  defaultValue={panel.excerpt ?? person.update}
                />
              </label>
              <label>
                Agreed goal
                <textarea
                  maxLength={1200}
                  name="goal"
                  defaultValue={person.goal}
                />
              </label>
              <p>
                Changes update this person’s context. Saved drafts stay as
                written.
                {panel.type === "excerpt" &&
                  !future.some((m) => m.person === person.id) &&
                  " This starts a new 30-minute 1:1 now."}
              </p>
              <button className="blue">
                {panel.type === "edit"
                  ? "Save corrections"
                  : "Save & prepare brief"}
              </button>
            </form>
          )}
          {panel.type === "brief" && meeting && (
            <>
              {profile}
              <p>
                {label(meeting.date)}, {time(meeting.start)} · {meeting.minutes}{" "}
                min
              </p>
              {!meeting.finished && Number(meeting.repeat) > 0 && (
                <div className="line">
                  <small>
                    {meeting.repeat === "7" ? "Weekly" : "Every two weeks"} ·
                    local time
                  </small>
                  <button
                    onClick={() =>
                      save({
                        meetings: meetings.map((m) =>
                          m === meeting ? { ...m, repeat: "0" } : m,
                        ),
                      })
                    }
                  >
                    Stop repeating
                  </button>
                </div>
              )}
              {meeting.finished ? (
                <>
                  <h3>Agreed action</h3>
                  <p>{meeting.agreement}</p>
                  <small>
                    {meeting.owner === "Me" ? manager : person.name} ·{" "}
                    {label(meeting.dateAgreed)}
                  </small>
                  <h3>Conversation opening</h3>
                  <p>{meeting.brief}</p>
                  <h3>Private notes</h3>
                  <p>{meeting.notes || "No notes recorded."}</p>
                </>
              ) : (
                <>
                  {!space && panel.slack && (
                    <div className="bot">
                      <Slack />
                      <span>
                        <b>Chief of Staff · Private reply</b>
                        <small>Slack sandbox</small>
                      </span>
                    </div>
                  )}
                  <div className="source">
                    <b>
                      {space || person.source === "manual"
                        ? "Team update"
                        : "Slack sandbox · Team update"}
                    </b>
                    <p>{person.update || "No update saved."}</p>
                    <b>Agreed goal</b>
                    <p>{person.goal || "No agreed goal yet."}</p>
                    <button
                      onClick={() =>
                        show("edit", person.id, {
                          meeting: meeting.id,
                          slack: panel.slack,
                        })
                      }
                    >
                      <Pencil />
                      Correct context
                    </button>
                  </div>
                  {agenda.length > 0 && (
                    <details className="agenda">
                      <summary>
                        Check in on open commitments · {agenda.length}
                      </summary>
                      {agenda.map((t) => (
                        <div key={t.id}>
                          <p>{t.text}</p>
                          <small>
                            {t.owner === "Report" ? person.name : manager} · Due{" "}
                            {label(t.date)}
                          </small>
                        </div>
                      ))}
                    </details>
                  )}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const brief = e.target.elements.brief.value;
                      if (e.nativeEvent.submitter?.value === "finish") {
                        show("finish", person.id, {
                          meeting: meeting.id,
                          brief,
                          technique: panel.technique,
                        });
                        return;
                      }
                      save({
                        meetings: meetings.map((m) =>
                          m === meeting ? { ...m, brief } : m,
                        ),
                      });
                      close();
                    }}
                  >
                    <label>
                      Suggested opening
                      <textarea
                        name="brief"
                        maxLength={4000}
                        required
                        defaultValue={
                          meeting.brief || panel.suggestion || opening(person)
                        }
                      />
                    </label>
                    {meeting.brief && (
                      <button
                        type="button"
                        onClick={(e) => {
                          const field = e.currentTarget.form.elements.brief;
                          if (
                            confirm(
                              "Replace the text in this editor with a new suggestion? Your saved draft stays unchanged until you save.",
                            )
                          ) {
                            field.value = opening(person);
                            field.focus();
                          }
                        }}
                      >
                        Suggest a new opening
                      </button>
                    )}
                    <ToneCheck
                      compact
                      ai={ai}
                      read={() => document.querySelector("dialog textarea[name=brief]")?.value || ""}
                      onUse={(text) => {
                        const field = document.querySelector("dialog textarea[name=brief]");
                        if (field) {
                          field.value = text;
                          field.focus();
                        }
                      }}
                    />
                    {inbox.pilot ? (
                      <Assistant
                        {...{ inbox, meeting }}
                        initial={panel.technique}
                        revision={revision.current}
                      />
                    ) : (
                      <details>
                        <summary>
                          Coaching guide · Talking through a blocker
                        </summary>
                        {practice}
                      </details>
                    )}
                    <div className="actions">
                      <button className="outline">Save draft</button>
                      <button className="blue" value="finish">
                        Record outcome <ArrowRight />
                      </button>
                    </div>
                  </form>
                </>
              )}
            </>
          )}
          {panel.type === "finish" && (
            <form onSubmit={finish}>
              {profile}
              <label>
                Private notes
                <textarea
                  name="notes"
                  maxLength={8000}
                  placeholder="What did you learn?"
                />
              </label>
              {inbox.pilot && (
                <>
                  <label className="shareField">
                    <input name="keepNotes" type="checkbox" />
                    Save these notes in my private recap
                  </label>
                  <Assistant
                    {...{ inbox, meeting }}
                    mode="draft"
                    initial={panel.technique}
                    revision={revision.current}
                  />
                </>
              )}
              <TaskFields person={person} review={inbox.pilot} />
              <p>
                Confirm to complete the 1:1 and save the opening and private
                follow-up. No reminder or message will be sent.
              </p>
              <button className="blue">Complete 1:1</button>
            </form>
          )}
          {panel.type === "share" && task && (
            <ShareTask
              task={task}
              owner={task.owner === "Report" ? person.name : manager}
            />
          )}
          {panel.type === "carry" && task && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const date = e.currentTarget.elements.date.value;
                const updated = carryForward(task, date);
                save({ tasks: tasks.map((t) => (t === task ? updated : t)) });
                setRecent(task.id);
                close();
              }}
            >
              <p>{task.text}</p>
              <small>
                Currently due {label(task.date)} ·{" "}
                {task.owner === "Report" ? person.name : manager}
              </small>
              <label>
                New due date
                <input
                  type="date"
                  name="date"
                  required
                  min={laterDay(task.date)}
                  defaultValue={laterDay(task.date)}
                />
              </label>
              <p>
                Only the due date changes.
                {task.meetingId &&
                  " The original agreement stays in your 1:1 recap."}
              </p>
              <button className="blue">Move follow-up</button>
            </form>
          )}
          {["task", "new"].includes(panel.type) && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const values = Object.fromEntries(new FormData(e.target));
                const item = {
                  id: crypto.randomUUID(),
                  ...values,
                  person: Number(values.person),
                };
                if (panel.type === "new") {
                  save({
                    meetings: [
                      ...meetings,
                      { ...item, minutes: Number(item.minutes) },
                    ],
                  });
                  prepare(item);
                } else {
                  save({
                    tasks: task
                      ? tasks.map((t) =>
                          t === task ? { ...t, ...item, id: t.id } : t,
                        )
                      : [item, ...tasks],
                  });
                  if (!task) setFilter("Open");
                  close();
                }
              }}
            >
              <label>
                Team member
                <select
                  name="person"
                  value={person.id}
                  onChange={(e) =>
                    setPanel({ ...panel, person: Number(e.target.value) })
                  }
                >
                  {people.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              {panel.type === "new" ? (
                <>
                  <label>
                    Date
                    <input
                      type="date"
                      name="date"
                      required
                      min={day()}
                      defaultValue={day(today.getHours() >= 14 ? 1 : 0)}
                    />
                  </label>
                  <label>
                    Start time
                    <input
                      type="time"
                      name="start"
                      required
                      defaultValue="14:00"
                    />
                  </label>
                  <label>
                    Duration
                    <select name="minutes" defaultValue="30">
                      {[15, 30, 45, 60].map((n) => (
                        <option key={n} value={n}>
                          {n} min
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Repeat
                    <select name="repeat" defaultValue="0">
                      <option value="0">Once</option>
                      <option value="7">Weekly</option>
                      <option value="14">Every two weeks</option>
                    </select>
                  </label>
                  <p>
                    Repeating meetings add the next occurrence when you record
                    an outcome.
                  </p>
                  <p>
                    {space
                      ? "Private to your dashboard."
                      : "Saved to this demo only."}{" "}
                    No calendar invite is sent.
                  </p>
                </>
              ) : (
                <>
                  {recap && (
                    <details>
                      <summary>
                        Original agreement · {label(recap.date)}
                      </summary>
                      <p>{recap.agreement}</p>
                      <small>
                        {recap.owner === "Report"
                          ? people[recap.person].name
                          : manager}{" "}
                        · Due {label(recap.dateAgreed)}
                      </small>
                    </details>
                  )}
                  <TaskFields task={task} person={person} />
                </>
              )}
              <div className="actions">
                {task && (
                  <button
                    type="button"
                    onClick={() => {
                      save({ tasks: tasks.filter((t) => t !== task) });
                      close();
                    }}
                  >
                    <Trash2 />
                    Delete
                  </button>
                )}
                <button className="blue">
                  {panel.type === "new" ? "Create & prepare" : "Save follow-up"}
                </button>
              </div>
            </form>
          )}
        </Modal>
      )}
    </div>
  );
}
function Skeleton() {
  return (
    <div className="skeleton" aria-busy="true">
      <span className="sk skHero" />
      <div className="skRow">
        <span className="sk" />
        <span className="sk" />
      </div>
      <p className="skLabel" role="status">
        Loading your workspace…
      </p>
    </div>
  );
}
function WorkspaceMenu({ close, about, reset, exitDemo, people }) {
  const ref = useRef(null);
  useEffect(() => {
    const away = (e) => {
      if (!ref.current?.contains(e.target) && !e.target.closest(".workspace")) close();
    };
    const key = (e) => e.key === "Escape" && close();
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", key);
    ref.current?.querySelector("button")?.focus();
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", key);
    };
  }, []);
  return (
    <div className="popover pop" ref={ref} role="menu" aria-label="Demo workspace">
      <div className="popHero">
        <span className="wsMark">D</span>
        <div>
          <b>Demo workspace</b>
          <span className="popChips">
            <span>Fictional team</span>
            <span>{people} people</span>
          </span>
        </div>
      </div>
      <p className="popNote">
        <Lock /> Everything stays in this browser. Nothing is sent to Slack or your team.
      </p>
      <button role="menuitem" onClick={() => { close(); about(); }}>
        <Info /> About this demo
      </button>
      <button role="menuitem" onClick={() => { close(); reset(); }}>
        <RefreshCcw /> Reset demo
      </button>
      {exitDemo && (
        <button role="menuitem" onClick={() => { close(); exitDemo(); }}>
          <LogOut /> Exit demo
        </button>
      )}
    </div>
  );
}
function laterDay(date) {
  if (date <= day()) return day(1);
  const next = new Date(date + "T12:00:00Z");
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}
function ShareTask({ task, owner }) {
  const [selected, select] = useState([]);
  const [notice, setNotice] = useState("");
  const preview = shareText(task, owner, selected);
  return (
    <>
      <p>
        Choose what to copy. Check the preview before pasting it into a
        conversation. Nothing is sent automatically.
      </p>
      {Object.entries({
        action: "Agreed action",
        owner: "Owner",
        date: "Due date",
      }).map(([key, label]) => (
        <label className="shareField" key={key}>
          <input
            type="checkbox"
            checked={selected.includes(key)}
            onChange={(e) => {
              setNotice("");
              select(
                e.target.checked
                  ? [...selected, key]
                  : selected.filter((k) => k !== key),
              );
            }}
          />
          {label}
        </label>
      ))}
      <label>
        Preview
        <textarea
          readOnly
          value={preview}
          placeholder="Select at least one field"
        />
      </label>
      <button
        className="blue"
        disabled={!preview}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(preview);
            setNotice("Copied. Paste only where you intend to share.");
          } catch {
            setNotice("Select the preview and copy it manually.");
          }
        }}
      >
        Copy selected fields
      </button>
      <p role="status">{notice}</p>
    </>
  );
}
function TaskFields({ task, person, review = false }) {
  return (
    <>
      <label>
        Agreed action
        <input
          name="text"
          maxLength={500}
          required
          pattern=".*\S.*"
          defaultValue={task?.text}
          placeholder="What happens next?"
        />
      </label>
      <label>
        Owner
        <select
          name="owner"
          required
          defaultValue={task?.owner || (review ? "" : "Me")}
        >
          {review && <option value="">Choose an owner</option>}
          <option>Me</option>
          <option value="Report">{person.name}</option>
        </select>
      </label>
      <label>
        Due date
        <input
          name="date"
          type="date"
          required
          defaultValue={task?.date || (review ? "" : day(1))}
        />
      </label>
    </>
  );
}
function opening(p) {
  if (
    p.posted &&
    team[p.id] &&
    p.update === team[p.id][2] &&
    p.goal === team[p.id][3]
  )
    return [
      "How is the missing copy affecting the handoff? What can I do to help you get it in time?",
      "What would be most useful from a second reviewer, and who could help with the rollout?",
      "Which customer theme surprised you most? What should we change as a result?",
      "What would make this experiment worth repeating? Which metric would show that?",
      "What would a second training session need to cover before the team feels ready?",
    ][p.id];
  return suggestOpening(p.update, p.goal);
}
createRoot(document.getElementById("root")).render(
  sampleRoute ? <Sample Modal={Modal} /> : <Account Dashboard={App} />,
);
