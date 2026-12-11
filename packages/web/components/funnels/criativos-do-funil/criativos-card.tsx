"use client";

import Link from "next/link";
import { ChevronRight, Images } from "lucide-react";
import { criativosHref } from "@/lib/utils/criativos-do-funil";

// Story 18.113 (AC1) — a entrada da seção "Criativos do funil": cartão FIXO no
// grid do funil de LANÇAMENTO, no molde de `PlanejamentoCard`/`TrackingCard`.
// Quem decide se ele aparece é `mostraCartaoDosCriativos` (só `launch`, nunca o
// convidado), na página do funil.

/** Card fixo exibido no grid de etapas do funil `launch` (sem drag, sem delete). */
export function CriativosCard({ projectId, funnelId }: { projectId: string; funnelId: string }) {
  return (
    <Link href={criativosHref(projectId, funnelId)} className="block group">
      <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4 transition-shadow hover:shadow-md">
        <div className="flex items-start justify-between">
          <div className="min-w-0">
            <div className="flex items-center gap-2 mb-0.5">
              <Images className="h-4 w-4 shrink-0 text-emerald-600" />
              <p className="font-semibold text-sm truncate">Criativos</p>
              <span className="shrink-0 text-[10px] px-1.5 py-0.5 rounded-full font-medium bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400">
                Fixa
              </span>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              Menor custo por lead, maior ROAS e maior % Faixa A+B — cada criativo somado no lançamento inteiro
            </p>
          </div>
          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground opacity-0 group-hover:opacity-100 transition-opacity" />
        </div>
      </div>
    </Link>
  );
}
