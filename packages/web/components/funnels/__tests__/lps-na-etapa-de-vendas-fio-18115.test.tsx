// @vitest-environment jsdom
import type { ReactNode } from "react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { LpPerformanceSection } from "@/components/funnels/launch-dashboard";
import { LpPerformanceTable } from "@/lib/components/funnels/lp-performance-table";
import { useLpPerformanceData } from "@/lib/hooks/useLpPerformanceData";
import { opcoesDaQueryCreativePerformance } from "@/lib/hooks/useStageCreativePerformance";
import type { EstadoDasVisitasPorPagina } from "@/lib/utils/consolidada-por-lp";
import { CHAVE_SEM_LINK, ROTULO_SEM_LINK, type LpRow } from "@/lib/utils/lps-do-lancamento";
import type { VendasPorLpDaEtapa } from "@/lib/utils/vendas-por-lp";

/**
 * Story 18.115 — QA fix (gate CONCERNS, TEST-001/TEST-002): o fio da seção até a
 * URL que sai para a API, com o `apiClient` espião no lugar da rede. Os testes
 * de regex do outro arquivo não pegavam os mutantes M-W1 (o hook sem `venda`)
 * e M-W2 (o `queryFn` sem `venda`). Cada caso diz a mutação que o derruba.
 */
const { apiClient } = vi.hoisted(() => ({ apiClient: vi.fn() }));
vi.mock("@/lib/hooks/use-api-client", () => ({ useApiClient: () => apiClient }));

const F = "22222222-2222-4222-8222-222222222222";
const S = "33333333-3333-4333-8333-333333333333";
const P = "11111111-1111-4111-8111-111111111111";
const DA_ROTA = "/creative-performance?";

beforeEach(() => {
  apiClient.mockReset();
  // Resposta vazia para tudo: o que importa aqui é a URL pedida, não a tela.
  apiClient.mockImplementation(async () => ({}));
});
afterEach(cleanup);

function comQuery() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}
const urlsDaRota = () =>
  apiClient.mock.calls.map(([url]) => String(url)).filter((url) => url.includes(DA_ROTA));

describe("Story 18.115 — TEST-001: o pedido chega à URL", () => {
  // Mutação M-W2: o `queryFn` sem `venda` → a URL sai sem o pedido (a queryKey seguiria separada).
  it("o queryFn com o pedido chama a rota com `venda=produto_principal`; sem ele, a URL de sempre", async () => {
    const espiao = vi.fn(async () => ({}));
    await opcoesDaQueryCreativePerformance(espiao, F, S, 30, "produto_principal").queryFn();
    await opcoesDaQueryCreativePerformance(espiao, F, S, 30).queryFn();
    expect(espiao.mock.calls.map(([url]) => url)).toEqual([
      `/api/funnels/${F}/stages/${S}/creative-performance?days=30&venda=produto_principal`,
      `/api/funnels/${F}/stages/${S}/creative-performance?days=30`,
    ]);
  });

  // Mutação M-W1: `useLpPerformanceData` não repassar `venda` ao `opcoesDaQueryCreativePerformance`.
  it("useLpPerformanceData com `venda` pede o Produto Principal", async () => {
    renderHook(
      () => useLpPerformanceData({ projectId: P, funnelId: F, stageId: S, days: 30, venda: "produto_principal" }),
      { wrapper: comQuery() },
    );
    await waitFor(() => expect(urlsDaRota()).toContain(`/api/funnels/${F}/stages/${S}/creative-performance?days=30&venda=produto_principal`));
  });

  // Mutação: a seção não mandar o pedido na etapa `sales`.
  it("a seção REAL numa etapa `sales` pede o Produto Principal", async () => {
    render(<LpPerformanceSection projectId={P} funnelId={F} stageId={S} days={30} stageType="sales" />, {
      wrapper: comQuery(),
    });
    await waitFor(() => expect(urlsDaRota().length).toBeGreaterThan(0));
    expect(urlsDaRota().every((url) => url.endsWith("&venda=produto_principal"))).toBe(true);
  });

  // Mutação: mandar o pedido em qualquer etapa → a Captação Paga leria o Produto Principal.
  it("a seção REAL na Captação Paga pede a URL de sempre, sem `venda`", async () => {
    render(<LpPerformanceSection projectId={P} funnelId={F} stageId={S} days={30} stageType="paid" />, {
      wrapper: comQuery(),
    });
    await waitFor(() => expect(urlsDaRota().length).toBeGreaterThan(0));
    expect(urlsDaRota().some((url) => url.includes("venda="))).toBe(false);
  });
});

