import React, { useCallback, useEffect, useRef, useState } from "react";
import { LockKeyhole } from "lucide-react";
import { exercises } from "./playbook.js";

const blocker = exercises.find(([id]) => id === "blocker");
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const stamp = (value) =>
  new Date(value).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
const ownerName = (owner, name) => (owner === "Me" ? "Me" : name);

// Read-only refresh. Nothing in this component drives the delivery clock.
export function usePrivateInbox(client, target) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState(false);
  const sequence = useRef(0);
  const refresh = useCallback(async () => {
    if (!target) return;
    const call = ++sequence.current;
    try {
      const { data, error } = await client.rpc("coach_inbox", { target });
      if (error || !Array.isArray(data)) throw Error();
      if (call === sequence.current) {
        setRows(data);
        setError(false);
      }
    } catch {
      if (call === sequence.current) {
        setRows(null);
        setError(true);
      }
    }
  }, [client, target]);
  useEffect(() => {
    if (!target) return;
    refresh();
    const check = () => {
      if (!document.hidden) refresh();
    };
    document.addEventListener("visibilitychange", check);
    const interval = setInterval(check, 60000);
    return () => {
      sequence.current++;
      clearInterval(interval);
      document.removeEventListener("visibilitychange", check);
    };
  }, [target, refresh]);
  async function command(kind, source, operation, details = {}) {
    const { error } = await client.rpc("coach_command", {
      target,
      job_kind: kind,
      source,
      operation,
      details,
    });
    if (error) throw Error();
    await refresh();
  }
  return {
    rows,
    error,
    refresh,
    command,
    unread: rows?.filter((r) => r.delivered && !r.opened).length || 0,
  };
}

function Schedule({ kind, items, people, meetings, revision, onSubmit }) {
  const brief = kind === "brief";
  const [id, select] = useState("");
  const item = items.find((i) => i.id === id) || items[0];
  if (!item) return null;
  const name = people[item.person].name;
  const prior =
    brief &&
    meetings
      .filter(
        (m) => m.finished && m.person === item.person && m.date < item.date,
      )
      .sort((a, b) => (b.date + b.start).localeCompare(a.date + a.start))[0];
  return (
    <details className="inboxSetup">
      <summary>
        {brief ? "Schedule a private brief" : "Schedule a reminder"}
      </summary>
      <label>
        {brief ? "Upcoming 1:1" : "Agreed follow-up"}
        <select value={item.id} onChange={(e) => select(e.target.value)}>
          {items.map((i) => (
            <option key={i.id} value={i.id}>
              {people[i.person].name} ·{" "}
              {brief ? i.date + " " + i.start : i.text}
            </option>
          ))}
        </select>
      </label>
      <form
        key={item.id}
        onSubmit={(e) => {
          e.preventDefault();
          const fields = Object.fromEntries(new FormData(e.currentTarget));
          onSubmit(kind, item.id, "schedule", {
            ...fields,
            zone,
            confirmed: true,
            revision,
          });
        }}
      >
        {brief ? (
          <>
            <p>
              Get one scripted brief 30 minutes before this 1:1. If it starts
              sooner, the next check will prepare it.
            </p>
            <label>
              Confirmed prior commitment
              <textarea
                spellCheck={false}
                required
                name="commitment"
                maxLength={500}
                defaultValue={prior?.agreement || ""}
                placeholder="What did you agree last time?"
              />
            </label>
            <label>
              Open question
              <textarea
                spellCheck={false}
                required
                name="question"
                maxLength={500}
                placeholder="Is anything still waiting on a decision?"
              />
            </label>
            <small>
              End the question with a question mark. Only you can see this
              brief. Times use {zone}.
            </small>
            <label className="shareField">
              <input type="checkbox" required />I confirm this commitment was
              agreed.
            </label>
          </>
        ) : (
          <>
            <p>
              <b>{item.text}</b>
              <br />
              Owner · {ownerName(item.owner, name)}
              <br />
              Due · {item.date}
            </p>
            <label>
              Remind me at · {zone}
              <input type="time" required name="time" />
            </label>
            <p>
              Only you will receive this reminder. Changing the action, owner or
              date cancels the schedule.
            </p>
          </>
        )}
        <button className="blue">
          {brief ? "Enable private brief" : "Confirm reminder"}
        </button>
      </form>
    </details>
  );
}

