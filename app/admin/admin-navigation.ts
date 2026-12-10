import type { AdminPanelId } from "../lib/staff-permissions";

export const adminNavigation = [
  {
    heading: "Manage",
    panels: [
      { id: "dashboard", icon: "📊", translation: "admin.overview" },
      { id: "products", icon: "💻", translation: "admin.products" },
      { id: "orders", icon: "🧾", translation: "admin.purchases" },
      { id: "queue", icon: "📋", translation: "admin.queue" },
    ],
  },
  {
    heading: "Customer care",
    panels: [
      { id: "locations", icon: "📍", translation: "admin.locations" },
      { id: "support", icon: "💬", translation: "admin.liveChat" },
    ],
  },
  {
    heading: "Business tools",
    panels: [
      { id: "ads", icon: "🖼️", translation: "admin.homepageAds" },
      { id: "wholesale", icon: "🏢", label: "Wholesale accounts" },
      { id: "b2b", icon: "🤝", label: "B2B accounts" },
      { id: "pricing", icon: "🏷️", translation: "admin.priceLists" },
      { id: "sync", icon: "🔄", translation: "admin.sheetSync" },
      { id: "customers", icon: "🧑", label: "Customers" },
      { id: "feedback", icon: "⭐", label: "Customer feedback" },
      { id: "activity", icon: "📜", label: "Activity log" },
      { id: "security", icon: "🔐", label: "Security" },
      { id: "staff", icon: "👤", label: "Staff access" },
    ],
  },
] as const satisfies readonly { heading: string; panels: readonly { id: AdminPanelId; icon: string; translation?: string; label?: string }[] }[];
