import type { CSSProperties, ReactNode } from "react";
import { AppShell } from "@/components/shell/app-shell";
import { NAV_ITEMS } from "@/components/shell/nav";
import { can, ROLE_LABELS } from "@/lib/permissions";
import { requireUser } from "@/server/auth/session";
import { getAppSettings } from "@/server/settings";
import { signOut } from "../login/actions";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const [user, settings] = await Promise.all([requireUser(), getAppSettings()]);
  const items = NAV_ITEMS.filter((item) => !item.permission || can(user.role, item.permission));

  return (
    <div style={{ "--brand": settings.brandColor } as CSSProperties}>
      <AppShell
        testMode={settings.testMode}
        brandName={settings.companyName}
        logoUrl={settings.logoUrl}
        items={items}
        user={{ name: user.fullName, email: user.email, roleLabel: ROLE_LABELS[user.role] }}
        signOutAction={signOut}
      >
        {children}
      </AppShell>
    </div>
  );
}
