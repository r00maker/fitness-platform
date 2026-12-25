import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../lib/api";
import { Notice } from "../components/ui";
import { Segments } from "./marketing/Segments";
import { Emails } from "./marketing/Emails";
import { Campaigns } from "./marketing/Campaigns";
import { Banners } from "./marketing/Banners";
import { Loyalty } from "./marketing/Loyalty";
import { Referrals } from "./marketing/Referrals";

/**
 * Marketing (owners and admins), as in the preview: reach the right clients at the right time.
 * Built so far: Emails, Campaigns, Segments, Banners, Loyalty and Referrals. Journeys and ads
 * come next. Marketing is on Growth and Signature; the API refuses what the plan doesn't include.
 */
const TABS = [["emails", "Emails"], ["campaigns", "Campaigns"], ["segments", "Segments"], ["banners", "Banners"], ["loyalty", "Loyalty"], ["referrals", "Referrals"]] as const;
type Tab = (typeof TABS)[number][0];

export function Marketing() {
  const [params, setParams] = useSearchParams();
  const tab = (TABS.find(([k]) => k === params.get("tab"))?.[0] ?? "emails") as Tab;
  const [org, setOrg] = useState<{ plan: string; currency: string; on: boolean } | null>(null);
  useEffect(() => {
    api<{ plan: string; currency: string; features?: Record<string, boolean> }>("GET", "/settings").then((s) => setOrg({ plan: s.plan, currency: s.currency, on: s.features?.marketing !== false }), () => setOrg({ plan: "signature", currency: "SGD", on: true }));
  }, []);
  const inPlan = org ? org.plan === "growth" || org.plan === "signature" : true;
  return (
    <>
      <div className="pagehead"><div><h1>Marketing</h1><p className="muted">Reach the right clients at the right time: emails and campaigns, groups of clients, banners in the app, loyalty points and referrals.</p></div></div>
      {org && !inPlan && <Notice kind="info" title="Marketing comes with Growth and Signature">Emails, campaigns, segments, banners, loyalty and referrals are part of Marketing. You can look around here; turning things on needs Growth or Signature.</Notice>}
      {org && inPlan && !org.on && <Notice kind="info" title="Marketing is switched off">Switch it on under Setup, Features to send campaigns and use banners, loyalty and referrals with clients.</Notice>}
      <div className="seg" role="group" aria-label="Marketing" style={{ alignSelf: "flex-start", flexWrap: "wrap" }}>
        {TABS.map(([k, l]) => <button key={k} type="button" aria-pressed={tab === k} onClick={() => setParams(k === "emails" ? {} : { tab: k })}>{l}</button>)}
      </div>
      {!org ? <p className="loading">Loading…</p>
        : tab === "emails" ? <Emails />
          : tab === "campaigns" ? <Campaigns goToEmails={() => setParams({})} />
          : tab === "segments" ? <Segments currency={org.currency} />
          : tab === "banners" ? <Banners />
            : tab === "loyalty" ? <Loyalty currency={org.currency} />
              : <Referrals currency={org.currency} />}
    </>
  );
}
