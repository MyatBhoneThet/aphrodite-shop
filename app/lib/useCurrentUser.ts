"use client";

import { useCallback, useEffect, useState } from "react";
import type { StaffPermission } from "./staff-permissions";
import type { UserRole } from "../data/products";
import { AUTH_STORAGE_KEYS } from "./auth-storage";
import { authHeaders, clearStoredAuth } from "./client-auth";
import { mergeGuestCart, readGuestCart } from "./guest-cart";

export type CurrentUser = {
  id?: string;
  email: string;
  full_name?: string | null;
  phone?: string | null;
  shipping_address_line1?: string | null;
  shipping_address_line2?: string | null;
  shipping_city?: string | null;
  shipping_state?: string | null;
  shipping_postal_code?: string | null;
  shipping_country?: string | null;
  preferred_language?: "en" | "my";
  order_updates_enabled?: boolean;
  support_updates_enabled?: boolean;
  marketing_emails_enabled?: boolean;
  role: UserRole;
  staff_permissions?: StaffPermission[] | null;
  /** Back-office accounts only: a two-step code may still be owed (role is "normal" until then). */
  mfa?: { pending: "verify" | "enroll" | null; enrolled: boolean; realRole: "admin" | "staff" };
  wholesale_status?:
    | "not_applied"
    | "pending"
    | "approved"
    | "rejected"
    | "suspended";
  b2b_status?: "not_applied" | "approved" | "suspended";
};

export type CurrentUserState = {
  user: CurrentUser | null;
  status: "checking" | "ready";
  refresh: () => Promise<void>;
};

export function useCurrentUser(): CurrentUserState {
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [status, setStatus] = useState<"checking" | "ready">("checking");

  const load = useCallback(async () => {
    try {
      // Do not short-circuit when localStorage has no bearer token. Admin
      // sessions also live in an httpOnly cookie, which the browser sends to
      // this same-origin endpoint automatically.
      const response = await fetch("/api/auth/me", {
        headers: authHeaders(),
        cache: "no-store",
      });

      const data = (await response.json()) as { user?: CurrentUser | null };

      if (response.ok && data.user) {
        localStorage.setItem(AUTH_STORAGE_KEYS.user, JSON.stringify(data.user));

        // Items added while signed out move into the real cart as soon as the
        // customer is known. Done before the page is told "ready" so the cart
        // count and cart page already see them. Back-office accounts keep
        // their guest cart untouched.
        if (
          (data.user.role === "normal" || data.user.role === "wholesale") &&
          readGuestCart().length > 0
        ) {
          await mergeGuestCart(authHeaders());
        }

        setUser(data.user);
      } else {
        clearStoredAuth();
        setUser(null);
      }
    } catch {
      setUser(null);
    } finally {
      setStatus("ready");
    }
  }, []);

  useEffect(() => {
    async function loadOnMount() {
      await load();
    }

    loadOnMount();
  }, [load]);

  return { user, status, refresh: load };
}
