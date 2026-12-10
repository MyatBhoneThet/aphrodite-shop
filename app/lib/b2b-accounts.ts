import { conflict, notFound } from "./errors";
import {
  insertAuditLog,
  requireAdmin,
  requireBackoffice,
  selectCustomerProfiles,
  selectProfileByIdService,
  updateProfileB2bService,
  type CurrentUser,
} from "./supabase";

const transitions = {
  grant: { role: "normal", from: "not_applied", nextRole: "b2b", to: "approved" },
  suspend: { role: "b2b", from: "approved", nextRole: "b2b", to: "suspended" },
  reactivate: { role: "b2b", from: "suspended", nextRole: "b2b", to: "approved" },
  revoke: { role: "b2b", from: null, nextRole: "normal", to: "not_applied" },
} as const;

export function listB2bAccounts(user: CurrentUser, search: string | null, b2bOnly: boolean) {
  requireBackoffice(user, "b2b");
  return selectCustomerProfiles({ search, b2b: true, b2bOnly: b2bOnly || user.role !== "admin" });
}

export async function updateB2bAccount(user: CurrentUser, userId: string, action: keyof typeof transitions) {
  requireAdmin(user);
  const profile = await selectProfileByIdService(userId);
  if (!profile) throw notFound("Customer not found.");

  const { role, from, nextRole, to } = transitions[action];
  const status = profile.b2b_status ?? "not_applied";
  if (profile.role !== role || (from && status !== from)) {
    throw conflict(action === "grant" ? "B2B access can be granted to retail customers." : "This account is not eligible for that change.");
  }

  const fields = { role: nextRole, b2b_status: to };
  const updated = await updateProfileB2bService(profile, fields);
  if (!updated) throw conflict("The account changed. Refresh the list and try again.");

  await insertAuditLog({
    actor_id: user.id,
    action: `b2b.account.${action}`,
    target_type: "profile",
    target_id: userId,
    previous_data: { role: profile.role, b2b_status: status },
    new_data: fields,
  });
  return { id: updated.id, role: updated.role, b2b_status: updated.b2b_status };
}
