import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../lib/api";
import { Notice } from "../components/ui";
import { Segments } from "./marketing/Segments";
import { Emails } from "./marketing/Emails";
import { Journeys } from "./marketing/Journeys";
import { Campaigns } from "./marketing/Campaigns";
import { Banners } from "./marketing/Banners";
import { Loyalty } from "./marketing/Loyalty";
import { Referrals } from "./marketing/Referrals";
import { Ads } from "./marketing/Ads";

/**
 * Marketing (owners and admins), as in the preview: reach the right clients at the right time.
 * Tabs: Journeys, Emails, Campaigns, Segments, Banners, Loyalty, Ads and Referrals. Marketing is on Growth and Signature; the API refuses what the plan doesn't include.
 */
const TABS = [["journeys", "Journeys"], ["emails", "Emails"], ["campaigns", "Campaigns"], ["segments", "Segments"], ["banners", "Banners"], ["loyalty", "Loyalty"], ["ads", "Ads"], ["referrals", "Referrals"]] as const;
type Tab = (typeof TABS)[number][0];

export function Marketing() {
  const [params, setParams] = useSearchParams();
  const tab = (TABS.find(([k]) => k === params.get("tab"))?.[0] ?? "journeys") as Tab;
  const [org, setOrg] = useState<{ plan: string; currency: string; on: boolean } | null>(null);
  useEffect(() => {
    api<{ plan: string; currency: string; features?: Record<string, boolean> }>("GET", "/settings").then((s) => setOrg({ plan: s.plan, currency: s.currency, on: s.features?.marketing !== false }), () => setOrg({ plan: "signature", currency: "SGD", on: true }));
  }, []);
  const inPlan = org ? org.plan === "growth" || org.plan === "signature" : true;
  return (
    <>
      <div className="pagehead"><div><h1>Marketing</h1><p className="muted">Reach the right clients at the right time: journeys that run by themselves, emails and campaigns, groups of clients, banners in the app, loyalty points, ads and referrals.</p></div></div>
      {org && !inPlan && <Notice kind="info" title="Marketing comes with Growth and Signature">Journeys, emails, campaigns, segments, banners, loyalty and referrals are part of Marketing. You can look around here; turning things on needs Growth or Signature.</Notice>}
      {org && inPlan && !org.on && <Notice kind="info" title="Marketing is switched off">Switch it on under Setup, Features to send campaigns and use banners, loyalty and referrals with clients.</Notice>}
      <div className="seg" role="group" aria-label="Marketing" style={{ alignSelf: "flex-start", flexWrap: "wrap" }}>
        {TABS.map(([k, l]) => <button key={k} type="button" aria-pressed={tab === k} onClick={() => setParams(k === "journeys" ? {} : { tab: k })}>{l}</button>)}
      </div>
      {!org ? <p className="loading">Loading…</p>
        : tab === "journeys" ? <Journeys currency={org.currency} openId={params.get("open")} onOpened={() => setParams({}, { replace: true })} />
          : tab === "emails" ? <Emails />
          : tab === "campaigns" ? <Campaigns goToEmails={() => setParams({ tab: "emails" })} />
          : tab === "segments" ? <Segments currency={org.currency} />
          : tab === "banners" ? <Banners />
            : tab === "loyalty" ? <Loyalty currency={org.currency} />
            : tab === "ads" ? <Ads />
              : <Referrals currency={org.currency} />}
    </>
  );
}
