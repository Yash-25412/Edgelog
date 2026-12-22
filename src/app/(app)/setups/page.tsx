"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** The setups list now lives in the Strategy area. Old links land there. */
export default function SetupsPage() {
  const router = useRouter();
  useEffect(() => { router.replace("/strategy#setups"); }, [router]);
  return <main className="center muted">Opening your strategy…</main>;
}
