"use client";

import { useEffect, useState } from "react";
import { authHeaders } from "../lib/client-auth";
import { useAdminText } from "../lib/useAdminText";
import { useDebouncedValue } from "../lib/useDebouncedValue";
import { confirmAction } from "./confirm";

type Account = {
  id: string;
  email: string;
  full_name: string | null;
  role: "normal" | "b2b";
  b2b_status: "not_applied" | "approved" | "suspended";
};

const actions = {
  grant: { label: "Grant B2B access", title: "Grant B2B access?", message: "The customer will see B2B prices after signing in.", tone: undefined },
  suspend: { label: "Suspend", title: "Suspend B2B access?", message: "The customer will pay retail prices until you reactivate B2B access.", tone: "caution" },
  reactivate: { label: "Reactivate", title: "Reactivate B2B access?", message: "The customer will see B2B prices again.", tone: undefined },
  revoke: { label: "Revoke", title: "Revoke B2B access?", message: "The account will return to the retail category.", tone: "danger" },
} as const;

type Action = keyof typeof actions;

async function requestAccounts(url: string, options: RequestInit = {}) {
  const response = await fetch(url, { cache: "no-store", ...options });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? "Request failed.");
  return data;
}

export default function B2bAccountsPanel({ canManage }: { canManage: boolean }) {
  const a = useAdminText();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [showRetail, setShowRetail] = useState(false);
  const [search, setSearch] = useState("");
  const term = useDebouncedValue(search, 300);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setLoading(true);
      setError("");
      try {
        const params = new URLSearchParams({ search: term.trim(), filter: showRetail ? "all" : "b2b" });
        const data = await requestAccounts(`/api/admin/b2b/accounts?${params}`, {
          headers: authHeaders(), signal: controller.signal,
        }) as { accounts: Account[] };
        if (!controller.signal.aborted) setAccounts(data.accounts);
      } catch (error) {
        if (!controller.signal.aborted) {
          setAccounts([]);
          setError(error instanceof Error ? error.message : "Unable to load B2B accounts.");
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [term, showRetail, revision]);

  async function changeAccount(account: Account, action: Action) {
    const { label, title, message, tone } = actions[action];
    if (!await confirmAction({ title, subject: account.email, message, confirmLabel: label, tone })) return;

    setSaving(true);
    setError("");
    setMessage("");
    try {
      await requestAccounts(`/api/admin/b2b/accounts/${account.id}`, {
        method: "PATCH",
        headers: { ...authHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      setMessage("B2B access updated.");
      setRevision(value => value + 1);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Unable to update B2B access.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="mt-6 overflow-hidden rounded-2xl border bg-white shadow-sm">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b px-5 py-4">
        <div>
          <h2 className="font-bold">{a("B2B accounts")}</h2>
          <p className="mt-1 text-sm text-zinc-500">{a("Approved accounts use B2B prices from the Google Sheet. Blank prices fall back to retail.")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <input aria-label={a("Search email or name...")} placeholder={a("Search email or name...")} value={search} onChange={event => setSearch(event.target.value)} className="rounded-full border px-3 py-2 text-sm" />
          {canManage && <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={showRetail} onChange={event => setShowRetail(event.target.checked)} />{a("Include retail customers")}</label>}
        </div>
      </div>
      {error && <p role="alert" className="bg-red-50 px-5 py-3 text-sm text-red-700">{a(error)}</p>}
      {message && <p role="status" className="bg-green-50 px-5 py-3 text-sm text-green-700">{a(message)}</p>}
      {loading ? <p className="px-5 py-4 text-sm text-zinc-500">{a("Loading…")}</p> : accounts.length === 0 ? (
        !error && <p className="px-5 py-4 text-sm text-zinc-500">{a("No matching accounts.")}</p>
      ) : (
        <ul className="divide-y">
          {accounts.map(account => {
            const isB2b = account.role === "b2b";
            const suspended = account.b2b_status === "suspended";
            const status = isB2b ? (suspended ? "B2B suspended" : "B2B approved") : "Retail";
            const available: Action[] = isB2b ? [suspended ? "reactivate" : "suspend", "revoke"] : ["grant"];
            return (
              <li key={account.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                <div className="min-w-0 break-words">
                  <p className="font-bold">{account.email}</p>
                  <p className="text-sm text-zinc-500">{account.full_name || a("No name")} · {a(status)}</p>
                </div>
                {canManage && <div className="flex flex-wrap gap-2">
                  {available.map(action => <button key={action} type="button" disabled={saving} onClick={() => void changeAccount(account, action)} className="rounded-full border px-4 py-2 text-sm font-semibold hover:bg-zinc-50 disabled:opacity-50">{a(actions[action].label)}</button>)}
                </div>}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
