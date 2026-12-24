"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

const TABS = [
  { href: "/summary", label: "サマリー" },
  { href: "/annual", label: "年度推移" },
  { href: "/pricing", label: "料金カレンダー" },
  { href: "/finance", label: "経営・試算" },
  { href: "/data", label: "データ・設定" },
];

export function NavTabs() {
  const path = usePathname();
  return (
    <nav aria-label="メイン" className="flex gap-1 overflow-x-auto">
      {TABS.map((t) => {
        const active = path.startsWith(t.href);
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={active ? "page" : undefined}
            className={`flex min-h-11 items-center whitespace-nowrap border-b-2 px-4 text-sm font-semibold ${
              active ? "border-sea text-sea" : "border-transparent text-subtle hover:text-ink"
            }`}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
