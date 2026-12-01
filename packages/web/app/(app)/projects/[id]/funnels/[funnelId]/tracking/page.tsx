"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { Activity, ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useFunnel } from "@/lib/hooks/use-funnels";
import { TrackingDashboard } from "@/components/funnels/tracking-dashboard";

/**
 * O tracking próprio da campanha, em página própria.
 *
 * Fica fora da aba Analytics de propósito: aquela lê GA4 ou Plausible (conta de
 * terceiro, cacheada) e continua intocada. Esta é nossa, ao vivo, e as duas
 * conviverem por alguns dias é o que valida esta.
 */
export default function FunnelTrackingPage() {
  const params = useParams<{ id: string; funnelId: string }>();
  const { data: funnelData, isLoading } = useFunnel(params.id, params.funnelId);

  return (
    <div className="p-6 space-y-6">
      <div className="min-w-0">
        <Button variant="ghost" size="sm" className="mb-1 -ml-2" asChild>
          <Link href={`/projects/${params.id}/funnels/${params.funnelId}`}>
            <ArrowLeft className="h-4 w-4 mr-1" />
            {funnelData?.funnel.name ?? "Funil"}
          </Link>
        </Button>
        <div className="flex items-center gap-2">
          <Activity className="h-5 w-5 text-emerald-500" />
          <h1 className="text-2xl font-bold">Tracking</h1>
        </div>
        <p className="text-sm text-muted-foreground">
          O tracking nosso desta campanha — acessos ao vivo, rolagem, tempo de leitura, cliques e a
          conversão em lead, página por página.
        </p>
      </div>

      {isLoading || !funnelData ? (
        <Skeleton className="h-64" />
      ) : (
        <TrackingDashboard projectId={params.id} funnelId={params.funnelId} />
      )}
    </div>
  );
}
