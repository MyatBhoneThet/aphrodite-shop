"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { emptyOrderFilters, filterOrders, paginate, type OrderFilters } from "@/app/lib/admin-order-filter";
import { adminLogout, authHeaders } from "../lib/client-auth";
import { ADMIN_PANEL_IDS, canUseAdminPanel } from "../lib/staff-permissions";
import { useCurrentUser } from "../lib/useCurrentUser";
import { useAdminText } from "../lib/useAdminText";
import ActivityPanel from "./ActivityPanel";
import AdminHeader from "./AdminHeader";
import AdminOverviewPanel from "./AdminOverviewPanel";
import AdminSidebar from "./AdminSidebar";
import AdsPanel from "./AdsPanel";
import CustomerLocationsPanel from "./CustomerLocationsPanel";
import CustomersPanel from "./CustomersPanel";
import FeedbackPanel from "./FeedbackPanel";
import MfaGate from "./MfaGate";
import OrderResolutionDialog from "./OrderResolutionDialog";
import OrdersPanel from "./OrdersPanel";
import OrderWorkflowDialog from "./OrderWorkflowDialog";
import PricingPanel from "./PricingPanel";
import ProductsPanel from "./ProductsPanel";
import QueuePanel from "./QueuePanel";
import ConfirmDialogHost from "./ConfirmDialogHost";
import NewOrderPopups from "./NewOrderPopups";
import ReauthDialog from "./ReauthDialog";
import SecurityPanel from "./SecurityPanel";
import SheetSyncPanel from "./SheetSyncPanel";
import StaffPanel from "./StaffPanel";
import SupportPanel from "./SupportPanel";
import type { AdminOrder, AdminPanelId } from "./types";
import { useNewOrderAlerts } from "./useNewOrderAlerts";
import { useOrderActions } from "./useOrderActions";
import { useProductAdmin } from "./useProductAdmin";
import { useSheetSync } from "./useSheetSync";
import WholesalePanel from "./WholesalePanel";
import B2bAccountsPanel from "./B2bAccountsPanel";

/**
 * The admin / staff back office.
 *
 * This file decides what is on screen and loads the shared order data.
 * The work itself lives next to it: one panel component per
 * screen, and one hook each for the product form, the order actions and the
 * sheet sync.
 */
