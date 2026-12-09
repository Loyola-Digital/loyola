/**
 * Story 18.108 — a Tx Conv. Consolidada com número na Dados diários e no Funil
 * de Conversão do lançamento.
 *
 * Até aqui a Consolidada saía com `{ motivo: "pendente" }` fixo (fatia A da
 * 18.91): o denominador — visitantes únicos da LP — nunca era lido. A API agora
 * devolve os visitantes do Plausible por dia e do período
 * (`GET …/stages/:stageId/visitas-da-lp`), e este módulo decide o que cada
 * célula mostra.
 *
 * Regras (AC2, AC3, AC5):
 * - **Linha do dia:** resultado do dia ÷ visitantes do dia. O resultado é o que
 *   a própria linha já conta (`leadsPagos + leadsOrg + leadsSemTrack`): leads na
 *   Gratuita, ingressos únicos na Paga (o dashboard já trocou os campos).
 * - **Total e Funil:** resultado do período ÷ visitantes DO PERÍODO — nunca a
 *   soma dos dias (a mesma pessoa em dois dias é um visitante só).
 * - **Nunca 0% sem conta:** sem fonte, sem filtro, erro, janela diferente ou API
 *   antiga viram "—" com o motivo no tooltip. Dia sem visitante segue a regra de
 *   `txConvConsolidada`: "—" sem motivo.
 *
 * `buildDailyRows`/`computeTotals` continuam devolvendo `pendente`: é o que as
 * telas que não leem as visitas (montagem sem etapa) seguem mostrando. As visitas
 * entram DEPOIS, aqui, só onde a etapa existe.
 */
import {
  txConvConsolidada,
  type MotivoSemConsolidada,
  type TxConvConsolidada,
} from "@loyola-x/shared/src/taxa-conversao-lp";
import { ehApiAtras, type ErroLido } from "@/lib/utils/mensagem-de-api-atras";
import type { DailyRow } from "@/lib/utils/funnel-metrics";

/** Story 18.110 — uma LP da tabela de testes, como a API devolve (contrato 71). */
export type VisitasDaPagina =
  | { lpKey: string; caminho: string; visitantes: number }
  | { lpKey: string; motivo: "fora_do_site"; host: string };

/** Story 18.110 — o bloco `paginas` (só quando o pedido traz `paginas`). */
export interface PaginasDaLp {
  site: string | null;
  motivo?: "sem_fonte" | "ga4_pendente" | "erro";
  erro?: string;
  porPagina: VisitasDaPagina[];
  conjunto: number | null;
  erroConjunto?: string;
}

/** O corpo de `GET …/stages/:stageId/visitas-da-lp` (contrato 68; `paginas` no 71). */
export interface RespostaVisitasDaLp {
  desde: string;
  ate: string;
  fonte: "plausible" | null;
  motivo?: "sem_fonte" | "ga4_pendente" | "sem_filtro" | "erro";
  erro?: string;
  porDia: { dia: string; visitantes: number }[];
  periodo: number | null;
  /** Story 18.110: ausente = API anterior ao contrato 71 (ou pedido sem `paginas`). */
  paginas?: PaginasDaLp;
}

export type EstadoDasVisitas =
  | { tipo: "carregando" }
  | { tipo: "ok"; porDia: Map<string, number>; periodo: number }
  | { tipo: "sem"; motivo: MotivoSemConsolidada; detalhe?: string };

/** Do resultado da consulta ao estado da Consolidada (AC2, AC5). */
export function estadoDasVisitas(entrada: {
  carregando: boolean;
  dados?: RespostaVisitasDaLp | null;
  erro?: ErroLido | null;
  pedida: { desde: string; ate: string };
}): EstadoDasVisitas {
  const { carregando, dados, erro, pedida } = entrada;
  if (erro) {
    if (ehApiAtras(erro)) return { tipo: "sem", motivo: "api_atras" };
    return {
      tipo: "sem",
      motivo: "erro",
      detalhe: `Não foi possível carregar as visitas da LP: ${erro.mensagem}`,
    };
  }
  if (carregando || !dados) return { tipo: "carregando" };
  if (dados.motivo) {
    return dados.erro
      ? { tipo: "sem", motivo: dados.motivo, detalhe: dados.erro }
      : { tipo: "sem", motivo: dados.motivo };
  }
  // AC2: uma API que ignora a janela responderia 200 com outro período.
  if (dados.desde !== pedida.desde || dados.ate !== pedida.ate) {
    return {
      tipo: "sem",
      motivo: "erro",
      detalhe: `As visitas vieram para ${dados.desde} a ${dados.ate}, e a tabela mostra ${pedida.desde} a ${pedida.ate}.`,
    };
  }
  if (typeof dados.periodo !== "number") {
    return { tipo: "sem", motivo: "erro", detalhe: "A resposta das visitas da LP veio sem o total do período." };
  }
  return {
    tipo: "ok",
    porDia: new Map(dados.porDia.map((d) => [d.dia, d.visitantes])),
    periodo: dados.periodo,
  };
}

