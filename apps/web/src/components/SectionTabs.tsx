"use client";

import { useRef, type KeyboardEvent, type ReactNode } from "react";

export interface SectionTabItem<T extends string> {
  id: T;
  label: string;
  icon?: ReactNode;
}

export function SectionTabs<T extends string>({
  tabs,
  activeTab,
  onSelect,
  ariaLabel,
  idPrefix = "section-tab",
}: {
  tabs: Array<SectionTabItem<T>>;
  activeTab: T;
  onSelect: (tabId: T) => void;
  ariaLabel: string;
  idPrefix?: string;
}) {
  const tablistRef = useRef<HTMLDivElement | null>(null);
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const scrollTabIntoView = (btn: HTMLButtonElement | null) => {
    const list = tablistRef.current;
    if (!btn || !list) return;
    const listRect = list.getBoundingClientRect();
    const btnRect = btn.getBoundingClientRect();
    if (btnRect.left < listRect.left) {
      list.scrollLeft += btnRect.left - listRect.left;
    } else if (btnRect.right > listRect.right) {
      list.scrollLeft += btnRect.right - listRect.right;
    }
  };

  const selectByIndex = (idx: number) => {
    const target = tabs[idx];
    if (!target) return;
    onSelect(target.id);
    const btn = buttonRefs.current[idx] ?? null;
    if (btn) {
      btn.focus({ preventScroll: true });
      scrollTabIntoView(btn);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
    if (event.key === "ArrowRight") {
      event.preventDefault();
      selectByIndex((currentIndex + 1) % tabs.length);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      selectByIndex((currentIndex - 1 + tabs.length) % tabs.length);
    } else if (event.key === "Home") {
      event.preventDefault();
      selectByIndex(0);
    } else if (event.key === "End") {
      event.preventDefault();
      selectByIndex(tabs.length - 1);
    }
  };

  return (
    <div className="mt-6 border-b border-borderSubtle">
      <div ref={tablistRef} role="tablist" aria-label={ariaLabel} className="studio-tablist">
        {tabs.map((item, idx) => {
          const selected = activeTab === item.id;
          return (
            <button
              key={item.id}
              ref={(el) => {
                buttonRefs.current[idx] = el;
              }}
              id={`${idPrefix}-${item.id}`}
              role="tab"
              type="button"
              tabIndex={selected ? 0 : -1}
              aria-selected={selected}
              onClick={(e) => {
                const btn = e.currentTarget;
                onSelect(item.id);
                scrollTabIntoView(btn);
              }}
              onKeyDown={(e) => handleKeyDown(e, idx)}
              className="studio-tab inline-flex items-center gap-2"
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
