import { useCallback, useEffect, useState } from "react";
import { api, type ApiError } from "../../lib/api";
import { Notice, useToast } from "../../components/ui";
import { useConfirm } from "../../components/Confirm";
import { Modal } from "../../components/Modal";
import { AskFirst } from "./shared";

/**
 * Campaigns: send one email once, to everyone or a segment, now or at a set time. Sending always
 * asks first with the numbers (and how many won't get a marketing email because they haven't
 * agreed). Drafts and scheduled ones can be changed or cancelled; any can be copied or removed.
 */
type Status = "draft" | "scheduled" | "sending" | "sent" | "cancelled";
interface Campaign {
  id: string; name: string; emailId: string | null; emailName: string; segmentId: string | null; audience: string; sendAt: string | null; sentAt: string | null; createdAt: string;
  status: Status; recipients: number | null; skipped: number | null; delivered: number; failed: number; queued: number;
}
interface Opt { id: string; name: string; purpose?: "marketing" | "service" }

const STATUS: Record<Status, [string, string]> = { draft: ["Draft", ""], scheduled: ["Scheduled", ""], sending: ["Sending", "warn"], sent: ["Sent", "ok"], cancelled: ["Cancelled", ""] };
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
const toLocal = (iso: string | null) => { if (!iso) return ""; const d = new Date(iso); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };

export function Campaigns({ goToEmails }: { goToEmails(): void }) {
  const [list, setList] = useState<Campaign[] | null>(null);
  const [emails, setEmails] = useState<Opt[]>([]);
  const [segments, setSegments] = useState<Opt[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [editing, setEditing] = useState<Campaign | "new" | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, say] = useToast();
  const sendQ = useConfirm();
  const load = useCallback(() => { api<Campaign[]>("GET", "/campaigns").then((l) => { setList(l); setErr(null); }, (e: ApiError) => setErr(e.message)); }, []);
  useEffect(() => {
    load();
    api<{ emails: Opt[]; segments: Opt[] }>("GET", "/marketing/options").then((o) => { setEmails(o.emails); setSegments(o.segments); }, (e: ApiError) => setErr(e.message));
  }, [load]);
  const run = async (f: () => Promise<unknown>, msg: string) => { setBusy(true); try { await f(); say(msg); load(); } catch (e) { say((e as ApiError).message); } finally { setBusy(false); } };
  const send = (c: Campaign) => {
    let out: { campaign?: Campaign } = {};
    void sendQ.run(async (ack) => { out = await api("POST", `/campaigns/${c.id}/send`, { acknowledge: ack }); }, () => { say(out.campaign?.status === "scheduled" ? `“${c.name}” is scheduled.` : `“${c.name}” is on its way to ${out.campaign?.recipients ?? 0} people.`); load(); });
  };
  if (err) return <Notice kind="error" title="Campaigns didn't load">{err}</Notice>;
  if (!list) return <p className="loading">Loading…</p>;
  return (
    <section aria-label="Campaigns" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
        <span className="muted">Send an email once, to everyone or a segment. Marketing emails skip people who haven't agreed to them.</span>
        <button type="button" className="btn primary" disabled={!emails.length} title={emails.length ? undefined : "Make an email first"} onClick={() => setEditing("new")}>+ New campaign</button>
      </div>
      {!emails.length && <Notice kind="info" title="Make an email first">A campaign sends one of your emails. <button type="button" className="linkbtn" onClick={goToEmails}>Go to Emails</button></Notice>}
      {sendQ.node}
      {list.length > 0 && (
        <div className="tblwrap"><table className="tbl">
          <thead><tr><th>Campaign</th><th>Email</th><th>To</th><th>When</th><th>Status</th><th className="num">Sent</th><th className="num">Skipped</th><th /></tr></thead>
          <tbody>{list.map((c) => {
            const open = c.status === "draft" || c.status === "scheduled";
            return (
              <tr key={c.id} aria-label={c.name}>
                <td><b>{c.name}</b></td>
                <td>{c.emailName}</td>
                <td>{c.audience}</td>
                <td>{c.sentAt ? when(c.sentAt) : c.sendAt ? when(c.sendAt) : <span className="muted">When you press Send</span>}</td>
                <td><span className={`tag ${STATUS[c.status][1]}`}>{STATUS[c.status][0]}</span>{c.status === "sent" && (c.queued > 0 || c.failed > 0) && <span className="hint"> {c.queued ? `${c.queued} still going out` : ""}{c.queued && c.failed ? ", " : ""}{c.failed ? `${c.failed} didn't arrive` : ""}</span>}</td>
                <td className="num">{c.status === "sent" ? (c.recipients ?? 0) : "–"}</td>
                <td className="num">{c.status === "sent" ? (c.skipped ?? 0) : "–"}</td>
                <td>
                  {removing === c.id
                    ? <AskFirst title={`Remove “${c.name}”?`} yes="Remove campaign" busy={busy} onYes={() => { setRemoving(null); void run(() => api("DELETE", `/campaigns/${c.id}`), "Campaign removed."); }} onNo={() => setRemoving(null)}>{c.status === "sent" ? "It comes off this list. Emails already sent can't be unsent." : c.status === "scheduled" ? "It won't go out, and it comes off this list." : "It comes off this list."}</AskFirst>
                    : <span className="row" style={{ justifyContent: "flex-end", flexWrap: "wrap" }}>
                      {open && <button type="button" className="btn primary sm" disabled={sendQ.busy} onClick={() => send(c)}>{c.sendAt && new Date(c.sendAt) > new Date() ? "Schedule…" : "Send…"}</button>}
                      {open && <button type="button" className="btn sm" onClick={() => setEditing(c)}>Edit</button>}
                      {c.status === "scheduled" && <button type="button" className="btn ghost sm" disabled={busy} onClick={() => void run(() => api("POST", `/campaigns/${c.id}/cancel`, {}), "Cancelled. It won't go out.")}>Cancel</button>}
                      <button type="button" className="btn ghost sm" disabled={busy} onClick={() => void run(() => api("POST", `/campaigns/${c.id}/duplicate`, {}), "Copied as a new draft.")}>Copy</button>
                      <button type="button" className="btn ghost sm danger" onClick={() => setRemoving(c.id)}>Remove…</button>
                    </span>}
                </td>
              </tr>
            );
          })}</tbody>
        </table></div>
      )}
      {!list.length && emails.length > 0 && <Notice kind="info" title="No campaigns yet">Send a newsletter, an offer or news to everyone, or to a segment.</Notice>}
      {editing && <CampaignForm c={editing === "new" ? null : editing} emails={emails} segments={segments} onClose={() => setEditing(null)} onDone={(m, sendNow) => { setEditing(null); say(m); load(); if (sendNow) send(sendNow); }} />}
      {toast}
    </section>
  );
}

