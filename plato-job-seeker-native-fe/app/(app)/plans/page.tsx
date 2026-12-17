"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Check } from "lucide-react";
import { useEstimates, useTokens } from "@/components/plato-tokens";
import {
  cancelPlanRequest,
  getPlanRequests,
  getTokenPrices,
  getTokens,
  requestPlan,
  type PlanRequest,
  type TokenMove,
  type TokenPrices,
} from "@/lib/credits/api";
import { History } from "./activity";
import { Overview } from "./overview";
import { Plans, PlansSkeleton, TopUps, type Ask } from "./plans";
import "./plans.css";

const PAGE_SIZE = 10;
const errorText = (e: unknown) =>
  (e as { response?: { data?: { message?: unknown } } })?.response?.data
    ?.message;
const what = (r: PlanRequest) =>
  r.kind === "plan" ? r.label : `${r.tokens.toLocaleString("en-US")} tokens`;

// Plans and tokens (board 4d): the balance, this month's use, the plans and top-ups the admin has on sale,
// and the token history. Upgrade and Buy send a request until online payment opens; the team sets it up by email.
export default function PlansPage() {
  const reduced = !!useReducedMotion();
  const acc = useTokens();
  const estimates = useEstimates();
  // undefined while loading, null when it could not load
  const [prices, setPrices] = useState<TokenPrices | null | undefined>(
    undefined,
  );
  const [requests, setRequests] = useState<PlanRequest[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // what this visit just sent: its line says "Request sent"; older open requests say when they were made
  const [sent, setSent] = useState<{ id: string; duplicate: boolean } | null>(
    null,
  );
  const [undoing, setUndoing] = useState<string | null>(null);
  const [history, setHistory] = useState<TokenMove[] | null>(null);
  const [historyError, setHistoryError] = useState(false);
  const [next, setNext] = useState<string | null>(null);
  const historyRef = useRef<HTMLDivElement>(null);

  const loadPrices = useCallback(() => {
    getTokenPrices()
      .then(setPrices)
      .catch(() => setPrices(null));
  }, []);
  useEffect(loadPrices, [loadPrices]);
  useEffect(() => {
    getPlanRequests()
      .then(setRequests)
      .catch(() => setRequests([]));
  }, []);

  // The first page of history, again whenever the balance moves; older pages come from the server on demand.
  const loadHistory = useCallback(() => {
    getTokens(PAGE_SIZE)
      .then(
        (a) => (
          setHistory(a.history),
          setNext(a.nextBefore),
          setHistoryError(false)
        ),
      )
      .catch(() => (setHistory(null), setHistoryError(true)));
  }, []);
  useEffect(loadHistory, [loadHistory, acc?.balance]);
  const more = useCallback(async () => {
    if (!next) return;
    const a = await getTokens(PAGE_SIZE, next).catch(() => null);
    if (!a) return setError("Older history could not load. Try again.");
    setHistory((h) => [...(h ?? []), ...a.history]);
    setNext(a.nextBefore);
  }, [next]);

  const ask: Ask = async (key, item) => {
    if (busy) return;
    setBusy(key);
    setError(null);
    try {
      const r = await requestPlan(item);
      if ("url" in r) return window.location.assign(r.url);
      setSent({ id: r.request.id, duplicate: r.duplicate });
      // a new plan request replaces an open one for another plan (the server does the same)
      setRequests((list) => [
        r.request,
        ...(list ?? []).filter(
          (x) =>
            x.id !== r.request.id &&
            !(r.request.kind === "plan" && x.kind === "plan"),
        ),
      ]);
    } catch (e) {
      const m = errorText(e);
      setError(
        typeof m === "string"
          ? m
          : "Your request could not be sent. Check your connection and try again.",
      );
    } finally {
      setBusy(null);
    }
  };
  const undo = async (id: string) => {
    if (undoing) return;
    setUndoing(id);
    setError(null);
    try {
      await cancelPlanRequest(id);
      setRequests((list) => (list ?? []).filter((x) => x.id !== id));
    } catch {
      setError("Could not undo the request. Try again.");
    } finally {
      setUndoing(null);
    }
  };
  const line = (r: PlanRequest) =>
    sent?.id === r.id && !sent.duplicate
      ? `Request sent for ${what(r)}.`
      : `You asked for ${what(r)} on ${new Date(r.at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}.`;
  const toHistory = () => {
    historyRef.current?.scrollIntoView({
      behavior: reduced ? "auto" : "smooth",
      block: "start",
    });
    historyRef.current
      ?.querySelector<HTMLElement>("h2")
      ?.focus({ preventScroll: true });
  };

  return (
    <div className="pb pb-plans flex-1">
      <main className="pl-main">
        <div
          style={{ display: "flex", flexDirection: "column", gap: 4 }}
          data-tour="page-header"
        >
          <h1>Plans and tokens</h1>
          <p className="sub">
            Every plan refills each month. Until online payment opens, the Plato
            team sets up your plan by email.
          </p>
        </div>

        <Overview acc={acc} onHistory={toHistory} />

        <div aria-live="polite" style={{ display: "contents" }}>
          <AnimatePresence initial={false}>
            {(requests ?? []).map((r) => (
              <motion.div
                key={r.id}
                className="note"
                role="status"
                initial={reduced ? false : { opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reduced ? { opacity: 0 } : { opacity: 0, y: -6 }}
                transition={{ duration: 0.18 }}
              >
                <Check
                  size={18}
                  strokeWidth={2.2}
                  aria-hidden="true"
                  style={{ flex: "none" }}
                />
                <span style={{ flex: 1 }}>
                  <strong>{line(r)}</strong> The Plato team will email you to
                  set it up. Nothing is charged here.
                </span>
                <button
                  type="button"
                  data-ai="tokens.request.undo"
                  aria-label={`Undo the request for ${what(r)}`}
                  onClick={() => void undo(r.id)}
                  disabled={!!undoing}
                  aria-busy={undoing === r.id || undefined}
                >
                  {undoing === r.id ? "Undoing…" : "Undo"}
                </button>
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
        {error && (
          <div className="err" role="alert">
            <span style={{ flex: 1 }}>{error}</span>
            <button
              type="button"
              className="lk"
              style={{ color: "#8A1C12" }}
              onClick={() => setError(null)}
            >
              Dismiss
            </button>
          </div>
        )}

        <section
          id="plans"
          aria-label="Plans and top-ups"
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 16,
            scrollMarginTop: 90,
          }}
        >
          {prices === undefined ? (
            <PlansSkeleton />
          ) : prices === null ? (
            <div
              className="err"
              role="alert"
              style={{
                background: "#fff",
                borderColor: "#E1E8F0",
                color: "#33445C",
              }}
            >
              <span style={{ flex: 1 }}>Plans and prices could not load.</span>
              <button
                type="button"
                className="btn btn-s"
                style={{ height: 38 }}
                onClick={() => (setPrices(undefined), loadPrices())}
              >
                Try again
              </button>
            </div>
          ) : (
            <>
              <Plans
                plans={prices.plans}
                current={acc?.plan ?? null}
                used={acc ? acc.spent.total : null}
                estimates={estimates}
                requests={requests}
                busy={busy}
                onAsk={ask}
              />
              <TopUps
                packs={prices.topups}
                requests={requests}
                busy={busy}
                onAsk={ask}
              />
            </>
          )}
        </section>

        <div ref={historyRef} style={{ scrollMarginTop: 90 }}>
          <History
            history={history}
            error={historyError}
            onMore={next ? more : null}
            onRetry={() => (setHistoryError(false), loadHistory())}
          />
        </div>
      </main>
    </div>
  );
}
