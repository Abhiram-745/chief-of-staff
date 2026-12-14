import React, { useEffect, useMemo, useState } from "react";
import { ArrowRight, Check, ChevronRight, Copy, FileText, Lock, Plus, Search, X } from "./icons/lucide";
import { Avatar, Mascot, Pixel } from "./Pixel.jsx";

export function PageHead({ title, sub, children, eyebrow }) {
  return (
    <div className="pageHead rise" style={{ "--i": 0 }}>
      <div>
        {eyebrow && <p className="eyebrow">{eyebrow}</p>}
        <h1 tabIndex={-1}>{title}</h1>
        {sub && <p className="pageSub">{sub}</p>}
      </div>
      {children && <div className="pageActions">{children}</div>}
    </div>
  );
}

// ——— People ————————————————————————————————————————————————————————
export function PeoplePage({ people, meetings, openTasks, today, show, label, time, search, setSearch }) {
  const q = search.trim().toLowerCase();
  const list = people.filter((p) => p.name.toLowerCase().includes(q));
  return (
    <>
      <div className="toolbar rise" style={{ "--i": 1 }}>
        <label className="searchField">
          <Search />
          <input
            type="search"
            placeholder="Search your team"
            aria-label="Search your team"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <span className="muted">{people.length} direct reports</span>
      </div>
      <div className="peopleGrid">
        {list.map((p, n) => {
          const mine = openTasks.filter((t) => t.person === p.id);
          const late = mine.filter((t) => t.date < today).length;
          const next = meetings
            .filter((m) => m.person === p.id && !m.finished && m.date >= today)
            .sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start))[0];
          const blocked = /\b(waiting|blocked|stuck|could use|need)\b/i.test(p.update || "");
          return (
            <article className="personCard card rise" style={{ "--i": 2 + n }} key={p.id}>
              <button className="personMain" onClick={() => show("profile", p.id)}>
                <Avatar name={p.name} size={44} />
                <span>
                  <b>{p.name}</b>
                  <small>{p.role}</small>
                </span>
                <ChevronRight />
              </button>
              <p className="personGoal">
                <span className="eyebrow">Goal</span>
                {p.goal || "No goal agreed yet."}
              </p>
              <p className="personUpdate">{p.update ? "“" + p.update + "”" : "No recent update."}</p>
              <div className="chipRow">
                {next ? (
                  <span className="chip" data-tone="blue">
                    1:1 {label(next.date)} · {time(next.start)}
                  </span>
                ) : (
                  <span className="chip" data-tone="grey">No 1:1 booked</span>
                )}
                {mine.length > 0 && (
                  <span className="chip" data-tone={late ? "red" : "grey"}>
                    {late ? late + " overdue" : mine.length + " open"}
                  </span>
                )}
                {blocked && (
                  <span className="chip" data-tone="amber">Blocker mentioned</span>
                )}
              </div>
              <div className="personActions">
                <button className="ghost small" onClick={() => show("prepbrief", p.id)}>
                  <FileText />
                  Prep brief
                </button>
                <button className="ghost small" onClick={() => show("new", p.id)}>
                  <Plus />
                  1:1
                </button>
              </div>
            </article>
          );
        })}
        {!list.length && <p className="empty">No matches</p>}
      </div>
    </>
  );
}

// ——— 1:1s ———————————————————————————————————————————————————————————
export function OneOnOnes({ future, past, meetings, people, prepare, show, label, time }) {
  const done = meetings.filter((m) => m.finished).sort((a, b) => b.date.localeCompare(a.date));
  const block = (title, rows, kind, i, empty) => (
    <section className="card listCard rise" style={{ "--i": i }} aria-label={title}>
      <div className="cardHead">
        <h2>
          {title}
          <span className="count">{rows.length}</span>
        </h2>
      </div>
      {rows.length ? (
        <div className="numbered">
          {rows.map((m, n) => (
            <div className="numRow" key={m.id}>
              <span className="mono">{String(n + 1).padStart(2, "0")}</span>
              <Avatar name={people[m.person].name} size={32} />
              <button className="numMain row" onClick={() => prepare(m)}>
                <span>
                  <b>{people[m.person].name}</b>
                  <small>
                    {label(m.date)} · {time(m.start)} · {m.minutes} min
                    {Number(m.repeat) > 0 && <> · {m.repeat === "7" ? "Weekly" : "Fortnightly"}</>}
                  </small>
                </span>
                <span className="chip" data-tone={kind === "done" ? "green" : kind === "past" ? "amber" : m.brief ? "blue" : "grey"}>
                  {m.finished ? "Recap" : m.brief ? "Open brief" : kind === "past" ? "Record outcome" : "Prepare"}
                </span>
              </button>
              {kind === "future" && (
                <button
                  className="miniAI"
                  aria-label={"Prep brief for " + people[m.person].name}
                  onClick={() => show("prepbrief", m.person)}
                >
                  <FileText />
                  <span>Brief</span>
                </button>
              )}
            </div>
          ))}
        </div>
      ) : (
        <p className="empty">{empty}</p>
      )}
    </section>
  );
  return (
    <div className="stack">
      {block("Upcoming", future, "future", 1, "No upcoming meetings.")}
      {past.length > 0 && block("Awaiting outcome", past, "past", 2, "")}
      {block("Completed", done, "done", 3, "Completed conversations will appear here.")}
    </div>
  );
}

