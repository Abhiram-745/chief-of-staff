import React, { useState, useEffect } from "react";
import { ShieldCheck, KeyRound, MonitorOff, LockKeyhole } from "./icons/lucide";

function Code({ client, id, onVerified }) {
  const [busy, setBusy] = useState(false);
  const [failed, fail] = useState(false);
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        setBusy(true);
        const code = e.currentTarget.elements.code.value;
        e.currentTarget.reset();
        try {
          const { error } = await client.auth.mfa.challengeAndVerify({
            factorId: id,
            code,
          });
          if (error) throw error;
          onVerified();
        } catch {
          fail(true);
        } finally {
          setBusy(false);
        }
      }}
    >
      <label>
        Authenticator code
        <input
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          required
          pattern="[0-9]{6}"
        />
      </label>
      {failed && (
        <p role="alert">Couldn’t verify. Try the latest six-digit code.</p>
      )}
      <button className="blue" disabled={busy}>
        {busy ? "Checking…" : "Verify code"}
      </button>
    </form>
  );
}

export function SessionGate({ client, Shell, children, user }) {
  const [mode, setMode] = useState("waiting");
  const [factor, setFactor] = useState("");
  const [attempt, recheck] = useState(0);
  useEffect(() => {
    let current = true;
    async function check() {
      const { data, error } = await client.auth.getUser();
      if (error || data?.user?.id !== user) throw Error();
      const factors =
        data.user.factors?.filter((f) => f.status === "verified") || [];
      if (factors.length) {
        const { data: ready, error } = await client.rpc("session_ready");
        if (error) throw Error();
        if (!ready) {
          const totp = factors.find((f) => f.factor_type === "totp");
          if (!totp) throw Error();
          if (current) {
            setFactor(totp.id);
            setMode("challenge");
          }
          return;
        }
      }
      if (current) setMode("ready");
    }
    check().catch(() => {
      if (current) setMode("failed");
    });
    return () => {
      current = false;
    };
  }, [attempt, user, client]);
  const retry = () => {
    setMode("waiting");
    recheck((n) => n + 1);
  };
  if (mode === "ready") return children;
  return (
    <Shell>
      {mode === "waiting" ? (
        <p role="status">Checking your session…</p>
      ) : mode === "challenge" ? (
        <>
          <h1>Verify your sign-in</h1>
          <p>Open your authenticator app to continue.</p>
          <Code client={client} id={factor} onVerified={retry} />
        </>
      ) : (
        <>
          <p role="alert">
            Couldn’t verify this session. Try again or sign in again.
          </p>
          <button onClick={retry}>Retry</button>
        </>
      )}
      <button onClick={() => client.auth.signOut({ scope: "local" })}>
        Sign out
      </button>
    </Shell>
  );
}

