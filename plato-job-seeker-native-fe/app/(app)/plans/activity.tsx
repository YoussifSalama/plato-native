"use client";

import { useState } from "react";
import { cn } from "cn";
import { formatTokens, type TokenMove } from "@/lib/credits/api";
import { dayLabel, describeMove } from "./token-ui";

const amount = (n: number) =>
  Math.abs(n) < 1 ? Math.abs(n).toFixed(1) : formatTokens(Math.abs(n));
const when = (iso: string) => {
  const d = new Date(iso);
  const day = dayLabel(iso);
  return day === "Today" || day === "Yesterday"
    ? `${day}, ${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`
    : d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
};

// The token history, one server page at a time: "Show more" asks the API for the next page (cursor), never the whole ledger.
export function History({
  history,
  error,
  onMore,
  onRetry,
}: {
  history: TokenMove[] | null;
  error: boolean;
  onMore: (() => Promise<void>) | null;
  onRetry: () => void;
}) {
  const [loading, setLoading] = useState(false);
  return (
    <section
      id="history"
      className="card hist"
      aria-labelledby="history-title"
      data-tour="tokens-history"
    >
      <h2
        id="history-title"
        tabIndex={-1}
        style={{ margin: 0, fontSize: 16, fontWeight: 800 }}
      >
        History
      </h2>
      {error && !history ? (
        <p
          className="ss"
          style={{ margin: 0, display: "flex", alignItems: "center", gap: 10 }}
        >
          Your history could not load.
          <button type="button" className="lk" onClick={onRetry}>
            Try again
          </button>
        </p>
      ) : history === null ? (
        <div
          aria-busy="true"
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 10,
            paddingTop: 4,
          }}
        >
          {Array.from({ length: 3 }, (_, i) => (
            <span key={i} className="sk" style={{ height: 36 }} />
          ))}
        </div>
      ) : !history.length ? (
        <p className="ss" style={{ margin: 0 }}>
          No token activity yet. Refills, top-ups and what Plato spends show
          here.
        </p>
      ) : (
        <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
          {history.map((m) => {
            const gain = m.amount > 0;
            const { title, icon: Icon, tone } = describeMove(m);
            return (
              <li key={m.id} className="hrow">
                <span
                  className={cn(
                    "flex size-8 shrink-0 items-center justify-center rounded-full",
                    tone,
                  )}
                  aria-hidden="true"
                >
                  <Icon className="size-4" />
                </span>
                <span style={{ minWidth: 0, flex: 1 }}>
                  <span
                    style={{
                      display: "block",
                      fontWeight: 600,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {title}
                  </span>
                  <span className="ss">{when(m.at)}</span>
                </span>
                <span
                  style={{
                    fontWeight: 700,
                    fontVariantNumeric: "tabular-nums",
                    color: gain ? "#0F5E3A" : "#0B1B33",
                  }}
                >
                  {gain ? "+" : "−"}
                  {amount(m.amount)}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {onMore && history && (
        <button
          type="button"
          className="btn btn-s"
          style={{ alignSelf: "center", height: 38, marginTop: 4 }}
          disabled={loading}
          aria-busy={loading || undefined}
          onClick={() => (
            setLoading(true),
            void onMore().finally(() => setLoading(false))
          )}
        >
          {loading && <span className="spin" aria-hidden="true" />}
          Show more
        </button>
      )}
    </section>
  );
}
