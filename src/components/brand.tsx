import clsx from "clsx";

/** Company logo when one is uploaded (Settings), otherwise the first letter on the brand colour. */
export function BrandMark({ name, logoUrl, size = "md" }: { name: string; logoUrl: string | null; size?: "sm" | "md" | "lg" }) {
  const box = { sm: "size-7 text-sm", md: "size-9 text-base", lg: "size-11 text-lg" }[size];
  if (logoUrl) {
    // eslint-disable-next-line @next/next/no-img-element -- user-uploaded logo from Supabase Storage
    return <img src={logoUrl} alt={`${name} logo`} className={clsx(box, "shrink-0 rounded-lg object-contain")} />;
  }
  return (
    <div className={clsx(box, "flex shrink-0 items-center justify-center rounded-lg bg-brand font-bold text-white")} aria-hidden>
      {name.charAt(0).toUpperCase()}
    </div>
  );
}
