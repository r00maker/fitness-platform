import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, type ApiError } from "../../lib/api";
import { Notice, useToast } from "../../components/ui";
import { AskFirst, NumberField } from "./shared";

/**
 * Ads (owners and admins), as in the preview: from an ad to a paying client, and back to the ad
 * platforms so they find more people who actually pay.
 *  - Results: leads → joined → bought, by platform and by campaign, over 30, 90 or 365 days.
 *  - Connect ads: Meta (the Page that runs lead ads, and the dataset and Conversions API token for
 *    sending sign-ups and first purchases back) and Google (the lead form webhook and its key, and
 *    a private conversions address Google Ads reads). Tokens are stored encrypted and never shown
 *    again; the Google key and address are shown so they can be pasted into Google Ads.
 *  - Follow-up: the first email new leads get (with their own sign-up link), a reminder, and an
 *    alert to the team.
 * The leads themselves are under Leads in the menu.
 */
interface Settings {
  meta: { pageId: string | null; pageConnected: boolean; pixelId: string | null; conversionsConnected: boolean; sendConversions: boolean; lastError: string | null; webhookUrl: string; webhookReady: boolean };
  google: { leadWebhookUrl: string; key: string; feedEnabled: boolean; feedUrl: string; signupName: string; purchaseName: string };
  phoneCountryCode: string;
  followUp: { enabled: boolean; firstEmailId: string | null; reminderEmailId: string | null; reminderDays: number; notifyTeam: boolean };
}
interface Row { source: string; label: string; leads: number; joinedFromAdWithoutForm: number; joined: number; bought: number; revenue: string; revenueCents: number; leadToJoin: string; joinToBuy: string }
interface Funnel { days: number; total: { leads: number; joined: number; bought: number; revenue: string; revenueCents: number }; sources: Row[]; campaigns: { name: string; source: string; leads: number; joined: number; bought: number; revenue: string }[] }
type View = "results" | "connect" | "follow";

const share = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "–");
const SHORT: Record<string, string> = { meta: "Meta", google: "Google", classpass: "ClassPass", manual: "Added by the studio" };

export function Ads() {
  const [view, setView] = useState<View>("results");
  const [s, setS] = useState<Settings | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [toast, say] = useToast();
  useEffect(() => { api<Settings>("GET", "/ads/settings").then(setS, (e: ApiError) => setErr(e.message)); }, []);
  const save = async (patch: Record<string, unknown>, msg: string) => {
    try { setS(await api<Settings>("PATCH", "/ads/settings", patch)); say(msg); return true; } catch (e) { say((e as ApiError).message); return false; }
  };
  if (err) return <Notice kind="error" title="Ads didn't load">{err}</Notice>;
  if (!s) return <p className="loading">Loading…</p>;
  return (
    <section aria-label="Ads" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
        <div className="seg" role="group" aria-label="Ads view">
          {([["results", "Results"], ["connect", "Connect ads"], ["follow", "Follow-up"]] as const).map(([k, l]) => <button key={k} type="button" aria-pressed={view === k} onClick={() => setView(k)}>{l}</button>)}
        </div>
        <span className="muted">Enquiries from your ads are under <Link to="/leads">Leads</Link>.</span>
      </div>
      {view === "results" ? <Results s={s} /> : view === "connect" ? <Connect s={s} setS={setS} save={save} say={say} /> : <FollowUp s={s} save={save} />}
      {toast}
    </section>
  );
}

