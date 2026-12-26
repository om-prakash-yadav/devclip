import { lazy, Suspense } from "react";

const Scene = lazy(() => import("./LiveScene"));
export function LiveScene(props: { id: string; desktop?: boolean }) {
  return <Suspense fallback={null}><Scene {...props} /></Suspense>;
}
