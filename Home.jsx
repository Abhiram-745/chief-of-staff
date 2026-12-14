import React, { useEffect, useRef, useState } from "react";
import { ArrowRight, ArrowUp, Check, ChevronRight, Plus, X } from "lucide-react";
import { Avatar, Mascot, Pixel } from "./Pixel.jsx";
import { plusDays } from "./routines.js";
import { QuietInbox } from "./Routines.jsx";

// Deep-blue animated hero. Orbs and light waves drift on the compositor and
// stop for people who prefer reduced motion.
export function Hero({ label, children, eyebrow, actions }) {
  return (
    <section className="hero rise" aria-label={label} style={{ "--i": 0 }}>
      <div className="hero-sky" aria-hidden="true">
        <span className="orb o1" />
        <span className="orb o2" />
        <span className="orb o3" />
        <span className="orb o4" />
        <svg className="waves" viewBox="0 0 1200 400" preserveAspectRatio="none">
          <path d="M0 260 C 200 180, 340 340, 600 250 S 1000 150, 1200 230" />
          <path d="M0 300 C 240 230, 380 380, 640 290 S 1010 200, 1200 280" />
          <path d="M0 210 C 180 150, 360 290, 620 200 S 980 110, 1200 180" />
        </svg>
        <span className="grain" />
      </div>
      <div className="hero-top">
        <span className="hero-eyebrow">{eyebrow}</span>
        {actions}
      </div>
      {children}
    </section>
  );
}

function AnswerCard({ result, close, open }) {
  return (
    <div className="answers answerCard pop" aria-live="polite">
      <div className="answerHead">
        <Mascot size={26} />
        <div>
          <b>{result.title}</b>
          <small className="sourceTag" data-source={result.source}>
            {result.via}
          </small>
        </div>
        <button className="iconBtn" aria-label="Dismiss results" onClick={close}>
          <X />
        </button>
      </div>
      {result.pending ? (
        <div className="thinking" role="status">
          <span />
          <span />
          <span />
          Thinking it through…
        </div>
      ) : (
        <>
          <p className="answerText">{result.text}</p>
          {!!result.items?.length && (
            <div className="answerRows">
              {result.items.map((item, i) => (
                <button
                  className="row"
                  key={item.type + item.id + i}
                  onClick={() => open(item)}
                >
                  <span className="mono">{String(i + 1).padStart(2, "0")}</span>
                  <span>
                    {item.label}
                    <small>{item.meta}</small>
                  </span>
                  <i className="dot" data-tone={item.tone} />
                  <ChevronRight />
                </button>
              ))}
            </div>
          )}
          {result.action && (
            <button className="blue small" onClick={() => open(result.action)}>
              {result.action.label}
              <span className="orb">
                <ArrowRight />
              </span>
            </button>
          )}
        </>
      )}
    </div>
  );
}

