import { useEffect, useState, type FormEvent } from "react";
import { auth } from "../lib/auth";
import { useSession } from "../lib/session";
import { Notice } from "../components/ui";

/** Staff sign in with a 6-digit code sent by email: the same sign-in as the free trial page. */
export function SignIn() {
  const { refresh } = useSession();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { document.getElementById(sent ? "code" : "email")?.focus(); }, [sent]);

  async function send(e: FormEvent) {
    e.preventDefault();
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setErr("Enter your email address.");
    setBusy(true); setErr(null);
    try { await auth.sendCode(email.trim(), location.origin); setSent(true); } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }
  async function verify(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setErr(null);
    try { await auth.verifyCode(email.trim(), code.trim()); await refresh(); } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }
  return (
    <main className="gate" id="main">
      <div className="gatebox">
        <span className="mark" aria-hidden="true">S</span>
        <h1>Sign in to your studio</h1>
        <p className="muted">For owners, Front of House and instructors. Clients book in the studio's own app.</p>
        {!sent ? (
          <form onSubmit={send} className="choices" noValidate>
            <label className="field" htmlFor="email">Email<input id="email" type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={!!err} aria-describedby={err ? "siErr" : undefined} /></label>
            <button className="btn primary big" disabled={busy}>{busy ? "Sending…" : "Send me a code"}</button>
          </form>
        ) : (
          <form onSubmit={verify} className="choices" noValidate>
            <p>We've emailed a 6-digit code to <b>{email.trim()}</b>. It lasts an hour.{auth.kind === "dev" && <span className="muted"> (Locally, the code is 000000.)</span>}</p>
            <label className="field" htmlFor="code">Code<input id="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} aria-invalid={!!err} aria-describedby={err ? "siErr" : undefined} /></label>
            <button className="btn primary big" disabled={busy || code.length !== 6}>{busy ? "Checking…" : "Sign in"}</button>
            <button type="button" className="linkbtn" onClick={() => { setSent(false); setCode(""); setErr(null); }}>Use a different email</button>
          </form>
        )}
        {err && <div id="siErr"><Notice kind="error">{err}</Notice></div>}
      </div>
    </main>
  );
}

/** Which studio to work in, when they're staff at more than one, or at none. */
export function ChooseStudio() {
  const { studios, choose, clientOnly, email, signOut, firstName } = useSession();
  return (
    <main className="gate" id="main">
      <div className="gatebox">
        <span className="mark" aria-hidden="true">S</span>
        {studios.length ? (
          <>
            <h1>{firstName ? `Hi ${firstName}, which studio?` : "Which studio?"}</h1>
            <div className="choices">
              {studios.map((s) => (
                <button key={s.id} type="button" className="choice" onClick={() => choose(s.id)}>
                  <span className="mark" aria-hidden="true">{s.name.slice(0, 1)}</span>
                  <span><b>{s.name}</b><span className="muted">{{ owner: "Owner", admin: "Admin", front_desk: "Front of House", instructor: "Instructor" }[s.role]}{s.sample ? " · Sample data: nothing is sent from it" : ""}</span></span>
                </button>
              ))}
            </div>
          </>
        ) : (
          <>
            <h1>No studio to open</h1>
            <Notice kind="info">
              {clientOnly
                ? `${email ?? "This email"} is a client's account, so it books in the studio's app rather than here.`
                : `${email ?? "This email"} isn't on a studio's team yet. Ask your studio's owner to invite you. New to Skedoo? Book a walkthrough on skedoo.io and we'll set your studio up with you.`}
            </Notice>
          </>
        )}
        <button type="button" className="btn" onClick={() => void signOut()}>Sign out</button>
      </div>
    </main>
  );
}
