"use client";

import { motion, useReducedMotion } from "motion/react";
import { resetLabel } from "@/components/plato-tokens";
import { formatTokens, type TokenAccount } from "@/lib/credits/api";
import { ease } from "@/lib/motion-system";
import { CATEGORIES, CountUp, daysUntil } from "./token-ui";

// The board's four usage colours, given by rank (biggest first); the rest of the month is one "Other".
const USAGE_COLOURS = ["#0A57B8", "#0EA5D9", "#19A463", "#9DBBE3"];

function Bar({
  share,
  colour,
  label,
}: {
  share: number;
  colour: string;
  label: string;
}) {
  const reduced = !!useReducedMotion();
  const pct = `${Math.round(Math.min(1, Math.max(0, share)) * 100)}%`;
  return (
    <div
      className="bar"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(share * 100)}
    >
      <motion.span
        style={{ background: colour }}
        initial={{ width: reduced ? pct : 0 }}
        animate={{ width: pct }}
        transition={{
          duration: reduced ? 0 : 0.8,
          ease: ease.out,
          delay: reduced ? 0 : 0.1,
        }}
      />
    </div>
  );
}

// What this month went on, by kind of work: one segmented bar and its legend (board 4d).
function Usage({
  spent,
  onHistory,
}: {
  spent: TokenAccount["spent"];
  onHistory: () => void;
}) {
  const rows = CATEGORIES.map((c) => ({
    key: c.key,
    label: c.label,
    value: spent.byCategory[c.key] ?? 0,
  }))
    .filter((r) => r.value >= 1)
    .sort((a, b) => b.value - a.value);
  const parts =
    rows.length > 4
      ? [
          ...rows.slice(0, 3),
          {
            key: "rest",
            label: "Other",
            value: rows.slice(3).reduce((s, r) => s + r.value, 0),
          },
        ]
      : rows;
  const total = spent.total;
  return (
    <div className="st">
      <span
        className="sl"
        style={{ display: "flex", justifyContent: "space-between", gap: 8 }}
      >
        <span>Used this month · {formatTokens(total)}</span>
        <button
          type="button"
          className="lk"
          data-ai="tokens.see-history"
          onClick={onHistory}
        >
          See history
        </button>
      </span>
      {total < 1 ? (
        <span className="ss">Nothing used yet this month.</span>
      ) : (
        <>
          <div className="bar seg" aria-hidden="true">
            {parts.map((p, i) => (
              <span
                key={p.key}
                style={{
                  width: `${(p.value / total) * 100}%`,
                  background: USAGE_COLOURS[i],
                }}
              />
            ))}
          </div>
          <div
            className="lg"
            aria-label="Tokens used this month by kind of work"
          >
            {parts.map((p, i) => (
              <span key={p.key}>
                <i style={{ background: USAGE_COLOURS[i] }} />
                {p.label} <strong>{formatTokens(p.value)}</strong>
              </span>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

// Top of the page: what you can use now, this month's tokens, bought tokens, and what this month went on.
export function Overview({
  acc,
  onHistory,
}: {
  acc: TokenAccount | null;
  onHistory: () => void;
}) {
  if (!acc)
    return (
      <section className="card strip" aria-busy="true" aria-label="Your tokens">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="st">
            <span className="sk" style={{ height: 12, width: "55%" }} />
            <span className="sk" style={{ height: 26, width: "70%" }} />
            <span className="sk" style={{ height: 8, width: "100%" }} />
          </div>
        ))}
      </section>
    );
  const left = Math.max(0, acc.balance);
  const bought = Math.min(acc.topup, left);
  // gifts from the Plato team sit on the balance, not on top-ups: they go at the refill like the month's own
  const monthlyLeft = Math.min(left - bought, acc.monthly);
  const extra = left - bought - monthlyLeft;
  const share = acc.monthly ? monthlyLeft / acc.monthly : 0;
  const empty = monthlyLeft < 1;
  const low = !empty && share < 0.15;
  const days = daysUntil(acc.resetsAt);
  const refill = resetLabel(acc.resetsAt);
  const planName =
    acc.planLabel ?? acc.plan[0].toUpperCase() + acc.plan.slice(1);
  return (
    <section className="card strip" aria-label="Your tokens">
      <div className="st">
        <span className="sl">Tokens you can use now</span>
        <CountUp value={acc.balance} className="big" />
        <span className="ss">
          {planName} plan ·{" "}
          {acc.subscription?.endsAt
            ? `ends ${resetLabel(acc.subscription.endsAt)}`
            : `refills ${refill}`}
        </span>
      </div>
      <div className="st">
        <span className="sl">This month&apos;s tokens</span>
        <span className="sv">
          {formatTokens(monthlyLeft)}{" "}
          <small>of {formatTokens(acc.monthly)} left</small>
        </span>
        <Bar
          share={share}
          colour={low || empty ? "#E8A317" : "#0A57B8"}
          label="This month's tokens left"
        />
        <span
          className="ss"
          style={
            low || empty || acc.awaitingEmail
              ? { color: "#8A5200", fontWeight: 600 }
              : undefined
          }
        >
          {acc.awaitingEmail
            ? "Confirm your email to get them"
            : empty
              ? `Used up · refills ${days <= 1 ? (days === 0 ? "today" : "tomorrow") : `in ${days} days`}`
              : low
                ? "Almost used up"
                : `Refills in ${days} ${days === 1 ? "day" : "days"}`}
          {extra >= 1 && ` · +${formatTokens(extra)} extra until ${refill}`}
        </span>
      </div>
      <div className="st">
        <span className="sl">Bought tokens</span>
        <span className="sv">
          {formatTokens(bought)} <small>never expire</small>
        </span>
        <Bar
          share={bought >= 1 ? 1 : 0}
          colour="#0A57B8"
          label="Bought tokens"
        />
        <span className="ss">
          {bought >= 1
            ? "Used after your monthly ones"
            : "Top-ups never expire"}
        </span>
      </div>
      <Usage spent={acc.spent} onHistory={onHistory} />
    </section>
  );
}