// ——— Prep brief (modal body) ——————————————————————————————————————
export function PrepBrief({ ai, snapshot, person, today, meetings, prepare, show, inbox, revision }) {
  const brief = useMemo(() => ai.prepBrief(snapshot, person, today), [ai, snapshot, person, today]);
  const [model, setModel] = useState(null);
  const [copied, setCopied] = useState(false);
  const meeting = meetings.find((m) => m.id === brief?.meeting);
  useEffect(() => {
    // Server coaching, when enabled, rewrites the opening from the same
    // meeting's confirmed context. Notes never leave the device.
    if (!meeting || !inbox?.pilot || !inbox?.serverCoach) return;
    let live = true;
    inbox
      .coach({ source: meeting.id, revision, kind: "prep", input: "", technique: brief.technique, deeper: false })
      .then((data) => live && data?.suggestion?.opening && setModel(data))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [meeting?.id]);
  if (!brief) return <p className="empty">Add this person to prepare a brief.</p>;
  const opening = model?.suggestion?.opening || brief.opening;
  return (
    <div className="brief">
      <div className="briefHead">
        <Avatar name={brief.name} size={44} />
        <div>
          <b>{brief.name}</b>
          <small>
            {brief.role} · {brief.when ? "1:1 " + brief.when : "No 1:1 booked"}
          </small>
        </div>
        <span className="sourceTag" data-source={model ? "model" : "device"}>
          {model ? "AI · " + model.label : "On this device · private"}
        </span>
      </div>
      <h3 className="briefTitle">{brief.headline}</h3>
      {brief.since.length > 0 && (
        <div className="briefBlock">
          <h4>Since last time</h4>
          <ul className="ticks">
            {brief.since.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ul>
        </div>
      )}
      {brief.commitments.length > 0 && (
        <div className="briefBlock">
          <h4>Open commitments</h4>
          {brief.commitments.map((c) => (
            <div className="briefCommit" key={c.id}>
              <span>{c.text}</span>
              <span className="chip" data-tone={c.late ? "red" : "grey"}>
                {c.owner} · {c.status}
              </span>
            </div>
          ))}
        </div>
      )}
      <div className="briefBlock">
        <h4>Talk about</h4>
        <ol className="topics">
          {brief.topics.map((t, i) => (
            <li key={i}>
              <span className="mono">{String(i + 1).padStart(2, "0")}</span>
              {model && i === 0 && model.suggestion.topic ? model.suggestion.topic : t}
            </li>
          ))}
        </ol>
      </div>
      <div className="quote">
        <span className="eyebrow">
          <Mascot size={18} /> Suggested opening
        </span>
        <p>{opening}</p>
        <div className="quoteActions">
          {meeting ? (
            <button className="blue small" onClick={() => prepare(meeting, false, opening, brief.technique)}>
              Use this opening
              <span className="orb">
                <ArrowRight />
              </span>
            </button>
          ) : (
            <button className="blue small" onClick={() => show("new", person)}>
              Book a 1:1
            </button>
          )}
          <button
            className="ghost small"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(opening);
                setCopied(true);
              } catch {
                setCopied(false);
              }
            }}
          >
            {copied ? <Check /> : <Copy />}
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
      </div>
      <div className="briefBlock">
        <h4>Good questions</h4>
        <ul className="ticks">
          {brief.questions.map((q, i) => (
            <li key={i}>{model && i === 0 && model.suggestion.question ? model.suggestion.question : q}</li>
          ))}
        </ul>
      </div>
      <p className="privacy">
        <Lock /> Built from your private notes, commitments and updates. Nothing is sent to {brief.name.split(" ")[0]}.
      </p>
    </div>
  );
}