function Results({ s }: { s: Settings }) {
  const [days, setDays] = useState(30);
  const [f, setF] = useState<Funnel | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { setF(null); api<Funnel>("GET", `/ads/funnel?days=${days}`).then(setF, (e: ApiError) => setErr(e.message)); }, [days]);
  if (err) return <Notice kind="error">{err}</Notice>;
  const direct = f ? f.sources.reduce((a, r) => a + r.joinedFromAdWithoutForm, 0) : 0;
  const top = f ? Math.max(f.total.leads + direct, 1) : 1;
  const sentTo = [s.meta.sendConversions && "Meta", s.google.feedEnabled && "Google"].filter(Boolean).join(" and ");
  const stage = (label: string, n: number, help: string) => (
    <div className="fnl"><div className="fnlhead"><span>{label}</span><b>{n}</b></div><div className="fnlbar"><span style={{ width: `${Math.max(n ? 4 : 0, Math.round((n / top) * 100))}%` }} /></div><span className="hint">{help}</span></div>
  );
  return (<>
    <section className="card" aria-label="From ad to paying client" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
        <h2>From ad to paying client</h2>
        <div className="seg" role="group" aria-label="Period">{([[30, "Last 30 days"], [90, "Last 90 days"], [365, "Last year"]] as const).map(([d, l]) => <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)}>{l}</button>)}</div>
      </div>
      {!f ? <p className="loading">Loading…</p> : (
        <div className="fnlgrid">
          {stage("Came in", f.total.leads + direct, `${f.total.leads} ${f.total.leads === 1 ? "lead" : "leads"} from forms, ${direct} straight from an ad`)}
          {stage("Joined", f.total.joined, `${share(f.total.joined, f.total.leads + direct)} made an account`)}
          {stage("Bought", f.total.bought, `${share(f.total.bought, f.total.joined)} of those who joined paid`)}
          <div className="fnl rev"><div className="fnlhead"><span>First purchases</span><b>{f.total.revenue}</b></div><span className="hint">What new clients from ads paid the first time. Compare it with what you spent on the ads.</span></div>
        </div>
      )}
    </section>
    {f && <>
      <section className="card" aria-label="By platform">
        <h2>By platform</h2>
        <div className="tblwrap"><table className="tbl">
          <thead><tr><th>Platform</th><th className="num">Leads</th><th className="num" title="Joined straight from an ad click, without a form">From ad clicks</th><th className="num">Joined</th><th className="num">Bought</th><th className="num" title="Of everyone who joined, how many paid">Joined → bought</th><th className="num">First purchases</th></tr></thead>
          <tbody>{f.sources.map((r) => <tr key={r.source}><td><b>{r.label}</b></td><td className="num">{r.leads}</td><td className="num">{r.source === "manual" || r.source === "classpass" ? "–" : r.joinedFromAdWithoutForm}</td><td className="num">{r.joined}</td><td className="num">{r.bought}</td><td className="num">{r.joinToBuy}</td><td className="num"><b>{r.revenue}</b></td></tr>)}</tbody>
        </table></div>
      </section>
      <section className="card" aria-label="By campaign">
        <h2>By campaign</h2>
        <span className="hint">Lead form campaigns, best first. Campaign names come from Meta and Google.</span>
        {f.campaigns.length ? (
          <div className="tblwrap"><table className="tbl">
            <thead><tr><th>Campaign</th><th>Platform</th><th className="num">Leads</th><th className="num">Joined</th><th className="num">Bought</th><th className="num">First purchases</th></tr></thead>
            <tbody>{f.campaigns.map((c) => <tr key={c.name}><td><b>{c.name}</b></td><td>{SHORT[c.source] ?? c.source}</td><td className="num">{c.leads}</td><td className="num">{c.joined}</td><td className="num">{c.bought}</td><td className="num">{c.revenue}</td></tr>)}</tbody>
          </table></div>
        ) : <p className="muted">No campaigns in this period yet.</p>}
      </section>
      <Notice kind="info" title="Sent back to your ads">{sentTo ? `Each sign-up and first purchase from an ad is sent back to ${sentTo}, so they can find more people who actually pay, not just people who click.` : "Results aren't being sent back to Meta or Google yet. Switch it on under Connect ads, so your ads find more people who actually pay."}</Notice>
    </>}
  </>);
}

/** A value to paste somewhere else, with a Copy button (and optionally hidden until shown). */
function CopyField({ label, value, secret, say }: { label: string; value: string; secret?: boolean; say(m: string): void }) {
  const [shown, setShown] = useState(!secret);
  return (
    <div className="fld">{label}
      <span className="row" style={{ flexWrap: "nowrap", alignItems: "center" }}>
        <input readOnly aria-label={label} value={shown ? value : "••••••••••••••••"} style={{ flex: 1, minWidth: 0, fontFamily: "ui-monospace, monospace", fontSize: 12.5 }} />
        {secret && <button type="button" className="btn ghost sm" onClick={() => setShown(!shown)}>{shown ? "Hide" : "Show"}</button>}
        <button type="button" className="btn sm" onClick={() => { void navigator.clipboard?.writeText(value).then(() => say(`${label} copied.`), () => say("Couldn't copy. Select it and copy it yourself.")); }}>Copy</button>
      </span>
    </div>
  );
}

