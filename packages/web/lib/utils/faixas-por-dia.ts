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
 *
 * Story 18.105 (contrato 67):
 *
 * - **Zero só quando existe lista contra a qual casar; lista vazia → `motivo`**
 *   (AC1, AC3, AC7). A API devolve o `motivo` e este módulo mostra "—" com ele.
 * - **Na Captação Paga o lead é o comprador do ingresso** (`fonte:
 *   "compradores"`), contado no dia do ingresso único. Os rótulos seguem "Leads
 *   A+B" e "Leads D" (P-4); só o tooltip da Paga explica (AC5, AC6).
 * - **API antiga** (v65/v66) responde 200 sem `fonte` (AC8): a Gratuita trata a
 *   ausência como `leads` e mostra o número; a Paga mostra "—" com o aviso de
 *   API atrás, porque o número antigo é pela planilha de leads (`estadoNaEtapa`).
 *
 * Story 18.106 (contrato 69):
 *
 * - **Faixa C** entre A+B e D; os rótulos viram "Faixa A+B", "Faixa C" e "Faixa
 *   D" (P-1, revê a P-4 da 18.105). Os tooltips seguem dizendo quem é o lead.
 * - **API antiga sem C** (AC3): a web decide pela presença de `"c"` em
 *   `colunas`, no topo da resposta — NUNCA pela de `c` nos itens, porque com
 *   `porDia: []` a API antiga e a nova sem nenhum C chegam iguais. Sem `"c"`, a
 *   Faixa C mostra "—" com o aviso; A+B e D seguem com o número.
 */
import { inicioDaJanela } from "@loyola-x/shared/src/janela-de-dias";
import { ehApiAtras, type ErroLido } from "@/lib/utils/mensagem-de-api-atras";

/** O corpo de `GET …/lead-scoring/faixas-por-dia`. */
export interface RespostaFaixasPorDia {
  desde: string;
  ate: string;
  configurado: boolean;
  /** `c` desde o contrato 69 (Story 18.106); ausente na API antiga. */
  porDia: { dia: string; ab: number; c?: number; d: number }[];
  /** Story 18.106 (AC3): as colunas que a API conta. Ausente = anterior ao contrato 69. */
  colunas?: string[];
  respostas: number;
  casadas: number;
  semLead: number;
  motivo?: string;
  /** Story 18.105 (AC8): de onde veio a lista. Ausente = API anterior ao contrato 67. */
  fonte?: FonteDaLista;
}

/** Story 18.105: a lista contra a qual as respostas foram casadas. */
export type FonteDaLista = "leads" | "compradores";

/** As colunas por faixa da tabela, na ordem (Story 18.106). */
export type ColunaDeFaixa = "ab" | "c" | "d";
export const COLUNAS_DE_FAIXA: readonly ColunaDeFaixa[] = ["ab", "c", "d"];
/** P-1 da 18.106: o rótulo é o nome da faixa. */
export const ROTULO_DA_FAIXA: Record<ColunaDeFaixa, string> = {
  ab: "Faixa A+B",
  c: "Faixa C",
  d: "Faixa D",
};

export type EstadoDasFaixas =
  | { tipo: "carregando" }
  /** Etapa sem Lead Scoring com pesquisa (P-2: colunas visíveis, com aviso). */
  | { tipo: "sem-conexao"; aviso: string }
  /**
   * A conta não pôde ser feita: o motivo vai no tooltip. `fonte` só existe
   * quando o estado veio de uma resposta da API (`null` = API sem o campo).
   */
  | { tipo: "indisponivel"; motivo: string; fonte?: FonteDaLista | null }
  | {
      tipo: "ok";
      porDia: Map<string, { ab: number; c: number; d: number }>;
      /**
       * Story 18.106 (AC3): a API contou a faixa C (`"c"` em `colunas`). `false`
       * = API anterior ao contrato 69 — a Faixa C fica "—" com o aviso.
       */
      contaC: boolean;
      /** Respostas da pesquisa sem lead na planilha (P-1): só no tooltip. */
      semLead: number;
      /** Story 18.105: a `fonte` da resposta (`null` = API anterior ao contrato 67). */
      fonte?: FonteDaLista | null;
    };

export const AVISO_SEM_CONEXAO = "Conecte a pesquisa na aba Lead Scoring para ver os leads por faixa.";
// Story 18.106 (AC5): o tooltip abre pelo nome da coluna e segue dizendo quem é
// o lead e de que dia.
export const TOOLTIP_AB =
  "Faixa A+B: leads do dia cuja resposta na pesquisa do Lead Scoring caiu na faixa A ou B. O dia é o do lead na planilha de leads.";
export const TOOLTIP_C =
  "Faixa C: leads do dia cuja resposta na pesquisa do Lead Scoring caiu na faixa C. O dia é o do lead na planilha de leads.";
export const TOOLTIP_D =
  "Faixa D: leads do dia cuja resposta na pesquisa do Lead Scoring caiu na faixa D. O dia é o do lead na planilha de leads.";
/** Story 18.105 (AC5): na Captação Paga o lead é o comprador do ingresso. */
export const TOOLTIP_AB_PAGA =
  "Faixa A+B: leads do dia cuja resposta na pesquisa do Lead Scoring caiu na faixa A ou B. Na Captação Paga, o lead é o comprador do ingresso, contado no dia do ingresso único (o mesmo da coluna Ingressos únicos).";
export const TOOLTIP_C_PAGA =
  "Faixa C: leads do dia cuja resposta na pesquisa do Lead Scoring caiu na faixa C. Na Captação Paga, o lead é o comprador do ingresso, contado no dia do ingresso único (o mesmo da coluna Ingressos únicos).";
