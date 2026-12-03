import type { Metadata } from "next";
import { Card, PageHeader } from "@/components/ui";
import { supabaseServer } from "@/lib/supabase/server";
import { requirePagePermission } from "@/server/auth/session";
import { BoxForm, BoxRow } from "./boxes-ui";

export const metadata: Metadata = { title: "Boxes" };

export default async function BoxesPage() {
  await requirePagePermission("settings.manage");
  const db = await supabaseServer();
  const { data: boxes } = await db.from("box_presets").select("id, name, length_cm, width_cm, height_cm, sort_order").order("sort_order").order("name");
  return (
    <div className="space-y-6">
      <PageHeader title="Boxes" description="Box sizes you use often. In Send a Parcel, choose a box to fill in its length, width and height; the volumetric weight (L × W × H ÷ 5000) is worked out from it." />
      <Card title="Saved boxes">
        {boxes?.length ? (
          <ul className="divide-y divide-slate-100">
            {boxes.map((b) => (
              <li key={b.id} className="py-3 first:pt-0">
                <BoxRow box={{ ...b, length_cm: Number(b.length_cm), width_cm: Number(b.width_cm), height_cm: Number(b.height_cm) }} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-slate-500">No boxes yet.</p>
        )}
      </Card>
      <Card title="Add a box">
        <BoxForm />
      </Card>
    </div>
  );
}
