import Link from "next/link";
import { ChevronRightIcon } from "./Icons";

export interface BreadcrumbItem {
  label: string;
  href?: string;
}

export function Breadcrumbs({ items }: { items: BreadcrumbItem[] }) {
  return (
    <nav aria-label="Breadcrumb" className="mb-5">
      <ol className="flex flex-wrap items-center gap-1.5 text-xs text-slate-400">
        {items.map((item, idx) => {
          const isLast = idx === items.length - 1;
          return (
            <li key={`${item.label}-${idx}`} className="flex items-center gap-1.5">
              {idx > 0 && <ChevronRightIcon className="h-3.5 w-3.5 text-slate-600" />}
              {item.href && !isLast ? (
                <Link
                  href={item.href}
                  className="rounded px-1.5 py-0.5 transition hover:bg-surfaceElevated hover:text-slate-100"
                >
                  {item.label}
                </Link>
              ) : (
                <span
                  aria-current={isLast ? "page" : undefined}
                  className={isLast ? "px-1.5 py-0.5 font-medium text-slate-200" : "px-1.5 py-0.5"}
                >
                  {item.label}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