export const TOOLTIP_D_PAGA =
  "Faixa D: leads do dia cuja resposta na pesquisa do Lead Scoring caiu na faixa D. Na Captação Paga, o lead é o comprador do ingresso, contado no dia do ingresso único (o mesmo da coluna Ingressos únicos).";
/** Story 18.106 (AC3): a API anterior ao contrato 69 não conta a faixa C. */
export const MOTIVO_API_SEM_C =
  "A API ainda não conta a faixa C — provavelmente está atrás do painel. Veja o aviso de versão no topo.";
/** Story 18.105 (AC8): a API anterior ao contrato 67 conta a Paga pela planilha de leads. */
export const MOTIVO_API_ATRAS_PAGA =
  "A API ainda não conta os leads da Captação Paga pelo comprador do ingresso — provavelmente está atrás do painel. Veja o aviso de versão no topo.";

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
  // Story 18.105: a `fonte` acompanha o estado para `estadoNaEtapa` (AC8).
  const fonte = dados.fonte ?? null;
  if (dados.motivo) return { tipo: "indisponivel", motivo: dados.motivo, fonte };
  // AC8: uma API que ignora a janela responderia 200 com outro período.
  if (dados.desde !== pedida.desde || dados.ate !== pedida.ate) {
    return {
      tipo: "indisponivel",
      motivo: `A contagem veio para ${dados.desde} a ${dados.ate}, e a tabela mostra ${pedida.desde} a ${pedida.ate}.`,
      fonte,
    };
  }
  const porDia = new Map<string, { ab: number; c: number; d: number }>();
  for (const { dia, ab, c, d } of dados.porDia) porDia.set(dia, { ab, c: c ?? 0, d });
  // Story 18.106 (AC3): pelo campo do topo, nunca pelos itens.
  const contaC = Array.isArray(dados.colunas) && dados.colunas.includes("c");
  return { tipo: "ok", porDia, semLead: dados.semLead, fonte, contaC };
}

/**
 * Story 18.105 (AC8) — o estado na etapa que a tabela mostra.
 *
 * Na Captação Paga o número só vale se a API contou pelos compradores do
 * ingresso. A API anterior ao contrato 67 responde 200 SEM `fonte` (não 404, que
 * `ehApiAtras` reconheceria), com a conta pela planilha de leads — que a P-3
 * descartou para a Paga. Então, na Paga, uma resposta sem `fonte: "compradores"`
 * vira "—" com o aviso de API atrás. Na Gratuita a ausência é `leads` e nada
 * muda. Estados que não vieram de uma resposta (carregando, erro, sem conexão)
 * passam como estão.
 */
export function estadoNaEtapa(estado: EstadoDasFaixas, stageType: string | null | undefined): EstadoDasFaixas {
  if (stageType !== "paid") return estado;
  if (estado.tipo !== "ok" && estado.tipo !== "indisponivel") return estado;
  if (estado.fonte === undefined || estado.fonte === "compradores") return estado;
  return { tipo: "indisponivel", motivo: MOTIVO_API_ATRAS_PAGA, fonte: estado.fonte };
}

/** O valor de uma célula: número quando a conta existe, `null` para "—". */
export function celulaDeFaixa(estado: EstadoDasFaixas, dia: string, coluna: ColunaDeFaixa): number | null {
  if (estado.tipo !== "ok") return null;
  if (coluna === "c" && !estado.contaC) return null;
  return estado.porDia.get(dia)?.[coluna] ?? 0;
}

/** AC8: o total soma os dias EXIBIDOS (a mesma regra das outras colunas). */
export function totalDeFaixa(
  estado: EstadoDasFaixas,
  diasExibidos: readonly string[],
  coluna: ColunaDeFaixa,
): number | null {
  if (estado.tipo !== "ok") return null;
  if (coluna === "c" && !estado.contaC) return null;
  return diasExibidos.reduce((soma, dia) => soma + (estado.porDia.get(dia)?.[coluna] ?? 0), 0);
}

/**
 * O tooltip do cabeçalho: de onde vem o número, e por que está "—" quando estiver.
 * Story 18.105: `ehPaga` troca o texto pelo da Captação Paga (AC5) e o das
 * respostas que não casaram (AC6).
 */
export function tooltipDaColuna(estado: EstadoDasFaixas, coluna: ColunaDeFaixa, ehPaga = false): string {
  const textos = ehPaga
    ? { ab: TOOLTIP_AB_PAGA, c: TOOLTIP_C_PAGA, d: TOOLTIP_D_PAGA }
    : { ab: TOOLTIP_AB, c: TOOLTIP_C, d: TOOLTIP_D };
  const base = textos[coluna];
  // Story 18.106 (AC3): API sem a faixa C → a coluna C diz por que está "—".
  if (estado.tipo === "ok" && coluna === "c" && !estado.contaC) return `${base}\n\n${MOTIVO_API_SEM_C}`;
  switch (estado.tipo) {
    case "sem-conexao":
      return `${base}\n\n${estado.aviso}`;
    case "indisponivel":
      return `${base}\n\n${estado.motivo}`;
    case "carregando":
      return base;
    case "ok":
      if (estado.semLead === 0) return base;
      return ehPaga
        ? `${base}\n\n${estado.semLead} respostas da pesquisa sem ingresso na etapa (não entram em nenhum dia).`
        : `${base}\n\n${estado.semLead} respostas da pesquisa sem lead na planilha (não entram em nenhum dia).`;
  }
}
