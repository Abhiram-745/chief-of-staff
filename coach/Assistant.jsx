import React, { useEffect, useRef, useState } from "react";
import { LockKeyhole } from "../icons/lucide";
import { playbook } from "../supabase/functions/_shared/pilot.js";

export function Techniques({ value, onChange }) {
  return (
    <label>
      Playbook technique
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {Object.entries(playbook).map(([id, p]) => (
          <option value={id} key={id}>
            {p.title}
          </option>
        ))}
      </select>
    </label>
  );
}

const labels = {
  topic: "What to raise",
  question: "Ask, don’t assume",
  opening: "Try opening with",
  reply: "Possible reply for practice",
  tip: "What to adjust",
  retry: "Try saying",
  action: "Suggested action",
  owner: "Owner",
  date: "Due date",
  check: "Check before saving",
};
function Suggestion({ result }) {
  return (
    <div className="pilotSuggestion">
      <b className="pilotLabel" data-source={result.source}>
        {result.label}
      </b>
      {Object.entries(labels)
        .filter(([k]) => Object.hasOwn(result.suggestion, k))
        .map(([k, label]) => (
          <div key={k}>
            <strong>{label}</strong>
            <p>{result.suggestion[k] || "To confirm"}</p>
          </div>
        ))}
    </div>
  );
}

// This editor only changes form fields after an explicit selection. It cannot
// save, schedule, pair a manager, post to Slack, or pick a recipient.
export function Assistant({
  inbox,
  meeting,
  revision,
  mode = "brief",
  initial,
  onApply,
}) {
  const [technique, select] = useState(
    initial || inbox.preferences?.technique || "blocker",
  );
  const [deeper, depth] = useState(false);
  const [running, run] = useState("");
  const [result, show] = useState(null);
  const [error, warn] = useState("");
  const output = useRef(null);
  useEffect(() => {
    if (result) output.current?.scrollIntoView({ block: "nearest" });
  }, [result]);
  if (!inbox.pilot) return null;
  const draft = mode === "draft";
  const schedule = mode === "schedule";
  async function request(form, kind) {
    const input =
      kind === "prep"
        ? ""
        : form.elements[draft ? "notes" : "brief"].value.trim();
    if (kind !== "prep" && (!input || input.length > 1200)) {
      warn("Enter between 1 and 1,200 characters before asking the coach.");
      return;
    }
    run(kind);
    warn("");
    show(null);
    try {
      const data = await inbox.coach({
        source: meeting.id,
        revision,
        kind,
        input,
        technique,
        deeper,
      });
      show({ ...data, kind });
    } catch {
      warn(
        "Coaching is unavailable. Check for changes in Slack or enter your own wording.",
      );
    } finally {
      run("");
    }
  }
  function apply(form) {
    const { suggestion: s } = result;
    if (draft) {
      form.elements.text.value = s.action;
      form.elements.owner.value = s.owner === "Unknown" ? "" : s.owner;
      form.elements.date.value = s.date;
      form.elements.text.focus();
    } else if (schedule) {
      form.elements.opening.value = s.opening;
      form.elements.question.value = s.question;
      form.elements.commitment.value ||= result.commitments[0]?.text || "";
      form.elements.commitment.setCustomValidity("");
      form.elements.question.setCustomValidity("");
      form.elements.opening.focus();
      onApply({ technique, origin: result.source });
    } else {
      form.elements.brief.value = s.opening || s.retry;
      form.elements.brief.focus();
    }
    show(null);
  }
  const ask = (kind, title) => (
    <button
      type="button"
      className="outline"
      onClick={(e) => request(e.currentTarget.form, kind)}
    >
      {running === kind ? "Working…" : title}
    </button>
  );
  return (
    <fieldset className="coachFields pilotAssist" disabled={!!running}>
      <div className="coachByline">
        <LockKeyhole />
        Private coaching
      </div>
      {!draft && (
        <>
          <Techniques
            value={technique}
            onChange={(id) => {
              select(id);
              show(null);
            }}
          />
          <small>{playbook[technique].method}</small>
        </>
      )}
      {inbox.serverCoach ? (
        <>
          {" "}
          <p>
            {draft
              ? "Only the notes above and today’s date go to the coach."
              : "Uses the recorded goal, latest update and up to three prior commitments."}{" "}
            Use fictional examples only.
          </p>
          <label className="shareField">
            <input
              type="checkbox"
              checked={deeper}
              onChange={(e) => depth(e.target.checked)}
            />
            Deeper coaching with GPT-5.4
          </label>
          <small>
            {deeper
              ? "Applies to the next request."
              : "Standard requests use GPT-5.4 mini when available. Scripted suggestions are labelled."}
          </small>
        </>
      ) : (
        <p>
          Scripted playbook · No AI request.{" "}
          {draft
            ? "Try a single agreement such as “I will send the checklist by tomorrow.”"
            : "Review the suggestion before using it."}
        </p>
      )}
      <div className="controls">
        {draft
          ? ask("draft", "Draft follow-up")
          : ask("prep", "Prepare my 1:1")}
        {!schedule && !draft && ask("rehearse", "Rehearse feedback")}
      </div>
      {error && <p role="alert">{error}</p>}
      {result && (
        <div role="status" ref={output}>
          {result.kind === "prep" && (
            <details>
              <summary>What you recorded</summary>
              <p>{result.goal || "No goal yet."}</p>
              <p>{result.update || "No update yet."}</p>
              {result.commitments.map((c, i) => (
                <p key={i}>
                  {c.text} · {c.owner} · {c.date} · {c.done ? "Done" : "Open"}
                </p>
              ))}
            </details>
          )}
          <Suggestion result={result} />
          <button
            type="button"
            className="outline"
            disabled={draft && !result.suggestion.action}
            onClick={(e) => apply(e.currentTarget.form)}
          >
            {draft
              ? "Use in editor"
              : schedule
                ? "Use in brief"
                : "Use this opening"}
          </button>
          <small>Review and edit before confirming. No changes saved.</small>
        </div>
      )}
    </fieldset>
  );
}

