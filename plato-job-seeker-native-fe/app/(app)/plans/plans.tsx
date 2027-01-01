"use client";

import { motion, useReducedMotion } from "motion/react";
import { Check } from "lucide-react";
import {
  formatTokens,
  type CheckoutItem,
  type PlanRequest,
  type Subscription,
  type TokenEstimate,
  type TokenPrices,
} from "@/lib/credits/api";
import {
  periodOf,
  PERIODS,
  priceFor,
  savedUsd,
  sold,
  topSaving,
  usd,
  type Every,
} from "@/lib/credits/periods";
import { fadeUpItem, staggerContainer } from "@/lib/motion-variants";

export type Ask = (key: string, item: CheckoutItem) => void;

// "About 280 tailored CVs": a month of tokens in things a person does (the server's estimates).
const PERKS: {
  action: TokenEstimate["action"];
  text: (n: string) => React.ReactNode;
}[] = [
  {
    action: "resume",
    text: (n) => (
      <>
        About <strong>{n}</strong> tailored CVs
      </>
    ),
  },
  {
    action: "deep_search",
    text: (n) => (
      <>
        About <strong>{n}</strong> job searches
      </>
    ),
  },
];
// 6,128 -> "6,100": a forecast, not a balance.
const about = (n: number) =>
  formatTokens(n >= 1000 ? Math.round(n / 100) * 100 : Math.round(n / 10) * 10);

function fitLine(
  monthly: number,
  used: number,
): { text: string; tone: "ok" | "tight" } | null {
  if (used < 1) return null;
  const spare = monthly - used;
  if (spare < 0)
    return {
      text: `At your usage, about ${about(-spare)} short each month`,
      tone: "tight",
    };
  if (spare < monthly * 0.2)
    return { text: "At your usage, almost nothing left over", tone: "tight" };
  return { text: `At your usage, about ${about(spare)} to spare`, tone: "ok" };
}

const isFor = (r: PlanRequest, kind: PlanRequest["kind"], key: string) =>
  r.kind === kind && r.key === key;

