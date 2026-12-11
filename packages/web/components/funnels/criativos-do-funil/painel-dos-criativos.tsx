"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { useCriativosDoFunil } from "@/lib/hooks/use-criativos-do-funil";
import {
  PERIODO_PADRAO,
  frescorDoGasto,
  rotuloDaJanela,
  type PeriodoDosCriativos,
} from "@/lib/utils/criativos-do-funil";
import { SecaoDosCriativos } from "./secao-dos-criativos";
import { SeletorDePeriodo } from "./seletor-de-periodo";

/**
 * Story 18.114 (AC4) — o painel "Criativos do funil": linha de contexto, frescor
 * do gasto, seletor de período e a seção. Um componente só, usado pela página
 * da 18.113 (`/funnels/{id}/criativos`) e pela aba "Criativos" do grupo Dados na
 * página da etapa — nada de cópia da seção (decisão 4).
 *
 * O que muda entre os dois lugares entra por prop:
 * - `escopo` — o começo da linha de contexto. A página diz o nome do funil; a
 *   aba diz "Todas as etapas do funil", porque ela NÃO filtra pela etapa aberta
 *   (decisão 1 da 18.113, repetida na 18.114).
 * - `titulo` — o que vem acima da linha de contexto (o `<h1>` da página, o link
 *   "Abrir em página própria" da aba).
 *
 * O pedido à rota sai daqui (`useCriativosDoFunil`), então quem monta o painel
 * dispara a conta: a aba só o monta quando está ativa (AC6).
 */
export function PainelDosCriativos({
  projectId,
  funnelId,
  escopo,
  ehLancamento,
  carregando,
  titulo,
}: {
  projectId: string;
  funnelId: string;
  /** Começo da linha de contexto: "{funil}" na página, "Todas as etapas do funil" na aba. */
  escopo: string;
  ehLancamento: boolean;
  /** O funil ainda carregando: esqueleto no lugar da seção. */
  carregando: boolean;
  titulo?: ReactNode;
}) {
  const [periodo, setPeriodo] = useState<PeriodoDosCriativos>(PERIODO_PADRAO);
  const { estado, recarregar } = useCriativosDoFunil(projectId, funnelId, periodo);

  // O último `primeiroDiaComGasto` que a API disse: habilita ou não o "Lançamento inteiro".
  const [primeiroDiaComGasto, setPrimeiroDiaComGasto] = useState<string | null | undefined>(undefined);
  const dados = estado.tipo === "ok" || estado.tipo === "sem" ? estado.dados : undefined;
  useEffect(() => {
    if (dados) setPrimeiroDiaComGasto(dados.primeiroDiaComGasto);
  }, [dados]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          {titulo}
          {/* A linha de contexto usa as datas que a API ECOOU, não as pedidas (AC1, AC12 da 18.113). */}
          <p className="text-sm text-muted-foreground" data-contexto>
            {escopo} · Meta Ads · {estado.tipo === "ok" ? rotuloDaJanela(estado.dados.janela) : "—"}
          </p>
          {estado.tipo === "ok" && (
            <p className="text-xs text-muted-foreground/80">{frescorDoGasto(estado.dados.metaAtualizadoEm)}</p>
          )}
        </div>
        {ehLancamento && (
          <SeletorDePeriodo periodo={periodo} onPeriodo={setPeriodo} primeiroDiaComGasto={primeiroDiaComGasto} />
        )}
      </div>

      {carregando ? (
        <Skeleton className="h-64" />
      ) : !ehLancamento ? (
        <p className="text-sm text-muted-foreground">A seção Criativos existe só no funil de lançamento.</p>
      ) : (
        <SecaoDosCriativos projectId={projectId} estado={estado} onRecarregar={recarregar} />
      )}
    </div>
  );
}
