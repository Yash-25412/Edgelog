"use client";

import type { ReactNode } from "react";
import { AppDataProvider } from "@/lib/appdata";
import { AppShell } from "@/components/AppShell";

/** Every signed-in page shares one data load and the side menu. */
export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <AppDataProvider>
      <AppShell>{children}</AppShell>
    </AppDataProvider>
  );
}
