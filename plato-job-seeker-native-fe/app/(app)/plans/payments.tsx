"use client";

import { useEffect, useState } from "react";
import { FileText } from "lucide-react";
import {
  getInvoiceUrl,
  getPayments,
  type PaymentRow,
} from "@/lib/credits/api";

const money = (cents: number, currency: string) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: currency.toUpperCase(),
  }).format(cents / 100);
const note = (p: PaymentRow) =>
  p.status === "refunded"
    ? "Refunded"
    : p.refunded
      ? `${money(p.refunded, p.currency)} refunded`
      : p.status === "review"
        ? "Being checked by the Plato team"
        : "Paid";

// Every payment and its invoice, ten at a time from the server. Nothing paid yet: nothing shown.
export function Payments() {
  const [rows, setRows] = useState<PaymentRow[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getPayments()
      .then((r) => {
        setRows(r.items);
        setNext(r.nextBefore);
        // the email's button lands here; the list was not on the page yet when the browser looked for it
        if (r.items.length && window.location.hash === "#payments")
          requestAnimationFrame(() =>
            document.getElementById("payments")?.scrollIntoView(),
          );
      })
      .catch(() => setError("Your payments could not load. Refresh the page."));
  }, []);

  const more = async () => {
    setBusy("more");
    setError(null);
    try {
      const r = await getPayments(next!);
      setRows((x) => [...x, ...r.items]);
      setNext(r.nextBefore);
    } catch {
      setError("Older payments could not load. Try again.");
    } finally {
      setBusy(null);
    }
  };
  const open = async (id: string) => {
    setBusy(id);
    setError(null);
    // opened now, while it is still the click: a tab opened after the wait is blocked as a pop-up
    const tab = window.open("", "_blank");
    try {
      const url = await getInvoiceUrl(id);
      if (tab) {
        tab.opener = null;
        tab.location.href = url;
      } else window.location.assign(url);
    } catch {
      tab?.close();
      setError("This invoice isn't ready yet. Try again in a few minutes.");
    } finally {
      setBusy(null);
    }
  };

  if (!rows.length && !error) return null;
  return (
    <section
      id="payments"
      className="card hist"
      aria-labelledby="payments-title"
      style={{ scrollMarginTop: 90 }}
    >
      <h2
        id="payments-title"
        style={{ margin: 0, fontSize: 16, fontWeight: 800 }}
      >
        Payments and invoices
      </h2>
      {error && (
        <p className="ss" role="alert" style={{ margin: 0 }}>
          {error}
        </p>
      )}
      <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {rows.map((p) => (
          <li key={p.id} className="hrow">
            <span
              className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary"
              aria-hidden="true"
            >
              <FileText className="size-4" />
            </span>
            <span style={{ minWidth: 0, flex: 1 }}>
              <span style={{ display: "block", fontSize: 14, fontWeight: 700 }}>
                {p.label}
              </span>
              <span className="ss">
                {new Date(p.at).toLocaleDateString("en-US", {
                  month: "short",
                  day: "numeric",
                  year: "numeric",
                })}{" "}
                · {note(p)}
              </span>
            </span>
            <span style={{ fontSize: 14, fontWeight: 700 }}>
              {money(p.amount, p.currency)}
            </span>
            <button
              type="button"
              className="btn btn-s"
              style={{ height: 36 }}
              data-ai="tokens.invoice"
              aria-label={`Invoice for ${p.label}`}
              disabled={!!busy}
              aria-busy={busy === p.id || undefined}
              onClick={() => void open(p.id)}
            >
              {busy === p.id && <span className="spin" aria-hidden="true" />}
              Invoice
            </button>
          </li>
        ))}
      </ul>
      {next && (
        <button
          type="button"
          className="btn btn-s"
          style={{ alignSelf: "center", height: 38, marginTop: 4 }}
          disabled={!!busy}
          aria-busy={busy === "more" || undefined}
          onClick={() => void more()}
        >
          {busy === "more" && <span className="spin" aria-hidden="true" />}
          Show more
        </button>
      )}
    </section>
  );
}
