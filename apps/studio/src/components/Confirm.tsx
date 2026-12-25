import { useCallback, useState } from "react";
import { ApiError, type Flag } from "../lib/api";

/**
 * The API asks before anything unusual ("This class hasn't started yet. Mark everyone anyway?").
 * `run` tries an action; if the API asks, the question shows with Yes and No, and Yes sends the
 * same action again with those questions acknowledged. Notes that come with the question (e.g. "6 people
 * haven't agreed to marketing emails, so they won't get it") show under it.
 */
export function useConfirm(opts: { where?: (sessionId: string) => string | undefined } = {}) {
  const [ask, setAsk] = useState<{ flags: Flag[]; info: Flag[]; retry: (ack: string[]) => Promise<void> } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (action: (ack: string[]) => Promise<unknown>, done?: () => void) => {
    setError(null);
    const attempt = async (ack: string[]) => {
      setBusy(true);
      try {
        await action(ack);
        setAsk(null);
        done?.();
      } catch (e) {
        if (e instanceof ApiError && e.needsConfirmation && e.details.flags?.length) setAsk({ flags: e.details.flags, info: e.details.info ?? [], retry: (more) => attempt([...ack, ...more]) });
        else {
          setAsk(null);
          // Field problems ("The class only has 8 spots…") say more than "Some details need fixing."
          const fields = e instanceof ApiError && e.details.fields ? Object.values(e.details.fields) : [];
          setError([(e as Error).message, ...fields].join(" "));
        }
      } finally {
        setBusy(false);
      }
    };
    await attempt([]);
  }, []);
  const node = ask ? (
    <div className="notice warn" role="alertdialog" aria-labelledby="cfT" aria-describedby="cfD">
      <b id="cfT">{ask.flags[0]?.title ?? "Please check"}</b>
      <span id="cfD">{[...new Set(ask.flags.map((f) => { const w = f.sessionId ? opts.where?.(f.sessionId) : undefined; return w ? `${w}: ${f.message}` : f.message; }))].map((m) => <span key={m} style={{ display: "block" }}>{m}</span>)}{ask.info.map((f) => <span key={f.code + f.message} className="hint" style={{ display: "block", marginTop: 4 }}>{f.message}</span>)}</span>
      <span className="row" style={{ marginTop: 6 }}>
        <button type="button" className="btn primary" disabled={busy} onClick={() => void ask.retry(ask.flags.map((f) => f.code))}>Yes, go ahead</button>
        <button type="button" className="btn" disabled={busy} onClick={() => setAsk(null)}>No</button>
      </span>
    </div>
  ) : error ? <div className="notice error" role="alert">{error}</div> : null;
  return { run, node, busy };
}