// The Ask box. Enter asks Performance OS about your team. ⌘/Ctrl+Enter logs
// what happened against a person, reviewed before anything is saved.
export function Composer({ people, snapshot, today, show, go, prepare, ai, next }) {
  const [input, setInput] = useState("");
  const [mode, setMode] = useState("");
  const [result, setResult] = useState(null);
  const ticket = useRef(0);
  const text = input.trim();
  const mac = typeof navigator !== "undefined" && /Mac|iP/.test(navigator.platform);
  async function ask(question = text) {
    if (!question) return;
    setMode("ask");
    const id = ++ticket.current;
    setResult({ title: "Looking at your team", pending: true, label: ai.remote ? "AI" : "On this device · private" });
    const answer = await ai.ask(question, snapshot, today);
    if (id === ticket.current) setResult(answer);
  }
  function log() {
    if (!people.length) return show("add");
    setResult(null);
    setMode("log");
  }
  function open(item) {
    const meeting = snapshot.meetings.find((m) => m.id === item.id);
    if (item.type === "task") show("task", item.person, { task: item.id });
    else if (item.type === "meeting" && meeting) prepare(meeting);
    else if (item.type === "person") show("profile", item.person);
    else if (item.type === "prep") show("prepbrief", item.person);
    else if (item.type === "digest") show("digest");
    else if (item.type === "followups") go("Follow-ups");
    else if (item.type === "studio") go("Feedback studio", { scenario: item.scenario });
  }
  const firstName = next && people[next.person]?.name.split(" ")[0];
  const chips = [
    firstName ? "Prep my 1:1 with " + firstName : "Who needs a check-in?",
    "What’s slipping?",
    "What did I promise this week?",
    "How do I give tough feedback?",
  ];
  return (
    <div className="ask">
      <form
        className="askShell"
        onSubmit={(e) => {
          e.preventDefault();
          ask();
        }}
      >
        <div className="askRow">
          <Mascot size={30} className="askFace" />
          <textarea
            rows={1}
            spellCheck={false}
            aria-label="Ask Performance OS or log an update"
            placeholder="Ask Performance OS anything, or tell it what happened"
            autoComplete="off"
            maxLength={4000}
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              if (mode === "log") setMode("");
            }}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
              e.preventDefault();
              if (text) e.metaKey || e.ctrlKey ? log() : ask();
            }}
          />
        </div>
        <div className="askFoot">
          <span className="askHint">
            <kbd>Enter</kbd> to ask · <kbd>{mac ? "⌘" : "Ctrl"} Enter</kbd> to log an update
          </span>
          <span className="askActions">
            <button type="button" className="ghostPill" disabled={!text} onClick={log}>
              <Check />
              Log update
            </button>
            <button className="askGo" disabled={!text}>
              Ask
              <span className="orb">
                <ArrowUp />
              </span>
            </button>
          </span>
        </div>
      </form>
      <div className="chips">
        {chips.map((c) => (
          <button
            key={c}
            className="glassChip"
            onClick={() => {
              setInput(c);
              ask(c);
            }}
          >
            {c}
          </button>
        ))}
      </div>
      {mode === "ask" && result && (
        <AnswerCard
          result={result}
          open={open}
          close={() => {
            ticket.current++;
            setMode("");
            setResult(null);
          }}
        />
      )}
      {mode === "log" && (
        <div className="answers answerCard pop" aria-live="polite">
          <div className="answerHead">
            <Mascot size={26} />
            <div>
              <b>Who is this update about?</b>
              <small className="sourceTag">You’ll review it before it’s saved</small>
            </div>
            <button className="iconBtn" aria-label="Dismiss results" onClick={() => setMode("")}>
              <X />
            </button>
          </div>
          <div className="answerRows">
            {people.map((p) => (
              <button
                key={p.id}
                className="row"
                onClick={() => {
                  show("excerpt", p.id, { excerpt: text, source: "manual" });
                  setInput("");
                  setMode("");
                }}
              >
                <Avatar name={p.name} size={26} />
                <span>
                  {p.name}
                  <small>{p.role}</small>
                </span>
                <ChevronRight />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function greeting(today, manager) {
  const hour = today.getHours();
  return (
    "Good " +
    (hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening") +
    ", " +
    manager.split(" ")[0] +
    "."
  );
}

function Card({ className = "", i = 1, children, ...rest }) {
  return (
    <section className={"card rise " + className} style={{ "--i": i }} {...rest}>
      {children}
    </section>
  );
}
function CardHead({ icon, title, id, sub, link }) {
  return (
    <>
      <div className="cardHead">
        <h2 id={id}>
          {icon && <Pixel name={icon} />}
          {title}
        </h2>
        {link}
      </div>
      {sub && <p className="sub">{sub}</p>}
    </>
  );
}
function TextLink({ children, onClick, label }) {
  return (
    <button className="textLink" onClick={onClick} aria-label={label}>
      {children} <ArrowRight />
    </button>
  );
}

export function SlipList({ digest, show, limit = 4, quiet = "Nothing slipping. Enjoy the quiet." }) {
  return (
    <div className="slipList">
      {digest.items.slice(0, limit).map((item, n) => (
        <button
          key={n}
          className="slipRow"
          onClick={() =>
            item.task !== undefined
              ? show("task", item.person, { task: item.task })
              : item.kind === "cadence"
                ? show("new", item.person)
                : item.kind === "goal"
                  ? show("edit", item.person)
                  : show("profile", item.person)
          }
        >
          <i className="dot" data-tone={item.tone} />
          <span>
            {item.title}
            <small>{item.detail}</small>
          </span>
          <ChevronRight />
        </button>
      ))}
      {!digest.items.length && (
        <p className="calm">
          <Check /> {quiet}
        </p>
      )}
    </div>
  );
}

export function SlippingCard({ digest, show, go, i = 3 }) {
  return (
    <Card className="slipping" i={i} aria-labelledby="home-slipping">
      <CardHead
        icon="chart"
        id="home-slipping"
        title="What’s slipping"
        link={<TextLink onClick={() => show("digest")}>Weekly digest</TextLink>}
      />
      <p className="slipHead">{digest.headline}</p>
      <p className="sub">{digest.summary}</p>
      <SlipList digest={digest} show={show} limit={4} />
      {digest.items.length > 4 && (
        <button className="signal" data-tone="warning" onClick={() => show("digest")}>
          <i />
          {digest.items.length - 4} more to review
          <ArrowRight />
        </button>
      )}
    </Card>
  );
}

export function TeamCard({ people, openTasks, show, label, i = 5 }) {
  return (
    <Card i={i} aria-labelledby="home-team">
      <CardHead
        icon="team"
        id="home-team"
        title="Your team"
        sub="Goals, latest updates and what’s open with each person."
      />
      <div className="roster">
        {people.slice(0, 4).map((p) => {
          const open = openTasks.filter((t) => t.person === p.id).length;
          return (
            <button className="mate" key={p.id} onClick={() => show("profile", p.id)}>
              <Avatar name={p.name} size={34} />
              <span className="mateCopy">
                <span className="mateName">
                  {p.name}
                  <span>{p.role}</span>
                </span>
                <span className="mateWhat">{p.update || p.goal || "Add an update"}</span>
              </span>
              <span className="mateState">
                {open ? open + " open" : "Clear"}
                {p.updated && <em>{label(p.updated)}</em>}
              </span>
            </button>
          );
        })}
        <button className="mate hire" onClick={() => show("add")}>
          <span className="plusBox">
            <Plus />
          </span>
          <span className="mateCopy">
            <span className="mateName">Add a direct report</span>
            <span className="mateWhat">Set a goal and plan a first 1:1.</span>
          </span>
        </button>
      </div>
    </Card>
  );
}

export function Shortcuts({ items }) {
  return (
    <section className="shortcuts" aria-label="Quick actions">
      {items.map(([key, icon, title, line, meta, action, tone], n) => (
        <button
          key={key}
          className="shortcut rise"
          style={{ "--i": 6 + n }}
          onClick={action}
          accessKey={key.toLowerCase()}
        >
          <span className="scTop">
            <Pixel name={icon} className="scGlyph" />
            <kbd aria-hidden>{key}</kbd>
          </span>
          <span className="scBody">
            <b>{title}</b>
            <small>{line}</small>
          </span>
          <span className="scFoot">
            {meta ? (
              <span className="chip dotChip" data-tone={tone || "blue"}>
                {meta}
              </span>
            ) : (
              <span />
            )}
            <span className="roundGo">
              <ArrowRight />
            </span>
          </span>
        </button>
      ))}
    </section>
  );
}

// Demo and local Home. Signed-in workspaces render the same hero above their
// live feed (coach/Work.jsx), then the slipping and team cards.
export function Today({
  coachEntry,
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
  follow,
  digest,
}) {
  const person = people[next?.person];
  const prep = () => (next ? prepare(next) : people.length ? show("new", 0) : show("add"));
  const done = tasks.length - openTasks.length;
  const percent = tasks.length ? Math.round((done / tasks.length) * 100) : 0;
  const count = due.length - overdue;
  const steps = next
    ? [
        [person.update, "Review " + person.name.split(" ")[0] + "’s latest update", "Add an update", () => show("edit", person.id)],
        [person.goal, "Review the goal · " + person.goal, "Set a goal", () => show("edit", person.id)],
        [next.brief, "Write a conversation opening", "Draft a conversation opening", prep],
      ]
    : [];
  const week = Array.from({ length: 7 }, (_, i) => {
    const date = plusDays(plan.today, i);
    const scheduled = tasks.filter((t) => t.date === date);
    const complete = scheduled.filter((t) => t.done).length;
    const d = new Date(date + "T12:00").toLocaleDateString("en-US", { weekday: "short" });
    return { day: d, total: scheduled.length, complete, meetings: meetings.filter((m) => m.date === date && !m.finished).length };
  });
  const soon = future.slice(0, 4);
  const activity = [
    ...people.filter((p) => p.updated && p.update).map((p) => ({ date: p.updated, who: p.name, title: "Context updated", open: () => show("profile", p.id) })),
    ...tasks.filter((t) => t.done && t.completed).map((t) => ({ date: t.completed, who: people[t.person]?.name, title: "Completed “" + t.text + "”", open: () => show("task", t.person, { task: t.id }) })),
    ...meetings.filter((m) => m.finished && m.date <= plan.today).map((m) => ({ date: m.date, who: people[m.person]?.name, title: "1:1 recap saved", open: () => prepare(m) })),
  ]
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 6);
  return (
    <>
      {coachEntry}
      <QuietInbox plan={plan} show={show} />
      <div className="grid">
        <Card className="primary c7 focusCard" i={1} aria-labelledby="home-focus">
          <div className="cardHead">
            <span className="focusWho">
              {person ? <Avatar name={person.name} size={34} /> : <Mascot size={30} />}
              <span>
                <b>Do this next</b>
                <small>
                  {next ? label(next.date) + " · " + time(next.start) + " · " + next.minutes + " min" : "Team setup"}
                </small>
              </span>
            </span>
            <TextLink onClick={() => go("1:1s")}>All 1:1s</TextLink>
          </div>
          <h2 className="focusTitle" id="home-focus">
            {next
              ? "Prepare for " + person.name + "’s 1:1"
              : people.length
                ? "Schedule your next 1:1"
                : "Add your first direct report"}
          </h2>
          <p className="focusWhy">
            {next
              ? person.update
                ? "“" + person.update + "”"
                : "Add an update to start a private conversation draft."
              : people.length
                ? "Choose a time to check in on a goal and agree the next step."
                : "Add someone you manage to plan private 1:1s and keep track of commitments."}
          </p>
          {next && (
            <div className="steps">
              <p className="stepsHead">
                <span>Meeting prep</span>
                <span className="mono">{steps.filter(([v]) => v).length} / 3</span>
              </p>
              <ol>
                {steps.map(([value, title, action, open], index) => (
                  <li key={index} data-done={!!value}>
                    <button onClick={open}>
                      <span className="stepMark">{value ? <Check /> : index + 1}</span>
                      <span>{value ? title : action}</span>
                    </button>
                  </li>
                ))}
              </ol>
            </div>
          )}
          <div className="focusActions">
            {next ? (
              <>
                <button className="blue" onClick={prep}>
                  {next.brief ? "Edit draft" : "Prepare brief"}
                  <span className="orb">
                    <ArrowRight />
                  </span>
                </button>
                <button className="outline" onClick={() => show("prepbrief", next.person)}>
                  <Pixel name="spark" />
                  AI prep brief
                </button>
              </>
            ) : (
              past.length > 0 && (
                <button className="blue" onClick={() => prepare(past.at(-1))}>
                  Review last 1:1
                  <span className="orb">
                    <ArrowRight />
                  </span>
                </button>
              )
            )}
            <button
              className={next || past.length ? "outline" : "blue"}
              onClick={() => (people.length ? show("new", 0) : show("add"))}
            >
              {people.length ? "New 1:1" : "Add person"}
            </button>
          </div>
        </Card>
        <Card className="c5 weekCard" i={2} aria-labelledby="home-week">
          <div className="cardHead">
            <div>
              <p className="eyebrow">
                <Pixel name="flag" />
                This week
              </p>
              <h2 id="home-week">Follow-through</h2>
            </div>
            <TextLink onClick={follow} label="View all follow-ups">View all</TextLink>
          </div>
          <p
            className="bigStat"
            role="progressbar"
            aria-valuenow={percent}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Follow-ups completed"
          >
            <strong>{percent}</strong>
            <span>%</span>
            <em>of follow-ups done</em>
          </p>
          <div className="meter" aria-hidden>
            <span style={{ width: Math.max(percent, 2) + "%" }} />
          </div>
          <ol className="ladder" aria-label="Follow-ups by due date over the next seven days">
            {week.map(({ day, total, complete, meetings: m }, i) => (
              <li
                key={day + i}
                data-state={i === 0 ? "current" : total && complete === total ? "done" : undefined}
                title={day + " · " + complete + " of " + total + " follow-ups · " + m + " 1:1s"}
              >
                <span className="ladderBar">
                  <span style={{ width: (total ? (100 * complete) / total : 0) + "%" }} />
                </span>
                <span className="ladderName">
                  {day}
                  {total ? <b>{total}</b> : null}
                </span>
              </li>
            ))}
          </ol>
          <dl className="stats">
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
          <button className="signal" data-tone={due.length ? "warning" : "success"} onClick={follow}>
            <i />
            {overdue > 0 && overdue + " overdue · "}
            {count} due today
            <ArrowRight />
          </button>
        </Card>
        <Card className="c7" i={3} aria-labelledby="home-oneonones">
          <CardHead
            icon="calendar"
            id="home-oneonones"
            title="Upcoming 1:1s"
            sub={
              soon.length
                ? "Open a brief, or let Performance OS prepare one from your notes."
                : "No 1:1s booked. Pick a time to check in."
            }
            link={<TextLink onClick={() => go("1:1s")} label="Open all 1:1s">1:1s</TextLink>}
          />
          <div className="numbered">
            {soon.map((m, n) => (
              <div className="numRow" key={m.id}>
                <span className="mono">{String(n + 1).padStart(2, "0")}</span>
                <Avatar name={people[m.person].name} size={30} />
                <button className="numMain" onClick={() => prepare(m)}>
                  <b>{people[m.person].name}</b>
                  <small>
                    {label(m.date)} · {time(m.start)} · {m.minutes} min
                    {m.brief ? <span className="chip" data-tone="green">Opening drafted</span> : null}
                  </small>
                </button>
                <button
                  className="miniAI"
                  aria-label={"AI prep brief for " + people[m.person].name}
                  onClick={() => show("prepbrief", m.person)}
                >
                  <Pixel name="spark" />
                  <span>Brief</span>
                </button>
              </div>
            ))}
            {!soon.length && (
              <button className="outline" onClick={() => (people.length ? show("new", 0) : show("add"))}>
                <Plus /> Schedule a 1:1
              </button>
            )}
          </div>
          <button className="signal" onClick={() => go("Follow-ups", { notes: true })}>
            <Pixel name="notes" />
            Turn your last 1:1 notes into follow-ups
            <ArrowRight />
          </button>
        </Card>
        <SlippingCard digest={digest} show={show} go={go} i={4} />
        <Card className="c7 nextUp" i={5} aria-labelledby="home-next">
          <CardHead
            icon="flag"
            id="home-next"
            title="Next up"
            sub={
              !openTasks.length
                ? "No open follow-ups. Record one after your next 1:1."
                : due.length
                  ? "Start with the commitments due by today."
                  : "Your next commitments, in order of due date."
            }
            link={<TextLink onClick={follow} label="Open follow-ups">Follow-ups</TextLink>}
          />
          {!!openTasks.length && taskList(visibleTasks, true)}
          <button className="signal" data-tone={overdue ? "warning" : "success"} onClick={follow}>
            <i />
            {openTasks.length} open · {overdue ? overdue + " overdue" : "nothing overdue"}
            <ArrowRight />
          </button>
        </Card>
        <TeamCard people={people} openTasks={openTasks} show={show} label={label} i={6} />
      </div>
      <Shortcuts
        items={[
          ["P", "calendar", "Prep a 1:1", next ? "Brief for " + person.name.split(" ")[0] + " from past notes" : "Brief from your past notes", soon.length ? soon.length + " upcoming" : null, () => (next ? show("prepbrief", next.person) : show("new", 0)), "blue"],
          ["F", "chat", "Feedback studio", "Rehearse a hard conversation with a realistic teammate", "4 scenarios", () => go("Feedback studio"), "amber"],
          ["N", "notes", "Notes to follow-ups", "Paste 1:1 notes, get owners and dates", openTasks.length + " open", () => go("Follow-ups", { notes: true }), "green"],
          ["W", "layers", "Weekly digest", "What’s slipping and what got done", digest.items.length ? digest.items.length + " to review" : null, () => show("digest"), "amber"],
        ]}
      />
      {!!activity.length && (
        <Card className="recent" i={10} aria-labelledby="home-recent">
          <CardHead icon="layers" id="home-recent" title="Recent activity" sub="Updates, completed follow-ups and 1:1 recaps, newest first." />
          <div className="beats">
            {activity.map(({ date, who, title, open }, n) => (
              <button className="beat" onClick={open} key={n}>
                <Avatar name={who || "?"} size={28} />
                <span>
                  <b>{who}</b>
                  <span>{title}</span>
                </span>
                <span className="when">{label(date)}</span>
              </button>
            ))}
          </div>
        </Card>
      )}
    </>
  );
}

// Theme switcher. Follows the system until the manager picks one.
export function useTheme() {
  const [theme, setTheme] = useState(() => {
    try {
      return localStorage.getItem("pos-theme") || "system";
    } catch {
      return "system";
    }
  });
  useEffect(() => {
    const root = document.documentElement;
    if (theme === "system") delete root.dataset.theme;
    else root.dataset.theme = theme;
  }, [theme]);
  function cycle() {
    const dark =
      theme === "dark" ||
      (theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
    const value = dark ? "light" : "dark";
    setTheme(value);
    try {
      localStorage.setItem("pos-theme", value);
    } catch {
      /* Session-only preference. */
    }
  }
  return [theme, cycle];
}
