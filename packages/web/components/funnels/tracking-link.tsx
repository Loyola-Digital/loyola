"use client";

import Link from "next/link";
import { Activity, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";

// Pontos de entrada do Tracking da campanha, no mesmo molde do Log de Campanha
// (Story 38.1) e dos Links: card fixo no grid do funil + botão no header das
// páginas de etapa. Os dois são necessários — funil de UMA etapa faz
// auto-redirect e nunca mostra o grid.
//
// O tracking é do FUNIL, não da etapa: a chave colada no GTM é uma por
// campanha, e a etapa de cada acesso é resolvida pelo caminho da página.

export function trackingHref(projectId: string, funnelId: string): string {
  return `/projects/${projectId}/funnels/${funnelId}/tracking`;
}

/** Card fixo exibido no grid de etapas do funil (sem drag, sem delete). */
export function TrackingCard({ projectId, funnelId }: { projectId: string; funnelId: string }) {
  return (
    <Link href={trackingHref(projectId, funnelId)} className="block group">
      <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4 transition-shadow hover:shadow-md">
        <div className="flex items-start justify-between">
          <div className="min-w-0">
            <div className="flex items-center gap-2 mb-0.5">
              <Activity className="h-4 w-4 shrink-0 text-emerald-500" />
              <p className="font-semibold text-sm truncate">Tracking</p>
              <span className="shrink-0 text-[10px] px-1.5 py-0.5 rounded-full font-medium bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400">
                Fixa
              </span>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              Acessos ao vivo, rolagem, tempo de leitura e os cliques de cada página
            </p>
          </div>
          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground opacity-0 group-hover:opacity-100 transition-opacity" />
        </div>
      </div>
    </Link>
  );
}

/** Botão de atalho pro header das páginas de etapa. */
export function TrackingButton({ projectId, funnelId }: { projectId: string; funnelId: string }) {
  return (
    <Button variant="outline" size="sm" className="gap-1.5" asChild>
      <Link href={trackingHref(projectId, funnelId)}>
        <Activity className="h-3.5 w-3.5 text-emerald-500" />
        Tracking
      </Link>
    </Button>
  );
}
