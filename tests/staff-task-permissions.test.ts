import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../app/lib/supabase", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../app/lib/supabase")>()),
  selectOrders: vi.fn(),
  selectHelpCases: vi.fn(),
  selectSupportConversationsService: vi.fn(),
  updateStaffPermissionsService: vi.fn(),
}));

import {
  adminCreatePriceList,
  adminListPriceLists,
  adminSetStaffPermissions,
  getOrders,
  listAdminHelpCases,
  listAdminSupportConversations,
  patchProduct,
} from "../app/lib/backend";
import { ADMIN_PANEL_IDS, STAFF_PERMISSIONS, canUseAdminPanel } from "../app/lib/staff-permissions";
import {
  requireBackoffice,
  selectHelpCases,
  selectOrders,
  updateStaffPermissionsService,
  type CurrentUser,
  type Profile,
} from "../app/lib/supabase";

function user(role: Profile["role"], staff_permissions?: Profile["staff_permissions"]): CurrentUser {
  const profile: Profile = {
    id: "test-user", email: "staff@example.test", full_name: "Test user", role,
    staff_permissions, wholesale_status: "not_applied", price_list_id: null, phone: null,
  };
  return { id: profile.id, email: profile.email, role, profile, accessToken: "test-token" };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(selectOrders).mockResolvedValue([]);
  vi.mocked(selectHelpCases).mockResolvedValue([]);
});

describe("staff work areas", () => {
  it("keeps legacy access while an explicit empty selection removes work areas", () => {
    expect(canUseAdminPanel("staff", null, "orders")).toBe(true);
    expect(canUseAdminPanel("staff", null, "locations")).toBe(false);
    expect(canUseAdminPanel("staff", [], "orders")).toBe(false);
    expect(canUseAdminPanel("staff", null, "security")).toBe(true);
    expect(canUseAdminPanel("staff", [], "security")).toBe(false);
    expect(canUseAdminPanel("staff", ["locations"], "locations")).toBe(true);
    expect(canUseAdminPanel("staff", ["locations"], "staff")).toBe(false);
    expect(canUseAdminPanel("normal", ["orders"], "orders")).toBe(false);
    expect(canUseAdminPanel("admin", [], "staff")).toBe(true);
  });

  it("lets an administrator delegate every work area independently except staff access", () => {
    const permissions = STAFF_PERMISSIONS.map(({ id }) => id);
    for (const panel of ADMIN_PANEL_IDS) {
      expect(canUseAdminPanel("staff", permissions, panel)).toBe(panel !== "staff");
      expect(canUseAdminPanel("staff", [], panel)).toBe(false);
    }
    expect(canUseAdminPanel("staff", null, "pricing")).toBe(false);
  });

  it("keeps pricing mutations restricted when staff can view pricing", async () => {
    await expect(adminListPriceLists(user("staff", ["wholesale"]))).rejects.toMatchObject({ status: 403 });
    await expect(adminCreatePriceList(user("staff", ["pricing"]), { name: "Test", description: "", is_active: true }))
      .rejects.toMatchObject({ status: 403 });
  });

  it("allows a queue-only account to load cases and denies direct requests to other areas", async () => {
    const queueStaff = user("staff", ["queue"]);
    await expect(listAdminHelpCases(queueStaff)).resolves.toEqual([]);
    await expect(getOrders(queueStaff)).rejects.toMatchObject({ status: 403 });
    await expect(listAdminSupportConversations(queueStaff)).rejects.toMatchObject({ status: 403 });
    await expect(patchProduct(queueStaff, 1, {})).rejects.toMatchObject({ status: 403 });
    expect(selectOrders).not.toHaveBeenCalled();
    expect(() => requireBackoffice(queueStaff, "locations")).toThrow();
  });

  it("lets an orders-only account read orders without granting Work Queue", async () => {
    const orderStaff = user("staff", ["orders"]);
    await expect(getOrders(orderStaff)).resolves.toEqual([]);
    await expect(listAdminHelpCases(orderStaff)).rejects.toMatchObject({ status: 403 });
    expect(selectHelpCases).not.toHaveBeenCalled();
  });

  it("requires administrator access and fresh authentication to save permissions", async () => {
    const admin = user("admin");
    await expect(adminSetStaffPermissions(user("staff", ["queue"]), "staff-id", ["orders"]))
      .rejects.toMatchObject({ status: 403 });
    await expect(adminSetStaffPermissions(admin, "staff-id", ["orders"]))
      .rejects.toMatchObject({ code: "reauth_required" });
    expect(updateStaffPermissionsService).not.toHaveBeenCalled();

    admin.mfa = { realRole: "admin", enrolled: true, aal: "aal2", pending: null, fresh: true, recentSignIn: true, factors: [] };
    vi.mocked(updateStaffPermissionsService).mockResolvedValueOnce(user("staff", []).profile);
    await expect(adminSetStaffPermissions(admin, "staff-id", [])).resolves.toMatchObject({ staff_permissions: [] });
    expect(updateStaffPermissionsService).toHaveBeenCalledWith(admin.id, "staff-id", []);
  });
});