describe("Story 18.115 — TEST-002: a unidade da nota do Total", () => {
  const SITE = "lps.exemplo.test";
  const LP_A = `${SITE}/oferta-a`;
  const LP_B = `${SITE}/oferta-b`;
  const linha = (lpKey: string, extra: Partial<LpRow>): LpRow => ({
    lpName: lpKey === CHAVE_SEM_LINK ? ROTULO_SEM_LINK : lpKey,
    lpKey,
    url: lpKey === CHAVE_SEM_LINK ? null : `https://${lpKey}`,
    investimento: 100,
    cliques: 50,
    impressoes: 1000,
    conversoes: 0,
    lpViews: 40,
    leads: 0,
    ...extra,
  });
  const LINHAS = [
    linha(LP_A, { ingressosUnicos: 4, ingressosTotais: 9 }),
    linha(LP_B, { ingressosUnicos: 2, ingressosTotais: 5 }),
    linha(CHAVE_SEM_LINK, { ingressosUnicos: 1, ingressosTotais: 1 }),
  ];
  const VISITAS: EstadoDasVisitasPorPagina = {
    tipo: "ok",
    site: SITE,
    porLpKey: new Map([
      [LP_A, { lpKey: LP_A, caminho: "/oferta-a", visitantes: 100 }],
      [LP_B, { lpKey: LP_B, caminho: "/oferta-b", visitantes: 50 }],
    ]),
    conjunto: 120,
  };
  const VENDAS_OK: VendasPorLpDaEtapa = { estado: "ok", semValor: 0, semAnuncio: 0 };
  const notaDoTotal = (container: HTMLElement) =>
    [...container.querySelectorAll("tfoot [title]")].map((el) => el.getAttribute("title") ?? "").find((t) => t.startsWith("Conta "));

  // Mutação M-W4: a unidade fixa em "ingressos únicos".
  it("etapa de Vendas: a nota conta vendas únicas; Captação Paga, ingressos únicos", () => {
    const props = {
      rows: LINHAS,
      stageType: "paid" as const,
      vendasPorLp: VENDAS_OK,
      visitasDasLps: VISITAS,
      filtrosDaConsolidada: { publico: "todos" as const, midia: "todos" as const },
    };
    const vendas = render(<LpPerformanceTable {...props} produtoDaVenda="produto_principal" />);
    expect(notaDoTotal(vendas.container)).toMatch(/^Conta 6 de 7 vendas únicas\./);
    cleanup();
    const captacao = render(<LpPerformanceTable {...props} />);
    expect(notaDoTotal(captacao.container)).toMatch(/^Conta 6 de 7 ingressos únicos\./);
  });
});

describe("Story 18.115 — TEST-002: o `?tab=` chega às abas", () => {
  const vendas = readFileSync(path.join(process.cwd(), "components/funnels/sales-stage-view.tsx"), "utf8");

  // Mutação M-W6: não ler o `?tab=` (ou ler e não controlar as abas por ele).
  it("a tela lê o `?tab=` depois de montar e controla as abas por ele", () => {
    expect(vendas).toMatch(
      /useEffect\(\(\) => \{\s*setAba\(abaInicialDaEtapaDeVendas\(new URLSearchParams\(window\.location\.search\)\.get\("tab"\)\)\);\s*\}, \[\]\);/,
    );
    expect(vendas).toMatch(/<Tabs value=\{aba\} onValueChange=\{setAba\}/);
  });
});