// The plans the admin has on sale, cheapest first. Your plan is marked. Upgrade opens the payment page (or sends a
// request while online payment is closed); someone who pays by card can also move to a cheaper plan at the next renewal.
export function Plans({
  plans: all,
  every,
  onEvery,
  current,
  used,
  estimates,
  requests,
  busy,
  online,
  subscription,
  onAsk,
}: {
  plans: TokenPrices["plans"];
  every: Every;
  onEvery: (e: Every) => void;
  current: string | null;
  used: number | null;
  estimates: TokenEstimate[] | null;
  requests: PlanRequest[] | null;
  busy: string | null;
  online: boolean;
  subscription: Subscription | null;
  onAsk: Ask;
}) {
  const reduced = !!useReducedMotion();
  const options = sold(Object.values(all));
  const period = options.find((o) => o.key === every) ?? PERIODS[0];
  // what can be paid this way, next to Free and the plan they have
  const plans = Object.fromEntries(
    Object.entries(all).filter(
      ([k, p]) => !p.priceUsd || k === current || priceFor(p, period.key),
    ),
  );
  const best = Math.max(
    0,
    ...options.slice(1).map((o) => topSaving(Object.values(all), o.key)),
  );
  // how they pay now, when they pay by card
  const has = periodOf(subscription?.every);
  const order = Object.keys(plans).sort(
    (a, b) =>
      plans[a].priceUsd - plans[b].priceUsd ||
      plans[a].monthly - plans[b].monthly,
  );
  const rank = (k: string) => order.indexOf(k);
  // a plan you are not on yet sits above you when it costs more (an inactive current plan ranks by nothing: all are up)
  const above = (k: string) =>
    plans[k].priceUsd > 0 &&
    (current === null || rank(current) < 0 || rank(k) > rank(current));
  // one solid button: the tagged plan if it is an upgrade, else the next plan up
  const primary =
    order.find((k) => above(k) && plans[k].badge) ?? order.find(above);
  return (
    <>
      {options.length > 1 && (
        <div className="per">
          <div role="group" aria-label="How long" className="sw">
            {options.map((o) => (
              <button
                key={o.key}
                type="button"
                aria-pressed={o.key === period.key}
                data-ai={`tokens.every.${o.key}`}
                onClick={() => onEvery(o.key)}
              >
                {o.label}
              </button>
            ))}
          </div>
          {best > 0 && (
            <span className="ss">Pay for longer and save up to {best}%</span>
          )}
        </div>
      )}
      <motion.div
        className="grid"
        data-n={order.length}
        variants={staggerContainer}
        initial="hidden"
        animate="show"
        aria-label="Plans"
        role="list"
      >
        {order.map((k) => {
          const p = plans[k];
          const price = priceFor(p, period.key);
          const same = current === k;
          // the plan they have, paid another way: longer is paid now, shorter starts at the renewal
          const other =
            same &&
            online &&
            !!subscription &&
            !!price &&
            p.priceUsd > 0 &&
            period.key !== has.key;
          const mine = same && !other;
          const longer = other && period.months > has.months;
          const booked =
            subscription?.nextPlan === k &&
            (subscription.nextEvery ?? has.key) === period.key;
          const saves = savedUsd(p, period.key);
          const asked =
            !online &&
            (requests?.some(
              (r) => isFor(r, "plan", k) && (r.every ?? "month") === period.key,
            ) ??
              false);
          const canSwitch =
            online && !!subscription && !subscription.pastDue && p.priceUsd > 0;
          const fit = used === null ? null : fitLine(p.monthly, used);
          return (
            <motion.article
              key={k}
              role="listitem"
              variants={reduced ? undefined : fadeUpItem}
              data-ai={`tokens.plan.${k}`}
              aria-current={same ? "true" : undefined}
              aria-label={`${p.label} plan`}
              className={`plan${same ? " cur" : ""}`}
            >
              <div className="pa">
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    minHeight: 22,
                  }}
                >
                  <h2 style={{ margin: 0, fontSize: 17, fontWeight: 800 }}>
                    {p.label}
                  </h2>
                  {same ? (
                    <span className="badge">
                      <Check size={12} strokeWidth={3} aria-hidden="true" />
                      Your plan
                    </span>
                  ) : p.badge ? (
                    <span className="badge">{p.badge}</span>
                  ) : null}
                </div>
                <div
                  style={{ display: "flex", alignItems: "baseline", gap: 4 }}
                >
                  <span className="price">${usd(price ?? p.priceUsd)}</span>
                  <span style={{ fontSize: 14, color: "#4A5B73" }}>
                    {price && p.priceUsd && period.months > 1
                      ? `/ ${period.label}`
                      : "/ month"}
                  </span>
                </div>
                {!!price && p.priceUsd > 0 && period.months > 1 && (
                  <span className="ss">
                    ${usd(price / period.months)} a month
                    {saves > 0 && <strong> · You save ${usd(saves)}</strong>}
                  </span>
                )}
                {p.description && (
                  <p style={{ margin: 0, fontSize: 14, color: "#33445C" }}>
                    {p.description}
                  </p>
                )}
              </div>
              <div aria-hidden="true" className="dv" />
              <div className="pz">
                <span style={{ fontSize: 16, fontWeight: 800 }}>
                  {formatTokens(p.monthly)} tokens a month
                </span>
                <ul
                  style={{
                    listStyle: "none",
                    margin: 0,
                    padding: 0,
                    display: "flex",
                    flexDirection: "column",
                    gap: 12,
                  }}
                >
                  {PERKS.map(({ action, text }) => {
                    const e = estimates?.find((x) => x.action === action);
                    if (
                      estimates &&
                      (!e || e.about <= 0 || p.monthly < e.about)
                    )
                      return null;
                    return (
                      <li key={action} className="li">
                        <span className="ck" aria-hidden="true">
                          <Check size={12} strokeWidth={3} />
                        </span>
                        {e ? (
                          <span>
                            {text(
                              formatTokens(Math.floor(p.monthly / e.about)),
                            )}
                          </span>
                        ) : (
                          <span
                            className="sk"
                            style={{ height: 14, width: "60%" }}
                          />
                        )}
                      </li>
                    );
                  })}
                </ul>
                {fit && <div className={`fit ${fit.tone}`}>{fit.text}</div>}
                {mine ? (
                  <button
                    type="button"
                    className="btn btn-g"
                    disabled
                    style={fit ? undefined : { marginTop: "auto" }}
                  >
                    <Check size={16} strokeWidth={2.4} aria-hidden="true" />
                    Your current plan
                  </button>
                ) : !longer && !above(k) && canSwitch ? (
                  <button
                    type="button"
                    className="btn btn-s"
                    disabled={!!busy || booked}
                    aria-busy={busy === k || undefined}
                    onClick={() => onAsk(k, { plan: k, every: period.key })}
                    style={fit ? undefined : { marginTop: "auto" }}
                  >
                    {busy === k && <span className="spin" aria-hidden="true" />}
                    {booked
                      ? "Starts when you renew"
                      : other
                        ? `Pay ${period.label.toLowerCase()} after this`
                        : `Switch to ${p.label} at renewal`}
                  </button>
                ) : !longer && !above(k) ? (
                  <span className="muted">
                    {p.priceUsd
                      ? "Your plan already includes more"
                      : subscription && !subscription.endsAt
                        ? "To go back to Free, cancel in Manage billing"
                        : "Always available"}
                  </span>
                ) : asked ? (
                  <button
                    type="button"
                    className="btn sent"
                    disabled
                    style={fit ? undefined : { marginTop: "auto" }}
                  >
                    <Check size={16} strokeWidth={2.4} aria-hidden="true" />
                    Request sent
                  </button>
                ) : (
                  <button
                    type="button"
                    className={`btn ${k === primary ? "btn-p" : "btn-s"}`}
                    disabled={!!busy}
                    aria-busy={busy === k || undefined}
                    onClick={() => onAsk(k, { plan: k, every: period.key })}
                    style={fit ? undefined : { marginTop: "auto" }}
                  >
                    {busy === k && <span className="spin" aria-hidden="true" />}
                    {longer
                      ? `Pay for ${period.label} now`
                      : `Upgrade to ${p.label}`}
                  </button>
                )}
              </div>
            </motion.article>
          );
        })}
      </motion.div>
    </>
  );
}

