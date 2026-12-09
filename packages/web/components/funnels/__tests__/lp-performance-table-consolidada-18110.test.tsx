// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { MENSAGEM_SEM_CONSOLIDADA } from "@loyola-x/shared/src/taxa-conversao-lp";
import { LpPerformanceTable } from "@/lib/components/funnels/lp-performance-table";
import type { EstadoDasVisitasPorPagina } from "@/lib/utils/consolidada-por-lp";
import { CHAVE_SEM_LINK, ROTULO_SEM_LINK, type LpRow } from "@/lib/utils/lps-do-lancamento";
import { MOTIVO_SEM_VENDAS_POR_LP, type VendasPorLpDaEtapa } from "@/lib/utils/vendas-por-lp";

/**
 * Story 18.110 — a Consolidada por LP na tabela REAL: que a tabela entrega a
 * cada célula o numerador da linha, as visitas da LP, o conjunto no Total e os
 * filtros da seção. A regra está provada em
 * `lib/utils/__tests__/consolidada-por-lp-18110.test.ts`; aqui, o fio. Cada caso
 * diz a mutação que o derruba.
 */
afterEach(cleanup);

const SITE = "lps.danilogato.com.br";
const LP_A = `${SITE}/dg-pg06-captura-a`;
const LP_B = `${SITE}/dg-pg06-captura-b`;

function linha(lpKey: string | undefined, extra: Partial<LpRow>): LpRow {
  return {
    lpName: lpKey === CHAVE_SEM_LINK ? ROTULO_SEM_LINK : (lpKey ?? "LPA"),
    ...(lpKey !== undefined ? { lpKey, url: lpKey === CHAVE_SEM_LINK ? null : `https://${lpKey}` } : {}),
    investimento: 100,
    cliques: 50,
    impressoes: 1000,
    conversoes: 0,
    lpViews: 40,
    leads: 10,
    ...extra,
  };
}

// Ing. Únicos ≠ Ing. Totais ≠ Leads: o numerador tem de ser o Ing. Únicos (Paga).
const LINHAS: LpRow[] = [
  linha(LP_A, { ingressosUnicos: 4, ingressosTotais: 9, leads: 30 }),
  linha(LP_B, { ingressosUnicos: 2, ingressosTotais: 5, leads: 20 }),
  linha(CHAVE_SEM_LINK, { ingressosUnicos: 1, ingressosTotais: 1, leads: 3 }),
];
const VENDAS_OK: VendasPorLpDaEtapa = { estado: "ok", semValor: 0, semAnuncio: 0 };

// A e B com 100 e 50 visitantes; o conjunto (120) é menor que a soma (150).
const VISITAS: EstadoDasVisitasPorPagina = {
  tipo: "ok",
  site: SITE,
  porLpKey: new Map([
    [LP_A, { lpKey: LP_A, caminho: "/dg-pg06-captura-a", visitantes: 100 }],
    [LP_B, { lpKey: LP_B, caminho: "/dg-pg06-captura-b", visitantes: 50 }],
  ]),
  conjunto: 120,
};
const TODOS = { publico: "todos" as const, midia: "todos" as const };

/** A célula da Consolidada de cada linha do corpo (a coluna pelo cabeçalho). */
function celulasDaConsolidada(container: HTMLElement): { corpo: HTMLElement[]; total: HTMLElement } {
  const ths = [...container.querySelectorAll("thead th")];
  const i = ths.findIndex((th) => th.textContent?.includes("Tx Conv. Consolidada"));
  expect(i).toBeGreaterThan(-1);
  const corpo = [...container.querySelectorAll("tbody tr")].map((tr) => tr.querySelectorAll("td")[i] as HTMLElement);
  const total = container.querySelectorAll("tfoot tr td")[i] as HTMLElement;
  return { corpo, total };
}
const titulo = (td: HTMLElement) => td.querySelector("span")?.getAttribute("title") ?? null;

