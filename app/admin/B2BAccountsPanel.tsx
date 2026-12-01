"use client";

import { useCallback, useEffect, useState } from "react";
import { authHeaders } from "../lib/client-auth";
import { formatDateTime } from "../lib/format";
import { useDebouncedValue } from "../lib/useDebouncedValue";
import { useAdminText } from "../lib/useAdminText";
import { confirmAction } from "./confirm";

type B2BAccount = {
  id: string;
  email: string;
  full_name: string | null;
  b2b_status: "not_applied" | "approved" | "suspended";
  created_at?: string;
};

async function readError(response: Response) {
  const data = (await response.json().catch(() => null)) as { error?: string } | null;
  return data?.error ?? "Request failed.";
}

export default function B2BAccountsPanel() {
  const a = useAdminText();
  const [accounts, setAccounts] = useState<B2BAccount[]>([]);
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search, 300);
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const query = debouncedSearch.trim()
        ? `?search=${encodeURIComponent(debouncedSearch.trim())}`
        : "";
      const response = await fetch(`/api/admin/b2b/accounts${query}`, {
        headers: authHeaders(),
        cache: "no-store",
      });
      if (!response.ok) throw new Error(await readError(response));
      const data = (await response.json()) as { accounts: B2BAccount[] };
      setAccounts(data.accounts ?? []);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to load B2B accounts.");
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch]);

  useEffect(() => { void load(); }, [load]);

  async function update(account: B2BAccount, action: "grant" | "revoke" | "suspend" | "reactivate") {
    const prompts = {
      grant: {
        title: "Grant B2B account access?",
        message: "This customer will receive the B2B Price Update from the workbook. Products without a B2B price use retail pricing.",
        confirmLabel: "Grant B2B access",
        tone: "caution" as const,
      },
      revoke: {
        title: "Remove B2B account access?",
        message: "This customer will immediately see retail prices and lose B2B pricing access.",
        confirmLabel: "Remove B2B access",
        tone: "caution" as const,
      },
      suspend: {
        title: "Suspend this B2B account?",
        message: "B2B pricing will stop applying until this account is reactivated.",
        confirmLabel: "Suspend account",
        tone: "caution" as const,
      },
      reactivate: {
        title: "Reactivate this B2B account?",
        message: "This customer will receive B2B pricing again.",
        confirmLabel: "Reactivate account",
        tone: "caution" as const,
      },
    };
    if (!await confirmAction(prompts[action])) return;

    setSavingId(account.id);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/admin/b2b/accounts/${account.id}`, {
        method: "PATCH",
        headers: { ...authHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      if (!response.ok) throw new Error(await readError(response));
      setMessage(action === "grant" ? "B2B access granted." : action === "revoke" ? "B2B access removed." : action === "suspend" ? "B2B account suspended." : "B2B account reactivated.");
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to update this B2B account.");
    } finally {
      setSavingId(null);
    }
  }

  return (
    <section className="mt-6 space-y-5">
      <div className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-zinc-100 sm:p-6">
        <h2 className="text-lg font-bold">{a("B2B accounts")}</h2>
        <p className="mt-1 max-w-3xl text-sm text-zinc-600">{a("Manage B2B access separately from Wholesale accounts. Approved B2B customers see each product's B2B Price Update from the workbook. A blank B2B price uses the retail price.")}</p>
        <label className="mt-4 block">
          <span className="sr-only">{a("Search name or email")}</span>
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={a("Search name or email")}
            className="w-full rounded-full border px-4 py-2 text-sm outline-none focus:border-red-500 sm:max-w-md" />
        </label>
      </div>

      {(error || message) && <p role={error ? "alert" : "status"} className={`rounded-xl p-4 text-sm font-semibold ${error ? "bg-red-50 text-red-700" : "bg-green-50 text-green-700"}`}>{error || message}</p>}

      <div className="overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-zinc-100">
        {loading ? <p className="p-5 text-sm text-zinc-500">{a("Loading customers...")}</p> : accounts.length === 0 ? <p className="p-5 text-sm text-zinc-500">{a("No retail customers found.")}</p> : (
          <ul className="divide-y">
            {accounts.map((account) => (
              <li key={account.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                <div className="min-w-[14rem] flex-1">
                  <p className="break-all font-bold">{account.full_name || a("Unnamed customer")}</p>
                  <p className="break-all text-sm text-zinc-600">{account.email}</p>
                  <p className="text-xs text-zinc-500">{account.created_at ? `${a("Joined")} ${formatDateTime(account.created_at)}` : ""}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`rounded-full px-3 py-1 text-xs font-bold ${account.b2b_status === "approved" ? "bg-green-100 text-green-700" : account.b2b_status === "suspended" ? "bg-orange-100 text-orange-700" : "bg-zinc-100 text-zinc-600"}`}>
                    {account.b2b_status === "approved" ? a("B2B active") : account.b2b_status === "suspended" ? a("B2B suspended") : a("Retail")}
                  </span>
                  {account.b2b_status === "not_applied" && <button disabled={savingId === account.id} onClick={() => void update(account, "grant")} className="rounded-full bg-green-700 px-4 py-2 text-xs font-semibold text-white hover:bg-green-800 disabled:opacity-50">{a("Grant B2B access")}</button>}
                  {account.b2b_status === "approved" && <>
                    <button disabled={savingId === account.id} onClick={() => void update(account, "suspend")} className="rounded-full bg-orange-50 px-4 py-2 text-xs font-semibold text-orange-700 hover:bg-orange-100 disabled:opacity-50">{a("Suspend")}</button>
                    <button disabled={savingId === account.id} onClick={() => void update(account, "revoke")} className="rounded-full bg-red-50 px-4 py-2 text-xs font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50">{a("Revoke B2B access")}</button>
                  </>}
                  {account.b2b_status === "suspended" && <>
                    <button disabled={savingId === account.id} onClick={() => void update(account, "reactivate")} className="rounded-full bg-green-50 px-4 py-2 text-xs font-semibold text-green-700 hover:bg-green-100 disabled:opacity-50">{a("Reactivate")}</button>
                    <button disabled={savingId === account.id} onClick={() => void update(account, "revoke")} className="rounded-full bg-red-50 px-4 py-2 text-xs font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50">{a("Revoke B2B access")}</button>
                  </>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
