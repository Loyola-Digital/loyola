/**
 * A contagem de leads da planilha de uma etapa — o laço que vivia no `useMemo`
 * de `useCrossReferenceLeads`.
 *
 * Saiu do hook porque o vitest do web só coleta `lib/utils` (e afins): dentro do
 * hook, um teste provaria uma CÓPIA da regra, e o hook poderia divergir dela sem
 * derrubar nada. O hook chama esta função; o teste chama esta função.
 *
 * Story 18.83 (AC4): acrescenta `leadsPagosPorAnuncio` — o lead pago contado por
 * `ad_id` (`utm_content`), para a tabela de LPs do lançamento somá-lo na linha
 * da URL do anúncio. O `leadsByLp` (letra no texto) continua, para o web ver o
 * que via antes quando a API ainda não manda a URL.
 *
 * Story 18.85 (AC2): a contagem respeita a JANELA do seletor — o mesmo período
 * do investimento ao lado, pela régua do shared (`inicioDaJanela`, 18.80). Antes
 * o hook recebia `days` e nunca usava: no `fz-m2` em 30 dias a tabela mostrava
 * 525 leads de julho/agosto ao lado de R$ 0 de investimento.
 *
 * Story 18.112: a regra de cada LINHA (janela, colunas, pago, Lead Form,
 * temperatura, anúncio) mora em `@loyola-x/shared` (`leads-da-linha-de-lp`),
 * porque a API conta as faixas por LP sobre os mesmos leads. Aqui ficam os
 * totais que a tela mostra, iguais aos de antes.
 */

// Pela raiz, não por subpath: o módulo importa outros do shared (18.103, #1108).
import {
  CABECALHOS_DE_AD_NAME,
  colunasDoLead,
  leadDaLinha,
  recortarPelaJanela,
  type DiagnosticoDaJanela,
  type JanelaDaContagem,
  type TemperaturaDoLead,
} from "@loyola-x/shared";

export { recortarPelaJanela, type JanelaDaContagem };

/** Leads pagos com a temperatura que o TEXTO do lead declara (AC7/PO-07). */
export interface LeadsPorTemperatura {
  hot: number;
  cold: number;
  total: number;
}

export interface ContagemDeLeads {
  /** `ad_id → leads` (todas as linhas com `utm_content`, pagas ou não). */
  leads: Record<string, number>;
  /** Story 18.47: leads por Ad Name (soma todos os ad_ids do criativo). */
  leadsByAdName: Record<string, number>;
  /** `ad_id → "hot" | "cold"` (primeiro termo que declara). */
  terms: Record<string, string>;
  /** `ad_id → utm_term` completo (Story 18.44). */
  termsMapping: Record<string, string>;
  /**
   * Story 18.46: leads PAGOS por letra de LP no texto (`lpa`), com temperatura.
   * Regra do rótulo — usada só quando a API não manda a URL do anúncio.
   */
  leadsByLp: Record<string, LeadsPorTemperatura>;
  /**
   * Story 18.83 (AC4): leads PAGOS por `ad_id` (`utm_content`), com a mesma
   * temperatura do texto que o `leadsByLp` usa. A tabela de LPs soma por URL.
   *
   * Story 18.100 (AC4e, A-6): são os leads pagos por anúncio que PASSARAM PELA
   * PÁGINA — a linha do Lead Form (`lpredirect` no texto de LP) fica fora, porque
   * o único leitor deste campo é o modo URL do Desempenho por LP, e somar ali
   * leads que nunca viram a página inflaria a conversão dela. A regra é por
   * linha: uma linha da n8n sem `lpredirect` no mesmo anúncio continua entrando.
   */
  leadsPagosPorAnuncio: Record<string, LeadsPorTemperatura>;
  totalLeads: number;
  /**
   * Story 18.85 — o que a janela fez. Só diagnóstico (a dica na tela foi
   * retirada, PO-03): `semData` = linhas descartadas por data ilegível numa
   * planilha que TEM a coluna; `colunaAusente` = coluna mapeada que não está no
   * cabeçalho (renomeada) — aí NÃO se filtra (PO-04).
   */
  janela: DiagnosticoDaJanela;
}

type Planilha = { headers?: string[]; rows?: string[][] } | null | undefined;

/**
 * Hoje no fuso do navegador, `YYYY-MM-DD` — a mesma conta de
 * `filterSheetRowsByDays`. É o "hoje" do front; a API usa o do fuso do negócio
 * (`businessToday`), diferença que a 18.80 deixou explícita de propósito.
 */
