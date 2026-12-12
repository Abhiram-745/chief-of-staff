import React, { useState } from "react";
import {
  ArrowRight,
  Check,
  ChevronRight,
  PanelLeft,
  Send,
  Plus,
  X,
  Search,
} from "lucide-react";
import { QuietInbox } from "./Routines.jsx";

function Composer({ people, openTasks, today, show, prep, next, label, time }) {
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
      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault();
          search(text);
        }}
      >
        <div>
          <Search />
          <input
            spellCheck={false}
            aria-label="Search your workspace or write an update"
            placeholder="Search your team, or write an update"
            autoComplete="off"
            maxLength={4000}
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              setMode("");
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                if (text) log();
              }
            }}
          />
        </div>
        <div className="composeActions">
          <span>Enter to search · Ctrl / ⌘ Enter to log</span>
          <button
            type="button"
            className="outline"
            disabled={!text}
            onClick={log}
          >
            <Check />
            Log update
          </button>
          <button className="blue" disabled={!text}>
            Search <Send />
          </button>
        </div>
      </form>
      <div className="suggestions">
        <button onClick={prep}>
          {next ? "Prepare my next 1:1" : "Plan a 1:1"}
        </button>
        <button
          onClick={() => {
            setInput("overdue");
            search("overdue");
          }}
        >
          What’s overdue?
        </button>
        <button onClick={() => show("digest")}>Weekly review</button>
      </div>
      {mode && (
        <div className="answers" aria-live="polite">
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
    </>
  );
}

export function Today({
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
  art,
  taskList,
  pageButton,
  follow,
  toggleNav,
  slack,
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
  const shortcuts = [
    [
      "flag",
      "Add follow-up",
      "Choose an owner and due date",
      () => (people.length ? show("task", next?.person ?? 0) : show("add")),
    ],
    ["kanban", "Routines", "Manage prep and reviews", () => go("Routines")],
    ["library", "Playbook", "Practice a conversation", () => go("Playbook")],
    [
      "clock",
      "Review my week",
      "Look back and plan ahead",
      () => show("digest"),
    ],
  ];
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
      <section className="banner">
        <div className="crumbs">
          <button aria-label="Toggle navigation" onClick={toggleNav}>
            <PanelLeft />
          </button>
          <b>{company}</b>
          <span> / </span> Today <span className="longDate">· {date}</span>
          {sync === "saving" && <span role="status">Saving…</span>}
          {slack}
        </div>
        <h1>
          Good {hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening"},{" "}
          {manager.split(" ")[0]}.<span>{summary}</span>
        </h1>
        <Composer
          {...{ people, openTasks, show, prep, next, label, time }}
          today={plan.today}
        />
      </section>
      <QuietInbox plan={plan} show={show} />
      <div className="todayGrid">
        <section className="paper focusCard">
          <div className="line">
            <div className="paperTitle">
              {art("chat")}
              <div>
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
              </div>
            </div>
            <button onClick={() => go("1:1s")}>
              All 1:1s <ArrowRight />
            </button>
          </div>
          <h2>
            {next
              ? "Prepare for " + person.name + "’s 1:1"
              : people.length
                ? "Schedule your next 1:1"
                : "Add your first direct report"}
          </h2>
          <p>
            {next
              ? person.update
                ? "“" + person.update + "”"
                : "Add an update to start a private conversation draft."
              : people.length
                ? "Choose a time to check in on a goal and agree on the next step."
                : "Add someone you manage to plan private 1:1s and keep track of commitments."}
          </p>
          {next && (
            <div className="prepSteps">
              <div className="line">
                <b>Meeting prep</b>
                <b>{steps.filter(([value]) => value).length} / 3</b>
              </div>
              {steps.map(([value, title, action, open]) => (
                <button key={title} onClick={open}>
                  <span>{value && <Check />}</span>
                  {value ? title : action}
                  <ChevronRight />
                </button>
              ))}
            </div>
          )}
          <div className="paperActions">
            {next && (
              <button className="blue" onClick={prep}>
                {next.brief ? "Edit draft" : "Prepare brief"} <ArrowRight />
              </button>
            )}
            {!next && past.length > 0 && (
              <button className="blue" onClick={() => prepare(past.at(-1))}>
                Review last 1:1
              </button>
            )}
            {pageButton}
          </div>
        </section>
        <section className="paper stats">
          <div className="line">
            <div className="paperTitle">{art("document")}Follow-through</div>
            <button onClick={follow}>
              View all <ArrowRight />
            </button>
          </div>
          <h2>Follow-ups completed</h2>
          <div className="number">
            {percent}
            <span>%</span>
          </div>
          <progress
            aria-label="Follow-ups completed"
            value={done}
            max={tasks.length || 1}
          />
          <div className="tally">
            {[
              ["Total", tasks.length],
              ["Open", openTasks.length],
              ["Done", done],
            ].map(([title, n]) => (
              <div key={title}>
                {title}
                <b>{n}</b>
              </div>
            ))}
          </div>
          <button className="dueSummary" onClick={follow}>
            <i className={due.length ? "attention" : ""} />
            {overdue > 0 && overdue + " overdue · "}
            {count} due today
            <ArrowRight />
          </button>
        </section>
        <section className="paper nextUp">
          <div className="line">
            <h2>{art("flag")}Next up</h2>
            <button onClick={follow}>
              Follow-ups <ArrowRight />
            </button>
          </div>
          {openTasks.length ? (
            taskList(visibleTasks, true)
          ) : (
            <p>No open follow-ups. Record one after your next 1:1.</p>
          )}
        </section>
        <section className="paper roster">
          <div className="line">
            <h2>{art("company")}Your team</h2>
            <button onClick={() => go("People")}>
              People <ArrowRight />
            </button>
          </div>
          {people.slice(0, 5).map((p) => (
            <button
              className="row"
              key={p.id}
              onClick={() => show("profile", p.id)}
            >
              {avatar(p.id, 32)}
              <span>
                {p.name}
                <small>{p.role}</small>
              </span>
              <ChevronRight />
            </button>
          ))}
          <button className="row" onClick={() => show("add")}>
            <Plus /> Add a direct report
          </button>
        </section>
      </div>
      <section className="shortcuts">
        {shortcuts.map(([icon, title, desc, action]) => (
          <button key={title} className="paper" onClick={action}>
            {art(icon)}
            <b>{title}</b>
            <small>{desc}</small>
            <ArrowRight />
          </button>
        ))}
      </section>
      {!!activity.length && (
        <section className="paper recentWork">
          <h2>{art("clock")}Recent activity</h2>
          {activity.map(({ date, title, open }, i) => (
            <button className="row" onClick={open} key={i}>
              <span>{title}</span>
              <small>{label(date)}</small>
              <ChevronRight />
            </button>
          ))}
        </section>
      )}
    </>
  );
}
