"use client";
import { useEffect, useState } from "react";
import { PACKS, PLANS, SEARCH } from "./links";

type Prices = {
  plans: Record<string, { label: string; monthly: number; priceUsd: number }>;
  topups: Record<string, { label: string; tokens: number; priceUsd: number }>;
};
type Card = (typeof PLANS)[number];

const n = (v: number) => v.toLocaleString("en-US");

// The admin panel sets the prices (GET /public/prices). The values in links.ts are
// only what shows before that answers, or if it can't be reached.
function fromApi(p: Prices): { plans: Card[]; packs: (readonly [string, number])[] } {
  const known = new Map<string, Card>(PLANS.map((c) => [c.id, c]));
  const plans = Object.entries(p.plans)
    .sort(([, a], [, b]) => a.priceUsd - b.priceUsd || a.monthly - b.monthly)
    .map(([id, v]): Card => {
      const c = known.get(id);
      const free = !v.priceUsd;
      return {
        id,
        name: v.label,
        price: v.priceUsd,
        tokens: n(v.monthly),
        items: c?.items ?? ["Everything in Free", `${n(v.monthly)} tokens a month for searching, CVs and interviews`],
        cta: c?.cta ?? (free ? "Start free" : "Coming soon"),
        ...(free ? { hi: true } : { soon: true }),
      } as Card;
    });
  const packs = Object.values(p.topups)
    .sort((a, b) => a.tokens - b.tokens)
    .map((t) => [n(t.tokens), t.priceUsd] as const);
  return { plans, packs };
}

export function Plans() {
  const [data, setData] = useState<{ plans: Card[]; packs: (readonly [string, number])[] }>({ plans: PLANS, packs: [...PACKS] });
  useEffect(() => {
    const ctl = new AbortController();
    fetch(`${process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3000"}/public/prices`, { signal: ctl.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((p: Prices | null) => p && Object.keys(p.plans ?? {}).length && setData(fromApi(p)))
      .catch(() => {});
    return () => ctl.abort();
  }, []);
  return (
    <>
      <div className="plans">
        {data.plans.map((p) => (
          <div className={`plan${"hi" in p && p.hi ? " hi" : ""}`} key={p.id}>
            <span className="name">{p.name}</span>
            <div className="price num">${p.price}<small> / month</small></div>
            <div className="tok num">{p.tokens} tokens every month</div>
            <ul>{p.items.map((i) => <li key={i}>{i}</li>)}</ul>
            {"soon" in p && p.soon ? (
              <span className={`btn ${"hi" in p && p.hi ? "white" : "ghost-dark"}`} aria-disabled="true" style={{ opacity: 0.55, cursor: "default" }}>{p.cta}</span>
            ) : (
              <a className={`btn ${"hi" in p && p.hi ? "white" : "ghost-dark"}`} href={SEARCH}>{p.cta}</a>
            )}
          </div>
        ))}
      </div>
      <div className="packs">{data.packs.map(([t, usd]) => <div className="pack" key={t}><span>Top-up · <b className="num">{t}</b> tokens</span><b className="num">${usd}</b></div>)}</div>
    </>
  );
}
