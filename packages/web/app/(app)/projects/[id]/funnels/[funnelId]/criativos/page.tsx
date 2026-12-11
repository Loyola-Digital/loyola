"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, Images } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useTituloDaAba } from "@/components/layout/titulo-da-aba";
import { useFunnel } from "@/lib/hooks/use-funnels";
import { useCriativosDoFunil } from "@/lib/hooks/use-criativos-do-funil";
import {
  PERIODO_PADRAO,
  frescorDoGasto,
  rotuloDaJanela,
  type PeriodoDosCriativos,
} from "@/lib/utils/criativos-do-funil";
import { SecaoDosCriativos } from "@/components/funnels/criativos-do-funil/secao-dos-criativos";
import { SeletorDePeriodo } from "@/components/funnels/criativos-do-funil/seletor-de-periodo";

/**
 * Story 18.113 — "Criativos" do funil de lançamento: cada criativo do primeiro
 * cadastro até a venda, somado em todas as etapas (AC1). Página própria
 * (decisão 7), aberta pelo cartão no hub do funil.
 */
export default function FunnelCriativosPage() {
  const params = useParams<{ id: string; funnelId: string }>();
  const { data: funnelData, isLoading } = useFunnel(params.id, params.funnelId);
  useTituloDaAba(funnelData ? `Criativos · ${funnelData.funnel.name}` : "Criativos");

  const [periodo, setPeriodo] = useState<PeriodoDosCriativos>(PERIODO_PADRAO);
  const { estado, recarregar } = useCriativosDoFunil(params.id, params.funnelId, periodo);

  // O último `primeiroDiaComGasto` que a API disse: habilita ou não o "Lançamento inteiro".
  const [primeiroDiaComGasto, setPrimeiroDiaComGasto] = useState<string | null | undefined>(undefined);
  const dados = estado.tipo === "ok" || estado.tipo === "sem" ? estado.dados : undefined;
  useEffect(() => {
    if (dados) setPrimeiroDiaComGasto(dados.primeiroDiaComGasto);
  }, [dados]);

  const ehLancamento = funnelData?.funnelType === "launch";

  return (
    <div className="p-6 space-y-6">
      <div className="min-w-0 space-y-2">
        <Button variant="ghost" size="sm" className="-ml-2" asChild>
          <Link href={`/projects/${params.id}/funnels/${params.funnelId}`}>
            <ArrowLeft className="h-4 w-4 mr-1" />
            {funnelData?.funnel.name ?? "Funil"}
          </Link>
        </Button>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Images className="h-5 w-5 text-emerald-600" />
              <h1 className="text-2xl font-bold">Criativos</h1>
            </div>
            {/* A linha de contexto usa as datas que a API ECOOU, não as pedidas (AC1, AC12). */}
            <p className="text-sm text-muted-foreground" data-contexto>
              {funnelData?.funnel.name ?? "…"} · Meta Ads ·{" "}
              {estado.tipo === "ok" ? rotuloDaJanela(estado.dados.janela) : "—"}
            </p>
            {estado.tipo === "ok" && (
              <p className="text-xs text-muted-foreground/80">{frescorDoGasto(estado.dados.metaAtualizadoEm)}</p>
            )}
          </div>
          {ehLancamento && (
            <SeletorDePeriodo periodo={periodo} onPeriodo={setPeriodo} primeiroDiaComGasto={primeiroDiaComGasto} />
          )}
        </div>
      </div>

      {isLoading || !funnelData ? (
        <Skeleton className="h-64" />
      ) : !ehLancamento ? (
        <p className="text-sm text-muted-foreground">A seção Criativos existe só no funil de lançamento.</p>
      ) : (
        <SecaoDosCriativos projectId={params.id} estado={estado} onRecarregar={recarregar} />
      )}
    </div>
  );
}
