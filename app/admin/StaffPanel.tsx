"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { adminNavigation } from "./admin-navigation";
import { authHeaders } from "../lib/client-auth";
import { DEFAULT_STAFF_PERMISSIONS, STAFF_PERMISSIONS, type StaffPermission } from "../lib/staff-permissions";
import { formatDateTime } from "../lib/format";
import { confirmAction } from "./confirm";
import { fetchWithReauth } from "./reauth";

type StaffAccount = {
  id: string;
  email: string;
  full_name: string | null;
  created_at?: string;
  staff_permissions?: StaffPermission[] | null;
};

async function responseError(response: Response) {
  const data = (await response.json().catch(() => null)) as { error?: string } | null;
  return data?.error ?? "Request failed.";
}

const workAreaPanels = new Set<string>(adminNavigation.flatMap(({ panels }) => panels.map(({ id }) => id)));
const availableWorkAreas = STAFF_PERMISSIONS.filter(({ id }) => workAreaPanels.has(id));

function PermissionPicker({
  selected,
  onChange,
  label,
  disabled,
}: {
  selected: readonly StaffPermission[];
  onChange: (permissions: StaffPermission[]) => void;
  label: string;
  disabled: boolean;
}) {
  return (
    <details className="group rounded-xl border border-zinc-300 bg-white">
      <summary aria-label={label} className="flex cursor-pointer list-none items-center justify-between gap-4 rounded-xl px-4 py-3 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-red-600 [&::-webkit-details-marker]:hidden">
        <span>{selected.length ? `${availableWorkAreas.filter(({ id }) => selected.includes(id)).length} of ${availableWorkAreas.length} work areas selected` : "Choose work areas"}</span>
        <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className="size-4 shrink-0 transition group-open:rotate-180"><path d="m4 6 4 4 4-4" /></svg>
      </summary>
      <fieldset disabled={disabled} className="space-y-1 border-t border-zinc-200 p-2">
        <legend className="sr-only">{label}</legend>
        <div className="flex items-center justify-between px-2 pb-2 text-sm">
          <button type="button" className="font-semibold text-red-700 underline" onClick={() => onChange([...new Set([...selected, ...availableWorkAreas.map(({ id }) => id)])])}>Select all</button>
          <button type="button" className="font-semibold text-zinc-600 underline" onClick={() => onChange(selected.filter(id => !workAreaPanels.has(id)))}>Clear all</button>
        </div>
        {availableWorkAreas.map(({ id, label: task, description }) => (
          <label key={id} className="flex cursor-pointer items-start gap-3 rounded-lg px-2 py-1.5 hover:bg-zinc-50">
            <input
              type="checkbox"
              checked={selected.includes(id)}
              onChange={(event) => {
                onChange(event.target.checked ? [...selected, id] : selected.filter(permission => permission !== id));
              }}
              className="mt-1 size-4 shrink-0 accent-red-600"
            />
            <span><span className="block text-sm font-semibold text-zinc-900">{task}</span><span className="block text-xs text-zinc-500">{description}</span></span>
          </label>
        ))}
      </fieldset>
    </details>
  );
}