function CampaignForm({ c, emails, segments, onClose, onDone }: { c: Campaign | null; emails: Opt[]; segments: Opt[]; onClose(): void; onDone(m: string, sendNow?: Campaign): void }) {
  const [name, setName] = useState(c?.name ?? "");
  const [emailId, setEmailId] = useState(c?.emailId ?? emails[0]?.id ?? "");
  const [segmentId, setSegmentId] = useState(c?.segmentId ?? "");
  const [later, setLater] = useState(!!c?.sendAt);
  const [at, setAt] = useState(toLocal(c?.sendAt ?? null));
  const confirm = useConfirm();
  const email = emails.find((e) => e.id === emailId);
  let saved: Campaign | null = null;
  const save = (thenSend: boolean) => void confirm.run(async () => {
    saved = await api<Campaign>(c ? "PATCH" : "POST", c ? `/campaigns/${c.id}` : "/campaigns", { name: name.trim(), emailId, segmentId: segmentId || null, sendAt: later && at ? new Date(at).toISOString() : null });
  }, () => onDone(c ? "Campaign saved." : "Saved as a draft.", thenSend && saved ? { ...saved, name: name.trim() } : undefined));
  const ready = !!name.trim() && !!emailId && (!later || !!at);
  return (
    <Modal title={c ? `Edit “${c.name}”` : "New campaign"} onClose={onClose} onSubmit={() => ready && save(false)} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      <button type="submit" className="btn" disabled={confirm.busy || !ready}>Save as draft</button>
      <button type="button" className="btn primary" disabled={confirm.busy || !ready} onClick={() => save(true)}>{later ? "Save and schedule…" : "Save and send…"}</button>
    </>}>
      <label className="fld">Name <input aria-label="Campaign name" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. December newsletter" /></label>
      <label className="fld">Email<select aria-label="Email" value={emailId} onChange={(e) => setEmailId(e.target.value)}>{emails.map((e) => <option key={e.id} value={e.id}>{e.name}{e.purpose === "service" ? " (service)" : ""}</option>)}</select></label>
      {email?.purpose === "marketing" && <span className="hint">A marketing email: only people who agreed to marketing emails get it.</span>}
      {email?.purpose === "service" && <span className="hint">A service email goes to everyone in the audience. Use it only for things about their account or bookings, not offers.</span>}
      <label className="fld">To<select aria-label="To" value={segmentId} onChange={(e) => setSegmentId(e.target.value)}><option value="">Everyone</option>{segments.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      <div className="seg" role="group" aria-label="When" style={{ alignSelf: "flex-start" }}>
        <button type="button" aria-pressed={!later} onClick={() => setLater(false)}>When I press Send</button>
        <button type="button" aria-pressed={later} onClick={() => setLater(true)}>At a set time</button>
      </div>
      {later && <label className="fld">Send at<input type="datetime-local" aria-label="Send at" value={at} onChange={(e) => setAt(e.target.value)} /></label>}
      <span className="hint">You're asked before anything goes out, with how many people it reaches.</span>
      {confirm.node}
    </Modal>
  );
}
