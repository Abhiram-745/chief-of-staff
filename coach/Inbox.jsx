import React, { useCallback, useEffect, useRef, useState } from "react";
import { scripted } from "./scripted.js";
import { art } from "../Artwork.jsx";
import { ArrowRight, LockKeyhole } from "../icons/lucide";
import { playbook } from "../supabase/functions/_shared/pilot.js";
import { Assistant } from "./Assistant.jsx";
import { Preferences, browserZone, wallTime } from "./Preferences.jsx";

const stamp = (value, timeZone) =>
  new Date(value).toLocaleString(undefined, {
    timeZone,
    dateStyle: "medium",
    timeStyle: "short",
  }) +
  " · " +
  timeZone;
const ownerName = (owner, name) => (owner === "Me" ? "Me" : name);

// Read-only refresh. Nothing in this component drives the delivery clock.
export function usePrivateInbox(client, target, snapshot) {
  const serverCoach = import.meta.env.VITE_SERVER_COACH_ENABLED === "true";
  const [rows, setRows] = useState(null);
  const [preferences, setPreferences] = useState(null);
  const [pilot, setPilot] = useState(false);
  const [error, setError] = useState(false);
  const sequence = useRef(0);
  const refresh = useCallback(async () => {
    if (!target) return;
    const call = ++sequence.current;
    try {
      const [{ data, error }, access] = await Promise.all([
        client.rpc("coach_inbox", { target }),
        client.rpc("pilot_access", { target }),
      ]);
      if (error) throw error;
      if (access.error && access.error.code !== "PGRST202") throw access.error;
      if (!Array.isArray(data)) throw Error();
      const prefs =
        access.data === true
          ? await client.rpc("coach_preferences", { target })
          : null;
      if (prefs?.error) throw prefs.error;
      if (call === sequence.current) {
        setRows(data);
        setPreferences(prefs?.data || null);
        setPilot(access.data === true);
        setError(false);
      }
    } catch (err) {
      if (call === sequence.current) {
        setRows(null);
        setPilot(false);
        setPreferences(null);
        setError(err?.code === "PGRST202" ? "unavailable" : true);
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
    window.addEventListener("focus", check);
    const interval = setInterval(check, 30000);
    return () => {
      sequence.current++;
      clearInterval(interval);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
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
  async function coach(request) {
    if (!pilot) throw Error();
    if (!serverCoach)
      return scripted(
        request,
        snapshot,
        wallTime(preferences?.zone || browserZone).slice(0, 10),
      );
    const { data, error } = await client.functions.invoke("slack/coach", {
      body: { ...request, target },
      timeout: 25000,
    });
    if (error || !data) throw Error();
    return data;
  }
  async function preferencesSave(settings) {
    const { data, error } = await client.rpc("coach_preferences", {
      target,
      settings,
    });
    if (error || !data) throw Error();
    sequence.current++;
    setPreferences(data);
    return data;
  }
  return {
    rows,
    pilot,
    preferences,
    preferencesSave,
    serverCoach,
    coach,
    error,
    refresh,
    command,
    unread: new Set(
      rows
        ?.filter((r) => r.delivered && !r.opened)
        .map((r) => r.digestDay || r.kind + ":" + r.source),
    ).size,
  };
}

export function InboxNotice({ inbox, open }) {
  if (!inbox.unread) return null;
  const first = inbox.rows.find((r) => r.delivered && !r.opened);
  const title =
    inbox.unread > 1
      ? inbox.unread + " new coach notifications"
      : first.digestDay
        ? "Your daily digest is ready"
        : first.kind === "brief"
          ? "Your 1:1 brief is ready"
          : "You have a private reminder";
  return (
    <div className="coachEntry" role="status">
      <button onClick={open}>
        {art(first.kind === "brief" ? "notes" : "calendar")}
        <span>
          <b>{title}</b>
          <small>Review privately</small>
        </span>
        <ArrowRight />
      </button>
    </div>
  );
}

export function canScheduleReminder(t, meetings, rows, zone = browserZone) {
  return (
    rows &&
    !t.done &&
    t.meetingId &&
    !rows.some((r) => r.kind === "reminder" && r.source === t.id) &&
    t.date >= wallTime(zone).slice(0, 10) &&
    meetings.some(
      (m) => m.finished && m.id === t.meetingId && m.person === t.person,
    )
  );
}

function Schedule({
  inbox,
  kind,
  items,
  people,
  meetings,
  revision,
  onSubmit,
  focused,
}) {
  const brief = kind === "brief";
  const [id, select] = useState("");
  const [source, applied] = useState(null);
  const zone = inbox.preferences?.zone || browserZone;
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
    <details className="inboxSetup" open={focused}>
      <summary>
        {brief ? "Schedule a private brief" : "Schedule a reminder"}
      </summary>
      {!focused && (
        <label>
          {brief ? "Upcoming 1:1" : "Agreed follow-up"}
          <select
            value={item.id}
            onChange={(e) => {
              select(e.target.value);
              applied(null);
            }}
          >
            {items.map((i) => (
              <option key={i.id} value={i.id}>
                {people[i.person].name} ·{" "}
                {brief ? i.date + " " + i.start : i.text}
              </option>
            ))}
          </select>
        </label>
      )}
      <form
        onInput={(e) => e.target.setCustomValidity("")}
        key={item.id}
        onSubmit={(e) => {
          e.preventDefault();
          const fields = Object.fromEntries(new FormData(e.currentTarget));
          const form = e.currentTarget.elements;
          if (brief) {
            fields.question = fields.question.trim();
            fields.commitment = fields.commitment.trim();
            if (!fields.commitment) {
              form.commitment.setCustomValidity("Enter the agreed commitment.");
              return form.commitment.reportValidity();
            }
            if (fields.question.length < 2 || !fields.question.endsWith("?")) {
              form.question.setCustomValidity(
                "Write an open question ending in a question mark.",
              );
              return form.question.reportValidity();
            }
          } else if (item.date + "T" + fields.time <= wallTime(zone)) {
            form.time.setCustomValidity("Choose a time later today.");
            return form.time.reportValidity();
          }
          onSubmit(kind, item.id, "schedule", {
            ...fields,
            ...source,
            version: inbox.preferences?.version,
            zone,
            confirmed: true,
            revision,
          });
        }}
      >
        {brief ? (
          <>
            <p>
              Get one private brief 30 minutes before this 1:1. If it starts
              sooner, the next check will deliver it.
            </p>
            <Assistant
              {...{ inbox, revision }}
              meeting={item}
              mode="schedule"
              onApply={applied}
            />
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
            {inbox.pilot && (
              <label>
                Opening to deliver
                <textarea
                  name="opening"
                  maxLength={600}
                  placeholder="Optional · leave blank for a playbook opening"
                />
              </label>
            )}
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
              {item.owner === "Me" && (
                <>
                  1:1 · {name}
                  <br />
                </>
              )}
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
  reminderId,
  revision,
  people,
  meetings,
  tasks,
  prepare,
  show,
}) {
  const { rows, error, refresh, command, preferences } = inbox;
  const zone = preferences?.zone || browserZone;
  const [pending, busy] = useState(false);
  const [focus, setFocus] = useState(reminderId);
  const [notice, inform] = useState("");
  const [failure, warn] = useState(false);
  useEffect(() => {
    refresh();
  }, [refresh]);
  async function run(kind, source, operation, details) {
    if (pending) return;
    busy(true);
    warn(false);
    inform("");
    try {
      await command(kind, source, operation, details);
      if (operation === "schedule") {
        setFocus(null);
        inform(
          kind === "brief"
            ? "Private brief scheduled."
            : "Private reminder scheduled.",
        );
      }
    } catch {
      warn(true);
    } finally {
      busy(false);
    }
  }
  if (error === "unavailable")
    return (
      <p role="status">
        The coach inbox isn’t enabled in this workspace yet. You can still
        prepare 1:1s and manage follow-ups from Today.
      </p>
    );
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
        m.date + "T" + m.start > wallTime(zone) &&
        available("brief", m.id),
    )
    .sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
  const actions = tasks.filter((t) =>
    canScheduleReminder(t, meetings, rows, zone),
  );
  const selected = actions.find((t) => t.id === focus);
  const header = (
    <>
      <div className="line">
        <small>
          <LockKeyhole /> Only you ·{" "}
          {preferences?.paused ? "Paused" : preferences?.zone || "In-app"}
        </small>
        <button onClick={refresh}>Refresh</button>
      </div>
      {preferences && <Preferences inbox={inbox} />}
      {notice && (
        <p role="status" className="inboxSuccess">
          {notice}
        </p>
      )}
      {failure && (
        <p role="alert">
          Couldn’t save that change. Refresh the inbox or reload the workspace
          to review the latest agreement.
        </p>
      )}
    </>
  );
  if (focus)
    return (
      <div className="privateInbox">
        {header}
        <fieldset disabled={pending} className="coachFields">
          {selected ? (
            <Schedule
              focused
              kind="reminder"
              items={[selected]}
              {...{ people, meetings, revision, inbox }}
              onSubmit={run}
            />
          ) : (
            <p>This follow-up is no longer available for scheduling.</p>
          )}
          <button
            onClick={() => {
              setFocus(null);
              warn(false);
            }}
          >
            View all notifications
          </button>
        </fieldset>
      </div>
    );
  return (
    <div className="privateInbox">
      {header}
      <fieldset disabled={pending} className="coachFields">
        {delivered.map((r, i) => {
          const brief = r.kind === "brief";
          const method = playbook[r.inputs.technique] || playbook.blocker;
          const meeting = brief && meetings.find((m) => m.id === r.source);
          const task = !brief && tasks.find((t) => t.id === r.source);
          return (
            <React.Fragment key={r.kind + r.source}>
              {r.digestDay && r.digestDay !== delivered[i - 1]?.digestDay && (
                <h3>Daily digest · {r.digestDay}</h3>
              )}
              <div
                className="coachBox"
                data-notification={r.kind}
                data-unread={!r.opened}
                key={r.kind + r.source}
              >
                <small>
                  {!r.opened && <b>New · </b>}
                  {stamp(r.delivered, r.zone)}
                </small>
                <h3>
                  {brief ? "1:1 brief" : "Private reminder"} · {r.name}
                </h3>
                {brief && (
                  <>
                    <small>
                      {r.inputs.origin === "openai"
                        ? "AI-assisted · reviewed"
                        : r.inputs.origin === "demo"
                          ? "Scripted suggestion"
                          : "Playbook"}{" "}
                      · {method.title}
                    </small>
                    {r.inputs.goal && (
                      <p>
                        <b>Recorded goal</b>
                        <br />
                        {r.inputs.goal}
                      </p>
                    )}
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
                  <small>{method.next}</small>
                ) : (
                  <small>
                    Owner · {ownerName(r.inputs.owner, r.name)} · Due{" "}
                    {stamp(r.due, r.zone)}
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
                      onClick={() =>
                        show("task", task.person, { task: task.id })
                      }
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
            </React.Fragment>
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
          {...{ people, meetings, revision, inbox }}
          onSubmit={run}
        />
        <Schedule
          key={JSON.stringify(actions.map((t) => t.id))}
          kind="reminder"
          items={actions}
          {...{ people, meetings, revision, inbox }}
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
              {r.status === "pending" && r.snoozed ? "Snoozed" : r.status} ·{" "}
              {stamp(r.snoozed || r.due, r.zone)}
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
                {r.status === "pending" && !r.snoozed && (
                  <button onClick={() => run(r.kind, r.source, "snooze")}>
                    Snooze 15 min
                  </button>
                )}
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
