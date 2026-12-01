"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { buttonClasses, inputClasses } from "@/components/ui";

export function TrackAnother() {
  const router = useRouter();
  const [value, setValue] = useState("");
  return (
    <form
      className="flex gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        const v = value.trim().replace(/\s+/g, "");
        if (v) router.push(`/track/${encodeURIComponent(v)}`);
      }}
    >
      <input value={value} onChange={(e) => setValue(e.target.value)} placeholder="Tracking number" aria-label="Tracking number" className={inputClasses} />
      <button className={buttonClasses.primary}>Track</button>
    </form>
  );
}
