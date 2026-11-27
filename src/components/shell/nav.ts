import type { Permission } from "@/lib/permissions";

export interface NavItem {
  href: string;
  label: string;
  icon: "dashboard" | "shipments" | "track" | "exceptions" | "trace" | "couriers" | "reports" | "notifications" | "settings" | "users";
  /** Hidden from roles without this permission. */
  permission?: Permission;
}

export const NAV_ITEMS: NavItem[] = [
  { href: "/dashboard", label: "Dashboard", icon: "dashboard" },
  { href: "/shipments", label: "Shipments", icon: "shipments" },
  { href: "/track", label: "Track", icon: "track" },
  { href: "/exceptions", label: "Exceptions", icon: "exceptions" },
  { href: "/trace", label: "Product Trace", icon: "trace" },
  { href: "/couriers", label: "Couriers", icon: "couriers", permission: "couriers.manage" },
  { href: "/reports", label: "Reports", icon: "reports", permission: "reports.read" },
  { href: "/notifications", label: "Notifications", icon: "notifications", permission: "settings.manage" },
  { href: "/settings", label: "Settings", icon: "settings", permission: "settings.manage" },
  { href: "/users", label: "Users", icon: "users", permission: "users.manage" },
];
