import React, { useState, useEffect } from "react";
import { RotateCcw, ArrowLeft, FolderOpen } from "../icons/lucide";
import { ManagerToday, WorkReview, TaskEvidence } from "./Work.jsx";
import { scenarios, sampleProject, reviewSample } from "./sampleTasks.js";

// Isolated walkthrough at /sample. This route does not initialize Auth or
// open the manager workspace, even if a Supabase session exists in this tab.
export function Sample({ Modal }) {
  const [today, setToday] = useState(() => new Date());
  const [selected, choose] = useState("release");
  const [data, set] = useState(() => sampleProject("release"));
  const [panel, open] = useState(null);
  const [notice, say] = useState("");
  useEffect(() => {
    document.title = "Fictional project · Chief of Staff";
    const timer = setInterval(() => setToday(new Date()), 30000);
    return () => clearInterval(timer);
  }, []);
  const close = () => open(null);
  function select(value) {
    choose(value);
    const d = new Date();
    setToday(d);
    set(sampleProject(value, d));
    say(
      value === selected
        ? "Sample reset."
        : "Showing " + scenarios[value].name + ".",
    );
  }
  const work = {
    enabled: true,
    data,
    local: true,
    review: async (item, operation, text) => {
      const updated = reviewSample(data, item, operation, text);
      if (!updated) return false;
      set(updated);
      say(
        {
          edit: "Draft saved in this sample only.",
          snooze: "Moved to Upcoming for 24 hours.",
          resolve: "Moved to Done in this sample.",
        }[operation],
      );
      return true;
    },
  };
  return (
    <div className="app toggle">
      <main className="shell-canvas standaloneSample">
        <article className="dsh dsh-wrap">
          <div className="sampleBar">
            <div className="sampleTitle">
              <FolderOpen />
              <b>Fictional project</b>
              <a href="/">
                <ArrowLeft /> Exit sample
              </a>
            </div>
            <p>
              Practice here with made-up tasks. Nothing leaves this page.
              Switching projects or reloading resets your changes.
            </p>
            <div className="sampleActions">
              <select
                aria-label="Fictional project"
                value={selected}
                onChange={(e) => select(e.target.value)}
              >
                {Object.entries(scenarios).map(([id, p]) => (
                  <option key={id} value={id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <button onClick={() => select(selected)}>
                <RotateCcw /> Reset
              </button>
            </div>
          </div>
          <p className="sampleResult" role="status">
            {notice}
          </p>
          <ManagerToday
            work={work}
            today={today}
            inbox={{ rows: [] }}
            tasks={[]}
            people={[]}
            plan={{}}
            openTasks={[]}
            past={[]}
            future={[]}
            show={(type, person, args) => open({ type, ...args })}
          />
          {panel && (
            <Modal
              title={
                panel.type === "evidence"
                  ? "Sample evidence"
                  : "Review sample task"
              }
              close={close}
            >
              {panel.type === "evidence" ? (
                <TaskEvidence facts={panel.facts} />
              ) : (
                <WorkReview work={work} item={panel.item} close={close} />
              )}
            </Modal>
          )}
        </article>
      </main>
    </div>
  );
}
