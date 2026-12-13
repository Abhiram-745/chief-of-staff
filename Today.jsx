import React, { useState } from "react";
import {
  ArrowRight,
  Check,
  ChevronRight,
  PanelLeft,
  Send,
  Plus,
  X,
} from "lucide-react";
import { art } from "./Artwork.jsx";
import { installWaveInteractions } from "./waveInteractions.js";
import { plusDays } from "./routines.js";
import { QuietInbox } from "./Routines.jsx";

export function Composer({
  people,
  openTasks,
  today,
  show,
  prep,
  next,
  label,
  time,
}) {
  const [input, setInput] = useState("");
  const [mode, setMode] = useState("");
  const [query, setQuery] = useState("");
  const text = input.trim();
  function search(value) {
    if (!value) return;
    setQuery(value.toLowerCase());
    setMode("search");
  }
  function log() {
    if (!people.length) return show("add");
    setMode("log");
  }
  const late = /\b(overdue|late|missed)\b/.test(query);
  const due = /\b(due|today)\b/.test(query);
  const meeting = /\b(next|meetings?|prep|1:1s?)\b/.test(query);
  const matches = (value) => value.toLowerCase().includes(query);
  const results =
    mode === "log"
      ? people
      : late || due
        ? []
        : people.filter(
            (p) =>
              [p.name, p.goal, p.update, p.role].some((v) => v && matches(v)) ||
              p.name
                .toLowerCase()
                .split(/\s+/)
                .some(
                  (word) =>
                    word.length > 1 && query.split(/[\s?.,]+/).includes(word),
                ),
          );
  const tasks = openTasks.filter((t) =>
    late
      ? t.date < today
      : due
        ? t.date <= today
        : matches(t.text) || results.includes(people[t.person]),
  );
  const openUpdate = (p) => {
    show("excerpt", p.id, { excerpt: text, source: "manual" });
    setInput("");
    setMode("");
  };
  return (
    <>
      <section className="dsh-ask" aria-label="Search or log an update">
        <form
          className="dsh-ask-shell"
          onSubmit={(e) => {
            e.preventDefault();
            search(text);
          }}
        >
          <div className="dsh-ask-core">
            <div className="dsh-ask-row">
              <span className="dsh-ask-face">{art("spark")}</span>
              <textarea
                rows={1}
                spellCheck={false}
                aria-label="Search your workspace or write an update"
                placeholder="Search your team, or tell me what happened"
                autoComplete="off"
                maxLength={4000}
                value={input}
                onChange={(e) => {
                  setInput(e.target.value);
                  setMode("");
                }}
                onKeyDown={(e) => {
                  if (
                    e.key !== "Enter" ||
                    e.shiftKey ||
                    e.nativeEvent.isComposing
                  )
                    return;
                  e.preventDefault();
                  if (text) e.metaKey || e.ctrlKey ? log() : search(text);
                }}
              />
            </div>
            <div className="dsh-ask-foot">
              <span className="dsh-ask-hint">
                <kbd>Enter</kbd> to search ·{" "}
                <kbd>
                  {navigator.platform.includes("Mac") ? "⌘" : "Ctrl"} Enter
                </kbd>{" "}
                to log an update
              </span>
              <div className="dsh-ask-actions">
                <button
                  type="button"
                  className="dsh-btn dsh-btn-quiet dsh-btn-sm"
                  disabled={!text}
                  onClick={log}
                >
                  <Check />
                  Log update
                </button>
                <button
                  className="dsh-btn dsh-btn-ink dsh-btn-sm"
                  disabled={!text}
                >
                  Search{" "}
                  <span className="dsh-btn-orb">
                    <Send />
                  </span>
                </button>
              </div>
            </div>
          </div>
        </form>
        <div className="dsh-chips">
          <button className="dsh-chip" onClick={prep}>
            <span>
              {next
                ? "Help me prepare for " + people[next.person].name + "’s 1:1"
                : "Plan a 1:1"}
            </span>
          </button>
          <button
            className="dsh-chip"
            onClick={() => {
              setInput("overdue");
              search("overdue");
            }}
          >
            <span>What’s overdue?</span>
          </button>
          <button className="dsh-chip" onClick={() => show("digest")}>
            <span>Review my week</span>
          </button>
        </div>
        {mode && (
          <div className="answers dsh-ask-result" aria-live="polite">
            <div className="line">
              <b>
                {mode === "log"
                  ? "Choose a person to review the update"
                  : late
                    ? "Overdue follow-ups"
                    : due
                      ? "Due by today"
                      : "Workspace results"}
              </b>
              <button aria-label="Dismiss results" onClick={() => setMode("")}>
                <X />
              </button>
            </div>
            {mode === "search" && (
              <>
                {meeting && (
                  <button className="row" onClick={prep}>
                    {next
                      ? people[next.person].name +
                        " · " +
                        label(next.date) +
                        " at " +
                        time(next.start)
                      : "Plan a 1:1"}
                    <ArrowRight />
                  </button>
                )}
                {tasks.map((t) => (
                  <button
                    className="row"
                    key={t.id}
                    onClick={() => show("task", t.person, { task: t.id })}
                  >
                    <span>
                      {t.text}
                      <small>
                        {people[t.person].name} · {label(t.date)}
                      </small>
                    </span>
                    <ChevronRight />
                  </button>
                ))}
                {!tasks.length && !meeting && !results.length && (
                  <p>
                    {late || due
                      ? "You’re all caught up."
                      : "No matches. Try a name, a task, or “next 1:1”."}
                  </p>
                )}
              </>
            )}
            {results.map((p) => (
              <button
                key={p.id}
                className="row"
                onClick={() =>
                  mode === "log" ? openUpdate(p) : show("profile", p.id)
                }
              >
                <span>
                  {p.name}
                  <small>{p.role}</small>
                </span>
                <ChevronRight />
              </button>
            ))}
          </div>
        )}
      </section>
    </>
  );
}

