"use client";

import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Replaces the current browser URL without triggering a Next.js RSC round-trip or page scroll.
 */
export function replaceBrowserUrl(url: string): void {
  if (typeof window === "undefined") return;
  const currentRelative = `${window.location.pathname}${window.location.search}`;
  if (currentRelative === url) return;
  window.history.replaceState(null, "", url);
}

/**
 * Determines whether an incoming searchParams update represents an external URL change
 * (such as a sidebar Link click or browser history navigation) rather than a stale async
 * transition from an earlier tab click.
 */
export function resolveExternalUrlSync<T extends string | null>(params: {
  paramName: string;
  urlValue: T;
  prevUrlValue: T;
  liveSearch: string | null;
  resolve: (raw: string | null) => T;
}): { shouldSync: boolean; nextValue: T } {
  if (params.urlValue === params.prevUrlValue) {
    return { shouldSync: false, nextValue: params.prevUrlValue };
  }
  if (params.liveSearch !== null) {
    const liveRaw = new URLSearchParams(params.liveSearch).get(params.paramName);
    if (params.resolve(liveRaw) !== params.urlValue) {
      return { shouldSync: false, nextValue: params.prevUrlValue };
    }
  }
  return { shouldSync: true, nextValue: params.urlValue };
}

/**
 * Synchronizes local UI state (such as active tab or view) with a URL search param.
 * Updates local state immediately on interaction while ignoring stale async transitions
 * from Next.js's SearchParamsContext so switching tabs never bounces or flickers.
 */
export function useUrlSearchParamState<T extends string | null>(
  paramName: string,
  resolve: (raw: string | null) => T,
): [T, (nextValue: T, nextUrl?: string) => void] {
  const searchParams = useSearchParams();
  const resolveRef = useRef(resolve);
  resolveRef.current = resolve;

  const urlValue = resolve(searchParams.get(paramName));
  const [value, setValue] = useState<T>(urlValue);
  const prevUrlValueRef = useRef<T>(urlValue);

  useEffect(() => {
    const liveSearch = typeof window !== "undefined" ? window.location.search : null;
    const sync = resolveExternalUrlSync({
      paramName,
      urlValue,
      prevUrlValue: prevUrlValueRef.current,
      liveSearch,
      resolve: resolveRef.current,
    });
    if (!sync.shouldSync) return;
    prevUrlValueRef.current = sync.nextValue;
    setValue(sync.nextValue);
  }, [paramName, urlValue]);

  const setSyncedValue = useCallback((nextValue: T, nextUrl?: string) => {
    setValue(nextValue);
    if (nextUrl) {
      replaceBrowserUrl(nextUrl);
    }
  }, []);

  return [value, setSyncedValue];
}
