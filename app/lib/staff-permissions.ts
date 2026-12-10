import type { UserRole } from "../data/products";

export const STAFF_PERMISSIONS = [
  { id: "dashboard", label: "Overview", description: "View sales summaries and reports." },
  { id: "products", label: "Products", description: "View inventory and update stock." },
  { id: "orders", label: "Customer Purchases", description: "View orders and handle staff fulfillment tasks." },
  { id: "queue", label: "Work Queue", description: "Handle assignments, cases, and staff notes." },
  { id: "locations", label: "Customer Locations", description: "View locations customers have shared." },
  { id: "support", label: "Live Chat", description: "Read and reply to customer conversations." },
  { id: "ads", label: "Homepage Ads", description: "Create, edit, and reorder homepage ads." },
  { id: "wholesale", label: "Wholesale accounts", description: "View wholesale accounts and approval status." },
  { id: "b2b", label: "B2B accounts", description: "View business accounts and access status." },
  { id: "pricing", label: "Price Lists & Tiers", description: "View price lists and preview prices." },
  { id: "sync", label: "Google Sheet Sync", description: "Preview and run product sync." },
  { id: "customers", label: "Customers", description: "View customer profiles and purchase history." },
  { id: "feedback", label: "Customer feedback", description: "Read customer ratings and comments." },
  { id: "activity", label: "Activity log", description: "View the activity history." },
  { id: "security", label: "Security", description: "Manage the staff member’s own sign-in security." },
] as const;

export type StaffPermission = (typeof STAFF_PERMISSIONS)[number]["id"];

export const DEFAULT_STAFF_PERMISSIONS: readonly StaffPermission[] = [
  "dashboard", "products", "orders", "queue", "support", "ads", "sync", "security",
];

export const ADMIN_PANEL_IDS = [
  "dashboard", "products", "orders", "queue", "locations", "support", "ads", "wholesale",
  "b2b", "pricing", "sync", "customers", "feedback", "activity", "security", "staff",
] as const;

export type AdminPanelId = (typeof ADMIN_PANEL_IDS)[number];

export function isStaffPermission(value: unknown): value is StaffPermission {
  return STAFF_PERMISSIONS.some(({ id }) => id === value);
}

export function canUseAdminPanel(
  role: UserRole | null | undefined,
  permissions: readonly StaffPermission[] | null | undefined,
  panel: AdminPanelId | StaffPermission,
) {
  if (role === "admin") return true;
  if (role !== "staff") return false;
  return isStaffPermission(panel) && (permissions ?? DEFAULT_STAFF_PERMISSIONS).includes(panel);
}
