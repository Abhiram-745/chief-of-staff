import React, { useEffect, useRef, useState } from "react";
import { ArrowUp, Check, Lock, RotateCcw, Sparkles, Wand2 } from "lucide-react";
import { Avatar, Mascot, Pixel } from "./Pixel.jsx";
import { scenarios, scenarioById } from "./ai.js";

const stages = ["Opening", "Their side", "Options", "Agreement"];

function StageBar({ stage }) {
  return (
    <div className="stageBar" aria-label={"Progress: " + stages[Math.min(stage, 3)]}>
      {stages.map((s, i) => (
        <span key={s} data-state={i < stage ? "done" : i === stage ? "current" : undefined}>
          <i />
          {s}
        </span>
      ))}
    </div>
  );
}

// Live role-play with a fictional teammate. The transcript lives only in this
// component: it is never saved, synced or shared.
function Rehearsal({ ai, scenario, reset }) {
  const s = scenarioById(scenario);
  const [history, setHistory] = useState([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState(null);
  const log = useRef(null);
  const stage = history.reduce((n, h) => Math.max(n, h.stage || 0), 0);
  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight, behavior: "smooth" });
  }, [history, busy, review]);
  async function send(e) {
    e?.preventDefault();
    const text = draft.trim();
    if (!text || busy) return;
    setDraft("");
    setBusy(true);
    const mine = { role: "you", text };
    const turn = await ai.roleplay(scenario, history, text);
    setHistory((h) => [...h, { ...mine, hint: turn.hint }, { role: "them", text: turn.reply, stage: turn.stage, source: turn.label }]);
    setBusy(false);
  }
  async function finish() {
    setBusy(true);
    setReview(await ai.debrief(scenario, history));
    setBusy(false);
  }
  return (
    <section className="card chatCard" aria-label="Rehearsal">
      <div className="chatTop">
        <Avatar name={s.persona} size={38} />
        <div>
          <b>
            {s.persona} <span className="muted">· {s.role}</span>
          </b>
          <small>{s.title}</small>
        </div>
        <button className="ghost small restart" onClick={reset} aria-label="Restart">
          <RotateCcw />
          <span>Restart</span>
        </button>
      </div>
      <StageBar stage={review ? Math.max(stage, 0) + (stage >= 3 ? 1 : 0) : stage} />
      <div className="chatLog" ref={log}>
        <div className="setup">
          <Pixel name="idea" />
          <div>
            <b>The situation</b>
            <p>{s.setup}</p>
            <p className="goalLine">
              <span className="eyebrow">Your goal</span>
              {s.goal}
            </p>
          </div>
        </div>
        {history.map((m, i) => (
          <div key={i} className={"msg " + m.role}>
            {m.role === "them" && <Avatar name={s.persona} size={28} />}
            <div className="bubbleWrap">
              <p className="bubble">{m.text}</p>
              {m.hint && (
                <p className="hint" data-tone={m.hint.tone}>
                  <Sparkles />
                  {m.hint.tip}
                </p>
              )}
            </div>
          </div>
        ))}
        {busy && !review && (
          <div className="msg them">
            <Avatar name={s.persona} size={28} />
            <p className="bubble typing" role="status" aria-label={s.persona + " is replying"}>
              <span />
              <span />
              <span />
            </p>
          </div>
        )}
        {review && (
          <div className="debrief pop">
            <div className="debriefHead">
              <Mascot size={30} />
              <div>
                <span className="eyebrow">Debrief</span>
                <b>{review.headline}</b>
              </div>
              <span className="sourceTag" data-source={review.source}>
                {review.via}
              </span>
            </div>
            <div className="debriefCols">
              <div>
                <h4>What worked</h4>
                <ul className="ticks good">
                  {review.worked.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </div>
              <div>
                <h4>Try next time</h4>
                <ul className="ticks warn">
                  {(review.adjust.length ? review.adjust : ["Keep doing exactly this in the real conversation."]).map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </div>
            </div>
            <div className="quote">
              <span className="eyebrow">A stronger opening</span>
              <p>{review.retry}</p>
            </div>
            <p className="muted method">{review.method}</p>
            <button className="blue small" onClick={reset}>
              Practise again
            </button>
          </div>
        )}
      </div>
      {!review && (
        <form className="chatInput" onSubmit={send}>
          <textarea
            rows={2}
            aria-label={"Your message to " + s.persona}
            placeholder={history.length ? "Reply to " + s.persona + "…" : "Open the conversation. What would you say first?"}
            value={draft}
            maxLength={600}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) send(e);
            }}
          />
          <div className="chatActions">
            <span className="muted">
              <Lock /> Practice only. Nothing is saved or sent.
            </span>
            <button type="button" className="outline small" disabled={!history.length || busy} onClick={finish}>
              End & debrief
            </button>
            <button className="askGo" disabled={!draft.trim() || busy} aria-label="Send">
              Send
              <span className="orb">
                <ArrowUp />
              </span>
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

export function ToneCheck({ ai, initial = "", compact = false, onUse, read }) {
  const [text, setText] = useState(initial);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  async function run() {
    setBusy(true);
    setResult(await ai.tone(read ? read() : text));
    setBusy(false);
  }
  return (
    <div className={"toneCheck" + (compact ? " compact" : "")}>
      {!compact && (
        <label>
          Feedback draft
          <textarea
            rows={4}
            maxLength={1200}
            value={text}
            placeholder="Paste or write the feedback you plan to give."
            onChange={(e) => {
              setText(e.target.value);
              setResult(null);
            }}
          />
        </label>
      )}
      <div className="toneRow">
        <button className={compact ? "ghost small" : "outline"} type="button" disabled={(!read && !text.trim()) || busy} onClick={run}>
          <Wand2 />
          {busy ? "Checking…" : "Check tone"}
        </button>
        {!compact && (
          <button
            type="button"
            className="ghost small"
            onClick={() => {
              setText("You always miss deadlines and it's honestly unprofessional.");
              setResult(null);
            }}
          >
            Try an example
          </button>
        )}
      </div>
      {result && (
        <div className="toneResult pop" data-level={result.level}>
          <div className="toneHead">
            <span className="chip dotChip" data-tone={{ clear: "green", review: "amber", rework: "red" }[result.level]}>
              {result.label}
            </span>
            <span className="sourceTag" data-source={result.source}>
              {result.via}
            </span>
          </div>
          <p>{result.summary}</p>
          {(result.flags.length > 0 || result.missing.length > 0) && (
            <ul className="flags">
              {result.flags.map((f) => (
                <li key={f.kind}>
                  <b>
                    {f.label}
                    {f.words?.length ? <span className="muted"> · “{f.words.join("”, “")}”</span> : null}
                  </b>
                  <span>{f.detail}</span>
                </li>
              ))}
              {result.missing.map((m) => (
                <li key={m} className="missing">
                  <b>Missing</b>
                  <span>{m}</span>
                </li>
              ))}
            </ul>
          )}
          {result.strengths.length > 0 && (
            <p className="strengths">
              {result.strengths.map((s) => (
                <span key={s} className="chip" data-tone="green">
                  <Check /> {s}
                </span>
              ))}
            </p>
          )}
          {result.rewrite && (
            <div className="quote">
              <span className="eyebrow">{result.template ? "A fairer structure" : "Suggested rewrite"}</span>
              <p>{result.rewrite}</p>
              <div className="quoteActions">
                <button
                  type="button"
                  className="blue small"
                  onClick={() => {
                    if (onUse) onUse(result.rewrite);
                    else setText(result.rewrite);
                    setResult(null);
                  }}
                >
                  Use this
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function Studio({ ai, initial }) {
  const [scenario, setScenario] = useState(initial || scenarios[0].id);
  const [round, setRound] = useState(0);
  return (
    <div className="studio">
      <div className="studioSide">
        <section className="card rise" style={{ "--i": 1 }} aria-labelledby="studio-scenarios">
          <div className="cardHead">
            <h2 id="studio-scenarios">
              <Pixel name="chat" />
              Scenarios
            </h2>
          </div>
          <div className="scenarioList">
            {scenarios.map((s, n) => (
              <button
                key={s.id}
                className="scenario"
                aria-pressed={s.id === scenario}
                onClick={() => {
                  setScenario(s.id);
                  setRound((r) => r + 1);
                }}
              >
                <span className="mono">{String(n + 1).padStart(2, "0")}</span>
                <span>
                  <b>{s.title}</b>
                  <small>
                    {s.persona} · {s.role}
                  </small>
                </span>
                <span className="chip" data-tone={s.technique === "feedback" ? "amber" : "blue"}>
                  {s.technique === "feedback" ? "Feedback" : "Delegation"}
                </span>
              </button>
            ))}
          </div>
        </section>
        <section className="card rise" style={{ "--i": 2 }} aria-labelledby="studio-tone">
          <div className="cardHead">
            <h2 id="studio-tone">
              <Pixel name="spark" />
              Tone check
            </h2>
          </div>
          <p className="sub">See how a written piece of feedback is likely to land, and get a fairer version.</p>
          <ToneCheck ai={ai} />
        </section>
      </div>
      <div className="rise" style={{ "--i": 2 }}>
        <Rehearsal key={scenario + ":" + round} ai={ai} scenario={scenario} reset={() => setRound((r) => r + 1)} />
      </div>
    </div>
  );
}