export default function StaffPanel() {
  const [staff, setStaff] = useState<StaffAccount[]>([]);
  const [email, setEmail] = useState("");
  const [newPermissions, setNewPermissions] = useState<StaffPermission[]>([]);
  const [drafts, setDrafts] = useState<Record<string, StaffPermission[]>>({});
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const response = await fetch("/api/admin/staff", { headers: authHeaders(), cache: "no-store" });
    if (!response.ok) throw new Error(await responseError(response));
    const data = (await response.json()) as { staff: StaffAccount[] };
    setStaff(data.staff ?? []);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load().catch((reason) => setError(reason instanceof Error ? reason.message : "Unable to load staff."));
    }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function grant(event: FormEvent) {
    event.preventDefault();
    setBusy("grant"); setError(""); setMessage("");
    try {
      const response = await fetchWithReauth("/api/admin/staff", {
        method: "POST",
        headers: { ...authHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify({ email, permissions: newPermissions }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      setEmail("");
      setNewPermissions([]);
      setMessage("Staff access granted.");
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to grant staff access.");
    } finally { setBusy(""); }
  }

  async function savePermissions(account: StaffAccount, permissions: StaffPermission[]) {
    setBusy(account.id); setError(""); setMessage("");
    try {
      const response = await fetchWithReauth(`/api/admin/staff/${encodeURIComponent(account.id)}`, {
        method: "PATCH",
        headers: { ...authHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify({ permissions }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      const data = (await response.json()) as { staff: StaffAccount };
      setStaff(current => current.map(member => member.id === account.id ? data.staff : member));
      setMessage(`Saved work areas for ${account.full_name || account.email}.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to save staff permissions.");
    } finally { setBusy(""); }
  }

  async function remove(account: StaffAccount) {
    const confirmed = await confirmAction({
      title: "Delete this staff account?",
      subject: account.email,
      message: "The login is removed permanently.",
      consequences: ["They can no longer sign in or use the staff dashboard.", "This cannot be undone."],
      confirmLabel: "Delete account",
      requireText: "DELETE",
    });
    if (!confirmed) return;
    setBusy(account.id); setError(""); setMessage("");
    try {
      const response = await fetchWithReauth(`/api/admin/staff/${account.id}`, {
        method: "DELETE",
        headers: { ...authHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: "DELETE" }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      setMessage("Staff account deleted.");
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to delete staff account.");
    } finally { setBusy(""); }
  }

  return <section className="mt-6 space-y-6">
    <div className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-zinc-100">
      <h2 className="text-xl font-bold">Staff access</h2>
      <p className="mt-2 text-sm text-zinc-500">Choose which work areas each staff member can open and use.</p>
      {(message || error) && <p role={error ? "alert" : "status"} className={`mt-4 rounded-xl p-3 text-sm font-semibold ${error ? "bg-red-50 text-red-700" : "bg-green-50 text-green-700"}`}>{error || message}</p>}
      <form onSubmit={grant} className="mt-5 grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(14rem,20rem)_auto]">
        <input aria-label="Existing account email" type="email" required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="existing-account@example.com" className="min-w-0 rounded-xl border px-4 py-3" />
        <PermissionPicker selected={newPermissions} onChange={setNewPermissions} label="Work areas for the new staff member" disabled={Boolean(busy)} />
        <button disabled={Boolean(busy)} className="rounded-full bg-red-600 px-6 py-3 font-bold text-white disabled:opacity-50">{busy === "grant" ? "Granting…" : "Grant staff access"}</button>
      </form>
    </div>
    <div className="rounded-2xl bg-white shadow-sm ring-1 ring-zinc-100">
      <div className="border-b px-6 py-4"><h3 className="font-bold">Current staff</h3></div>
      {staff.length === 0 ? <p className="p-6 text-sm text-zinc-500">No staff accounts yet.</p> : <ul className="divide-y">
        {staff.map((account) => {
          const saved = account.staff_permissions ?? DEFAULT_STAFF_PERMISSIONS;
          const selected = drafts[account.id] ?? saved;
          const changed = saved.length !== selected.length || saved.some(id => !selected.includes(id));
          return (
            <li key={account.id} className="grid items-start gap-4 px-6 py-4 lg:grid-cols-[minmax(0,1fr)_minmax(14rem,20rem)_auto]">
              <div>
                <p className="font-semibold">{account.full_name || "Staff member"}</p>
                <p className="break-words text-sm text-zinc-500">{account.email}{account.created_at ? ` · joined ${formatDateTime(account.created_at)}` : ""}</p>
              </div>
              <PermissionPicker
                selected={selected}
                onChange={(permissions) => setDrafts(current => ({ ...current, [account.id]: permissions }))}
                label={`Work areas for ${account.full_name || account.email}`}
                disabled={Boolean(busy)}
              />
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={Boolean(busy) || !changed} onClick={() => void savePermissions(account, [...selected])} className="rounded-full bg-zinc-900 px-4 py-2 text-sm font-bold text-white disabled:opacity-40">Save permissions</button>
                <button type="button" disabled={Boolean(busy)} onClick={() => void remove(account)} className="rounded-full bg-red-50 px-4 py-2 text-sm font-bold text-red-700 disabled:opacity-50">Delete account</button>
              </div>
            </li>
          );
        })}
      </ul>}
    </div>
  </section>;
}
