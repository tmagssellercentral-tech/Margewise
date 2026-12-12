"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";

/** Marketplace dropdown: keeps the chosen dates and switches the marketplace shown. */
export function ChannelSelect({ current, options }: { current: string; options: { key: string; label: string }[] }) {
  const router = useRouter();
  const path = usePathname();
  const sp = useSearchParams();
  return (
    <label className="channelselect">
      <span className="sr">Marketplace</span>
      <select value={current} onChange={(e) => {
        const q = new URLSearchParams(sp.toString());
        q.set("channel", e.target.value);
        router.push(`${path}?${q}`);
      }}>
        {options.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
      </select>
    </label>
  );
}