export default function AdminPage() {
  const a = useAdminText();
  const { user: currentUser, status: userStatus, refresh: refreshUser } = useCurrentUser();
  const authStatus: "checking" | "ready" | "forbidden" =
    userStatus === "checking"
      ? "checking"
      : currentUser?.role === "admin" || currentUser?.role === "staff"
      ? "ready"
      : "forbidden";
  const isAdmin = currentUser?.role === "admin";
  const isStaff = currentUser?.role === "staff";
  const role = currentUser?.role;
  const staffPermissions = currentUser?.staff_permissions;
  const canAccessPanel = useCallback(
    (panel: AdminPanelId) => canUseAdminPanel(role, staffPermissions, panel),
    [role, staffPermissions],
  );
  const canViewOrders = canAccessPanel("orders");
  const newOrders = useNewOrderAlerts(canViewOrders);

  const [requestedPanel, setRequestedPanel] = useState<AdminPanelId>("dashboard");
  const activePanel = canAccessPanel(requestedPanel)
    ? requestedPanel
    : (ADMIN_PANEL_IDS.find(canAccessPanel) ?? "dashboard");
  function setActivePanel(panel: AdminPanelId) {
    if (canAccessPanel(panel)) setRequestedPanel(panel);
  }

  const [catalogVersion, setCatalogVersion] = useState(0);
  const [orders, setOrders] = useState<AdminOrder[]>([]);
  const [orderFilters, setOrderFilters] = useState<OrderFilters>(emptyOrderFilters);
  const [orderPage, setOrderPage] = useState(1);

  const [search, setSearch] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [isLoadingData, setIsLoadingData] = useState(false);

  const loadDashboardData = useCallback(async () => {
    setIsLoadingData(true);
    setError("");
    setCatalogVersion(version => version + 1);
    if (!canViewOrders) {
      setOrders([]);
      setIsLoadingData(false);
      return;
    }

    try {
      // Auth rides in the httpOnly admin session cookie (or a legacy
      // localStorage bearer token via authHeaders()).
      const ordersResponse = await fetch("/api/orders", {
        headers: authHeaders(),
        cache: "no-store",
      });

      if (ordersResponse.ok) {
        const ordersData = (await ordersResponse.json()) as {
          orders: AdminOrder[];
        };

        setOrders(ordersData.orders ?? []);
      } else {
        setOrders([]);
        setMessage(
          "Dashboard loaded, but orders could not load. Please login again if needed."
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load data.");
    } finally {
      setIsLoadingData(false);
    }
  }, [canViewOrders]);

  useEffect(() => {
    async function loadOnMount() {
      if (authStatus === "ready") {
        await loadDashboardData();
      }
    }

    loadOnMount();
  }, [authStatus, loadDashboardData]);

  const filteredOrders = useMemo(
    () => filterOrders(orders, orderFilters, { includeContact: !isStaff }),
    [orders, orderFilters, isStaff]
  );
  const pagedOrders = useMemo(() => paginate(filteredOrders, orderPage), [filteredOrders, orderPage]);

  async function handleLogout() {
    await adminLogout();
    window.location.assign("/admin/login");
  }

  const productAdmin = useProductAdmin({ loadDashboardData, setMessage, setError });
  const { setIsProductFormOpen } = productAdmin;
  const orderActions = useOrderActions({ loadDashboardData, setMessage, setError });
  const sheetSync = useSheetSync({
    active: activePanel === "sync",
    loadDashboardData,
    setMessage,
    setError,
  });

  const refreshDashboard = async () => {
    await refreshUser();
    await loadDashboardData();
  };

  useEffect(() => {
    if (!isStaff) return;
    const refreshPermissions = () => { void refreshUser(); };
    window.addEventListener("focus", refreshPermissions);
    return () => window.removeEventListener("focus", refreshPermissions);
  }, [isStaff, refreshUser]);

  // Keep deep links working, including the old Help Cases entry.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const request = new URLSearchParams(window.location.search).get("panel");
      const panel = ADMIN_PANEL_IDS.find(id => id === request);
      if (panel || request === "cases") setRequestedPanel(panel ?? "queue");
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!isAdmin) return;
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams(window.location.search);
      if (params.get("panel") === "products" && params.get("action") === "add") {
        setIsProductFormOpen(true);
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [isAdmin, setIsProductFormOpen]);

  // Signed in, but a two-step code is still owed (or must be set up): show only that.
  if (currentUser?.mfa?.pending) {
    return <MfaGate pending={currentUser.mfa.pending} onLogout={handleLogout} />;
  }

  if (authStatus === "checking") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#f4f6f9] text-zinc-700">
         {a("Checking admin access...")} </main>
    );
  }

  if (authStatus === "forbidden") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#f4f6f9] px-5 text-zinc-950">
        <div className="max-w-md rounded-3xl bg-white p-8 text-center shadow">
          <p className="text-5xl">🔒</p>
          <h1 className="mt-4 text-2xl font-bold">{a("Back-office access only")}</h1>
          <p className="mt-3 text-zinc-500">
             {a("You need an admin or staff account to view this page.")} </p>

          <div className="mt-6 flex justify-center gap-3">
            <Link
              href="/admin/login"
              className="rounded-full bg-red-600 px-5 py-2 text-sm font-semibold text-white"
            >
               {a("Go to staff login")} </Link>

            <Link href="/" className="rounded-full border px-5 py-2 text-sm">
               {a("Back to Store")} </Link>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#f4f6f9] text-zinc-900">
      <ReauthDialog />
      <ConfirmDialogHost />
      {canViewOrders && <NewOrderPopups
        popups={newOrders.popups}
        onClose={newOrders.dismissPopup}
        onView={() => {
          void loadDashboardData();
          setActivePanel("orders");
          newOrders.markSeen();
        }}
      />}
      <AdminSidebar
        currentUser={currentUser}
        activePanel={activePanel}
        setActivePanel={setActivePanel}
        canAccessPanel={canAccessPanel}
        search={search}
        setSearch={setSearch}
        newOrderCount={newOrders.count}
        onOrdersOpened={newOrders.markSeen}
        onLogout={handleLogout}
      />

      <section className="lg:pl-64">
        <AdminHeader
          activePanel={activePanel}
          setActivePanel={setActivePanel}
          canAccessPanel={canAccessPanel}
          search={search}
          setSearch={setSearch}
          newOrders={newOrders}
          isLoadingData={isLoadingData}
          loadDashboardData={refreshDashboard}
          onLogout={handleLogout}
        />

        {/* Customer Purchases runs edge to edge: it is a wide table, and the page
            gutter only wasted width. Every other panel keeps its padding. */}
        <div className={activePanel === "orders" ? "" : "p-4 sm:p-5 lg:p-8"}>
          {(message || error) && (
            <div
              className={`mb-5 rounded-xl p-4 text-sm font-semibold ${
                activePanel === "orders" ? "mx-4 mt-4 sm:mx-5 lg:mx-8" : ""
              } ${error ? "bg-red-50 text-red-700" : "bg-green-50 text-green-700"}`}
            >
              {error || message}
            </div>
          )}

          {!canAccessPanel(activePanel) && <p className="rounded-2xl bg-white p-6 text-sm text-zinc-700">Ask an administrator to assign your work areas.</p>}
          {canAccessPanel("dashboard") && activePanel === "dashboard" && (
            <AdminOverviewPanel
              role={currentUser!.role}
              canAccessPanel={canAccessPanel}
              onNavigate={(panel, ordersFilter) => {
                if (panel === "orders" && ordersFilter) {
                  setOrderFilters({ ...emptyOrderFilters, ...ordersFilter });
                  setOrderPage(1);
                }
                setActivePanel(panel);
              }}
            />
          )}

          {activePanel === "products" && (
            <ProductsPanel
              catalogVersion={catalogVersion}
              productForm={productAdmin.productForm}
              setProductForm={productAdmin.setProductForm}
              isProductFormOpen={productAdmin.isProductFormOpen}
              setIsProductFormOpen={productAdmin.setIsProductFormOpen}
              isSavingProduct={productAdmin.isSavingProduct}
              onSave={productAdmin.handleSaveProduct}
              onDelete={productAdmin.handleDeleteProduct}
              search={search}
              setSearch={setSearch}
              isAdmin={isAdmin}
              isStaff={isStaff}
              onProductsChanged={loadDashboardData}
            />
          )}

          {activePanel === "orders" && (
            <OrdersPanel
              allOrders={orders}
              pageOrders={pagedOrders.items}
              filteredCount={filteredOrders.length}
              filters={orderFilters}
              onFilters={(next) => {
                setOrderFilters(next);
                setOrderPage(1);
              }}
              page={pagedOrders.page}
              onPage={setOrderPage}
              isAdmin={isAdmin}
              isStaff={isStaff}
              courierOrder={orderActions.courierOrder}
              setCourierOrder={orderActions.setCourierOrder}
              deliveryOrder={orderActions.deliveryOrder}
              setDeliveryOrder={orderActions.setDeliveryOrder}
              resendingOrderId={orderActions.resendingOrderId}
              onStatusChange={orderActions.handleOrderStatusChange}
              onResolveRequest={orderActions.openOrderRequestResolution}
              onWorkflow={orderActions.openOrderWorkflow}
              onDelivery={orderActions.handleDeliveryUpdate}
              onResendReceipt={orderActions.handleResendReceipt}
              loadDashboardData={loadDashboardData}
              setMessage={setMessage}
              setError={setError}
            />
          )}

          {activePanel === "queue" && <QueuePanel />}

          {activePanel === "locations" && <CustomerLocationsPanel />}

          {activePanel === "support" && <SupportPanel />}

          {activePanel === "ads" && <AdsPanel allowDelete={isAdmin} />}

          {activePanel === "wholesale" && <WholesalePanel canManage={isAdmin} />}
          {activePanel === "b2b" && <B2bAccountsPanel canManage={isAdmin} />}

          {activePanel === "pricing" && <PricingPanel canManage={isAdmin} />}

          {isAdmin && activePanel === "staff" && <StaffPanel />}
          {activePanel === "feedback" && <FeedbackPanel />}
          {activePanel === "customers" && <CustomersPanel canManage={isAdmin} canViewOrders={canViewOrders} />}
          {activePanel === "activity" && <ActivityPanel />}
          {activePanel === "security" && <SecurityPanel isAdmin={isAdmin} />}

          {activePanel === "sync" && (
            <SheetSyncPanel
              isSyncing={sheetSync.isSyncing}
              autoSync={sheetSync.autoSync}
              sheetSyncReport={sheetSync.sheetSyncReport}
              onSync={sheetSync.handleSyncProducts}
            />
          )}
        </div>
      </section>

      {canViewOrders && orderActions.orderResolution && (
        <OrderResolutionDialog
          draft={orderActions.orderResolution}
          isSubmitting={orderActions.isResolvingOrder}
          onNoteChange={(adminNote) =>
            orderActions.setOrderResolution((current) =>
              current ? { ...current, adminNote } : current
            )
          }
          onCancel={() => {
            if (!orderActions.isResolvingOrder) orderActions.setOrderResolution(null);
          }}
          onSubmit={orderActions.handleOrderRequestResolution}
        />
      )}
      {canViewOrders && orderActions.orderWorkflow && (
        <OrderWorkflowDialog
          draft={orderActions.orderWorkflow}
          isSubmitting={orderActions.isSavingWorkflow}
          onChange={(update) =>
            orderActions.setOrderWorkflow((current) => current ? { ...current, ...update } : current)
          }
          onCancel={() => { if (!orderActions.isSavingWorkflow) orderActions.setOrderWorkflow(null); }}
          onSubmit={orderActions.handleOrderWorkflow}
        />
      )}
    </main>
  );
}
