"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, Images } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTituloDaAba } from "@/components/layout/titulo-da-aba";
import { useFunnel } from "@/lib/hooks/use-funnels";
import { PainelDosCriativos } from "@/components/funnels/criativos-do-funil/painel-dos-criativos";

/**
 * Story 18.113 — "Criativos" do funil de lançamento: cada criativo do primeiro
 * cadastro até a venda, somado em todas as etapas (AC1). Página própria
 * (decisão 7), aberta pelo cartão no hub do funil.
 *
 * Story 18.114 — o painel (contexto, seletor e seção) saiu daqui para
 * `PainelDosCriativos`, que a aba "Criativos" da etapa também usa. A página
 * continua igual: o nome do funil abre a linha de contexto.
 */
export default function FunnelCriativosPage() {
  const params = useParams<{ id: string; funnelId: string }>();
  const { data: funnelData, isLoading } = useFunnel(params.id, params.funnelId);
  useTituloDaAba(funnelData ? `Criativos · ${funnelData.funnel.name}` : "Criativos");

  return (
    <div className="p-6 space-y-6">
      <div className="min-w-0 space-y-2">
        <Button variant="ghost" size="sm" className="-ml-2" asChild>
          <Link href={`/projects/${params.id}/funnels/${params.funnelId}`}>
            <ArrowLeft className="h-4 w-4 mr-1" />
            {funnelData?.funnel.name ?? "Funil"}
          </Link>
        </Button>
        <PainelDosCriativos
          projectId={params.id}
          funnelId={params.funnelId}
          escopo={funnelData?.funnel.name ?? "…"}
          ehLancamento={funnelData?.funnelType === "launch"}
          carregando={isLoading || !funnelData}
          titulo={
            <div className="flex items-center gap-2">
              <Images className="h-5 w-5 text-emerald-600" />
              <h1 className="text-2xl font-bold">Criativos</h1>
            </div>
          }
        />
      </div>
    </div>
  );
}