export function Security({ client, company, owner, invite }) {
  const [status, setStatus] = useState("loading");
  const [pair, setPair] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [members, setMembers] = useState([]);
  const [invites, setInvites] = useState([]);
  const [attempt, recheck] = useState(0);
  useEffect(() => {
    let live = true;
    async function check() {
      const { data, error } = await client.rpc("session_ready");
      if (!data || error) throw Error();
      const { data: factors, error: err } = await client.auth.mfa.listFactors();
      if (err) throw err;
      const pending = owner
        ? await client.rpc("pending_invites", { target: company })
        : null;
      const access = owner
        ? await client.rpc("company_access", { target: company })
        : null;
      if (pending?.error || access?.error) throw Error();
      if (live) {
        setMembers(access?.data || []);
        setInvites(pending?.data || []);
        setStatus(factors.totp.length ? "protected" : "available");
      }
    }
    check().catch(() => {
      if (live) setStatus("unavailable");
    });
    return () => {
      live = false;
    };
  }, [company, owner, attempt, client]);
  async function run(fn) {
    if (busy) return;
    setMessage("");
    setBusy(true);
    try {
      await fn();
    } catch {
      setMessage("Couldn’t complete that request. Refresh and try again.");
    } finally {
      setBusy(false);
    }
  }
  function enroll() {
    run(async () => {
      const { data, error } = await client.auth.mfa.enroll({
        factorType: "totp",
        issuer: "Chief of Staff",
        friendlyName: "Authenticator " + crypto.randomUUID().slice(0, 8),
      });
      if (error || !data?.totp?.qr_code?.startsWith("data:image/svg+xml;"))
        throw Error();
      // Keep the enrollment image in memory only. Supabase prefixes raw SVG.
      const svg = data.totp.qr_code.split(",").slice(1).join(",");
      const qr = svg.trimStart().startsWith("<")
        ? "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg)
        : data.totp.qr_code;
      setPair({ id: data.id, qr });
    });
  }
  return (
    <div className="securityPanel">
      <div className="callout">
        <ShieldCheck />
        <div>
          <b>Your private workspace</b>
          <p>
            Only your account can open your 1:1 drafts, notes and saved Slack
            excerpts in this company dashboard.
          </p>
        </div>
      </div>
      {status === "loading" ? (
        <p role="status">Checking security settings…</p>
      ) : status === "unavailable" ? (
        <>
          <p role="alert">
            Security settings are unavailable. Your account hasn’t been changed.
          </p>
          <button className="outline" onClick={() => recheck((n) => n + 1)}>
            Refresh
          </button>
        </>
      ) : (
        <>
          <h3>
            <KeyRound /> Two-step sign-in
          </h3>
          {status === "protected" ? (
            <p>
              Authenticator enabled. A new password sign-in also requires an app
              code.
            </p>
          ) : pair ? (
            <div>
              <p>
                Scan privately with an authenticator app. Keep a secure backup
                in case you lose this device. Never share the QR image or code.
              </p>
              <img
                className="totp"
                src={pair.qr}
                alt="Authenticator setup QR code"
              />
              <Code
                client={client}
                id={pair.id}
                onVerified={() => {
                  setPair(null);
                  setStatus("protected");
                }}
              />
              <button
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    const { error } = await client.auth.mfa.unenroll({
                      factorId: pair.id,
                    });
                    if (error) throw error;
                    setPair(null);
                  })
                }
              >
                Cancel setup
              </button>
            </div>
          ) : (
            <>
              <p>
                Require a six-digit code on new sign-ins. Set up a backup in
                your authenticator app before enabling.
              </p>
              <button className="outline" disabled={busy} onClick={enroll}>
                Set up authenticator
              </button>
            </>
          )}
          {owner && (
            <>
              <h3>Manager access</h3>
              <p>
                Suspending access keeps the manager’s private records and
                removes their Slack pairing. Restoring access requires a new
                Slack link.
              </p>
              {!members.length && (
                <small>No other managers in this company.</small>
              )}
              {members.map(({ member, display_name, paused }) => (
                <div className="inviteRow" key={member}>
                  <div>
                    {display_name}
                    <small>
                      {paused ? "Suspended" : "Active"} · {member.slice(0, 8)}
                    </small>
                  </div>
                  <button
                    className="outline"
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        if (
                          !confirm(
                            (paused ? "Restore" : "Suspend") +
                              " access for " +
                              display_name +
                              " in this company?",
                          )
                        )
                          return;
                        const { data, error } = await client.rpc(
                          "change_access",
                          { target: company, member, paused: !paused },
                        );
                        if (error) throw error;
                        setMessage(
                          data
                            ? "Manager access updated."
                            : "No access change needed.",
                        );
                        recheck((n) => n + 1);
                      })
                    }
                  >
                    {paused ? "Restore" : "Suspend"}
                  </button>
                </div>
              ))}
              <h3>Pending invitations</h3>
              {invites.length === 0 ? (
                <p>No outstanding manager invitations.</p>
              ) : (
                invites.map((item) => (
                  <div className="inviteRow" key={item.recipient}>
                    <div>
                      {item.recipient}
                      <small>
                        Expires {new Date(item.expires).toLocaleString()}
                      </small>
                    </div>
                    <button
                      disabled={busy}
                      onClick={() =>
                        run(async () => {
                          if (
                            !confirm(
                              "Cancel this invitation? Its code will stop working.",
                            )
                          )
                            return;
                          const { data, error } = await client.rpc(
                            "cancel_invite",
                            { target: company, ...item },
                          );
                          if (error) throw error;
                          setMessage(
                            data
                              ? "Invitation cancelled."
                              : "Invitation already changed.",
                          );
                          recheck((n) => n + 1);
                        })
                      }
                    >
                      Cancel invite
                    </button>
                  </div>
                ))
              )}
              <button className="outline" onClick={invite}>
                Invite manager
              </button>
            </>
          )}
        </>
      )}
      <h3>
        <MonitorOff /> Other sessions
      </h3>
      <p>
        Stay signed in here and end your other Supabase sessions. This does not
        remove previously displayed data on another device.
      </p>
      <button
        className="outline"
        disabled={busy}
        onClick={() =>
          run(async () => {
            if (!confirm("Sign out your other sessions?")) return;
            const { error } = await client.auth.signOut({ scope: "others" });
            if (error) throw error;
            setMessage("Other sessions signed out.");
          })
        }
      >
        Sign out other sessions
      </button>
      {message && <p role="status">{message}</p>}
      <small className="privateLine">
        <LockKeyhole /> No automatic sharing or Slack sends
      </small>
    </div>
  );
}