/** A token: never shown back. Paste a new one to connect or replace it, or remove it. */
function TokenField({ label, connected, onSave, onRemove, help }: { label: string; connected: boolean; onSave(v: string): Promise<boolean>; onRemove(): void; help: string }) {
  const [v, setV] = useState("");
  const [editing, setEditing] = useState(!connected);
  useEffect(() => setEditing(!connected), [connected]);
  return (
    <div className="fld">{label}
      {editing ? (
        <span className="row" style={{ flexWrap: "nowrap" }}>
          <input type="password" autoComplete="off" aria-label={label} value={v} onChange={(e) => setV(e.target.value)} placeholder="Paste it here" style={{ flex: 1, minWidth: 0 }} />
          <button type="button" className="btn sm" disabled={v.trim().length < 20} onClick={() => void onSave(v.trim()).then((ok) => { if (ok) setV(""); })}>Save</button>
          {connected && <button type="button" className="btn ghost sm" onClick={() => { setEditing(false); setV(""); }}>Cancel</button>}
        </span>
      ) : (
        <span className="row"><span className="tag ok">Saved</span><span className="hint">Stored encrypted; it's never shown again.</span><button type="button" className="btn ghost sm" onClick={() => setEditing(true)}>Replace</button><button type="button" className="btn ghost sm danger" onClick={onRemove}>Remove</button></span>
      )}
      <span className="hint" style={{ fontWeight: 400 }}>{help}</span>
    </div>
  );
}

