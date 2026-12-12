import React, { useState } from "react";
import {
  ArrowRight,
  Check,
  ChevronRight,
  BookOpen,
  CalendarDays,
  ListChecks,
  LockKeyhole,
  Repeat2,
  Sparkles,
} from "lucide-react";
import { plusDays } from "./routines.js";

export function Overview({ future, due, overdue, go, follow, plan }) {
  const today = future.filter((m) => m.date === plan.today).length;
  return (
    <div className="overview">
      <button onClick={() => go("1:1s")}>
        <CalendarDays />
        <span>
          <strong>{today}</strong> 1:1s today
        </span>
      </button>
      <button onClick={follow}>
        <ListChecks />
        <span>
          <strong>{due.length}</strong> due by today{" "}
          {overdue > 0 && <em>{overdue} late</em>}
        </span>
      </button>
      <button onClick={() => go("Routines")}>
        <Repeat2 />
        <span>
          <strong>
            {[plan.prep, plan.review].filter((m) => m === "Agent").length}
          </strong>{" "}
          active routines
        </span>
      </button>
    </div>
  );
}
const definitions = {
  prep: {
    title: "Prepare 1:1s",
    icon: Sparkles,
    short: "Draft a conversation opening in the 24 hours before each meeting.",
    input:
      "Upcoming 1:1s, the person’s latest update, agreed goal and open commitments due by the meeting.",
    sample: "What’s holding things up? What could I take off your plate?",
  },
  review: {
    title: "Review commitments",
    icon: ListChecks,
    short:
      "Collect overdue actions and the next seven days of follow-ups in one private review.",
    input:
      "Task names, owners, due dates and completions from the past seven days.",
    sample:
      "Two actions are due this week. Which one needs a decision from you?",
  },
};
export function Routines({ plan, data, save, show }) {
  const active = [plan.prep, plan.review].filter((m) => m === "Agent").length;
  return (
    <div className="routines">
      <div className="callout">
        <LockKeyhole />
        <div>
          <b>Private to you · {active} of 2 active</b>
          <p>
            Coach runs when you ask. Agent prepares a live preview while your
            dashboard is open. Review it before saving. Nothing runs in the
            background or sends messages.
          </p>
        </div>
      </div>
      {Object.entries(definitions).map(([id, item]) => {
        const mode = plan[id],
          Icon = item.icon;
        const change = (value) =>
          save({ routines: { ...data.routines, [id]: value } });
        return (
          <section className="routineCard" key={id}>
            <div className="routineTitle">
              <span className="glyph">
                <Icon />
              </span>
              <h2>{item.title}</h2>
              <span className={"mode " + mode}>{mode}</span>
            </div>
            <p>{item.short}</p>
            {mode === "Snoozed" && (
              <p>Resumes {data.routines[id]} in your local time.</p>
            )}
            <details>
              <summary>Preview & settings</summary>
              <h4>Sources</h4>
              <p>{item.input}</p>
              <h4>Example</h4>
              <p>{item.sample}</p>
              <p>
                Appears on Today when there’s work to review. Pausing or
                stopping removes the preview. Your saved work stays in place.
              </p>
              <div className="controls">
                {mode !== "Agent" && (
                  <button className="blue" onClick={() => change("on")}>
                    {mode === "Coach" ? "Enable Agent" : "Resume"}
                  </button>
                )}
                {mode === "Agent" && (
                  <>
                    <button
                      className="outline"
                      onClick={() => change(plusDays(plan.today, 1))}
                    >
                      Snooze until tomorrow
                    </button>
                    <button
                      className="outline"
                      onClick={() => change("paused")}
                    >
                      Pause
                    </button>
                  </>
                )}
                {mode !== "Coach" && (
                  <button onClick={() => change("off")}>
                    Stop & return to Coach
                  </button>
                )}
              </div>
            </details>
            <button
              className="run"
              onClick={() => show(id === "prep" ? "drafts" : "digest")}
            >
              Run now <ArrowRight />
            </button>
          </section>
        );
      })}
    </div>
  );
}
export function QuietInbox({ plan, show }) {
  const prep = plan.prep === "Agent" && plan.drafts.length > 0;
  const review =
    plan.review === "Agent" && plan.due.length + plan.completed.length > 0;
  if (!prep && !review) return null;
  return (
    <div className="quiet">
      {prep && (
        <button onClick={() => show("drafts")}>
          <Sparkles />
          <span>
            <b>Review 1:1 prep</b>
            <small>{plan.drafts.length} upcoming · Next 24 hours</small>
          </span>
          <ChevronRight />
        </button>
      )}
      {review && (
        <button onClick={() => show("digest")}>
          <ListChecks />
          <span>
            <b>Weekly review</b>
            <small>
              {plan.due.length} due · {plan.completed.length} completed
            </small>
          </span>
          <ChevronRight />
        </button>
      )}
    </div>
  );
}
export function Drafts({ plan, people, prepare, go }) {
  return (
    <>
      <p>
        Unsaved suggestions for the next 24 hours. Meetings with saved drafts
        stay untouched.
      </p>
      {plan.drafts.length === 0 && (
        <>
          <p className="empty">No new openings to prepare.</p>
          <button onClick={() => go("1:1s")}>
            View 1:1s <ArrowRight />
          </button>
        </>
      )}
      {plan.drafts.map(({ meeting, opening, commitments }) => (
        <section className="routineCard" key={meeting.id}>
          <b>{people[meeting.person].name}</b>
          <small>
            {meeting.date} · {meeting.start} · {commitments} open commitments
            due
          </small>
          <p>{opening}</p>
          <button
            className="blue"
            onClick={() => prepare(meeting, false, opening)}
          >
            Review opening
          </button>
        </section>
      ))}
    </>
  );
}
export function Digest({ plan, people, show, go }) {
  const overdue = plan.due.filter((t) => t.date < plan.today);
  const upcoming = plan.due.filter((t) => t.date >= plan.today);
  return (
    <>
      <p>
        Review commitments through {plan.through}. Select an action to edit its
        owner or due date.
      </p>
      {[
        [overdue, "Overdue"],
        [upcoming, "Next seven days"],
        [plan.completed, "Completed in the last seven days"],
      ].map(([items, title]) => (
        <section key={title}>
          <h3>
            {title} · {items.length}
          </h3>
          {items.length === 0 ? (
            <small>Nothing here.</small>
          ) : (
            items.map((t) => (
              <button
                className="row digestRow"
                key={t.id}
                onClick={() => show("task", t.person, { task: t.id })}
              >
                <span>
                  {t.text}
                  <small>
                    {t.owner === "Me" ? "Me" : people[t.person].name} ·{" "}
                    {t.done ? "Completed " + t.completed : "Due " + t.date}
                  </small>
                </span>
                <ChevronRight />
              </button>
            ))
          )}
        </section>
      ))}
      <button className="outline" onClick={() => go("Follow-ups")}>
        All follow-ups
      </button>
    </>
  );
}
const exercises = [
  [
    "blocker",
    "Work through a blocker",
    "A launch is waiting for someone else’s input.",
    "What’s getting in the way, and what could I take off your plate?",
    "Agree who will ask for help and when to check back.",
  ],
  [
    "feedback",
    "Give difficult feedback",
    "A commitment has slipped twice. Start with an observation and leave room for context.",
    "We agreed on a date and it moved twice. What happened from your perspective?",
    "Agree what needs to change and what support you can offer.",
  ],
  [
    "delegation",
    "Delegate with clarity",
    "A teammate is taking on a decision for the first time.",
    "What outcome are we aiming for, and which decisions would you like to own?",
    "Confirm decision rights, a check-in date and when to escalate.",
  ],
];
export function Playbook({ data, save, future, prepare, go }) {
  const [lesson, select] = useState(0);
  const [id, title, scenario, example, action] = exercises[lesson];
  const [draft, write] = useState("");
  const done = data.lessons || [];
  const completed = done.includes(id);
  const [choice, choose] = useState("");
  const eligible = future.filter((m) => !m.brief);
  const selected = eligible.find((m) => m.id === choice);
  return (
    <>
      <div className="line">
        <b>Manager practice</b>
        <small>
          {done.length} of {exercises.length} practised
        </small>
      </div>
      <progress
        value={done.length}
        max={exercises.length}
        aria-label="Practice progress"
      />
      <div className="practiceGrid">
        <div>
          {exercises.map(([key, name], i) => (
            <button
              className={lesson === i ? "selected" : ""}
              key={key}
              onClick={() => {
                if (i !== lesson) {
                  select(i);
                  write("");
                  choose("");
                }
              }}
            >
              {done.includes(key) ? <Check /> : <BookOpen />}
              {name}
            </button>
          ))}
        </div>
        <section className="routineCard">
          <h2>{title}</h2>
          <p>{scenario}</p>
          <label>
            Practise your opening
            <textarea
              maxLength={1200}
              value={draft}
              onChange={(e) => write(e.target.value)}
              placeholder="How would you start?"
            />
          </label>
          <button onClick={() => write(example)}>Use example</button>
          <p>{action}</p>
          <button
            className="outline"
            disabled={!completed && !draft.trim()}
            onClick={() =>
              save({
                lessons: completed
                  ? done.filter((k) => k !== id)
                  : [...done, id],
              })
            }
          >
            {completed ? "Undo practice" : "Mark practised"}
          </button>
          <h3>Apply to a 1:1</h3>
          {eligible.length ? (
            <>
              <label>
                Upcoming meeting without a saved draft
                <select value={choice} onChange={(e) => choose(e.target.value)}>
                  <option value="">Select meeting</option>
                  {eligible.map((m) => (
                    <option key={m.id} value={m.id}>
                      {data.people[m.person].name} · {m.date} {m.start}
                    </option>
                  ))}
                </select>
              </label>
              <button
                className="blue"
                disabled={!selected || !draft.trim()}
                onClick={() => prepare(selected, false, draft.trim())}
              >
                Review in brief
              </button>
            </>
          ) : (
            <button onClick={() => go("1:1s")}>
              Schedule a conversation <ArrowRight />
            </button>
          )}
          <p>
            Practice progress is private. Your wording is temporary until you
            save it in a brief.
          </p>
        </section>
      </div>
    </>
  );
}
