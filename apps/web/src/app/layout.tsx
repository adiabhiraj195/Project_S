import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { AuthProvider } from "../components/AuthProvider";
import "./globals.css";

export const metadata: Metadata = {
  title: "Project S | Story Engine",
  description:
    "AI-powered fictional-universe and episodic-story generation studio with continuity memory and canonical versioning.",
};

export const viewport: Viewport = {
  colorScheme: "dark",
  themeColor: "#07090e",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-canvas font-sans text-slate-100 antialiased selection:bg-accent/30 selection:text-amber-100">
        <a
          href="#main-content"
          className="visually-hidden fixed left-4 top-4 z-50 rounded-md bg-accent px-4 py-2 text-sm font-semibold text-slate-950 shadow-lg"
        >
          Skip to main content
        </a>
        <AuthProvider>{children}</AuthProvider>
      </body>
    </html>
  );
}
