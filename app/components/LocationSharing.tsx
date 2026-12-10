"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useLanguage } from "../lib/language";
import { useCurrentUser } from "../lib/useCurrentUser";
import { authHeaders } from "../lib/client-auth";
import type { LocationShare } from "../lib/location-share";

export default function LocationSharing() {
  const { text } = useLanguage();
  const { user, status } = useCurrentUser();
  const [saved, setSaved] = useState<{ owner: string; location: LocationShare | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    const owner = user?.id;
    if (!owner) return;
    const request = new AbortController();
    void fetch("/api/location", { headers: authHeaders(), cache: "no-store", signal: request.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Could not check your shared location.");
        const { location } = (await response.json()) as { location: LocationShare | null };
        if (!request.signal.aborted) setSaved({ owner, location });
      })
      .catch(() => {
        if (!request.signal.aborted) setMessage("Could not check your shared location.");
      });
    return () => request.abort();
  }, [user?.id]);

  if (status === "checking") return null;
  if (!user) return <Link href="/login?next=/location" className="font-semibold text-red-700 underline">{text("Sign in")}</Link>;

  const currentShare = saved && saved.owner === user.id ? saved : null;

  async function remove() {
    const owner = user?.id;
    if (!owner) return;
    setBusy(true);
    try {
      const response = await fetch("/api/location", { method: "DELETE", headers: authHeaders() });
      if (!response.ok) throw new Error("Unable to remove the location. Please try again.");
      setSaved({ owner, location: null });
      setMessage("Your shared location has been removed.");
    } catch {
      setMessage("Unable to remove the location. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-3xl border border-zinc-200 bg-white p-6 sm:p-8">
      <p className="text-sm leading-6 text-zinc-600">{text("You can add an optional delivery pin at checkout.")}</p>
      {currentShare && (
        currentShare.location
          ? <button type="button" disabled={busy} onClick={remove} className="mt-4 rounded-full border px-5 py-3 text-sm font-semibold">{text("Remove shared location")}</button>
          : <p className="mt-3 text-sm text-zinc-600">{text("You have no active shared device location.")}</p>
      )}
      {message && <p role="status" className="mt-3 text-sm">{text(message)}</p>}
    </section>
  );
}