// One-time packs, smallest first; "Save 20%" against the dearest per 1,000 tokens. Buy works like Upgrade.
export function TopUps({
  packs,
  requests,
  busy,
  online,
  onAsk,
}: {
  packs: TokenPrices["topups"];
  requests: PlanRequest[] | null;
  busy: string | null;
  online: boolean;
  onAsk: Ask;
}) {
  const entries = Object.entries(packs).sort(
    ([, a], [, b]) => a.tokens - b.tokens,
  );
  if (!entries.length) return null;
  const per1k = (p: { tokens: number; priceUsd: number }) =>
    (p.priceUsd / Math.max(1, p.tokens)) * 1000;
  const base = Math.max(...entries.map(([, p]) => per1k(p)));
  return (
    <section
      id="top-ups"
      className="card packs"
      aria-labelledby="top-ups-title"
    >
      <div
        style={{
          flex: 1,
          minWidth: 200,
          display: "flex",
          flexDirection: "column",
          gap: 2,
        }}
      >
        <h2
          id="top-ups-title"
          style={{ margin: 0, fontSize: 16, fontWeight: 800 }}
        >
          Need more now?
        </h2>
        <span style={{ fontSize: 13.5, color: "#4A5B73" }}>
          Buy tokens once. They never expire.
        </span>
      </div>
      {entries.map(([key, p]) => {
        const save = Math.round((1 - per1k(p) / base) * 100);
        const asked =
          !online && (requests?.some((r) => isFor(r, "topup", key)) ?? false);
        const id = `pack:${key}`;
        return (
          <button
            key={key}
            type="button"
            className={`pk${asked ? " sent" : ""}`}
            data-ai={`tokens.topup.${key}`}
            disabled={asked || !!busy}
            aria-busy={busy === id || undefined}
            aria-label={
              asked
                ? `Request sent for ${formatTokens(p.tokens)} tokens`
                : `Buy ${formatTokens(p.tokens)} tokens for $${p.priceUsd}`
            }
            onClick={() => onAsk(id, { pack: key })}
          >
            {busy === id ? (
              <span className="spin" aria-hidden="true" />
            ) : asked ? (
              <Check size={15} strokeWidth={2.6} aria-hidden="true" />
            ) : null}
            <span>
              <strong>{formatTokens(p.tokens)}</strong> tokens · ${p.priceUsd}
              {asked && <strong> · Request sent</strong>}
            </span>
            {!asked && save > 0 && <span className="save">Save {save}%</span>}
          </button>
        );
      })}
    </section>
  );
}

// While prices load: the same three cards and the pack row, so nothing jumps.
export function PlansSkeleton() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading plans"
      style={{ display: "flex", flexDirection: "column", gap: 16 }}
    >
      <div className="grid">
        {Array.from({ length: 3 }, (_, i) => (
          <div
            key={i}
            className="sk"
            style={{ height: 420, borderRadius: 18 }}
          />
        ))}
      </div>
      <div className="sk" style={{ height: 70, borderRadius: 16 }} />
    </div>
  );
}
