"use client";

import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Check } from "lucide-react";
import {
  refreshTokens,
  resetLabel,
  useEstimates,
  useTokens,
} from "@/components/plato-tokens";
import {
  cancelPlanRequest,
  confirmPayment,
  getPlanRequests,
  getTokenPrices,
  getTokens,
  openPortal,
  requestPlan,
  type PlanRequest,
  type TokenMove,
  type TokenPrices,
} from "@/lib/credits/api";
import {
  choosePlan,
  chosenPlan,
  periodOf,
  type Every,
} from "@/lib/credits/periods";
import { getMe } from "@/lib/auth/api";
import { History } from "./activity";
import { Overview } from "./overview";
import { Payments } from "./payments";
import { Plans, PlansSkeleton, TopUps, type Ask } from "./plans";
import "./plans.css";

const PAGE_SIZE = 10;
const errorText = (e: unknown) =>
  (e as { response?: { data?: { message?: unknown } } })?.response?.data
    ?.message;
const what = (r: PlanRequest) =>
  r.kind === "plan"
    ? `${r.label}${r.every && r.every !== "month" ? ` ${periodOf(r.every).per}` : ""}`
    : `${r.tokens.toLocaleString("en-US")} tokens`;

// Plans and tokens (board 4d): the balance, this month's use, the plans and top-ups the admin has on sale,
// and the token history. Upgrade and Buy open Stripe's page and come back with ?paid=<session>; while online payment
// is closed they send a request and the team sets it up by email.
export default function PlansPage() {
  const reduced = !!useReducedMotion();
  const router = useRouter();
  const acc = useTokens();
  const estimates = useEstimates();
  // undefined while loading, null when it could not load
  const [prices, setPrices] = useState<TokenPrices | null | undefined>(
    undefined,
  );
  const [requests, setRequests] = useState<PlanRequest[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // monthly, 3 months or a year: how they pay now, until they look at another
  const [look, setLook] = useState<Every | null>(null);
  // onboarding is not finished: a new account that paid first is shown the way to it
  const [setup, setSetup] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // what this visit just sent: its line says "Request sent"; older open requests say when they were made
  const [sent, setSent] = useState<{ id: string; duplicate: boolean } | null>(
    null,
  );
  const [undoing, setUndoing] = useState<string | null>(null);
  const [history, setHistory] = useState<TokenMove[] | null>(null);
  const [historyError, setHistoryError] = useState(false);
  const [next, setNext] = useState<string | null>(null);
  // Back from Stripe's page: "wait" while the payment lands, then what it gave.
  const [paid, setPaid] = useState<"wait" | { text: string } | null>(null);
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

  useEffect(() => {
    const session = new URLSearchParams(window.location.search).get("paid");
    if (!session) return;
    let off = false;
    void (async () => {
      setPaid("wait");
      // Usually there at once. A slow bank takes longer: Stripe tells the server, with or without this page.
      for (let i = 0; i < 8 && !off; i++) {
        const r = await confirmPayment(session).catch(() => null);
        if (off) return;
        if (r?.status === "done") {
          setPaid({
            text:
              r.kind === "plan"
                ? `Payment received. You are on ${r.label}, with ${r.tokens.toLocaleString("en-US")} tokens a month.`
                : `Payment received. ${r.label} added to your balance.`,
          });
          await refreshTokens();
          break;
        }
        if (i === 7)
          setPaid({
            text: "Your payment is still being confirmed. Your tokens arrive by themselves as soon as it is: no need to pay again.",
          });
        else await new Promise((done) => setTimeout(done, 2500));
      }
      // a refresh does not say it again
      if (!off) window.history.replaceState(null, "", "/plans");
    })();
    return () => {
      off = true;
    };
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
      // booked for the next renewal: the line above the plans says so
      if ("scheduled" in r) return await refreshTokens();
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
          : "That did not go through. Check your connection and try again.",
      );
    } finally {
      setBusy(null);
    }
  };
  useEffect(() => {
    getMe()
      .then((me) => setSetup(!me.onboarding_completed))
      .catch(() => {});
  }, []);
  // A plan picked on the landing page, before signing up or in: carry on to its payment, once. Someone who already
  // pays by card only sees it here: a change to their plan waits for their own click.
  const carryOn = useEffectEvent(async (subscriber: boolean) => {
    const c = chosenPlan();
    if (!c) return;
    choosePlan(null);
    setLook(c.every);
    if (!subscriber) await ask(c.plan, c);
  });
  const loaded = !!acc;
  const subscriber = !!acc?.subscription;
  useEffect(() => {
    if (!loaded) return;
    const t = setTimeout(() => void carryOn(subscriber), 0);
    return () => clearTimeout(t);
  }, [loaded, subscriber]);
  const manage = async () => {
    if (busy) return;
    setBusy("billing");
    setError(null);
    try {
      window.location.assign((await openPortal()).url);
    } catch (e) {
      const m = errorText(e);
      setError(
        typeof m === "string" ? m : "Billing could not open. Try again.",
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
  const online = !!prices?.onlinePayment;
  const sub = acc?.subscription ?? null;
  const planName = acc?.planLabel ?? acc?.plan ?? "";
  const named = (label: string | null, e?: Every | null) =>
    `${label}${sub?.nextEvery && sub.nextEvery !== sub.every ? ` (${periodOf(e).label.toLowerCase()})` : ""}`;
  const keep = () =>
    acc && void ask(acc.plan, { plan: acc.plan, every: sub?.every });
  // one line about a subscription that needs a look, with the button that settles it
  const billing: { text: string; act: string; run: () => void } | null =
    !acc || !sub
      ? null
      : sub.pastDue
        ? {
            text: `Your last payment for ${planName} did not go through. Update your card to keep your plan.`,
            act: "Update card",
            run: () => void manage(),
          }
        : sub.endsAt
          ? {
              text: `${planName} ends on ${resetLabel(sub.endsAt)}. After that you are on Free; tokens you bought stay.`,
              act: `Keep ${planName}`,
              run: keep,
            }
          : sub.nextPlan
            ? {
                text: `You move from ${named(planName, sub.every)} to ${named(sub.nextPlanLabel, sub.nextEvery)} on ${resetLabel(sub.renewsAt ?? acc.resetsAt)}. Nothing is charged until then.`,
                act: `Keep ${planName}`,
                run: keep,
              }
            : null;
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
        <div className="hdr" data-tour="page-header">
          <div
            style={{
              flex: "1 1 320px",
              display: "flex",
              flexDirection: "column",
              gap: 4,
            }}
          >
            <h1>Plans and tokens</h1>
            <p className="sub">
              {!prices
                ? "Every plan refills each month."
                : !online
                  ? "Every plan refills each month. Until online payment opens, the Plato team sets up your plan by email."
                  : sub
                    ? "An upgrade is charged in full today. Tokens you have left are added to it, and paid months you have not used become tokens that never expire."
                    : "Tokens refill each month. A plan renews until you cancel, and you pay on Stripe's secure page."}
            </p>
          </div>
          {acc?.billing && (
            <button
              type="button"
              className="btn btn-s"
              style={{ height: 42 }}
              data-ai="tokens.billing"
              disabled={!!busy}
              aria-busy={busy === "billing" || undefined}
              onClick={() => void manage()}
            >
              {busy === "billing" && (
                <span className="spin" aria-hidden="true" />
              )}
              Manage billing
            </button>
          )}
        </div>

        <Overview acc={acc} onHistory={toHistory} />

        {billing && (
          <div className="warn" role="status">
            <span style={{ flex: 1 }}>{billing.text}</span>
            <button type="button" onClick={billing.run} disabled={!!busy}>
              {billing.act}
            </button>
          </div>
        )}
        <div aria-live="polite" style={{ display: "contents" }}>
          {paid && (
            <div className="note" role="status">
              {paid === "wait" ? (
                <span className="spin" aria-hidden="true" />
              ) : (
                <Check
                  size={18}
                  strokeWidth={2.2}
                  aria-hidden="true"
                  style={{ flex: "none" }}
                />
              )}
              <span style={{ flex: 1 }}>
                {paid === "wait" ? "Confirming your payment…" : paid.text}
              </span>
              {paid !== "wait" && (
                <button type="button" onClick={() => setPaid(null)}>
                  Dismiss
                </button>
              )}
            </div>
          )}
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
        {setup && (
          <div className="warn" role="status">
            <span style={{ flex: 1 }}>
              Plato needs your resume before it can find jobs and apply.
            </span>
            <button type="button" onClick={() => router.push("/onboarding")}>
              Add my resume
            </button>
          </div>
        )}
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
                every={look ?? sub?.every ?? "month"}
                onEvery={setLook}
                current={acc?.plan ?? null}
                used={acc ? acc.spent.total : null}
                estimates={estimates}
                requests={requests}
                busy={busy}
                online={online}
                subscription={sub}
                onAsk={ask}
              />
              <TopUps
                packs={prices.topups}
                requests={requests}
                busy={busy}
                online={online}
                onAsk={ask}
              />
            </>
          )}
        </section>

        {/* read again once a payment lands */}
        <Payments key={paid && paid !== "wait" ? "paid" : "list"} />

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
