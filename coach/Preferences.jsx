import React, { useState } from "react";
import { Techniques } from "./Assistant.jsx";

export const browserZone =
  Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
const zones = [
  ...new Set([
    "UTC",
    browserZone,
    ...(Intl.supportedValuesOf?.("timeZone") || []),
  ]),
];
export function wallTime(zone) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date());
  const { year, month, day, hour, minute } = Object.fromEntries(
    parts.map((p) => [p.type, p.value]),
  );
  return year + "-" + month + "-" + day + "T" + hour + ":" + minute;
}

export function Preferences({ inbox }) {
  const p = inbox.preferences;
  const [value, set] = useState({ ...p, zone: p.zone || browserZone });
  const [pending, busy] = useState(false);
  const [notice, inform] = useState("");
  const change = (name, v) => {
    set({ ...value, [name]: v });
    inform("");
  };
  async function save(e) {
    e.preventDefault();
    if (value.quiet && value.begins === value.ends)
      return inform("Choose different start and end times.");
    busy(true);
    inform("");
    try {
      const result = await inbox.preferencesSave(value);
      set(result);
      inform("Preferences saved.");
    } catch {
      inform("Couldn’t save preferences. Refresh to check for changes.");
    } finally {
      busy(false);
    }
  }
  const toggle = (name, title) => (
    <label className="shareField">
      <input
        type="checkbox"
        checked={value[name]}
        onChange={(e) => change(name, e.target.checked)}
      />
      {title}
    </label>
  );
  const time = (name, title) => (
    <label>
      {title}
      <input
        type="time"
        required
        value={value[name]}
        onChange={(e) => change(name, e.target.value)}
      />
    </label>
  );
  return (
    <details className="inboxSetup deliverySettings">
      <summary>Delivery preferences</summary>
      <p>
        Quiet hours and pause apply to private Slack cards, briefs and
        reminders. Briefs and reminders stay in your private inbox.
      </p>
      <form onSubmit={save}>
        <fieldset className="coachFields" disabled={pending}>
          <Techniques
            value={value.technique}
            onChange={(id) => change("technique", id)}
          />
          <label>
            Time zone
            <select
              value={value.zone}
              onChange={(e) => change("zone", e.target.value)}
            >
              {[...new Set([...zones, value.zone])].map((z) => (
                <option key={z}>{z}</option>
              ))}
            </select>
          </label>
          <small>
            Existing schedules keep their original times. Quiet hours and
            digests follow this time zone.
          </small>
          {toggle("quiet", "Use quiet hours")}
          {value.quiet && (
            <div className="pilotTimes">
              {time("begins", "From")}
              {time("ends", "Until")}
            </div>
          )}
          {toggle("digest", "Group reminders in a daily digest")}
          {value.digest && time("digestAt", "Digest time")}
          {toggle("paused", "Pause all deliveries")}
          <small>
            Delayed reminders wait for the next available time. Briefs expire
            when the meeting starts.
          </small>
          <button className="blue">
            {pending ? "Saving…" : "Save preferences"}
          </button>
          {notice && <p role="status">{notice}</p>}
        </fieldset>
      </form>
    </details>
  );
}