describe("Story 18.110 — a Consolidada por LP na tabela", () => {
  // Mutação T1: o numerador da linha = Ing. Totais (9 ÷ 100 = 9%) ou Leads.
  // Mutação T2: `txConvConsolidada: null` fixo de volta (o "—" com "pendente").
  it("cada LP: Ing. Únicos ÷ visitantes da LP; a linha sem link fica com sem_url", () => {
    const { container } = render(
      <LpPerformanceTable rows={LINHAS} stageType="paid" vendasPorLp={VENDAS_OK} visitasDasLps={VISITAS} filtrosDaConsolidada={TODOS} />,
    );
    const { corpo } = celulasDaConsolidada(container);
    // A ordem é por investimento (empate) e a sem link no fim.
    expect(corpo.map((td) => td.textContent)).toEqual(["4.00%", "4.00%", "—"]);
    expect(titulo(corpo[2]!)).toMatch(/sem link resolvido/);
  });

  // Mutação T3: o Total dividir pela soma das linhas (7 ÷ 150 = 4.67%).
  it("o Total: Ing. Únicos do Total (7, com a linha sem link) ÷ conjunto (120), nunca a soma", () => {
    const { container } = render(
      <LpPerformanceTable rows={LINHAS} stageType="paid" vendasPorLp={VENDAS_OK} visitasDasLps={VISITAS} filtrosDaConsolidada={TODOS} />,
    );
    expect(celulasDaConsolidada(container).total.textContent).toBe("5.83%");
  });

  // Mutação T4: a tabela não repassar `filtrosDaConsolidada` às contas.
  it("Hot/Cold ligado: linhas e Total com '—' e filtro_sem_visitas", () => {
    const { container } = render(
      <LpPerformanceTable
        rows={LINHAS.slice(0, 2)}
        stageType="paid"
        vendasPorLp={VENDAS_OK}
        visitasDasLps={VISITAS}
        filtrosDaConsolidada={{ publico: "hot", midia: "todos" }}
      />,
    );
    const { corpo, total } = celulasDaConsolidada(container);
    for (const td of [...corpo, total]) {
      expect(td.textContent).toBe("—");
      expect(titulo(td)).toBe("As visitas da LP não se separam por Hot/Cold. Volte para Todos para ver a Consolidada.");
    }
  });

  it("modo rótulo (sem lpKey): '—' com sem_url nas linhas e no Total", () => {
    const { container } = render(
      <LpPerformanceTable
        rows={[linha(undefined, { ingressosUnicos: 4 })]}
        stageType="paid"
        vendasPorLp={VENDAS_OK}
        visitasDasLps={VISITAS}
        filtrosDaConsolidada={TODOS}
      />,
    );
    const { corpo, total } = celulasDaConsolidada(container);
    for (const td of [...corpo, total]) expect(titulo(td)).toBe(MENSAGEM_SEM_CONSOLIDADA.sem_url);
  });

  it("Paga sem atribuição de venda: '—' com o motivo das vendas, nunca 0%", () => {
    const { container } = render(
      <LpPerformanceTable
        rows={LINHAS.slice(0, 1)}
        stageType="paid"
        vendasPorLp={{ estado: "sem_planilha", semValor: 0, semAnuncio: 0 }}
        visitasDasLps={VISITAS}
        filtrosDaConsolidada={TODOS}
      />,
    );
    const { corpo, total } = celulasDaConsolidada(container);
    for (const td of [...corpo, total]) {
      expect(td.textContent).toBe("—");
      expect(titulo(td)).toBe(MOTIVO_SEM_VENDAS_POR_LP.sem_planilha);
    }
  });

  // Mutação T5: o numerador da Gratuita = Ing. Únicos (0) em vez dos Leads.
  it("Gratuita: Leads da linha ÷ visitantes da LP", () => {
    const { container } = render(
      <LpPerformanceTable rows={LINHAS.slice(0, 2)} stageType="free" visitasDasLps={VISITAS} filtrosDaConsolidada={TODOS} />,
    );
    const { corpo, total } = celulasDaConsolidada(container);
    expect(corpo.map((td) => td.textContent).sort()).toEqual(["30.00%", "40.00%"]);
    expect(total.textContent).toBe("41.67%"); // 50 ÷ 120
  });

  it("API antiga: '—' com o aviso de API atrás", () => {
    const { container } = render(
      <LpPerformanceTable
        rows={LINHAS.slice(0, 1)}
        stageType="paid"
        vendasPorLp={VENDAS_OK}
        visitasDasLps={{ tipo: "sem", motivo: "api_atras" }}
        filtrosDaConsolidada={TODOS}
      />,
    );
    const { corpo, total } = celulasDaConsolidada(container);
    for (const td of [...corpo, total]) expect(titulo(td)).toBe(MENSAGEM_SEM_CONSOLIDADA.api_atras);
  });

  it("o cabeçalho explica o numerador por anúncio e o Total pelo conjunto (AC3)", () => {
    const { container } = render(
      <LpPerformanceTable rows={LINHAS} stageType="paid" vendasPorLp={VENDAS_OK} visitasDasLps={VISITAS} filtrosDaConsolidada={TODOS} />,
    );
    const th = [...container.querySelectorAll("thead th")].find((t) => t.textContent?.includes("Tx Conv. Consolidada"))!;
    const t = th.getAttribute("title") ?? "";
    expect(t).toMatch(/ingressos únicos atribuídos à LP pelo anúncio \(co=\) ÷ todos os visitantes únicos da LP \(Plausible\)/i);
    expect(t).toMatch(/soma das LPs fica abaixo da Consolidada da Dados diários/);
  });
});
