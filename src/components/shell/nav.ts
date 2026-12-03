import type { Permission } from "@/lib/permissions";

export interface NavItem {
  href: string;
  label: string;
  icon: "dashboard" | "shipments" | "send" | "shopify" | "track" | "exceptions" | "trace" | "cod" | "returns" | "couriers" | "analytics" | "reports" | "notifications" | "settings" | "users" | "audit";
  /** Hidden from roles without this permission. */
  permission?: Permission;
}

export const NAV_ITEMS: NavItem[] = [
  { href: "/dashboard", label: "Dashboard", icon: "dashboard" },
  { href: "/shipments", label: "Shipments", icon: "shipments" },
  { href: "/send", label: "Send a Parcel", icon: "send" },
  { href: "/shopify-orders", label: "Shopify Orders", icon: "shopify" },
  { href: "/track", label: "Track", icon: "track" },
  { href: "/exceptions", label: "Exceptions", icon: "exceptions" },
  { href: "/trace", label: "Product Trace", icon: "trace" },
  { href: "/cod-remittance", label: "COD & Remittance", icon: "cod" },
  { href: "/cod-returns", label: "Returns", icon: "returns" },
  { href: "/couriers", label: "Couriers", icon: "couriers", permission: "couriers.manage" },
  { href: "/analytics", label: "Analytics", icon: "analytics", permission: "analytics.read" },
  { href: "/reports", label: "Reports", icon: "reports", permission: "reports.read" },
  { href: "/notifications", label: "Notifications", icon: "notifications", permission: "settings.manage" },
  { href: "/settings", label: "Settings", icon: "settings", permission: "settings.manage" },
  { href: "/users", label: "Users", icon: "users", permission: "users.manage" },
  { href: "/audit", label: "Audit log", icon: "audit", permission: "audit.read" },
];
