"use client";

import Link from "next/link";
import { ExternalLink } from "lucide-react";
import { criativosHref } from "@/lib/utils/criativos-do-funil";
import { PainelDosCriativos } from "./painel-dos-criativos";

/** Story 18.114 (decisão 1) — a aba não filtra pela etapa aberta, e diz isso. */
export const ESCOPO_DA_ABA = "Todas as etapas do funil";

/**
 * Story 18.114 (AC3) — o conteúdo da aba "Criativos" do grupo Dados, na página
 * da etapa: o mesmo painel da página da 18.113, com o escopo dito na linha de
 * contexto e um link para a página própria.
 *
 * Quem decide se a aba existe é `montarMenuDeAbas` (só `launch`, nunca o
 * convidado); a página da etapa só monta isto dentro do `TabsContent`, que o
 * Radix desmonta quando a aba não está ativa (AC6). Por isso `ehLancamento` é
 * fixo: a aba não existe fora do lançamento.
 */
export function AbaDosCriativos({ projectId, funnelId }: { projectId: string; funnelId: string }) {
  return (
    <PainelDosCriativos
      projectId={projectId}
      funnelId={funnelId}
      escopo={ESCOPO_DA_ABA}
      ehLancamento
      carregando={false}
      titulo={
        <Link
          href={criativosHref(projectId, funnelId)}
          className="mb-1 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          <ExternalLink className="h-3 w-3" />
          Abrir em página própria
        </Link>
      }
    />
  );
}
