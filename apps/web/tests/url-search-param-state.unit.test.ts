import * as React from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { SectionTabs } from "../src/components/SectionTabs";
import {
  replaceBrowserUrl,
  resolveExternalUrlSync,
} from "../src/lib/use-url-search-param-state";

type SampleTab = "overview" | "rules" | "locations";
const VALID = new Set<SampleTab>(["overview", "rules", "locations"]);
const resolveSampleTab = (raw: string | null): SampleTab =>
  raw && VALID.has(raw as SampleTab) ? (raw as SampleTab) : "overview";

beforeAll(() => {
  (globalThis as { React?: typeof React }).React = React;
});

describe("use-url-search-param-state helpers", () => {
  it("does not revert local tab state when searchParams has not changed yet", () => {
    const sync = resolveExternalUrlSync({
      paramName: "tab",
      urlValue: "overview",
      prevUrlValue: "overview",
      liveSearch: "?tab=rules",
      resolve: resolveSampleTab,
    });
    expect(sync).toEqual({ shouldSync: false, nextValue: "overview" });
  });

  it("ignores stale async transition commits during rapid tab switches", () => {
    // User started on overview, clicked rules, then immediately clicked locations
    const staleSync = resolveExternalUrlSync({
      paramName: "tab",
      urlValue: "rules",
      prevUrlValue: "overview",
      liveSearch: "?tab=locations",
      resolve: resolveSampleTab,
    });
    expect(staleSync).toEqual({ shouldSync: false, nextValue: "overview" });

    // Final transition matches live window.location.search
    const finalSync = resolveExternalUrlSync({
      paramName: "tab",
      urlValue: "locations",
      prevUrlValue: "overview",
      liveSearch: "?tab=locations",
      resolve: resolveSampleTab,
    });
    expect(finalSync).toEqual({ shouldSync: true, nextValue: "locations" });
  });

  it("syncs when an external navigation or popstate changes the URL query param", () => {
    const syncToRules = resolveExternalUrlSync({
      paramName: "tab",
      urlValue: "rules",
      prevUrlValue: "overview",
      liveSearch: "?tab=rules",
      resolve: resolveSampleTab,
    });
    expect(syncToRules).toEqual({ shouldSync: true, nextValue: "rules" });

    // Navigating back to bare route (no ?tab= param) resets to default
    const syncBackToDefault = resolveExternalUrlSync({
      paramName: "tab",
      urlValue: "overview",
      prevUrlValue: "rules",
      liveSearch: "",
      resolve: resolveSampleTab,
    });
    expect(syncBackToDefault).toEqual({ shouldSync: true, nextValue: "overview" });
  });

  it("replaceBrowserUrl skips redundant updates and preserves window.history.replaceState", () => {
    const replaceState = vi.fn();
    vi.stubGlobal("window", {
      location: { pathname: "/universes/u1", search: "?tab=overview" },
      history: { replaceState },
    });

    try {
      replaceBrowserUrl("/universes/u1?tab=overview");
      expect(replaceState).not.toHaveBeenCalled();

      replaceBrowserUrl("/universes/u1?tab=rules");
      expect(replaceState).toHaveBeenCalledTimes(1);
      expect(replaceState).toHaveBeenCalledWith(null, "", "/universes/u1?tab=rules");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("SectionTabs markup", () => {
  it("renders accessible tablist semantics with aria-selected on the active tab", () => {
    const html = renderToStaticMarkup(
      createElement(SectionTabs<SampleTab>, {
        tabs: [
          { id: "overview", label: "Overview" },
          { id: "rules", label: "World Rules" },
          { id: "locations", label: "Locations" },
        ],
        activeTab: "rules",
        onSelect: () => undefined,
        ariaLabel: "Workspace sections",
        idPrefix: "ws-tab",
      }),
    );

    expect(html).toContain('role="tablist"');
    expect(html).toContain('id="ws-tab-rules"');
    expect(html).toContain('aria-selected="true"');
    expect(html).toContain('aria-selected="false"');
  });
});