function Connect({ s, setS, save, say }: { s: Settings; setS(s: Settings): void; save(p: Record<string, unknown>, m: string): Promise<boolean>; say(m: string): void }) {
  const [pageId, setPageId] = useState(s.meta.pageId ?? "");
  const [pixelId, setPixelId] = useState(s.meta.pixelId ?? "");
  const [testCode, setTestCode] = useState("");
  const [signupName, setSignupName] = useState(s.google.signupName);
  const [purchaseName, setPurchaseName] = useState(s.google.purchaseName);
  const [cc, setCc] = useState(s.phoneCountryCode);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const sendTest = async () => {
    setBusy(true);
    try { const r = await api<{ sent: number; error: string | null }>("POST", "/ads/meta/send", testCode.trim() ? { testEventCode: testCode.trim() } : {}); say(r.error ? `Meta said: ${r.error}` : r.sent ? `Sent ${r.sent} ${r.sent === 1 ? "result" : "results"} to Meta.` : "Nothing waiting to send. New sign-ups and purchases go automatically."); } catch (e) { say((e as ApiError).message); } finally { setBusy(false); }
  };
  return (<>
    <section className="card" aria-label="Meta (Facebook and Instagram)" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <h2>Meta (Facebook and Instagram)</h2>
      <h3 className="subhead">1. Leads from lead ads</h3>
      {!s.meta.webhookReady && <Notice kind="warn">Receiving Meta leads isn't set up on this server yet. Ask whoever runs it to add Meta's app details (META_APP_SECRET and META_VERIFY_TOKEN).</Notice>}
      <div className="formgrid">
        <label className="fld">Facebook Page ID<span className="row" style={{ flexWrap: "nowrap" }}><input aria-label="Facebook Page ID" inputMode="numeric" value={pageId} onChange={(e) => setPageId(e.target.value.replace(/\D/g, ""))} style={{ flex: 1, minWidth: 0 }} /><button type="button" className="btn sm" disabled={pageId === (s.meta.pageId ?? "")} onClick={() => void save({ metaPageId: pageId || null }, "Page ID saved.")}>Save</button></span></label>
        <TokenField label="Page access token" connected={s.meta.pageConnected} help="A token that can read the Page's leads (from Meta Business Suite)." onSave={(v) => save({ metaPageToken: v }, "Page token saved.")} onRemove={() => void save({ metaPageToken: null }, "Page token removed. New Meta leads can't be read until you add one.")} />
      </div>
      <CopyField label="Webhook address (for your Meta app)" value={s.meta.webhookUrl} say={say} />
      <h3 className="subhead">2. Send results back to Meta</h3>
      <span className="hint">Sign-ups and first purchases from your ads go back through the Conversions API, with email and phone hashed so Meta never sees them as text.</span>
      <div className="formgrid">
        <label className="fld">Dataset (pixel) ID<span className="row" style={{ flexWrap: "nowrap" }}><input aria-label="Dataset ID" inputMode="numeric" value={pixelId} onChange={(e) => setPixelId(e.target.value.replace(/\D/g, ""))} style={{ flex: 1, minWidth: 0 }} /><button type="button" className="btn sm" disabled={pixelId === (s.meta.pixelId ?? "")} onClick={() => void save({ metaPixelId: pixelId || null }, "Dataset ID saved.")}>Save</button></span></label>
        <TokenField label="Conversions API token" connected={s.meta.conversionsConnected} help="From Events Manager: your dataset, Settings, Conversions API." onSave={(v) => save({ metaCapiToken: v }, "Conversions API token saved.")} onRemove={() => void save({ metaCapiToken: null, metaSendConversions: false }, "Token removed, and sending results to Meta is off.")} />
      </div>
      <label className="check"><input type="checkbox" aria-label="Send results to Meta" checked={s.meta.sendConversions} onChange={(e) => void save({ metaSendConversions: e.target.checked }, e.target.checked ? "Sign-ups and first purchases now go back to Meta." : "Results no longer go to Meta.")} /> Send sign-ups and first purchases to Meta</label>
      {s.meta.lastError && <Notice kind="warn" title="Meta's last answer">{s.meta.lastError}</Notice>}
      {s.meta.conversionsConnected && s.meta.pixelId && (
        <span className="row" style={{ alignItems: "flex-end", flexWrap: "wrap" }}>
          <label className="fld"><span>Test event code <span className="hint" style={{ fontWeight: 400 }}>(optional, from Test events)</span></span><input aria-label="Test event code" value={testCode} onChange={(e) => setTestCode(e.target.value)} style={{ maxWidth: 200 }} /></label>
          <button type="button" className="btn sm" disabled={busy} onClick={() => void sendTest()}>{testCode.trim() ? "Send a test" : "Send waiting results now"}</button>
        </span>
      )}
    </section>
    <section className="card" aria-label="Google" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <h2>Google</h2>
      <h3 className="subhead">1. Leads from lead form ads</h3>
      <span className="hint">In Google Ads, open your lead form, choose to send leads to a webhook, and paste these two.</span>
      <CopyField label="Webhook address (for Google lead forms)" value={s.google.leadWebhookUrl} say={say} />
      <CopyField label="Key" value={s.google.key} secret say={say} />
      <h3 className="subhead">2. Send results back to Google</h3>
      <span className="hint">Google Ads reads this private address on a schedule (Goals, Conversions, Uploads, Schedule, HTTPS). Keep it private: anyone with it sees which ad clicks turned into sign-ups and purchases.</span>
      <label className="check"><input type="checkbox" aria-label="Share results with Google" checked={s.google.feedEnabled} onChange={(e) => void save({ googleFeedEnabled: e.target.checked }, e.target.checked ? "Google can now read your results." : "The address stops working until you switch it back on.")} /> Let Google Ads read sign-ups and first purchases</label>
      {s.google.feedEnabled && <CopyField label="Conversions address" value={s.google.feedUrl} secret say={say} />}
      <div className="formgrid">
        <label className="fld">Sign-up conversion name<input aria-label="Sign-up conversion name" maxLength={100} value={signupName} onChange={(e) => setSignupName(e.target.value)} /></label>
        <label className="fld">Purchase conversion name<input aria-label="Purchase conversion name" maxLength={100} value={purchaseName} onChange={(e) => setPurchaseName(e.target.value)} /></label>
      </div>
      <span className="row"><button type="button" className="btn sm" disabled={!signupName.trim() || !purchaseName.trim() || (signupName === s.google.signupName && purchaseName === s.google.purchaseName)} onClick={() => void save({ googleSignupName: signupName.trim(), googlePurchaseName: purchaseName.trim() }, "Conversion names saved. Use the same names in Google Ads.")}>Save names</button><span className="hint">They have to match the conversion actions in Google Ads exactly.</span></span>
      {asking
        ? <AskFirst title="Make new Google keys?" yes="Make new keys" busy={busy} onYes={() => { setBusy(true); void api<Settings>("POST", "/ads/settings/rotate-google-keys", {}).then((x) => { setS(x); say("New keys made. Paste the new key and address into Google Ads."); }, (e: ApiError) => say(e.message)).finally(() => { setBusy(false); setAsking(false); }); }} onNo={() => setAsking(false)}>The old key and conversions address stop working straight away, so Google leads and results stop until you paste the new ones into Google Ads. Do this if a key was shared by mistake.</AskFirst>
        : <span><button type="button" className="btn ghost sm" onClick={() => setAsking(true)}>Make new keys…</button></span>}
    </section>
    <section className="card" aria-label="Phone numbers" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <h2>Phone numbers</h2>
      <span className="hint">Added to local numbers before they're hashed and matched, so the platforms can match them.</span>
      <span className="row" style={{ alignItems: "flex-end" }}>
        <label className="fld">Country code<span className="row" style={{ flexWrap: "nowrap", alignItems: "center" }}><span>+</span><input aria-label="Country code" inputMode="numeric" maxLength={4} value={cc} onChange={(e) => setCc(e.target.value.replace(/\D/g, ""))} style={{ maxWidth: 90 }} /></span></label>
        <button type="button" className="btn sm" disabled={!cc || cc === s.phoneCountryCode} onClick={() => void save({ phoneCountryCode: cc }, "Saved.")}>Save</button>
      </span>
    </section>
  </>);
}

