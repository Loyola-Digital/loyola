/**
 * Story 18.107 — Faixa A+B, Faixa C e Faixa D por LP na tabela "Desempenho de
 * Testes de LPs" (Captação Paga). A conta é da API; aqui, o que a web faz com
 * ela: somar nas linhas (dois modos, com os filtros), o "—" com motivo, os
 * tooltips e o Total.
 *
 * Cada teste diz a mutação que derruba.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  MOTIVO_API_ATRAS,
  MOTIVO_FALHA_PESQUISA,
  MOTIVO_NAO_SE_APLICA,
  MOTIVO_SEM_ATRIBUICAO,
  MOTIVO_SEM_LEAD_SCORING,
  faixasDaResposta,
  motivoDasFaixasPorLp,
  somarFaixas,
  tooltipDaCelulaDeFaixa,
  tooltipDoCabecalhoDaFaixa,
  valoresDasFaixas,
  type FaixasPorLpDaEtapa,
} from "@/lib/utils/faixas-por-lp";
import { MOTIVO_SEM_VENDAS_POR_LP } from "@/lib/utils/vendas-por-lp";
import { applyMetaAdsTax } from "@/lib/utils/funnel-metrics";
import {
  CHAVE_SEM_LINK,
  montarLinhasDeLpPorRotulo,
  montarLinhasDeLpPorUrl,
  type AnuncioDaLp,
  type LinhaDoLpBreakdown,
  type LpRow,
} from "@/lib/utils/lps-do-lancamento";

const HOJE = "2026-12-09";
const LP_A = "lps.exemplo.com/captura-a";
const LP_B = "lps.exemplo.com/captura-b";

const ok = (semLinha = 0): FaixasPorLpDaEtapa => ({
  colunas: ["ab", "c", "d"],
  estado: "ok",
  respostas: 10,
  casadas: 10 - semLinha,
  semLinha,
});

function anuncio(adId: string, lpKey: string | null, extra: Partial<AnuncioDaLp> = {}): AnuncioDaLp {
  return {
    adId,
    campaignId: "c1",
    campaignName: "cold-captacao",
    temperature: "cold",
    url: lpKey ? `https://${lpKey}` : null,
    lpKey,
    causa: lpKey ? null : "sem_link_na_meta",
    spend: 10,
    impressions: 100,
    clicks: 10,
    landingPageViews: 5,
    pixelLeads: 0,
    vendas: 0,
    faturamento: 0,
    ...extra,
  };
}

// LP A: um vídeo hot (3 únicos, 2 em faixa) e um estático cold (2 únicos, 1 em faixa).
// LP B: um vídeo cold (4 únicos, 3 em faixa). Sem link: 1 único, 1 em faixa.
const ANUNCIOS: AnuncioDaLp[] = [
  anuncio("1", LP_A, { temperature: "hot", ingressosUnicos: 3, faixas: { ab: 1, c: 0, d: 1 } }),
  anuncio("2", LP_A, { temperature: "cold", ingressosUnicos: 2, faixas: { ab: 0, c: 1, d: 0 } }),
  anuncio("3", LP_B, { temperature: "cold", ingressosUnicos: 4, faixas: { ab: 2, c: 0, d: 1 } }),
  anuncio("4", null, { temperature: "cold", ingressosUnicos: 1, faixas: { ab: 0, c: 0, d: 1 } }),
  // Anúncio com únicos e ninguém em faixa: a API não manda `faixas`.
  anuncio("5", LP_B, { temperature: "hot", ingressosUnicos: 2 }),
];
const NOMES = new Map([
  ["1", "v01-adv-hook"],
  ["2", "e01-ad-estatico"],
  ["3", "v02-adv-prova"],
  ["4", "e02-ad-sem-link"],
  ["5", "v03-adv-oferta"],
]);

const porUrl = (publico: "todos" | "hot" | "cold", midia: "todos" | "video" | "estatico" = "todos") =>
  montarLinhasDeLpPorUrl({
    lpPorAnuncio: { anuncios: ANUNCIOS, campanhasSemDadoPorAnuncio: [] },
    correcoes: {},
    leadsPorAnuncio: {},
    publico,
    dataDoImposto: HOJE,
    midia,
    nomeDoAnuncio: NOMES,
  });
const linha = (rows: LpRow[], chave: string) => rows.find((r) => r.lpKey === chave)!;

const BREAKDOWN: LinhaDoLpBreakdown[] = [
  { lpName: "LPA", temperature: "hot", spend: 10, clicks: 1, impressions: 10, landingPageViews: 1, ingressosUnicos: 3, faixas: { ab: 1, c: 0, d: 1 } },
  { lpName: "LPA", temperature: "cold", spend: 10, clicks: 1, impressions: 10, landingPageViews: 1, ingressosUnicos: 2, faixas: { ab: 0, c: 1, d: 0 } },
  { lpName: "LPB", temperature: "cold", spend: 10, clicks: 1, impressions: 10, landingPageViews: 1, ingressosUnicos: 4, faixas: { ab: 2, c: 0, d: 1 } },
  { lpName: "LPB", temperature: "hot", spend: 10, clicks: 1, impressions: 10, landingPageViews: 1, ingressosUnicos: 2 },
];
const porRotulo = (publico: "todos" | "hot" | "cold") =>
  montarLinhasDeLpPorRotulo({ breakdown: BREAKDOWN, leadsByLp: {}, publico, dataDoImposto: HOJE });
const rotulo = (rows: LpRow[], nome: string) => rows.find((r) => r.lpName === nome)!;

describe("Story 18.107 — AC3/AC8 (h): as faixas somam nas linhas com os filtros, nos dois modos", () => {
  // Mutação: não somar `ad.faixas` em `montarLinhasDeLpPorUrl` (ou somar antes
  // do filtro de público/mídia) → as linhas ficam sem número ou com o do recorte errado.
  it("modo URL, Todos: cada URL soma os anúncios dela; Sem link resolvido também", () => {
    const rows = porUrl("todos");
    expect(linha(rows, LP_A).faixas).toEqual({ ab: 1, c: 1, d: 1 });
    expect(linha(rows, LP_B).faixas).toEqual({ ab: 2, c: 0, d: 1 });
    expect(linha(rows, CHAVE_SEM_LINK).faixas).toEqual({ ab: 0, c: 0, d: 1 });
  });

  it("modo URL, Hot/Cold: pela temperatura da campanha do anúncio, como o Ing. Únicos", () => {
    expect(linha(porUrl("hot"), LP_A)).toMatchObject({ ingressosUnicos: 3, faixas: { ab: 1, c: 0, d: 1 } });
    expect(linha(porUrl("cold"), LP_A)).toMatchObject({ ingressosUnicos: 2, faixas: { ab: 0, c: 1, d: 0 } });
    expect(linha(porUrl("hot"), LP_B)).toMatchObject({ ingressosUnicos: 2, faixas: { ab: 0, c: 0, d: 0 } });
  });

  it("modo URL, mídia: Vídeo tira o estático da LP A; Estático deixa só ele", () => {
    expect(linha(porUrl("todos", "video"), LP_A)).toMatchObject({ ingressosUnicos: 3, faixas: { ab: 1, c: 0, d: 1 } });
    expect(linha(porUrl("todos", "estatico"), LP_A)).toMatchObject({ ingressosUnicos: 2, faixas: { ab: 0, c: 1, d: 0 } });
  });

  // Mutação: no `montarLinhasDeLpPorRotulo`, somar `entry.faixas` fora do
  // `continue` do público → Hot mostra a faixa do Cold.
  it("modo rótulo: LP×temperatura, com o filtro Hot/Cold", () => {
    expect(rotulo(porRotulo("todos"), "LPA").faixas).toEqual({ ab: 1, c: 1, d: 1 });
    expect(rotulo(porRotulo("hot"), "LPA").faixas).toEqual({ ab: 1, c: 0, d: 1 });
    expect(rotulo(porRotulo("cold"), "LPA").faixas).toEqual({ ab: 0, c: 1, d: 0 });
    expect(rotulo(porRotulo("hot"), "LPB").faixas).toEqual({ ab: 0, c: 0, d: 0 });
  });

  it("a extração do rótulo não mudou o resto da linha (investimento com imposto, únicos, ordem)", () => {
    const rows = porRotulo("todos");
    expect(rows.map((r) => r.lpName)).toEqual(["LPA", "LPB"]);
    expect(rotulo(rows, "LPB")).toMatchObject({ ingressosUnicos: 6, cliques: 2, lpViews: 2, leads: 0 });
    expect(rotulo(rows, "LPA").investimento).toBeCloseTo(applyMetaAdsTax(10, HOJE) * 2, 6);
  });
});

describe("Story 18.107 — AC4/AC8 (f): A+B + C + D ≤ Ing. Únicos em cada linha e no Total", () => {
  // Mutação: somar as faixas de todos os anúncios em toda linha.
  it("nos dois modos, em todos os recortes", () => {
    const conjuntos: LpRow[][] = [
      porUrl("todos"), porUrl("hot"), porUrl("cold"), porUrl("todos", "video"), porUrl("todos", "estatico"),
      porRotulo("todos"), porRotulo("hot"), porRotulo("cold"),
    ];
    for (const rows of conjuntos) {
      for (const r of rows) {
        const f = r.faixas ?? { ab: 0, c: 0, d: 0 };
        expect(f.ab + f.c + f.d).toBeLessThanOrEqual(r.ingressosUnicos ?? 0);
      }
      const t = somarFaixas(rows);
      const unicos = rows.reduce((s, r) => s + (r.ingressosUnicos ?? 0), 0);
      expect(t.ab + t.c + t.d).toBeLessThanOrEqual(unicos);
    }
  });
});

describe("Story 18.107 — AC5/AC8 (g): \"—\" com motivo, nunca 0 sem conta", () => {
  // Mutação: decidir a API antiga pela ausência de `faixas` nos itens.
  it("API antiga: sem `faixasPorLp` no topo → aviso, inclusive com a lista de linhas vazia", () => {
    const antiga = faixasDaResposta({ lpBreakdown: [] } as { faixasPorLp?: FaixasPorLpDaEtapa });
    expect(antiga).toBeNull();
    expect(motivoDasFaixasPorLp(antiga)).toBe(MOTIVO_API_ATRAS);
    expect(valoresDasFaixas(undefined, motivoDasFaixasPorLp(antiga))).toEqual({ faixaAB: null, faixaC: null, faixaD: null });
    // A nova sem ninguém em faixa: 0 é zero.
    const nova = faixasDaResposta({ lpBreakdown: [], faixasPorLp: ok() } as { faixasPorLp?: FaixasPorLpDaEtapa });
    expect(motivoDasFaixasPorLp(nova)).toBeNull();
    expect(valoresDasFaixas(undefined, null)).toEqual({ faixaAB: 0, faixaC: 0, faixaD: 0 });
    // Resposta ainda não chegou: a tabela nem pede as colunas.
    expect(faixasDaResposta(undefined)).toBeUndefined();
  });

  it("colunas sem uma das três faixas também é API atrás", () => {
    expect(motivoDasFaixasPorLp({ ...ok(), colunas: ["ab", "d"] })).toBe(MOTIVO_API_ATRAS);
  });

  // Mutação: trocar um texto ou um ramo do switch.
  it("cada estado tem o seu motivo; sem atribuição usa o motivo da 18.104", () => {
    expect(motivoDasFaixasPorLp({ ...ok(), estado: "sem_lead_scoring" })).toBe(MOTIVO_SEM_LEAD_SCORING);
    expect(MOTIVO_SEM_LEAD_SCORING).toBe("Conecte a pesquisa na aba Lead Scoring para ver as faixas por LP.");
    expect(motivoDasFaixasPorLp({ ...ok(), estado: "falha_pesquisa" })).toBe(MOTIVO_FALHA_PESQUISA);
    expect(MOTIVO_FALHA_PESQUISA).toBe("Não foi possível ler a pesquisa do Lead Scoring.");
    expect(
      motivoDasFaixasPorLp({ ...ok(), estado: "sem_atribuicao" }, { estado: "sem_coluna_utm_content", semValor: 0, semAnuncio: 0 }),
    ).toBe(MOTIVO_SEM_VENDAS_POR_LP.sem_coluna_utm_content);
    expect(motivoDasFaixasPorLp({ ...ok(), estado: "sem_atribuicao" })).toBe(MOTIVO_SEM_ATRIBUICAO);
    expect(motivoDasFaixasPorLp({ ...ok(), estado: "nao_se_aplica" })).toBe(MOTIVO_NAO_SE_APLICA);
    expect(valoresDasFaixas({ ab: 3, c: 1, d: 0 }, MOTIVO_FALHA_PESQUISA)).toEqual({ faixaAB: null, faixaC: null, faixaD: null });
  });
});

describe("Story 18.107 — P-2/AC3: número na célula, % no tooltip", () => {
  // Mutação: trocar a base do % (ex.: total de respostas) ou o arredondamento.
  it("célula: \"3 de 12 ingressos únicos da LP (25%)\"; Total: \"do Total\"", () => {
    expect(tooltipDaCelulaDeFaixa(3, 12, null)).toBe("3 de 12 ingressos únicos da LP (25%)");
    expect(tooltipDaCelulaDeFaixa(1, 3, null)).toBe("1 de 3 ingressos únicos da LP (33,3%)");
    expect(tooltipDaCelulaDeFaixa(1, 1, null)).toBe("1 de 1 ingresso único da LP (100%)");
    expect(tooltipDaCelulaDeFaixa(0, 0, null)).toBe("0 de 0 ingressos únicos da LP");
    expect(tooltipDaCelulaDeFaixa(4, 13, null, true)).toBe("4 de 13 ingressos únicos do Total (30,8%)");
    expect(tooltipDaCelulaDeFaixa(null, 12, MOTIVO_SEM_LEAD_SCORING)).toBe(MOTIVO_SEM_LEAD_SCORING);
  });

  it("o Total soma as linhas (linha sem `faixas` soma 0)", () => {
    expect(somarFaixas(porUrl("todos"))).toEqual({ ab: 3, c: 1, d: 3 });
    expect(somarFaixas([{ faixas: { ab: 1, c: 2, d: 3 } }, {}])).toEqual({ ab: 1, c: 2, d: 3 });
  });
});

describe("Story 18.107 — AC6/AC8 (c): o cabeçalho diz quem entra e as respostas sem linha", () => {
  // Mutação: não mostrar o `semLinha` (ou mostrá-lo com motivo).
  it("com conta feita, conta as respostas sem linha; com motivo, mostra o motivo e não a contagem", () => {
    const t = tooltipDoCabecalhoDaFaixa("ab", ok(2), null, true);
    expect(t).toMatch(/^Faixa A\+B: compradores do Ing\. Únicos desta LP/);
    expect(t).toMatch(/faixa A ou B/);
    expect(t).toMatch(/captura mais recente com co=, sem order bump \(co= da venda → anúncio → URL\)/);
    expect(t).toMatch(/2 respostas da pesquisa ficaram sem linha/);
    expect(tooltipDoCabecalhoDaFaixa("c", ok(1), null, false)).toMatch(/1 resposta da pesquisa ficou sem linha/);
    expect(tooltipDoCabecalhoDaFaixa("d", ok(0), null, false)).not.toMatch(/sem linha/);
    const comMotivo = tooltipDoCabecalhoDaFaixa("d", ok(3), MOTIVO_SEM_LEAD_SCORING, false);
    expect(comMotivo).toMatch(/campanha da LP/);
    expect(comMotivo).not.toMatch(/sem linha/);
    expect(comMotivo.endsWith(MOTIVO_SEM_LEAD_SCORING)).toBe(true);
  });
});

describe("Story 18.107 — o fio", () => {
  const ler = (rel: string) => readFileSync(resolve(__dirname, "../../..", rel), "utf8");

  // Mutação: o hook decidir a API antiga por outra coisa que o topo da resposta.
  it("o hook entrega o campo do topo pela `faixasDaResposta` e monta o rótulo pela função testada", () => {
    const hook = ler("lib/hooks/useLpPerformanceData.ts");
    expect(hook).toMatch(/faixasPorLp: faixasDaResposta\(creativesQuery\.data\),/);
    expect(hook).toMatch(/montarLinhasDeLpPorRotulo\(\{\s*breakdown,\s*leadsByLp: leadsQuery\.leadsByLp,\s*publico: publicoFilter,/);
  });

  // Mutação: não passar o campo na seção (as colunas somem) ou passá-lo na aba TESTE.
  it("só a seção do lançamento passa as faixas à tabela", () => {
    const painel = ler("components/funnels/launch-dashboard.tsx");
    expect(painel).toMatch(/const \{ lps, isLoading, correcoes, faixasPorLp, faixasDosLeads, vendasPorLp \} = useLpPerformanceData\(/);
    // Story 18.111 (AC5): pela regra da Dados diários, com o tipo DA SEÇÃO. Mutações:
    // voltar `faixasPorLp={faixasPorLp}`, ou usar o convertido (`isPaid ? "paid" : "free"`),
    // traz as colunas de volta na etapa de evento.
    expect(painel).toContain("faixasPorLp={deveMostrarColunasDeFaixa(stageType, true) ? faixasPorLp : undefined}");
    expect(painel.match(/faixasPorLp=\{/g)).toHaveLength(1);
    // As duas chamadas da seção (Paga/evento e Gratuita) passam o tipo da etapa.
    const chamadas = painel.match(/<LpPerformanceSection\s[^>]*\/>/g) ?? [];
    expect(chamadas).toHaveLength(2);
    for (const c of chamadas) expect(c).toMatch(/\sstageType=\{stageType\}\s/);
    expect(ler("components/funnels/meta-ads-teste-section.tsx")).not.toMatch(/faixasPorLp/);
  });

  // Mutação: fora do lugar, ou célula sem o tooltip do %. (As da Gratuita, sobre o
  // "Leads", são outra prop: Story 18.112.)
  it("a tabela: o `faixasPorLp` só na Paga, depois de Ing. Únicos, com a célula de faixa no corpo e no Total", () => {
    const tabela = ler("lib/components/funnels/lp-performance-table.tsx");
    expect(tabela).toMatch(/const mostrarFaixas = isPaid && faixasPorLp !== undefined;/);
    expect(tabela).toMatch(/label: "Ing\. Únicos"[^\n]*\n\s+\.\.\.colunasDeFaixa\(cabecalhosDeFaixa\),/);
    expect(tabela.match(/<CelulaDeFaixa/g)).toHaveLength(2);
    expect(tabela).toMatch(/valoresDasFaixas\(somarFaixas\(rows\), motivoFaixas\)/);
    expect(tabela).toMatch(/valoresDasFaixas\(row\.faixas, motivoFaixas\)/);
  });
});