export function hojeNoNavegador(agora: Date = new Date()): string {
  return `${agora.getFullYear()}-${String(agora.getMonth() + 1).padStart(2, "0")}-${String(agora.getDate()).padStart(2, "0")}`;
}

export function contarLeadsDaPlanilha(planilha: Planilha, janelaPedida?: JanelaDaContagem): ContagemDeLeads {
  const leads: Record<string, number> = {};
  const leadsByAdName: Record<string, number> = {};
  const terms: Record<string, string> = {};
  const termsMapping: Record<string, string> = {};
  const leadsByLp: Record<string, LeadsPorTemperatura> = {};
  const leadsPagosPorAnuncio: Record<string, LeadsPorTemperatura> = {};
  let totalLeads = 0;

  const todas = planilha?.rows;
  if (!todas || todas.length === 0) {
    return {
      leads, leadsByAdName, terms, termsMapping, leadsByLp, leadsPagosPorAnuncio, totalLeads,
      janela: { aplicada: false, foraDaJanela: 0, semData: 0, colunaAusente: false },
    };
  }

  const headers = planilha?.headers ?? [];
  // Story 18.85: recorta ANTES de contar — todas as contagens abaixo (por
  // anúncio, por Ad Name, por LP) passam a ser do período do seletor.
  const { linhas: rows, janela } = recortarPelaJanela(headers, todas, janelaPedida);
  const colunas = colunasDoLead(headers);
  // Story 18.47: coluna "Ad Name" da planilha — agrupar leads por nome do
  // criativo (soma todos os ad_ids). Localiza por cabeçalho (robusto).
  const AD_NAME_INDEX = headers.findIndex((h) =>
    (CABECALHOS_DE_AD_NAME as readonly string[]).includes((h ?? "").trim().toLowerCase()),
  );
  const somar = (
    alvo: Record<string, LeadsPorTemperatura>,
    chave: string,
    temperatura: TemperaturaDoLead | null,
  ) => {
    if (!alvo[chave]) alvo[chave] = { hot: 0, cold: 0, total: 0 };
    alvo[chave].total += 1;
    if (temperatura) alvo[chave][temperatura] += 1;
  };

  for (const row of rows) {
    const lead = leadDaLinha(row, colunas);
    const { adId, termo: termString } = lead;

    // Story 18.47: conta leads por Ad Name (TODAS as linhas daquele criativo,
    // somando os vários ad_ids). Corrige a contagem que antes usava 1 só ad_id.
    if (AD_NAME_INDEX >= 0) {
      const adName = (row[AD_NAME_INDEX] ?? "").trim();
      if (adName) leadsByAdName[adName] = (leadsByAdName[adName] ?? 0) + 1;
    }

    // Story 18.46 (AC6): identificar a LP e a temperatura do lead.
    // Os dados reais mostram que lpX/hot/cold vivem no utm_term (col 7), mas
    // procuramos em ambas as colunas (5 e 7) para robustez.
    // Conta APENAS leads pagos (`ehOrigemPagaDeLead`) — Tx Conv usa esse número.
    const lpMatch = lead.texto.match(/lp([a-z])/);
    if (lpMatch && lead.pago) somar(leadsByLp, `lp${lpMatch[1]}`, lead.temperatura);

    if (!lead.temConteudo) continue;

    // Story 18.83 (AC4): o lead pago vai para o anúncio dele — a URL sai do
    // anúncio, não da letra do texto. Mesma temperatura do texto (PO-07).
    // Story 18.100 (AC4e, A-6): a linha do Lead Form não sobe a linha de URL de
    // página nenhuma — só aqui; `leads`, `terms`, `leadsByLp` e o total seguem.
    if (lead.contaNaUrl) somar(leadsPagosPorAnuncio, adId, lead.temperatura);

    leads[adId] = (leads[adId] ?? 0) + 1;

    // Store full utm_term for LP identification (Story 18.44)
    if (!termsMapping[adId]) {
      termsMapping[adId] = termString;
    }

    // Extract hot/cold from the term string (Story 18.43)
    if (!terms[adId]) {
      if (termString.includes("hot")) {
        terms[adId] = "hot";
      } else if (termString.includes("cold")) {
        terms[adId] = "cold";
      }
    }

    totalLeads += 1;
  }

  return { leads, leadsByAdName, terms, termsMapping, leadsByLp, leadsPagosPorAnuncio, totalLeads, janela };
}