function consolidadaCom(resultado: number, visitantes: number | undefined, estado: EstadoDasVisitas): TxConvConsolidada {
  if (estado.tipo === "carregando") return { valor: null };
  if (estado.tipo === "sem") {
    return txConvConsolidada(
      resultado,
      estado.detalhe ? { motivo: estado.motivo, detalhe: estado.detalhe } : { motivo: estado.motivo },
    );
  }
  return txConvConsolidada(resultado, visitantes ?? 0);
}

/** Consolidada de um dia: resultado do dia ÷ visitantes do dia. */
export function consolidadaDoDia(resultado: number, dia: string, estado: EstadoDasVisitas): TxConvConsolidada {
  return consolidadaCom(resultado, estado.tipo === "ok" ? (estado.porDia.get(dia) ?? 0) : undefined, estado);
}

/** Consolidada do período: resultado do período ÷ visitantes DO PERÍODO (nunca a soma dos dias). */
export function consolidadaDoPeriodo(resultado: number, estado: EstadoDasVisitas): TxConvConsolidada {
  return consolidadaCom(resultado, estado.tipo === "ok" ? estado.periodo : undefined, estado);
}

/**
 * Story 18.108 (gate REQ-001) — na Captação Paga o resultado são os ingressos
 * únicos (planilha de vendas). Sem eles, o dashboard cai para os LEADS nas
 * linhas e para 0 no período: com o "pendente" fixo isso não aparecia; com as
 * visitas viraria 0% no Funil e leads sob a fórmula de ingressos na tabela.
 * Sem ingressos, a Consolidada inteira fica sem número:
 * - erro da consulta de vendas → `erro`;
 * - etapa sem vendas lidas (`semDados`) → `sem_vendas`;
 * - senão (ainda carregando) → "—" sem motivo.
 * Um motivo das VISITAS ganha (é configuração que o gestor arruma na hora).
 * Fora da Paga, as visitas decidem sozinhas.
 */
export function consolidadaComVendas(
  visitas: EstadoDasVisitas,
  vendas: { ehPaga: boolean; temIngressos: boolean; erro: boolean; semDados: boolean },
): EstadoDasVisitas {
  if (!vendas.ehPaga || vendas.temIngressos || visitas.tipo === "sem") return visitas;
  if (vendas.erro) {
    return {
      tipo: "sem",
      motivo: "erro",
      detalhe: "Não foi possível carregar as vendas da etapa — sem os ingressos únicos não há a Consolidada.",
    };
  }
  if (vendas.semDados) return { tipo: "sem", motivo: "sem_vendas" };
  return { tipo: "carregando" };
}

/** O resultado que a linha já conta: leads (Gratuita) ou ingressos únicos (Paga). */
export function resultadoDaLinha(row: Pick<DailyRow, "leadsPagos" | "leadsOrg" | "leadsSemTrack">): number {
  return row.leadsPagos + row.leadsOrg + row.leadsSemTrack;
}

/**
 * Linhas e Total da Dados diários com a Consolidada pelas visitas.
 *
 * `resultadoDoTotal` vem de quem chama: na Paga o Total da tabela não troca os
 * campos de leads pelos ingressos (só o CPL), então o resultado do período são
 * os ingressos únicos de todas as origens, somados à parte.
 */
export function aplicarVisitasNaDadosDiarios(
  rows: DailyRow[],
  totals: DailyRow,
  estado: EstadoDasVisitas,
  resultadoDoTotal: number,
): { rows: DailyRow[]; totals: DailyRow } {
  return {
    rows: rows.map((r) => ({ ...r, txConvConsolidada: consolidadaDoDia(resultadoDaLinha(r), r.date, estado) })),
    totals: { ...totals, txConvConsolidada: consolidadaDoPeriodo(resultadoDoTotal, estado) },
  };
}
