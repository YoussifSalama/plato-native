"use client";

import { motion, useReducedMotion } from "motion/react";
import { Check } from "lucide-react";
import {
  formatTokens,
  type PlanRequest,
  type Subscription,
  type TokenEstimate,
  type TokenPrices,
} from "@/lib/credits/api";
import { fadeUpItem, staggerContainer } from "@/lib/motion-variants";

type Item = { plan: string } | { pack: string };
export type Ask = (key: string, item: Item) => void;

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
    action: "mock_interview",
    text: (n) => (
      <>
        About <strong>{n}</strong> mock interviews
      </>
    ),
  },
  {
    action: "voice_minute",
    text: (n) => (
      <>
        About <strong>{n}</strong> min of voice practice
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
  plans,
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
    <motion.div
      className="grid"
      variants={staggerContainer}
      initial="hidden"
      animate="show"
      aria-label="Plans"
      role="list"
    >
      {order.map((k) => {
        const p = plans[k];
        const mine = current === k;
        const asked = !online && (requests?.some((r) => isFor(r, "plan", k)) ?? false);
        const canSwitch =
          online && !!subscription && !subscription.pastDue && p.priceUsd > 0;
        const fit = used === null ? null : fitLine(p.monthly, used);
        return (
          <motion.article
            key={k}
            role="listitem"
            variants={reduced ? undefined : fadeUpItem}
            data-ai={`tokens.plan.${k}`}
            aria-current={mine ? "true" : undefined}
            aria-label={`${p.label} plan`}
            className={`plan${mine ? " cur" : ""}`}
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
                {mine ? (
                  <span className="badge">
                    <Check size={12} strokeWidth={3} aria-hidden="true" />
                    Your plan
                  </span>
                ) : p.badge ? (
                  <span className="badge">{p.badge}</span>
                ) : null}
              </div>
              <div style={{ display: "flex", alignItems: "baseline", gap: 4 }}>
                <span className="price">${p.priceUsd}</span>
                <span style={{ fontSize: 14, color: "#4A5B73" }}>/ month</span>
              </div>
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
                  if (estimates && (!e || e.about <= 0 || p.monthly < e.about))
                    return null;
                  return (
                    <li key={action} className="li">
                      <span className="ck" aria-hidden="true">
                        <Check size={12} strokeWidth={3} />
                      </span>
                      {e ? (
                        <span>
                          {text(formatTokens(Math.floor(p.monthly / e.about)))}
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
              ) : !above(k) && canSwitch ? (
                <button
                  type="button"
                  className="btn btn-s"
                  disabled={!!busy || subscription.nextPlan === k}
                  aria-busy={busy === k || undefined}
                  onClick={() => onAsk(k, { plan: k })}
                  style={fit ? undefined : { marginTop: "auto" }}
                >
                  {busy === k && <span className="spin" aria-hidden="true" />}
                  {subscription.nextPlan === k
                    ? "Starts at your next refill"
                    : `Switch to ${p.label} at next refill`}
                </button>
              ) : !above(k) ? (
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
                  onClick={() => onAsk(k, { plan: k })}
                  style={fit ? undefined : { marginTop: "auto" }}
                >
                  {busy === k && <span className="spin" aria-hidden="true" />}
                  Upgrade to {p.label}
                </button>
              )}
            </div>
          </motion.article>
        );
      })}
    </motion.div>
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
        const asked = !online && (requests?.some((r) => isFor(r, "topup", key)) ?? false);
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
