import React, { useState, useEffect } from "react";
import { ArrowRight, LockKeyhole, Check } from "../icons/lucide";
import { art } from "../Artwork.jsx";
import { demoScope, exampleNotes, localMinute, propose } from "./loop.js";
import { rehearse } from "./rehearsal.js";
import { createSession } from "./session.js";
import "./coach.css";

function stamp(value) {
  return new Date(value).toLocaleString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function useDemoCoach(enabled) {
  const [session] = useState(() => {
    if (!enabled) return null;
    let storage;
    try {
      storage = window.sessionStorage;
    } catch {}
    return createSession(demoScope, storage);
  });
  const [snapshot, set] = useState(() => session?.dispatch());
  const send = (command) => set(session.dispatch(command));
  useEffect(() => {
    if (
      !enabled ||
      !session ||
      !snapshot.state ||
      snapshot.state.completedAt ||
      snapshot.state.reminder ||
      snapshot.state.paused
    )
      return;
    const { event, action, brief } = snapshot.state;
    const target =
      action?.dueAt ?? (brief ? event.endsAt : event.startsAt - 30 * 60000);
    const tick = () => set(session.dispatch());
    const wait = target - session.now();
    const timeout =
      target > snapshot.now
        ? window.setTimeout(tick, Math.min(2147483647, Math.max(0, wait)))
        : null;
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("pageshow", tick);
    return () => {
      window.clearTimeout(timeout);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("pageshow", tick);
    };
  }, [enabled, session, snapshot]);
  if (!enabled || !session) return null;
  return { ...snapshot, send, now: session.now() };
}

export function CoachEntry({ coach, open }) {
  const { state: s, now } = coach;
  const due = s?.reminder && !s.completedAt;
  const message = !s
    ? "Try private coach"
    : s.completedAt
      ? "Follow-up complete"
      : s.paused
        ? "Coach paused"
        : due
          ? "Private reminder"
          : s.action
            ? "One reminder scheduled"
            : now >= s.event.endsAt
              ? "Capture the outcome"
              : "Your 1:1 brief is ready";
  const detail = !s
    ? "Practise one fictional 1:1 with Maya, from prep to follow-up."
    : s.completedAt
      ? "Review your agreement with Maya."
      : s.paused
        ? "Resume when you’re ready."
        : s.action
          ? s.action.text +
            " · " +
            s.action.owner +
            " · " +
            stamp(s.action.dueAt)
          : "Maya Chen · " + stamp(s.event.startsAt);
  return (
    <div role="status" className="coachEntry">
      <button onClick={open} aria-label={message}>
        {art(due ? "calendar" : "chat")}
        <span>
          <b>{message}</b>
          <small>{detail}</small>
        </span>
        <ArrowRight />
      </button>
    </div>
  );
}

function Rehearsal({ brief }) {
  const [line, write] = useState(brief.opening);
  const [response, set] = useState(null);
  return (
    <div className="coachBox">
      <label>
        Practise your opening
        <textarea
          value={line}
          maxLength={600}
          spellCheck={false}
          rows={4}
          onChange={(e) => {
            write(e.target.value);
            set(null);
          }}
        />
      </label>
      <button
        className="outline"
        disabled={!line.trim()}
        onClick={() => set(rehearse(line))}
      >
        Rehearse with Maya
      </button>
      {response && (
        <div role="status">
          <h3>Maya · simulated reply</h3>
          <p>{response.reply}</p>
          <b>Coach</b>
          <p>{response.tip}</p>
        </div>
      )}
    </div>
  );
}

function Outcome({ coach }) {
  const [notes, write] = useState("");
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState("");
  if (!draft)
    return (
      <>
        <h3>What did you agree?</h3>
        <p>
          Your notes stay in this dialog. Include a name, action and time. Use
          fictional details only.
        </p>
        <button className="outline" onClick={() => write(exampleNotes)}>
          Use sample notes
        </button>
        <label>
          Meeting notes
          <textarea
            spellCheck={false}
            rows={4}
            maxLength={1500}
            value={notes}
            onChange={(e) => write(e.target.value)}
            placeholder={exampleNotes}
          />
        </label>
        <button
          className="blue"
          disabled={!notes.trim()}
          onClick={() => setDraft(propose(notes, coach.now))}
        >
          Propose follow-up
        </button>
      </>
    );
  return (
    <form
      autoComplete="off"
      onSubmit={(e) => {
        e.preventDefault();
        const proposal = Object.fromEntries(new FormData(e.currentTarget));
        try {
          coach.send({ type: "confirm", proposal });
        } catch {
          setError("Check the action, owner and future local time.");
        }
      }}
    >
      <h3>Proposed follow-up</h3>
      <p>
        {draft.text
          ? "Check the details against your agreement."
          : "I couldn’t identify one clear agreement. Fill in the details or revise your notes."}{" "}
        Nothing is scheduled yet.
      </p>
      <label>
        Action
        <textarea
          rows={2}
          spellCheck={false}
          name="text"
          required
          maxLength={500}
          defaultValue={draft.text}
        />
      </label>
      <label>
        Owner
        <select name="owner" required defaultValue={draft.owner}>
          <option value="">Choose an owner</option>
          <option>Me</option>
          <option>Maya</option>
        </select>
      </label>
      <label>
        Remind me at · local demo time
        <input
          type="datetime-local"
          required
          name="when"
          min={localMinute(coach.now + 60000)}
          defaultValue={draft.when}
        />
      </label>
      <p>Only you will see this reminder, even if Maya owns the action.</p>
      {error && <p role="alert">{error}</p>}
      <div className="controls">
        <button className="blue">Confirm & schedule</button>
        <button
          type="button"
          onClick={() => {
            setDraft(null);
            setError("");
          }}
        >
          Back to notes
        </button>
      </div>
    </form>
  );
}

export function CoachPanel({ coach }) {
  const { state: s, send, now, transient } = coach;
  if (!s)
    return (
      <div className="coach">
        <div className="coachByline">
          <LockKeyhole />
          Private demo · Scripted, no live AI
        </div>
        <h3>Maya Chen · Onboarding handoff</h3>
        <p>
          Try a fictional 1:1 starting in 20 minutes. I’ll prepare one brief in
          the half hour before you meet. Rehearse here and decide what to take
          forward.
        </p>
        <p>
          I’ll only schedule a reminder if you confirm a follow-up. It appears
          in this tab while open or when you return. No Slack messages or
          recording.
        </p>
        <button
          className="blue"
          onClick={() =>
            send({
              type: "enable",
              startsAt: Math.ceil((now + 20 * 60000) / 60000) * 60000,
            })
          }
        >
          Enable for this 1:1
        </button>
      </div>
    );
  const { event, brief, action, reminder, paused, completedAt } = s;
  return (
    <div className="coach">
      <div className="coachByline">
        <LockKeyhole />
        Private demo · Scripted, no live AI
      </div>
      <small>Demo time · {stamp(now)} · Local</small>
      {transient && (
        <p role="alert">Tab storage unavailable. Keep this page open.</p>
      )}
      {!completedAt && !reminder && (
        <button
          className="pauseCoach"
          onClick={() => send({ type: paused ? "resume" : "pause" })}
        >
          {paused ? "Resume coach" : "Pause coach"}
        </button>
      )}
      {paused && !completedAt && (
        <p role="status">
          Paused. Any due reminder will wait until you resume.
        </p>
      )}
      {action ? (
        <div className="coachBox">
          <h3>
            {completedAt
              ? "Follow-up complete"
              : reminder
                ? "Private reminder"
                : "Follow-up confirmed"}
          </h3>
          <b>{action.text}</b>
          <p>
            Owner · {action.owner}
            <br />
            Due · {stamp(action.dueAt)}
          </p>
          {!completedAt && (
            <div className="controls">
              <button
                className="blue"
                onClick={() => send({ type: "complete" })}
              >
                <Check />
                Mark done
              </button>
              {!reminder && (
                <button
                  className="outline"
                  onClick={() => send({ type: "advance" })}
                >
                  Jump to due time
                </button>
              )}
            </div>
          )}
          {!completedAt && !reminder && (
            <small>
              Jump advances only this simulation. Otherwise the tab checks at
              the agreed time.
            </small>
          )}
        </div>
      ) : now >= event.endsAt ? (
        <fieldset disabled={paused} className="coachFields">
          <Outcome coach={coach} />
        </fieldset>
      ) : brief ? (
        <fieldset disabled={paused} className="coachFields">
          <div data-brief={brief.id}>
            <h3>Maya Chen · {stamp(event.startsAt)}</h3>
            <p>
              <b>Playbook · {brief.skill}</b>
              <br />
              {brief.close}
            </p>
            <b>Confirmed · {brief.commitment.source}</b>
            <p>{brief.commitment.text}</p>
            <b>{brief.observation.source}</b>
            <p>{brief.observation.question}</p>
          </div>
          <Rehearsal brief={brief} />
          <button className="blue" onClick={() => send({ type: "advance" })}>
            Finish sample 1:1 <ArrowRight />
          </button>
          <small>Moves the demo clock to the end of this meeting.</small>
        </fieldset>
      ) : null}
      {(completedAt || paused) && (
        <button className="clearCoach" onClick={() => send({ type: "reset" })}>
          Clear this practice session
        </button>
      )}
    </div>
  );
}
