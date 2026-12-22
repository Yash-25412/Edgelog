"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** Connect MT5 now lives on the Data and sync page. */
export default function ConnectRedirect() {
  const router = useRouter();
  useEffect(() => { router.replace("/data#sync"); }, [router]);
  return <div className="page muted">Opening Data and sync…</div>;
}
