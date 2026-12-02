import { Card, Skeleton } from "@/components/ui";

export default function Loading() {
  return (
    <div role="status" aria-live="polite" data-testid="detail-loading" className="flex flex-col gap-6">
      <span className="sr-only">Loading project from the Gateway…</span>
      <div className="flex flex-col gap-2">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-7 w-80 max-w-full" />
        <Skeleton className="h-4 w-full max-w-lg" />
      </div>
      <Card className="p-5"><Skeleton className="h-16 w-full" /></Card>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="p-5 lg:col-span-2"><Skeleton className="h-40 w-full" /></Card>
        <Card className="p-5"><Skeleton className="h-40 w-full" /></Card>
      </div>
      <Card className="p-5"><Skeleton className="h-64 w-full" /></Card>
    </div>
  );
}
