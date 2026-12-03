/**
 * Story 18.103 — o que as colunas "Leads A+B" e "Leads D" da tabela
 * "Dados diários" mostram, decidido aqui, em função pura (o vitest do web só
 * coleta `lib/utils/**\/*.test.ts`; ver `menu-de-abas.ts`).
 *
 * A conta é da API (`…/lead-scoring/faixas-por-dia`, contrato 65). Este módulo
 * só decide QUANDO mostrar e O QUÊ mostrar:
 *
 * - **Onde (AC1):** só na Captação Paga (`paid`) e na Gratuita (`free`). A
 *   Captação de Evento entra em `ehCaptacaoPaga`, mas fica fora por decisão do
 *   gestor (P-3) — por isso o critério é o tipo, não aquela função.
 * - **"—", nunca 0 inventado (AC5):** sem Lead Scoring conectado, com a leitura
 *   falhando, com a API antiga ou com a janela devolvida diferente da pedida
 *   (AC8). Zero só quando a conta foi feita e deu zero.
 */
import { inicioDaJanela } from "@loyola-x/shared/src/janela-de-dias";
import { ehApiAtras, type ErroLido } from "@/lib/utils/mensagem-de-api-atras";

/** O corpo de `GET …/lead-scoring/faixas-por-dia`. */
export interface RespostaFaixasPorDia {
  desde: string;
  ate: string;
  configurado: boolean;
  porDia: { dia: string; ab: number; d: number }[];
  respostas: number;
  casadas: number;
  semLead: number;
  motivo?: string;
}

export type EstadoDasFaixas =
  | { tipo: "carregando" }
  /** Etapa sem Lead Scoring com pesquisa (P-2: colunas visíveis, com aviso). */
  | { tipo: "sem-conexao"; aviso: string }
  /** A conta não pôde ser feita: o motivo vai no tooltip. */
  | { tipo: "indisponivel"; motivo: string }
  | {
      tipo: "ok";
      porDia: Map<string, { ab: number; d: number }>;
      /** Respostas da pesquisa sem lead na planilha (P-1): só no tooltip. */
      semLead: number;
    };

export const AVISO_SEM_CONEXAO = "Conecte a pesquisa na aba Lead Scoring para ver os leads por faixa.";
export const TOOLTIP_AB =
  "Leads do dia cuja resposta na pesquisa do Lead Scoring caiu na faixa A ou B. O dia é o do lead na planilha de leads.";
export const TOOLTIP_D =
  "Leads do dia cuja resposta na pesquisa do Lead Scoring caiu na faixa D. O dia é o do lead na planilha de leads.";

/** AC1: as colunas existem só na Paga e na Gratuita, e só com etapa. */
export function deveMostrarColunasDeFaixa(stageType: string | null | undefined, temEtapa: boolean): boolean {
  return temEtapa && (stageType === "paid" || stageType === "free");
}

/** O "hoje" da tabela: o do navegador, como em `filterSheetRowsByDays`. */
export function hojeDoNavegador(agora: Date = new Date()): string {
  return `${agora.getFullYear()}-${String(agora.getMonth() + 1).padStart(2, "0")}-${String(agora.getDate()).padStart(2, "0")}`;
}

/** A janela que a web pede: `days` dias terminando no `ate` do navegador. */
export function janelaPedida(days: number, ate: string): { desde: string; ate: string } {
  return { desde: inicioDaJanela(days, ate), ate };
}

/** Do resultado da consulta ao estado das colunas (AC5, AC7, AC8). */
export function estadoDasFaixas(entrada: {
  carregando: boolean;
  dados?: RespostaFaixasPorDia | null;
  erro?: ErroLido | null;
  pedida: { desde: string; ate: string };
}): EstadoDasFaixas {
  const { carregando, dados, erro, pedida } = entrada;
  if (erro) {
    return {
      tipo: "indisponivel",
      motivo: ehApiAtras(erro)
        ? "A API ainda não tem a contagem por faixa — provavelmente está atrás do painel. Veja o aviso de versão no topo."
        : `Não foi possível carregar a contagem por faixa: ${erro.mensagem}`,
    };
  }
  if (carregando || !dados) return { tipo: "carregando" };
  if (!dados.configurado) return { tipo: "sem-conexao", aviso: AVISO_SEM_CONEXAO };
  if (dados.motivo) return { tipo: "indisponivel", motivo: dados.motivo };
  // AC8: uma API que ignora a janela responderia 200 com outro período.
  if (dados.desde !== pedida.desde || dados.ate !== pedida.ate) {
    return {
      tipo: "indisponivel",
      motivo: `A contagem veio para ${dados.desde} a ${dados.ate}, e a tabela mostra ${pedida.desde} a ${pedida.ate}.`,
    };
  }
  const porDia = new Map<string, { ab: number; d: number }>();
  for (const { dia, ab, d } of dados.porDia) porDia.set(dia, { ab, d });
  return { tipo: "ok", porDia, semLead: dados.semLead };
}

/** O valor de uma célula: número quando a conta existe, `null` para "—". */
export function celulaDeFaixa(estado: EstadoDasFaixas, dia: string, coluna: "ab" | "d"): number | null {
  if (estado.tipo !== "ok") return null;
  return estado.porDia.get(dia)?.[coluna] ?? 0;
}

/** AC8: o total soma os dias EXIBIDOS (a mesma regra das outras colunas). */
export function totalDeFaixa(
  estado: EstadoDasFaixas,
  diasExibidos: readonly string[],
  coluna: "ab" | "d",
): number | null {
  if (estado.tipo !== "ok") return null;
  return diasExibidos.reduce((soma, dia) => soma + (estado.porDia.get(dia)?.[coluna] ?? 0), 0);
}

/** O tooltip do cabeçalho: de onde vem o número, e por que está "—" quando estiver. */
export function tooltipDaColuna(estado: EstadoDasFaixas, coluna: "ab" | "d"): string {
  const base = coluna === "ab" ? TOOLTIP_AB : TOOLTIP_D;
  switch (estado.tipo) {
    case "sem-conexao":
      return `${base}\n\n${estado.aviso}`;
    case "indisponivel":
      return `${base}\n\n${estado.motivo}`;
    case "carregando":
      return base;
    case "ok":
      return estado.semLead > 0
        ? `${base}\n\n${estado.semLead} respostas da pesquisa sem lead na planilha (não entram em nenhum dia).`
        : base;
  }
}