// ——— Notes → follow-ups ————————————————————————————————————————————
export function NotesToFollowups({ ai, snapshot, people, today, save, tasks, open: initial, onDone }) {
  const [open, setOpen] = useState(!!initial);
  const [notes, setNotes] = useState("");
  const [who, setWho] = useState("");
  const [items, setItems] = useState(null);
  const [saved, setSaved] = useState("");
  const example =
    "Good chat about the onboarding handoff. Maya will send the revised copy to Design by Friday. I'll find a second reviewer tomorrow. Daniel needs to update the rollout doc next week.";
  function extract() {
    const found = ai.notes(notes, snapshot, today, who === "" ? null : Number(who));
    setItems(found.map((f) => ({ ...f, keep: true, person: f.person ?? (who === "" ? null : Number(who)) })));
    setSaved("");
  }
  const ready = items?.filter((i) => i.keep && i.text.trim() && i.person !== null && i.date);
  if (!open)
    return (
      <button className="notesLauncher card rise" style={{ "--i": 1 }} onClick={() => setOpen(true)}>
        <Pixel name="notes" className="launchGlyph" />
        <span>
          <b>Turn 1:1 notes into follow-ups</b>
          <small>Paste your notes. Performance OS finds each commitment, its owner and date for you to review.</small>
        </span>
        <span className="roundGo">
          <ArrowRight />
        </span>
      </button>
    );
  return (
    <section className="card notesTool rise" style={{ "--i": 1 }} aria-label="Notes to follow-ups">
      <div className="cardHead">
        <h2>
          <Pixel name="notes" />
          Notes to follow-ups
        </h2>
        <button className="iconBtn" aria-label="Close notes tool" onClick={() => setOpen(false)}>
          <X />
        </button>
      </div>
      <p className="sub">Runs on this device. Your notes are not saved; only the follow-ups you add.</p>
      <div className="notesGrid">
        <label>
          1:1 notes
          <textarea
            value={notes}
            maxLength={4000}
            rows={5}
            placeholder="e.g. Maya will send the revised copy by Friday. I'll find a reviewer tomorrow."
            onChange={(e) => setNotes(e.target.value)}
          />
        </label>
        <div className="notesSide">
          <label>
            About
            <select value={who} onChange={(e) => setWho(e.target.value)}>
              <option value="">Detect from notes</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <button className="blue" disabled={!notes.trim()} onClick={extract}>
            Find follow-ups
          </button>
          <button className="ghost small" onClick={() => setNotes(example)}>
            Use example notes
          </button>
        </div>
      </div>
      {items && (
        <div className="proposals pop">
          {!items.length && <p className="empty">No clear commitments found. Try phrasing like “Maya will … by Friday”.</p>}
          {items.map((item, n) => {
            const set = (patch) => setItems(items.map((x, i) => (i === n ? { ...x, ...patch } : x)));
            return (
              <div className="proposal" key={item.key} data-off={!item.keep}>
                <input
                  type="checkbox"
                  aria-label={"Include " + item.text}
                  checked={item.keep}
                  onChange={(e) => set({ keep: e.target.checked })}
                />
                <div className="proposalBody">
                  <input
                    aria-label="Follow-up"
                    value={item.text}
                    maxLength={500}
                    onChange={(e) => set({ text: e.target.value })}
                  />
                  <div className="proposalMeta">
                    <select
                      aria-label="Person"
                      value={item.person ?? ""}
                      onChange={(e) => set({ person: e.target.value === "" ? null : Number(e.target.value) })}
                    >
                      <option value="">Choose person</option>
                      {people.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                    <select aria-label="Owner" value={item.owner} onChange={(e) => set({ owner: e.target.value })}>
                      <option value="Me">Owner · Me</option>
                      <option value="Report">Owner · Them</option>
                    </select>
                    <input type="date" aria-label="Due date" value={item.date} onChange={(e) => set({ date: e.target.value, guessed: false })} />
                    {item.guessed && <span className="chip" data-tone="amber">Date guessed</span>}
                  </div>
                  <small className="from">From: “{item.source}”</small>
                </div>
              </div>
            );
          })}
          {items.length > 0 && (
            <div className="proposalFoot">
              <span className="muted">{saved || (ready.length ? "Review, then add." : "Choose a person for each follow-up.")}</span>
              <button
                className="blue"
                disabled={!ready.length}
                onClick={() => {
                  save({
                    tasks: [
                      ...ready.map((i) => ({
                        id: crypto.randomUUID(),
                        text: i.text.trim(),
                        person: i.person,
                        owner: i.owner,
                        date: i.date,
                      })),
                      ...tasks,
                    ],
                  });
                  setSaved("Added " + ready.length + " follow-up" + (ready.length === 1 ? "" : "s") + ".");
                  setItems(null);
                  setNotes("");
                  onDone?.();
                }}
              >
                Add {ready.length || ""} follow-up{ready.length === 1 ? "" : "s"}
              </button>
            </div>
          )}
        </div>
      )}
      {saved && !items && (
        <p className="calm" role="status">
          <Check /> {saved}
        </p>
      )}
    </section>
  );
}

// ——— Connections (demo) ———————————————————————————————————————————————
export function ConnectionsPage({ openSandbox, space }) {
  return (
    <div className="stack">
      <section className="card connectHero rise" style={{ "--i": 1 }}>
        <div className="hero-sky" aria-hidden="true">
          <span className="grain" />
        </div>
        <div className="connectCopy">
          <span className="hero-eyebrow">Slack</span>
          <h2>Bring Performance OS into Slack</h2>
          <p>
            Prep, rehearsal, follow-ups and your weekly digest, in a private DM and on App Home. Your team never sees
            your coaching notes.
          </p>
          <div className="focusActions">
            <button className="blue slackBtn" onClick={openSandbox}>
              <SlackMark />
              {space ? "Manage Slack" : "Add to Slack"}
              <span className="orb">
                <ArrowRight />
              </span>
            </button>
            <span className="muted">{space ? "" : "Demo: opens a fictional Slack sandbox. Nothing is sent."}</span>
          </div>
        </div>
        <div className="slackPreview" aria-hidden="true">
          <div className="spHead">
            <Mascot size={22} />
            <b>Performance OS</b>
            <span>APP</span>
          </div>
          <p className="spTitle">Good morning, Alex.</p>
          <p className="spSub">Maya’s 1:1 is at 10:30. Your brief is ready.</p>
          <div className="spCard">
            <span className="chip" data-tone="amber">Do this next</span>
            <p>“What’s holding the handoff up, and what could I take off your plate?”</p>
            <div className="spButtons">
              <span className="spPrimary">Open brief</span>
              <span>Rehearse</span>
            </div>
          </div>
        </div>
      </section>
      <div className="threeUp">
        {[
          ["calendar", "Prep before every 1:1", "A private brief lands in your DM 30 minutes before, built from past notes and open commitments."],
          ["chat", "Rehearse in a DM", "Practise the opening line with a realistic reply before the real conversation."],
          ["flag", "Close the loop after each 1:1", "Confirm the action, owner and date. Reminders go only to you."],
        ].map(([icon, title, text], i) => (
          <div className="card mini rise" style={{ "--i": 2 + i }} key={title}>
            <Pixel name={icon} className="miniGlyph" />
            <b>{title}</b>
            <p>{text}</p>
          </div>
        ))}
      </div>
      <section className="card rise privacyCard" style={{ "--i": 5 }}>
        <Lock />
        <div>
          <b>Only what you approve</b>
          <p>
            Uses only the permissions you approve. No channel history, no workspace-wide reading, no messages to your team
            without your review. Each manager’s coaching data is private to them.
          </p>
        </div>
      </section>
    </div>
  );
}
export function SlackMark() {
  return (
    <svg viewBox="0 0 24 24" className="slackMark" aria-hidden="true">
      <rect x="9" y="2" width="4" height="9" rx="2" fill="#36c5f0" />
      <rect x="2" y="11" width="9" height="4" rx="2" fill="#2eb67d" />
      <rect x="11" y="13" width="4" height="9" rx="2" fill="#ecb22e" />
      <rect x="13" y="9" width="9" height="4" rx="2" fill="#e01e5a" />
    </svg>
  );
}