export function CompareCoaching({ coach }) {
  const [example, select] = useState("prep");
  const [pending, busy] = useState(false);
  const [result, show] = useState(null);
  async function compare() {
    busy(true);
    show(null);
    try {
      show(await coach({ kind: "compare", example, deeper: true }));
    } catch {
      show({ error: true });
    } finally {
      busy(false);
    }
  }
  return (
    <details className="pilotCompare">
      <summary>Check coaching quality</summary>
      <p>
        Compare GPT-5.4 mini and GPT-5.4 on one fictional case. Each run
        requests both models and uses your pilot allowance. No workspace content
        is sent.
      </p>
      <label>
        Fictional case
        <select
          value={example}
          disabled={pending}
          onChange={(e) => {
            select(e.target.value);
            show(null);
          }}
        >
          <option value="prep">Prepare a 1:1</option>
          <option value="rehearse">Rehearse feedback</option>
          <option value="draft">Extract a commitment</option>
        </select>
      </label>
      <button className="outline" disabled={pending} onClick={compare}>
        {pending ? "Comparing…" : "Compare both models"}
      </button>
      {result &&
        (result.error ? (
          <p role="alert">Comparison unavailable. Try again later.</p>
        ) : (
          <div role="status">
            <strong>Scenario</strong>
            <p>{result.prompt}</p>
            <strong>Review criteria</strong>
            <p>{result.check}</p>
            {result.outputs.map((r, i) => (
              <Suggestion key={i} result={r} />
            ))}
            <p>
              {result.outputs.some((r) => r.source !== "openai")
                ? "Comparison incomplete. A fallback cannot pass the quality check."
                : "Review both answers against the criteria. This run does not approve or enable a model."}
            </p>
          </div>
        ))}
    </details>
  );
}
