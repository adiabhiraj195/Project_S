"use client";

import Link from "next/link";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { apiClient } from "../lib/api-client";
import type { UniverseDto } from "../lib/types";
import { useAuth } from "./AuthProvider";
import {
  ActivityIcon,
  BookOpenIcon,
  GitBranchIcon,
  GlobeIcon,
  HeadphonesIcon,
  HistoryIcon,
  LayoutGridIcon,
  LogInIcon,
  LogOutIcon,
  MapPinIcon,
  MenuIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  ScaleIcon,
  SparklesIcon,
  UserPlusIcon,
  UsersIcon,
  XIcon,
} from "./Icons";

const SIDEBAR_STORAGE_KEY = "story-engine-sidebar-collapsed";

function SidebarContent({
  collapsed,
  onToggleCollapse,
  onNavigate,
  showCollapseToggle,
}: {
  collapsed: boolean;
  onToggleCollapse?: () => void;
  onNavigate?: () => void;
  showCollapseToggle?: boolean;
}) {
  const { user, logout } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const params = useParams<{ universeId?: string; arcId?: string }>();
  const activeUniverseId = typeof params.universeId === "string" ? params.universeId : null;

  const [universes, setUniverses] = useState<UniverseDto[]>([]);

  useEffect(() => {
    if (!user) return;
    let active = true;
    void apiClient
      .listUniverses(10)
      .then((res) => {
        if (active) setUniverses(res.items);
      })
      .catch(() => {
        // Non-blocking sidebar quick switcher
      });
    return () => {
      active = false;
    };
  }, [user, pathname]);

  const handleLogout = async () => {
    await logout();
    onNavigate?.();
    router.push("/login");
  };

  const dashboardView = searchParams.get("view") ?? "all";
  const activeUniverseTab = searchParams.get("tab") ?? "overview";

  const isDashboardAll = pathname === "/dashboard" && dashboardView === "all";
  const isDashboardUniverses = pathname === "/dashboard" && dashboardView === "universes";
  const isDashboardEpisodes = pathname === "/dashboard" && dashboardView === "episodes";
  const isDashboardRuns = pathname === "/dashboard" && dashboardView === "runs";
  const isNewUniverse = pathname === "/universes/new";
  const isStudio = pathname.startsWith("/studio");

  const activeUniverse = universes.find((u) => u.id === activeUniverseId) ?? null;

  const linkBaseClass = collapsed
    ? "nav-item-link flex items-center justify-center rounded-lg p-2.5 text-sm font-medium text-slate-300 transition hover:bg-surfaceElevated hover:text-white"
    : "nav-item-link flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium text-slate-300 transition hover:bg-surfaceElevated hover:text-white";

  const universeSections = activeUniverseId
    ? [
        {
          id: "overview",
          label: "Overview & Bible",
          icon: <BookOpenIcon className="h-4 w-4 shrink-0" />,
        },
        { id: "rules", label: "World Rules", icon: <ScaleIcon className="h-4 w-4 shrink-0" /> },
        { id: "locations", label: "Locations", icon: <MapPinIcon className="h-4 w-4 shrink-0" /> },
        { id: "characters", label: "Characters", icon: <UsersIcon className="h-4 w-4 shrink-0" /> },
        { id: "arcs", label: "Story Arcs", icon: <GitBranchIcon className="h-4 w-4 shrink-0" /> },
        {
          id: "episodes",
          label: "Episodes",
          icon: <HeadphonesIcon className="h-4 w-4 shrink-0" />,
        },
        { id: "versions", label: "Versions", icon: <HistoryIcon className="h-4 w-4 shrink-0" /> },
      ]
    : [];

  const initials = user?.displayName
    ? user.displayName
        .split(/\s+/)
        .slice(0, 2)
        .map((part) => part[0]?.toUpperCase() ?? "")
        .join("")
    : "SE";

  return (
    <div className="flex h-full flex-col justify-between">
      {/* Brand + Collapse Header inside Sidebar */}
      <div
        className={`flex items-center border-b border-borderSubtle px-3 py-3.5 ${
          collapsed ? "justify-center" : "justify-between gap-2"
        }`}
      >
        <Link
          href={user ? "/dashboard" : "/"}
          onClick={onNavigate}
          aria-label="Project S Story Engine Home"
          className="group flex min-w-0 items-center gap-2.5 text-sm font-semibold tracking-wide text-white"
        >
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-accent/40 bg-accent/15 text-accent transition group-hover:bg-accent/25">
            <SparklesIcon className="h-4 w-4" />
          </span>
          {!collapsed && (
            <span className="min-w-0 truncate">
              <span className="block truncate text-xs font-bold tracking-wider text-accent">
                PROJECT S
              </span>
              <span className="block truncate text-[11px] font-medium text-slate-400">
                Story Engine
              </span>
            </span>
          )}
        </Link>

        {showCollapseToggle && onToggleCollapse && !collapsed && (
          <button
            type="button"
            aria-label="Collapse sidebar"
            aria-expanded="true"
            onClick={onToggleCollapse}
            className="rounded-lg border border-borderSubtle bg-surfaceElevated p-1.5 text-slate-300 transition hover:border-borderStrong hover:text-white"
          >
            <PanelLeftCloseIcon className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Expand button row when collapsed */}
      {showCollapseToggle && onToggleCollapse && collapsed && (
        <div className="flex justify-center border-b border-borderSubtle py-2">
          <button
            type="button"
            aria-label="Expand sidebar"
            aria-expanded="false"
            onClick={onToggleCollapse}
            className="rounded-lg border border-borderSubtle bg-surfaceElevated p-2 text-slate-300 transition hover:border-borderStrong hover:text-white"
          >
            <PanelLeftOpenIcon className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Scrollable Navigation Sections */}
      <div className="flex-1 space-y-5 overflow-y-auto px-2.5 py-4">
        {user ? (
          <>
            <div>
              {!collapsed && (
                <p className="px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Studio
                </p>
              )}
              <nav aria-label="Studio" className="mt-1.5 space-y-1">
                <Link
                  href="/studio"
                  onClick={onNavigate}
                  aria-current={isStudio ? "page" : undefined}
                  title={collapsed ? "Creation Studio" : undefined}
                  className={linkBaseClass}
                >
                  <SparklesIcon className="h-4 w-4 shrink-0 text-accent" />
                  <span className={collapsed ? "sr-only" : "truncate"}>Creation Studio</span>
                </Link>
                <Link
                  href="/dashboard"
                  onClick={onNavigate}
                  aria-current={isDashboardAll ? "page" : undefined}
                  title={collapsed ? "Dashboard" : undefined}
                  className={linkBaseClass}
                >
                  <LayoutGridIcon className="h-4 w-4 shrink-0" />
                  <span className={collapsed ? "sr-only" : "truncate"}>Dashboard</span>
                </Link>
                <Link
                  href="/dashboard?view=universes"
                  onClick={onNavigate}
                  aria-current={isDashboardUniverses ? "page" : undefined}
                  title={collapsed ? "Universes" : undefined}
                  className={linkBaseClass}
                >
                  <GlobeIcon className="h-4 w-4 shrink-0" />
                  <span className={collapsed ? "sr-only" : "truncate"}>Universes</span>
                </Link>
                <Link
                  href="/dashboard?view=episodes"
                  onClick={onNavigate}
                  aria-current={isDashboardEpisodes ? "page" : undefined}
                  title={collapsed ? "Episodes" : undefined}
                  className={linkBaseClass}
                >
                  <HeadphonesIcon className="h-4 w-4 shrink-0" />
                  <span className={collapsed ? "sr-only" : "truncate"}>Episodes</span>
                </Link>
                <Link
                  href="/dashboard?view=runs"
                  onClick={onNavigate}
                  aria-current={isDashboardRuns ? "page" : undefined}
                  title={collapsed ? "Workflow Runs" : undefined}
                  className={linkBaseClass}
                >
                  <ActivityIcon className="h-4 w-4 shrink-0" />
                  <span className={collapsed ? "sr-only" : "truncate"}>Workflow Runs</span>
                </Link>
                <Link
                  href="/universes/new"
                  onClick={onNavigate}
                  aria-current={isNewUniverse ? "page" : undefined}
                  title={collapsed ? "New Universe" : undefined}
                  className={linkBaseClass}
                >
                  <SparklesIcon className="h-4 w-4 shrink-0 text-accent" />
                  <span className={collapsed ? "sr-only" : "truncate"}>New Universe</span>
                </Link>
              </nav>
            </div>

            {activeUniverseId && (
              <div className="border-t border-borderSubtle pt-4">
                {!collapsed && (
                  <p className="truncate px-3 text-[11px] font-semibold uppercase tracking-wider text-accent">
                    {activeUniverse ? activeUniverse.name : "Universe Sections"}
                  </p>
                )}
                <nav aria-label="Universe Sections" className="mt-1.5 space-y-1">
                  {universeSections.map((sec) => {
                    const isCurrent =
                      pathname === `/universes/${activeUniverseId}` && activeUniverseTab === sec.id;
                    return (
                      <Link
                        key={sec.id}
                        href={`/universes/${activeUniverseId}?tab=${sec.id}`}
                        onClick={onNavigate}
                        aria-current={isCurrent ? "page" : undefined}
                        title={collapsed ? sec.label : undefined}
                        className={linkBaseClass}
                      >
                        {sec.icon}
                        <span className={collapsed ? "sr-only" : "truncate"}>{sec.label}</span>
                      </Link>
                    );
                  })}
                </nav>
              </div>
            )}

            {universes.length > 0 && (
              <div className="border-t border-borderSubtle pt-4">
                {!collapsed && (
                  <p className="px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Recent Universes
                  </p>
                )}
                <nav aria-label="Recent Universes" className="mt-1.5 space-y-1">
                  {universes.slice(0, 6).map((u) => {
                    const isCurrent = pathname.startsWith(`/universes/${u.id}`);
                    return (
                      <Link
                        key={u.id}
                        href={`/universes/${u.id}`}
                        onClick={onNavigate}
                        aria-current={isCurrent ? "page" : undefined}
                        title={collapsed ? u.name : undefined}
                        className={linkBaseClass}
                      >
                        <span
                          aria-hidden="true"
                          className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                            u.status === "approved" ? "bg-emerald-400" : "bg-amber-400"
                          }`}
                        />
                        <span className={collapsed ? "sr-only" : "truncate"}>{u.name}</span>
                      </Link>
                    );
                  })}
                </nav>
              </div>
            )}
          </>
        ) : (
          <div>
            {!collapsed && (
              <p className="px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Navigation
              </p>
            )}
            <nav aria-label="Primary" className="mt-1.5 space-y-1">
              <Link
                href="/"
                onClick={onNavigate}
                aria-current={pathname === "/" ? "page" : undefined}
                title={collapsed ? "Overview" : undefined}
                className={linkBaseClass}
              >
                <LayoutGridIcon className="h-4 w-4 shrink-0" />
                <span className={collapsed ? "sr-only" : "truncate"}>Overview</span>
              </Link>
              <Link
                href="/login"
                onClick={onNavigate}
                aria-current={pathname === "/login" ? "page" : undefined}
                title={collapsed ? "Sign In" : undefined}
                className={linkBaseClass}
              >
                <LogInIcon className="h-4 w-4 shrink-0" />
                <span className={collapsed ? "sr-only" : "truncate"}>Sign In</span>
              </Link>
              <Link
                href="/register"
                onClick={onNavigate}
                aria-current={pathname === "/register" ? "page" : undefined}
                title={collapsed ? "Create Account" : undefined}
                className={linkBaseClass}
              >
                <UserPlusIcon className="h-4 w-4 shrink-0 text-accent" />
                <span className={collapsed ? "sr-only" : "truncate"}>Create Account</span>
              </Link>
            </nav>
          </div>
        )}
      </div>

      {/* User Footer inside Sidebar */}
      {user ? (
        <div className="border-t border-borderSubtle p-2.5">
          {collapsed ? (
            <div className="flex flex-col items-center gap-2">
              <span
                title={user.displayName}
                className="flex h-8 w-8 items-center justify-center rounded-full border border-accent/30 bg-accent/15 text-xs font-bold text-accent"
              >
                {initials}
              </span>
              <button
                type="button"
                aria-label="Sign Out"
                title="Sign Out"
                onClick={() => void handleLogout()}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-borderSubtle bg-surfaceElevated text-slate-300 transition hover:border-borderStrong hover:text-white"
              >
                <LogOutIcon className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <div className="space-y-2 rounded-xl border border-borderSubtle bg-canvas/70 p-2.5">
              <div className="flex items-center gap-2.5">
                <span
                  aria-hidden="true"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-accent/30 bg-accent/15 text-xs font-bold text-accent"
                >
                  {initials}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-semibold text-white">{user.displayName}</p>
                  <p className="truncate text-[11px] text-slate-400">{user.email}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleLogout()}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-borderSubtle bg-surfaceElevated px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-borderStrong hover:text-white"
              >
                <LogOutIcon className="h-3.5 w-3.5" />
                <span>Sign Out</span>
              </button>
            </div>
          )}
        </div>
      ) : (
        !collapsed && (
          <div className="border-t border-borderSubtle px-3 py-3 text-[11px] text-slate-400">
            Audio-first story production studio
          </div>
        )
      )}
    </div>
  );
}

function AppShellInner({ children }: { children: ReactNode }) {
  const drawerRef = useRef<HTMLDialogElement | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(SIDEBAR_STORAGE_KEY);
      if (saved === "true") {
        setCollapsed(true);
      }
    } catch {
      // Ignore storage access errors
    }
  }, []);

  const toggleCollapse = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_STORAGE_KEY, String(next));
      } catch {
        // Ignore storage access errors
      }
      return next;
    });
  };

  const openDrawer = () => {
    const dlg = drawerRef.current;
    if (dlg && !dlg.open) {
      dlg.showModal();
      setDrawerOpen(true);
    }
  };

  const closeDrawer = () => {
    const dlg = drawerRef.current;
    if (dlg && dlg.open) {
      dlg.close();
      setDrawerOpen(false);
    }
  };

  return (
    <div className="flex min-h-screen w-full">
      {/* Desktop Collapsible Sidebar (replaces top header) */}
      <aside
        className={`hidden shrink-0 border-r border-borderSubtle bg-surface/80 backdrop-blur-md transition-[width] duration-200 lg:block ${
          collapsed ? "w-[68px]" : "w-60"
        }`}
      >
        <div className="sticky top-0 h-screen">
          <SidebarContent
            collapsed={collapsed}
            onToggleCollapse={toggleCollapse}
            showCollapseToggle
          />
        </div>
      </aside>

      {/* Main Content Area — Full width with clean compact side padding */}
      <main id="main-content" className="min-w-0 flex-1 px-4 py-5 sm:px-6 sm:py-6">
        {/* Mobile-only sidebar trigger (no desktop top header) */}
        <div className="mb-4 flex items-center justify-between lg:hidden">
          <button
            type="button"
            aria-label="Open studio menu"
            aria-expanded={drawerOpen}
            onClick={openDrawer}
            className="inline-flex items-center gap-2 rounded-lg border border-borderSubtle bg-surfaceElevated px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-borderStrong hover:text-white"
          >
            <MenuIcon className="h-4 w-4" />
            <span>Menu</span>
          </button>
          <span className="text-xs font-semibold tracking-wider text-accent">PROJECT S</span>
        </div>

        {children}
      </main>

      {/* Mobile Navigation Drawer */}
      <dialog
        ref={drawerRef}
        aria-label="Studio menu"
        onClose={() => setDrawerOpen(false)}
        onClick={(e) => {
          if (e.target === drawerRef.current) {
            closeDrawer();
          }
        }}
        className="m-0 h-dvh max-h-dvh w-72 max-w-[85vw] border-r border-borderSubtle bg-surface p-0 text-slate-100 backdrop:bg-black/75 backdrop:backdrop-blur-sm"
      >
        <div className="flex h-full flex-col">
          <div className="flex items-center justify-between border-b border-borderSubtle px-4 py-3">
            <span className="text-xs font-semibold uppercase tracking-wider text-accent">
              Navigation
            </span>
            <button
              type="button"
              aria-label="Close studio menu"
              onClick={closeDrawer}
              className="rounded-lg border border-borderSubtle bg-surfaceElevated p-1.5 text-slate-300 hover:text-white"
            >
              <XIcon className="h-4 w-4" />
            </button>
          </div>
          <div className="min-h-0 flex-1">
            <SidebarContent collapsed={false} onNavigate={closeDrawer} />
          </div>
        </div>
      </dialog>
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen w-full bg-canvas">
          <main id="main-content" className="w-full flex-1 px-4 py-5 sm:px-6 sm:py-6">
            {children}
          </main>
        </div>
      }
    >
      <AppShellInner>{children}</AppShellInner>
    </Suspense>
  );
}
