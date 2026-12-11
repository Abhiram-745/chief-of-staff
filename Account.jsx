import React, { useEffect, useState } from "react";
import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL;
const publishable = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
export const client =
  url &&
  publishable &&
  url.replace(/\/$/, "") === "https://yqbpriwuamhopfjpanst.supabase.co" &&
  publishable.startsWith("sb_publishable_")
    ? createClient(url, publishable)
    : null;

function Form({ children, action, submit }) {
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        if (pending) return;
        setPending(true);
        setMessage("");
        try {
          const info = await submit(
            Object.fromEntries(new FormData(event.currentTarget)),
          );
          setMessage(info || "");
        } catch (error) {
          setMessage(error.message || "Please try again.");
        } finally {
          setPending(false);
        }
      }}
    >
      {children}
      {message && <p role="status">{message}</p>}
      <button className="blue" disabled={pending}>
        {pending ? "Please wait…" : action}
      </button>
    </form>
  );
}

function SignIn({ demo }) {
  const [signup, setSignup] = useState(false);
  return (
    <>
      <h1>{signup ? "Create your account" : "Welcome back"}</h1>
      <p>Keep your 1:1s, coaching notes and follow-ups together.</p>
      <Form
        key={signup}
        action={signup ? "Create account" : "Sign in"}
        submit={async (fields) => {
          const { error } = signup
            ? await client.auth.signUp({
                ...fields,
                options: { emailRedirectTo: location.origin },
              })
            : await client.auth.signInWithPassword(fields);
          if (error) throw error;
          return signup
            ? "Check your email to confirm your account, then sign in here."
            : "";
        }}
      >
        <label>
          Work email
          <input required name="email" type="email" autoComplete="email" />
        </label>
        <label>
          Password
          <input
            required
            name="password"
            type="password"
            minLength={signup ? 8 : 1}
            autoComplete={signup ? "new-password" : "current-password"}
          />
        </label>
      </Form>
      <button onClick={() => setSignup(!signup)}>
        {signup ? "Already registered? Sign in" : "Create an account"}
      </button>
      <button onClick={demo}>Try the demo</button>
    </>
  );
}
export function Invite({ company }) {
  const [code, setCode] = useState("");
  return (
    <Form
      action="Create invite"
      submit={async ({ recipient }) => {
        setCode("");
        const { data, error } = await client.rpc("invite_manager", {
          target: company,
          recipient,
        });
        if (error) throw error;
        setCode(data);
      }}
    >
      <label>
        Manager’s email
        <input
          type="email"
          name="recipient"
          required
          onChange={() => setCode("")}
        />
      </label>
      {code && (
        <label>
          Share this code privately. It expires in 48 hours.
          <input readOnly value={code} onFocus={(e) => e.target.select()} />
        </label>
      )}
    </Form>
  );
}
export function Account({ Dashboard }) {
  const [user, setUser] = useState(undefined);
  const [demo, setDemo] = useState(false);
  useEffect(() => {
    if (!client) return;
    const { data } = client.auth.onAuthStateChange((event, session) => {
      setUser(session?.user?.id || null);
      if (session) setDemo(false);
    });
    return () => data.subscription.unsubscribe();
  }, []);
  if (!client || demo)
    return <Dashboard exitDemo={client ? () => setDemo(false) : null} />;
  if (user) return <Workspaces key={user} user={user} Dashboard={Dashboard} />;
  return (
    <Shell>
      {user === undefined ? "Loading…" : <SignIn demo={() => setDemo(true)} />}
    </Shell>
  );
}
function Shell({ children }) {
  return (
    <div className="account">
      <section>
        <div className="brand">
          <span className="mark">
            <i />
            <i />
            <i />
          </span>
          Chief of Staff
        </div>
        {children}
      </section>
    </div>
  );
}
function Workspaces({ user, Dashboard }) {
  const [spaces, setSpaces] = useState(null);
  const [selected, select] = useState(null);
  const [join, setJoin] = useState(false);
  const [error, setError] = useState(false);
  async function load(preferred) {
    setError(false);
    setSpaces(null);
    select(null);
    const { data, error } = await client
      .from("manager_spaces")
      .select("*,companies(name,owner_id)")
      .eq("manager_id", user);
    if (error) {
      setError(true);
      return;
    }
    setSpaces(data);
    if (preferred) select(preferred);
    else if (data.length === 1 && preferred !== null)
      select(data[0].company_id);
  }
  useEffect(() => {
    load();
  }, []);
  const current = spaces?.find((s) => s.company_id === selected);
  if (current)
    return (
      <Dashboard
        key={selected}
        space={current}
        switchSpace={() => load(null)}
        reload={() => load(selected)}
      />
    );
  return (
    <Shell>
      {error ? (
        <>
          <p>Couldn’t load workspaces.</p>
          <button onClick={() => load()}>Retry</button>
        </>
      ) : !spaces ? (
        "Loading…"
      ) : (
        <>
          <h1>{spaces.length ? "Workspaces" : "Set up your workspace"}</h1>
          {spaces.map((space) => (
            <button
              key={space.company_id}
              className="row"
              onClick={() => select(space.company_id)}
            >
              {space.companies.name}
            </button>
          ))}
          <div className="tabs">
            <button
              className={!join ? "selected" : ""}
              onClick={() => setJoin(false)}
            >
              Create company
            </button>
            <button
              className={join ? "selected" : ""}
              onClick={() => setJoin(true)}
            >
              Join by code
            </button>
          </div>
          <Form
            key={join}
            action={join ? "Join workspace" : "Create workspace"}
            submit={async (fields) => {
              const { data, error } = await client.rpc("join_company", {
                company_name: null,
                ...fields,
              });
              if (error)
                throw new Error(
                  join
                    ? "Check the code and use the invited email address."
                    : "Could not create workspace. Check your entries and retry.",
                );
              await load(data);
            }}
          >
            <label>
              Your name
              <input
                required
                name="manager_name"
                maxLength={100}
                pattern=".*\S.*"
              />
            </label>
            {join ? (
              <label>
                Invitation code
                <input required name="invitation" />
              </label>
            ) : (
              <label>
                Company name
                <input
                  required
                  name="company_name"
                  maxLength={100}
                  pattern=".*\S.*"
                />
              </label>
            )}
            <p>
              Each manager has a private dashboard. Colleagues can’t read your
              notes.
            </p>
          </Form>
        </>
      )}
      <button onClick={() => client.auth.signOut({ scope: "local" })}>
        Sign out
      </button>
    </Shell>
  );
}