export function Today({
  coachEntry,
  manager,
  space,
  today,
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
  go,
  show,
  prepare,
  label,
  time,
  avatar,
  taskList,
  follow,
  toggleNav,
  collapsed,
  sync,
}) {
  const company = space?.companies.name || "Demo";
  const person = people[next?.person];
  const prep = () =>
    next ? prepare(next) : people.length ? show("new", 0) : show("add");
  const done = tasks.length - openTasks.length;
  const percent = tasks.length ? Math.round((done / tasks.length) * 100) : 0;
  const date = today.toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
  const hour = today.getHours();
  const count = due.length - overdue;
  const summary = due.length
    ? due.length +
      " follow-up" +
      (due.length === 1 ? "" : "s") +
      (overdue
        ? due.length === 1
          ? " needs attention."
          : " need attention."
        : " due today.")
    : next
      ? "Your next 1:1 is with " + person.name.split(" ")[0] + "."
      : people.length
        ? "Your follow-ups are up to date."
        : "Let’s set up your team.";
  const steps = next
    ? [
        [
          person.update,
          "Latest update",
          "Add an update",
          () => show("edit", person.id),
        ],
        [
          person.goal,
          "Agreed goal",
          "Set a goal",
          () => show("edit", person.id),
        ],
        [
          next.brief,
          "Conversation opening",
          "Draft a conversation opening",
          prep,
        ],
      ]
    : [];
  const active = [plan.prep, plan.review].filter(
    (mode) => mode === "Agent",
  ).length;
  const shortcuts = [
    [
      "F",
      "mission",
      "flag",
      "Add follow-up",
      openTasks[0]?.text || "Choose an owner and due date",
      openTasks.length + " open",
      () => (people.length ? show("task", next?.person ?? 0) : show("add")),
    ],
    [
      "R",
      "canvas",
      "grid",
      "Routines",
      "Prepare 1:1s and review commitments",
      active + " active",
      () => go("Routines"),
    ],
    [
      "P",
      "library",
      "library",
      "Playbook",
      "Practise a difficult conversation",
      null,
      () => go("Playbook"),
    ],
    [
      "W",
      "review",
      "calendar",
      "Weekly review",
      "Look back at progress and plan ahead",
      null,
      () => show("digest"),
    ],
  ];
  const slackTitle = space ? "Slack inbox" : "Slack sandbox";
  React.useEffect(installWaveInteractions, []);
  const week = Array.from({ length: 7 }, (_, i) => {
    const date = plusDays(plan.today, i);
    const scheduled = tasks.filter((t) => t.date === date);
    const complete = scheduled.filter((t) => t.done).length;
    const day = new Date(date + "T12:00").toLocaleDateString("en-US", {
      weekday: "short",
    });
    return { day, total: scheduled.length, complete };
  });
  const activity = [
    ...people
      .filter((p) => p.updated && p.update)
      .map((p) => ({
        date: p.updated,
        title: "Updated " + p.name + "’s context",
        open: () => show("profile", p.id),
      })),
    ...tasks
      .filter((t) => t.done && t.completed)
      .map((t) => ({
        date: t.completed,
        title: "Completed “" + t.text + "”",
        open: () => show("task", t.person, { task: t.id }),
      })),
    ...meetings
      .filter((m) => m.finished && m.date <= plan.today)
      .map((m) => ({
        date: m.date,
        title: "1:1 recap with " + people[m.person].name,
        open: () => prepare(m),
      })),
  ]
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 6);
  return (
    <>
      <section
        data-wave-surface
        className="dsh-hero sky-card dsh-rise"
        aria-label="Today"
      >
        <div className="dsh-hero-top">
          <button
            className={"navTrigger" + (collapsed ? " expanded" : "")}
            aria-label="Toggle navigation"
            onClick={toggleNav}
          >
            <PanelLeft />
          </button>
          <span className="dsh-eyebrow">
            <b>{company}</b>
            <span aria-hidden>/</span>Today
            <em className="dsh-eyebrow-date">
              <span aria-hidden>·</span> {date}
            </em>
          </span>
          {sync === "saving" && <span role="status">Saving…</span>}
          <button
            type="button"
            className="dsh-hero-icon dsh-focus"
            aria-label={slackTitle}
            title={slackTitle}
            onClick={() => show(space ? "connect" : "slack")}
          >
            {art("chat")}
          </button>
        </div>
        <h1 className="dsh-hero-title">
          Good {hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening"},{" "}
          {manager.split(" ")[0]}.<span>{summary}</span>
        </h1>
        <Composer
          {...{ people, openTasks, show, prep, next, label, time }}
          today={plan.today}
        />
      </section>
      {coachEntry}
      <QuietInbox plan={plan} show={show} />
      <div className="dsh-grid">
        <section
          className="dsh-card dsh-focus-card dsh-c7 dsh-rise focusCard"
          aria-labelledby="dsh-focus"
        >
          <div className="dsh-card-core">
            <div className="dsh-card-head">
              <span className="dsh-focus-who">
                {person ? avatar(person.id, 30) : art("calendar")}
                <span>
                  <b>Do this next</b>
                  <small>
                    {next
                      ? label(next.date) +
                        " · " +
                        time(next.start) +
                        " · " +
                        next.minutes +
                        " min"
                      : "Team setup"}
                  </small>
                </span>
              </span>
              <button className="dsh-link" onClick={() => go("1:1s")}>
                All 1:1s <ArrowRight />
              </button>
            </div>
            <h2 className="dsh-focus-title" id="dsh-focus">
              {next
                ? "Prepare for " + person.name + "’s 1:1"
                : people.length
                  ? "Schedule your next 1:1"
                  : "Add your first direct report"}
            </h2>
            <p className="dsh-focus-why">
              {next
                ? person.update
                  ? "“" + person.update + "”"
                  : "Add an update to start a private conversation draft."
                : people.length
                  ? "Choose a time to check in on a goal and agree on the next step."
                  : "Add someone you manage to plan private 1:1s and keep track of commitments."}
            </p>
            {next && (
              <div className="dsh-steps">
                <p className="dsh-steps-head">
                  <span className="dsh-label">Meeting prep</span>
                  <span className="dsh-label">
                    {steps.filter(([value]) => value).length} / 3
                  </span>
                </p>
                <ol>
                  {steps.map(([value, title, action, open], index) => (
                    <li key={title} data-done={!!value}>
                      <button onClick={open}>
                        <span className="dsh-step-mark">
                          {value ? <Check /> : index + 1}
                        </span>
                        <span>
                          {value
                            ? index === 1
                              ? "Review the goal · " + value
                              : index === 0
                                ? "Review " +
                                  person.name.split(" ")[0] +
                                  "’s latest update"
                                : "Write a conversation opening"
                            : action}
                        </span>
                      </button>
                    </li>
                  ))}
                </ol>
              </div>
            )}
            <div className="dsh-focus-actions">
              {next ? (
                <button className="dsh-btn dsh-btn-ink" onClick={prep}>
                  {next.brief ? "Edit draft" : "Prepare brief"}
                  <span className="dsh-btn-orb">
                    <ArrowRight />
                  </span>
                </button>
              ) : (
                past.length > 0 && (
                  <button
                    className="dsh-btn dsh-btn-ink"
                    onClick={() => prepare(past.at(-1))}
                  >
                    Review last 1:1
                    <span className="dsh-btn-orb">
                      <ArrowRight />
                    </span>
                  </button>
                )
              )}
              <button
                className={
                  "dsh-btn " +
                  (next || past.length ? "dsh-btn-quiet" : "dsh-btn-ink")
                }
                onClick={() => (people.length ? show("new", 0) : show("add"))}
              >
                {people.length ? "New 1:1" : "Add person"}
                {!next && !past.length && (
                  <span className="dsh-btn-orb">
                    <ArrowRight />
                  </span>
                )}
              </button>
            </div>
          </div>
        </section>
        <section
          className="dsh-card dsh-c5 dsh-rise"
          aria-labelledby="dsh-stage"
        >
          <div className="dsh-card-core">
            <div className="dsh-card-head">
              <div>
                <p className="dsh-label dsh-glyph-label">
                  {art("layers")}Where you are
                </p>
                <h2 className="dsh-h2" id="dsh-stage">
                  Follow-ups
                </h2>
              </div>
              <button className="dsh-link" onClick={follow}>
                View all <ArrowRight />
              </button>
            </div>
            <p
              className="dsh-pct"
              role="progressbar"
              aria-valuenow={percent}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Follow-ups completed"
            >
              <strong>{percent}</strong>
              <span>%</span>
              <em>completed</em>
            </p>
            <div className="dsh-meter" aria-hidden>
              <span style={{ width: Math.max(percent, 2) + "%" }} />
            </div>
            <ol
              className="dsh-ladder"
              aria-label="Follow-ups by due date over the next seven days"
            >
              {week.map(({ day, total, complete }, i) => (
                <li
                  key={day}
                  data-state={i === 0 ? "current" : undefined}
                  title={day + " · " + complete + " of " + total + " completed"}
                >
                  <span className="dsh-ladder-bar">
                    <span
                      style={{
                        width: (total ? (100 * complete) / total : 0) + "%",
                      }}
                    />
                  </span>
                  <span className="dsh-ladder-name">
                    {day}
                    {total ? " " + total : ""}
                  </span>
                </li>
              ))}
            </ol>
            <dl className="dsh-stats">
              <div>
                <dt>Due today</dt>
                <dd>{count}</dd>
              </div>
              <div>
                <dt>Open</dt>
                <dd>{openTasks.length}</dd>
              </div>
              <div>
                <dt>Done</dt>
                <dd>
                  {done} of {tasks.length}
                </dd>
              </div>
            </dl>
            <button
              className="dsh-signal dsh-focus"
              data-tone={due.length ? "warning" : "success"}
              onClick={follow}
            >
              <i />
              {overdue > 0 && overdue + " overdue · "}
              {count} due today
              <ArrowRight />
            </button>
          </div>
        </section>
        <section
          className="dsh-card dsh-c7 dsh-rise nextUp"
          aria-labelledby="dsh-week"
        >
          <div className="dsh-card-core">
            <div className="dsh-card-head">
              <h2 id="dsh-week" className="dsh-h2 dsh-glyph-label">
                {art("calendar")}Next up
              </h2>
              <button className="dsh-link" onClick={follow}>
                Follow-ups <ArrowRight />
              </button>
            </div>
            <p className="dsh-sub">
              {!openTasks.length
                ? "No open follow-ups. Record one after your next 1:1."
                : due.length
                  ? "Start with the commitments due by today."
                  : "Your next commitments in order of due date."}
            </p>
            {!!openTasks.length && taskList(visibleTasks, true)}
          </div>
        </section>
        <section
          className="dsh-card dsh-c5 dsh-rise"
          aria-labelledby="dsh-team"
        >
          <div className="dsh-card-core">
            <div className="dsh-card-head">
              <h2 id="dsh-team" className="dsh-h2 dsh-glyph-label">
                {art("team")}Your team
              </h2>
              <button className="dsh-link" onClick={() => go("People")}>
                People <ArrowRight />
              </button>
            </div>
            <p className="dsh-sub">
              Open a profile to review goals and private updates.
            </p>
            <div className="dsh-roster">
              {people.slice(0, 3).map((p) => {
                const open = openTasks.filter((t) => t.person === p.id).length;
                return (
                  <button
                    className="dsh-mate"
                    key={p.id}
                    onClick={() => show("profile", p.id)}
                  >
                    {avatar(p.id, 30)}
                    <span className="mateCopy">
                      <span className="dsh-mate-name">
                        {p.name}
                        <span>{p.role}</span>
                      </span>
                      <span className="dsh-mate-what">
                        {p.update || p.goal || "Add an update"}
                      </span>
                    </span>
                    <span className="dsh-mate-state">
                      {open ? open + " open" : "Clear"}
                      {p.updated && <em>{label(p.updated)}</em>}
                    </span>
                  </button>
                );
              })}
              <button
                className="dsh-mate dsh-mate-hire"
                onClick={() => show("add")}
              >
                <span className="dsh-mate-plus">
                  <Plus />
                </span>
                <span className="mateCopy">
                  <span className="dsh-mate-name">Add a direct report</span>
                  <span className="dsh-mate-what">
                    Set a goal and plan a first 1:1.
                  </span>
                </span>
              </button>
            </div>
          </div>
        </section>
      </div>
      <section className="dsq" aria-label="Quick actions">
        {shortcuts.map(([key, tone, icon, title, line, meta, action]) => (
          <button
            key={key}
            className="dsq-card dsh-focus dsh-rise"
            data-tone={tone}
            onClick={action}
            accessKey={key.toLowerCase()}
          >
            <span className="dsq-top">
              <span className="dsq-glyph">{art(icon)}</span>
              <kbd className="dsq-key" aria-hidden>
                {key}
              </kbd>
            </span>
            <span className="dsq-body">
              <b>{title}</b>
              <small>{line}</small>
            </span>
            <span className="dsq-foot">
              {meta && <span className="dsq-meta">{meta}</span>}
              <span className="dsq-go">
                <ArrowRight />
              </span>
            </span>
          </button>
        ))}
      </section>
      {!!activity.length && (
        <section className="dsh-card recentWork" aria-labelledby="dsh-recent">
          <div className="dsh-card-core">
            <h2 id="dsh-recent" className="dsh-h2 dsh-glyph-label">
              {art("layers")}Recent activity
            </h2>
            <p className="dsh-sub">
              Your updates, completed follow-ups and 1:1 recaps.
            </p>
            <div className="dsh-beats">
              {activity.map(({ date, title, open }, i) => (
                <button className="dsh-beat" onClick={open} key={i}>
                  {avatar(space ? null : 5, 26)}
                  <span>
                    <span className="dsh-beat-who">
                      <b>{manager}</b>
                    </span>
                    <span className="dsh-beat-what">{title}</span>
                  </span>
                  <span className="dsh-beat-when">{label(date)}</span>
                </button>
              ))}
            </div>
          </div>
        </section>
      )}
    </>
  );
}