function FollowUp({ s, save }: { s: Settings; save(p: Record<string, unknown>, m: string): Promise<boolean> }) {
  const [emails, setEmails] = useState<{ id: string; name: string }[] | null>(null);
  const [first, setFirst] = useState(s.followUp.firstEmailId ?? "");
  const [reminder, setReminder] = useState(s.followUp.reminderEmailId ?? "");
  const [days, setDays] = useState<number | null>(s.followUp.reminderDays);
  const [team, setTeam] = useState(s.followUp.notifyTeam);
  const load = useCallback(() => { api<{ id: string; name: string }[]>("GET", "/emails").then(setEmails, () => setEmails([])); }, []);
  useEffect(() => { load(); }, [load]);
  const dirty = first !== (s.followUp.firstEmailId ?? "") || reminder !== (s.followUp.reminderEmailId ?? "") || days !== s.followUp.reminderDays || team !== s.followUp.notifyTeam;
  return (
    <section className="card" aria-label="Follow-up for new leads" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
        <div><h2>Follow-up for new leads</h2><span className="muted">What happens when someone fills in a lead form, so nobody waits.</span></div>
        <label className="check"><input type="checkbox" aria-label="Follow-up on" checked={s.followUp.enabled} onChange={(e) => void save({ leadFollowUp: e.target.checked, ...(e.target.checked && !s.followUp.firstEmailId && first ? { leadFirstEmailId: first } : {}) }, e.target.checked ? "New leads now get your first email straight away." : "Follow-up emails are off.")} /> On</label>
      </div>
      {!emails ? <p className="loading">Loading…</p> : !emails.length ? <Notice kind="info">Make an email under Emails first (the ready-made “Your intro offer is waiting” works well). Each lead gets it with their own sign-up link.</Notice> : <>
        <div className="formgrid">
          <label className="fld">First email, straight away<select aria-label="First email" value={first} onChange={(e) => setFirst(e.target.value)}><option value="">Choose an email</option>{emails.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
          <label className="fld">Reminder, if they haven't joined<select aria-label="Reminder email" value={reminder} onChange={(e) => setReminder(e.target.value)}><option value="">No reminder</option>{emails.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
          {reminder && <NumberField label="Send the reminder after" aria="Reminder after days" value={days} min={1} suffix="days" onChange={setDays} />}
        </div>
        <span className="hint">Use {"{{join_link}}"} in a button: in emails to leads, it's their own sign-up link, so when they join, their lead is matched.</span>
        <label className="check"><input type="checkbox" checked={team} onChange={(e) => setTeam(e.target.checked)} /> Tell the team about each new lead (so someone can call)</label>
        <span className="row"><button type="button" className="btn primary" disabled={!dirty || !days} onClick={() => void save({ leadFirstEmailId: first || null, leadReminderEmailId: reminder || null, leadReminderDays: Math.max(1, Math.min(30, days ?? 1)), leadNotifyTeam: team }, "Follow-up saved.")}>Save</button></span>
      </>}
    </section>
  );
}
