// @vitest-environment jsdom
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MENSAGEM_SEM_CONSOLIDADA } from "@loyola-x/shared/src/taxa-conversao-lp";
import { LpPerformanceTable } from "@/lib/components/funnels/lp-performance-table";
import { useVisitasDasLps } from "@/lib/hooks/use-visitas-da-lp";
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
const { apiClient } = vi.hoisted(() => ({ apiClient: vi.fn() }));
vi.mock("@/lib/hooks/use-api-client", () => ({ useApiClient: () => apiClient }));

afterEach(() => {
  cleanup();
  apiClient.mockReset();
});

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
/** A célula do Total de uma coluna, pelo rótulo exato do cabeçalho. */
function celulaDoTotal(container: HTMLElement, rotulo: string): HTMLElement {
  const i = [...container.querySelectorAll("thead th")].findIndex((th) => th.textContent?.trim() === rotulo);
  expect(i).toBeGreaterThan(-1);
  return container.querySelectorAll("tfoot tr td")[i] as HTMLElement;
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

  // Mutação T3: o Total dividir pela soma das linhas (6 ÷ 150 = 4.00%).
  // Story 18.111: o numerador é o das LPs medidas (6); era 7, com a linha sem link (5.83%).
  it("o Total: Ing. Únicos das LPs medidas (6) ÷ conjunto (120), nunca a soma; a coluna Ing. Únicos segue em 7", () => {
    const { container } = render(
      <LpPerformanceTable rows={LINHAS} stageType="paid" vendasPorLp={VENDAS_OK} visitasDasLps={VISITAS} filtrosDaConsolidada={TODOS} />,
    );
    expect(celulasDaConsolidada(container).total.textContent).toBe("5.00%");
    expect(celulaDoTotal(container, "Ing. Únicos").textContent).toBe("7");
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

// QA fix 1 (TEST-001): na tela as linhas chegam ANTES das visitas. Só a prop
// `visitasDasLps` muda no `rerender`; linhas, vendas e filtros são os mesmos
// objetos, então nada além dela pode refazer os memos.
describe("Story 18.110 — as visitas chegam depois das linhas", () => {
  const tabela = (visitas: EstadoDasVisitasPorPagina) => (
    <LpPerformanceTable rows={LINHAS} stageType="paid" vendasPorLp={VENDAS_OK} visitasDasLps={visitas} filtrosDaConsolidada={TODOS} />
  );

  // Mutação WQ3: memo das linhas sem `visitasDasLps` nas dependências.
  it("as linhas saem de '—' para o número", () => {
    const { container, rerender } = render(tabela({ tipo: "carregando" }));
    expect(celulasDaConsolidada(container).corpo.map((td) => td.textContent)).toEqual(["—", "—", "—"]);
    rerender(tabela(VISITAS));
    expect(celulasDaConsolidada(container).corpo.map((td) => td.textContent)).toEqual(["4.00%", "4.00%", "—"]);
  });

  // Mutação WQ4: memo do Total sem `visitasDasLps` nas dependências.
  it("o Total sai de '—' para o número", () => {
    const { container, rerender } = render(tabela({ tipo: "carregando" }));
    expect(celulasDaConsolidada(container).total.textContent).toBe("—");
    rerender(tabela(VISITAS));
    expect(celulasDaConsolidada(container).total.textContent).toBe("5.00%");
  });
});

// Story 18.111 — o fio do Total: cada linha chega com o seu `lpKey` e o seu
// resultado, e a nota chega à célula. A regra está no teste da função.
describe("Story 18.111 — o Total conta só as LPs medidas, na tabela", () => {
  const LP_FORA = "outra.com.br/captura";
  const COM_FORA: LpRow[] = [...LINHAS, linha(LP_FORA, { ingressosUnicos: 5, ingressosTotais: 6, leads: 7 })];
  const VISITAS_COM_FORA: EstadoDasVisitasPorPagina = {
    ...VISITAS,
    porLpKey: new Map([...VISITAS.porLpKey, [LP_FORA, { lpKey: LP_FORA, motivo: "fora_do_site", host: "outra.com.br" }]]),
  };
  const SEM_PLANILHA: VendasPorLpDaEtapa = { estado: "sem_planilha", semValor: 0, semAnuncio: 0 };
  const NOTA_PAGA =
    'Conta 6 de 7 ingressos únicos. Fora da conta: 1 da linha "Sem link resolvido" (não há página para medir).';
  const NOTA_GRATUITA = 'Conta 50 de 53 leads. Fora da conta: 3 da linha "Sem link resolvido" (não há página para medir).';

  type Props = Parameters<typeof LpPerformanceTable>[0];
  const tabela = (extra: Partial<Props> = {}) => (
    <LpPerformanceTable
      rows={LINHAS}
      stageType="paid"
      vendasPorLp={VENDAS_OK}
      visitasDasLps={VISITAS}
      filtrosDaConsolidada={TODOS}
      {...extra}
    />
  );
  const totalDe = (container: HTMLElement) => {
    const { total } = celulasDaConsolidada(container);
    return [total.textContent, titulo(total)];
  };

  // Mutação F1: não passar a `nota` à célula. F2: a nota sem o `cursor-help`.
  it("(f) Paga: a nota e o cursor na célula do Total, e só nela", () => {
    const { container } = render(tabela());
    const { corpo, total } = celulasDaConsolidada(container);
    expect(totalDe(container)).toEqual(["5.00%", NOTA_PAGA]);
    expect(total.querySelector("span")!.className).toBe("cursor-help");
    expect(titulo(corpo[0]!)).toBeNull();
    expect(container.querySelectorAll(`[title*="Fora da conta"]`)).toHaveLength(1);
  });

  // Mutação F3: o Total da Gratuita somar os ingressos. F4: a unidade fixa na da Paga.
  it("(g) Gratuita: 50 ÷ 120, com a nota em leads; a coluna Leads segue em 53", () => {
    const { container } = render(tabela({ stageType: "free", vendasPorLp: undefined }));
    expect(totalDe(container)).toEqual(["41.67%", NOTA_GRATUITA]);
    expect(celulaDoTotal(container, "Leads").textContent).toBe("53");
  });

  it("(b) LP em outro site: fora do numerador, dentro da coluna Ing. Únicos", () => {
    const { container } = render(tabela({ rows: COM_FORA, visitasDasLps: VISITAS_COM_FORA }));
    expect(totalDe(container)).toEqual([
      "5.00%",
      `Conta 6 de 12 ingressos únicos. Fora da conta: 1 da linha "Sem link resolvido" (não há página para medir) e 5 de LPs em outro site (o Plausible do projeto mede só ${SITE}).`,
    ]);
    expect(celulaDoTotal(container, "Ing. Únicos").textContent).toBe("12");
  });

  // QA da 18.111, Q18. Mutação: o Total só com as linhas com gasto → 4 ÷ 120.
  it("LP medida sem gasto no período: o resultado dela entra no numerador, sem nota", () => {
    const { container } = render(tabela({ rows: [LINHAS[0]!, { ...LINHAS[1]!, investimento: 0 }] }));
    expect(totalDe(container)).toEqual(["5.00%", null]);
  });

  it("Total em 0.00% com resultado na 'Sem link': o número e a nota", () => {
    const zeradas = LINHAS.slice(0, 2).map((l) => ({ ...l, ingressosUnicos: 0 }));
    const { container } = render(tabela({ rows: [...zeradas, LINHAS[2]!] }));
    expect(totalDe(container)).toEqual(["0.00%", NOTA_PAGA.replace("6 de 7", "0 de 1")]);
  });

  it("nada de fora: o número sem tooltip e sem cursor de ajuda", () => {
    const { container } = render(tabela({ rows: LINHAS.slice(0, 2) }));
    expect(totalDe(container)).toEqual(["5.00%", null]);
    expect(celulasDaConsolidada(container).total.querySelector("span")!.className).toBe("");
  });

  // Mutação F5: a tabela mandar 0 no lugar de `null` sem atribuição de venda → "0.00%".
  it("Paga sem atribuição de venda, com a 'Sem link': '—' com o motivo, sem a nota", () => {
    const { container } = render(tabela({ vendasPorLp: SEM_PLANILHA }));
    expect(totalDe(container)).toEqual(["—", MOTIVO_SEM_VENDAS_POR_LP.sem_planilha]);
  });

  // Mutação F7/F8: o cabeçalho sem a frase nova, na Paga ou na Gratuita.
  it.each(["paid", "free"] as const)("o cabeçalho diz o que o Total conta (%s)", (stageType) => {
    const { container } = render(tabela({ stageType }));
    const th = [...container.querySelectorAll("thead th")].find((t) => t.textContent?.includes("Tx Conv. Consolidada"))!;
    expect(th.getAttribute("title")).toMatch(
      /O Total usa os visitantes únicos do conjunto das LPs, não a soma das linhas\. O Total conta só as LPs medidas pelo Plausible do projeto: a linha "Sem link resolvido" e as LPs em outro site ficam fora$/,
    );
  });

  // Só UMA prop muda em cada `rerender`; as outras são os mesmos objetos, então
  // só a dependência dela refaz os memos: o da Consolidada do Total, o das linhas
  // e o das somas do Total. (`visitasDasLps` já está coberta acima.)
  describe("as dependências dos memos", () => {
    const linhasDe = (container: HTMLElement) => celulasDaConsolidada(container).corpo.map((td) => td.textContent);

    // Mutação D1: sem `rows`.
    it("as linhas mudam → outro número e outra nota", () => {
      const { container, rerender } = render(tabela());
      rerender(tabela({ rows: [linha(LP_A, { ingressosUnicos: 10 }), LINHAS[1]!, linha(CHAVE_SEM_LINK, { ingressosUnicos: 3 })] }));
      expect(totalDe(container)).toEqual([
        "10.00%",
        'Conta 12 de 15 ingressos únicos. Fora da conta: 3 da linha "Sem link resolvido" (não há página para medir).',
      ]);
      expect(linhasDe(container)).toEqual(["10.00%", "4.00%", "—"]);
      expect(celulaDoTotal(container, "Ing. Únicos").textContent).toBe("15");
    });

    // Mutação D2: sem `isPaid`.
    it("a etapa muda de Paga para Gratuita → Leads", () => {
      const { container, rerender } = render(tabela());
      rerender(tabela({ stageType: "free" }));
      expect(totalDe(container)).toEqual(["41.67%", NOTA_GRATUITA]);
      expect(linhasDe(container)).toEqual(["30.00%", "40.00%", "—"]);
      expect(celulaDoTotal(container, "CPL").textContent).toMatch(/5,66/); // 300 ÷ 53
    });

    // Mutação D3: sem `motivoSemVendas`.
    it("a atribuição de venda chega depois → do motivo ao número", () => {
      const { container, rerender } = render(tabela({ vendasPorLp: SEM_PLANILHA }));
      expect(totalDe(container)[0]).toBe("—");
      rerender(tabela());
      expect(totalDe(container)).toEqual(["5.00%", NOTA_PAGA]);
      expect(linhasDe(container)).toEqual(["4.00%", "4.00%", "—"]);
      expect(celulaDoTotal(container, "Ing. Únicos").textContent).toBe("7");
    });

    // Mutação D4: sem `filtrosDaConsolidada`.
    it("o filtro liga → '—' com o motivo do filtro", () => {
      const { container, rerender } = render(tabela());
      rerender(tabela({ filtrosDaConsolidada: { publico: "hot", midia: "todos" } }));
      expect(totalDe(container)).toEqual([
        "—",
        "As visitas da LP não se separam por Hot/Cold. Volte para Todos para ver a Consolidada.",
      ]);
      expect(linhasDe(container)).toEqual(["—", "—", "—"]);
    });
  });
});

describe("Story 18.110 — useVisitasDasLps", () => {
  // Mutação WQ2: queryKey sem as `lpKeys` → o Total segue com o conjunto antigo.
  it("outra lista de LPs (correção manual) → consulta nova, com o conjunto da lista nova", async () => {
    apiClient.mockImplementation(async (caminho: string) => {
      const q = new URL(caminho, "https://api.exemplo").searchParams;
      const lpKeys = q.getAll("paginas");
      const ate = q.get("ate")!;
      return {
        desde: ate, // days = 1: a janela é o próprio dia
        ate,
        fonte: "plausible",
        porDia: [],
        periodo: 1,
        paginas: {
          site: SITE,
          porPagina: lpKeys.map((lpKey) => ({ lpKey, caminho: "/x", visitantes: 100 })),
          conjunto: lpKeys.length === 1 ? 100 : 120,
        },
      };
    });
    const client = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result, rerender, unmount } = renderHook(
      ({ lpKeys }: { lpKeys: string[] }) => useVisitasDasLps("p1", "f1", "s1", 1, lpKeys, true),
      { wrapper, initialProps: { lpKeys: [LP_A] } },
    );
    await waitFor(() => expect(result.current).toMatchObject({ tipo: "ok", conjunto: 100 }));
    rerender({ lpKeys: [LP_A, LP_B] });
    await waitFor(() => expect(result.current).toMatchObject({ tipo: "ok", conjunto: 120 }));
    expect(apiClient).toHaveBeenCalledTimes(2);
    unmount();
    client.clear();
  });
});