export function PrivateInbox({
  inbox,
  revision,
  people,
  meetings,
  tasks,
  prepare,
  show,
}) {
  const { rows, error, refresh, command } = inbox;
  const [pending, busy] = useState(false);
  const [failure, warn] = useState(false);
  useEffect(() => {
    refresh();
  }, [refresh]);
  async function run(...args) {
    if (pending) return;
    busy(true);
    warn(false);
    try {
      await command(...args);
    } catch {
      warn(true);
    } finally {
      busy(false);
    }
  }
  if (error)
    return (
      <>
        <p role="alert">
          Your inbox is unavailable. Check your connection and workspace access.
        </p>
        <button onClick={refresh}>Retry</button>
      </>
    );
  if (!rows) return <p role="status">Loading private inbox…</p>;
  const delivered = rows.filter((r) => r.delivered);
  const schedules = rows.filter((r) => !r.delivered);
  const available = (kind, id) =>
    !rows.some((r) => r.kind === kind && r.source === id);
  const upcoming = meetings
    .filter(
      (m) =>
        !m.finished &&
        new Date(m.date + "T" + m.start) > new Date() &&
        available("brief", m.id),
    )
    .sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
  const actions = tasks.filter(
    (t) =>
      !t.done &&
      t.meetingId &&
      available("reminder", t.id) &&
      new Date(t.date + "T23:59:59") > new Date() &&
      meetings.some(
        (m) => m.finished && m.id === t.meetingId && m.person === t.person,
      ),
  );
  return (
    <div className="privateInbox">
      <div className="line">
        <small>
          <LockKeyhole /> Only you · In-app
        </small>
        <button onClick={refresh}>Refresh</button>
      </div>
      {failure && (
        <p role="alert">
          Couldn’t make that change. Check the time and question, or reload to
          review the latest agreement.
        </p>
      )}
      <fieldset disabled={pending} className="coachFields">
        {delivered.map((r) => {
          const brief = r.kind === "brief";
          const meeting = brief && meetings.find((m) => m.id === r.source);
          const task = !brief && tasks.find((t) => t.id === r.source);
          return (
            <div
              className="coachBox"
              data-notification={r.kind}
              key={r.kind + r.source}
            >
              <small>
                {!r.opened && <b>New · </b>}
                {stamp(r.delivered)}
              </small>
              <h3>
                {brief ? "1:1 brief" : "Private reminder"} · {r.name}
              </h3>
              {brief && (
                <>
                  <small>Scripted playbook · {blocker[1]}</small>
                  <p>
                    <b>Confirmed</b>
                    <br />
                    {r.inputs.commitment}
                  </p>
                  <p>
                    <b>Open question</b>
                    <br />
                    {r.inputs.question}
                  </p>
                  <b>Try opening with</b>
                </>
              )}
              <p>{r.message}</p>
              {brief ? (
                <small>{blocker[4]}</small>
              ) : (
                <small>
                  Owner · {ownerName(r.inputs.owner, r.name)} · Due{" "}
                  {stamp(r.due)}
                </small>
              )}
              <div className="controls">
                {meeting && !meeting.finished && (
                  <button
                    className="outline"
                    onClick={() => prepare(meeting, false, r.message)}
                  >
                    Open 1:1
                  </button>
                )}
                {task && !task.done && (
                  <button
                    className="outline"
                    onClick={() => show("task", task.person, { task: task.id })}
                  >
                    Open follow-up
                  </button>
                )}
                {!r.opened && (
                  <button onClick={() => run(r.kind, r.source, "read")}>
                    Mark read
                  </button>
                )}
              </div>
            </div>
          );
        })}
        {!delivered.length && (
          <p>
            No notifications yet. Choose a 1:1 or an agreed action below to opt
            in.
          </p>
        )}
        <h3>Schedules</h3>
        <Schedule
          key={JSON.stringify(upcoming.map((m) => m.id))}
          kind="brief"
          items={upcoming}
          {...{ people, meetings, revision }}
          onSubmit={run}
        />
        <Schedule
          key={JSON.stringify(actions.map((t) => t.id))}
          kind="reminder"
          items={actions}
          {...{ people, meetings, revision }}
          onSubmit={run}
        />
        {!actions.length && !upcoming.length && !schedules.length && (
          <p>
            Schedule a future 1:1 or record a follow-up with a future due time
            to get started.
          </p>
        )}
        {schedules.map((r) => (
          <div className="inboxSchedule" key={r.kind + r.source}>
            <b>{r.kind === "brief" ? "Brief for " + r.name : r.inputs.text}</b>
            <small>
              {r.status} · {stamp(r.due)}
              {r.kind === "reminder" &&
                " · Owner · " + ownerName(r.inputs.owner, r.name)}
            </small>
            {["pending", "paused"].includes(r.status) && (
              <div className="controls">
                <button
                  onClick={() =>
                    run(
                      r.kind,
                      r.source,
                      r.status === "paused" ? "resume" : "pause",
                    )
                  }
                >
                  {r.status === "paused" ? "Resume" : "Pause"}
                </button>
                <button
                  onClick={() => {
                    if (confirm("Cancel permanently for this item?"))
                      run(r.kind, r.source, "cancel");
                  }}
                >
                  Cancel schedule
                </button>
              </div>
            )}
          </div>
        ))}
      </fieldset>
    </div>
  );
}