export function SlackInbox({ company, companyName, people, open, slackUrl }) {
  const [linked, setLinked] = useState(null);
  const [code, setCode] = useState("");
  const [inbox, setInbox] = useState([]);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(true);
  async function refresh() {
    setBusy(true);
    const [link, items] = await Promise.all([
      client
        .from("slack_links")
        .select("actor")
        .eq("company_id", company)
        .maybeSingle(),
      client
        .from("slack_inbox")
        .select("id,excerpt")
        .eq("company_id", company)
        .order("created_at", { ascending: false }),
    ]);
    setBusy(false);
    if (link.error || items.error) {
      setNotice("Could not refresh Slack.");
      return;
    }
    setLinked(Boolean(link.data?.actor));
    setInbox(items.data);
    setNotice("");
    if (link.data?.actor) setCode("");
  }
  useEffect(() => {
    refresh();
  }, [company]);
  async function connect() {
    setBusy(true);
    setNotice("");
    if (linked) {
      const { error } = await client
        .from("slack_links")
        .delete()
        .eq("company_id", company);
      if (error) {
        setBusy(false);
        setNotice("Disconnect failed.");
        return;
      }
      await refresh();
    } else {
      const { data, error } = await client.rpc("start_slack_link", {
        target: company,
      });
      setBusy(false);
      if (error) {
        setNotice("Could not generate code. Refresh and retry.");
        return;
      }
      setCode(data);
    }
  }
  return (
    <>
      <div className="connection">
        <b>{companyName}</b>
        <small>
          {linked === null
            ? ""
            : linked
              ? "Connected"
              : "No Slack account connected"}
        </small>
        {linked ? (
          <p>
            DM the bot <strong>save: Waiting on design feedback</strong> and
            press Refresh. Ordinary DMs stay out of your dashboard.
          </p>
        ) : (
          <p>
            Generate a code here and send it directly to the Chief of Staff bot
            in Slack. Use only your own code. This requires an installed bot and
            manager access.
          </p>
        )}
      </div>
      {slackUrl && (
        <a href={slackUrl} target="_blank" rel="noreferrer">
          Open in Slack
        </a>
      )}
      {code && (
        <label>
          DM this command to the bot within 10 minutes
          <input
            readOnly
            value={"link " + code}
            onFocus={(e) => e.target.select()}
          />
        </label>
      )}
      <div className="actions">
        <button disabled={busy} onClick={refresh}>
          {busy ? "Loading…" : "Refresh"}
        </button>
        {linked !== null && (
          <button disabled={busy} className="outline" onClick={connect}>
            {linked ? "Disconnect" : "Generate link code"}
          </button>
        )}
      </div>
      {notice && <p role="alert">{notice}</p>}
      {linked && !inbox.length && !notice && (
        <p className="empty">No saved updates yet.</p>
      )}
      {inbox.length > 0 && (
        <>
          <h3>Saved updates</h3>
          <p>
            {people.length
              ? "Review each update before adding it to someone’s 1:1. Deleting an inbox item keeps any copies you already saved to a profile."
              : "Add a direct report in People to use an update in a 1:1."}
          </p>
        </>
      )}
      {inbox.map((item) => (
        <form
          key={item.id}
          className="lesson"
          onSubmit={(e) => {
            e.preventDefault();
            open(Number(e.target.elements.person.value), item.excerpt);
          }}
        >
          <p>{item.excerpt}</p>
          {people.length > 0 && (
            <label>
              Prepare a conversation with
              <select required name="person" defaultValue="">
                <option value="" disabled>
                  Choose a person
                </option>
                {people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button
            disabled={busy}
            type="button"
            onClick={async () => {
              setBusy(true);
              const { error } = await client
                .from("slack_inbox")
                .delete()
                .eq("id", item.id);
              if (error) {
                setBusy(false);
                setNotice("Unable to delete update.");
              } else await refresh();
            }}
          >
            Delete from inbox
          </button>
          {people.length > 0 && (
            <button disabled={busy} className="blue">
              Review update
            </button>
          )}
        </form>
      ))}
    </>
  );
}
