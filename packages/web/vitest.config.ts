import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

/**
 * Story 29.35 — primeiro runner de teste do `packages/web`.
 *
 * O pacote acumulou 10 arquivos `.test.ts(x)` que NUNCA rodaram: foram escritos
 * ao longo de várias stories sem que existisse runner. Ligar todos de uma vez
 * transformaria esta story numa força-tarefa de correção de testes alheios.
 *
 * `include` cobre só `lib/utils` porque:
 *   - é onde vive a lógica pura (aritmética, derivações, agrupamento) — o que
 *     de fato precisa de teste;
 *   - não exige DOM, então dispensa jsdom e @testing-library;
 *   - é onde estão os follow-ups abertos pelo QA nas 29.33 e 29.34.
 *
 * Os `.test.tsx` de componente seguem fora, e isso é DELIBERADO — não um
 * esquecimento. Ligá-los exige jsdom + testing-library e vale uma story própria.
 *
 * ABERTA UMA EXCEÇÃO em `components/instagram`: o seletor de período derrubou a
 * tela em produção (16/09/2026) com "`SelectLabel` must be used within
 * `SelectGroup`" — erro que só existe quando o menu ABRE, e que nem tsc nem
 * lint pegam. Cada arquivo dessa pasta declara `@vitest-environment jsdom` no
 * topo, então o resto da suíte segue em `node`.
 *
 * `environment: node` e `globals: true` espelham `packages/api/vitest.config.ts`
 * para que os dois pacotes se comportem igual.
 */
export default defineConfig({
  // O código do pacote importa por `@/...` (alias do tsconfig do Next). O
  // vitest não lê paths do tsconfig, então sem isto qualquer teste que toque
  // um módulo com import absoluto falha ao CARREGAR — não por assertion.
  resolve: {
    alias: { "@": path.resolve(__dirname, "./") },
  },
  // Sem isto, um `.test.tsx` morre em "Unexpected JSX expression": o runner não
  // herda o transform de JSX do Next.
  plugins: [react()],
  test: {
    globals: true,
    environment: "node",
    // `lib/bi` entra junto pelo mesmo motivo de `lib/utils`: é lógica pura
    // (aritmética de grade, máquina de estados de salvamento) e roda sem DOM.
    include: [
      "lib/utils/**/*.test.ts",
      "lib/bi/**/*.test.ts",
      "lib/swipe/**/*.test.ts",
      "lib/planner/**/*.test.ts",
      "components/instagram/**/*.test.tsx",
      "components/planner/**/*.test.tsx",
      // Story 42.14 (AC9d, PO-13) — SÓ os arquivos desta story, pelo caminho.
      // Um glob de `components/funnels` ligaria dois `.test.tsx` que nunca
      // rodaram (`stage-creative-performance-table`, `stage-lead-inputs`) e
      // traria falhas alheias, o mesmo motivo da Story 29.35 acima. Cada um
      // declara `@vitest-environment jsdom` no topo.
      "components/funnels/__tests__/revenuecat-overview-block.test.tsx",
      "components/funnels/__tests__/lyrio-resumo-cards.test.tsx",
      // Story 42.19 (AC6d/AC6e) — o fio e a acessibilidade da linha expansível do Detalhamento.
      "components/funnels/__tests__/lyrio-detail-table-42-19.test.tsx",
      // Story 42.17 (AC5, AC6, AC7d) — o desenho da tabela "Dados diários".
      "components/funnels/__tests__/lyrio-dados-diarios-42-17.test.tsx",
      /**
       * Story 42.14 abriu a porta por CAMINHO, e esta linha segue a mesma
       * régua: a aba de Lead Scoring quebrou em produção (29/10/2026) com
       * "Cannot access 'k' before initialization" — TDZ que nem `tsc` nem o
       * lint deste repo pegam, e que só aparece quando o componente RENDERIZA
       * com a lista de pesquisas cheia.
       */
      "components/funnels/__tests__/lead-scoring-tab.test.tsx",
      // Story 18.107 (QA fix, TEST-002) — as props das faixas na tabela de LPs, renderizada.
      "components/funnels/__tests__/lp-performance-table-faixas-18107.test.tsx",
      // Story 18.110 (AC10) — a Consolidada por LP na tabela, renderizada (o fio até a célula).
      "components/funnels/__tests__/lp-performance-table-consolidada-18110.test.tsx",
      // Story 18.112 (AC10) — as faixas da Gratuita, da rota real da API até a célula da seção.
      "components/funnels/__tests__/lp-section-faixas-dos-leads-18112.test.tsx",
      // Story 18.113 (T7–T9) — a página dos Criativos do funil, da rota real da API até a tabela e a prévia.
      "components/funnels/__tests__/criativos-do-funil-18113.test.tsx",
      // Story 18.114 (AC3, AC6, AC7) — a aba "Criativos" em Dados: o painel num TabsContent real, da rota real até a tela.
      "components/funnels/__tests__/aba-dos-criativos-18114.test.tsx",
      // Story 18.115 (AC2–AC4, AC6) — LPs e Analytics na etapa de Vendas: rótulos da venda, motivo e o fio da tela.
      "components/funnels/__tests__/lps-na-etapa-de-vendas-18115.test.tsx",
      // Story 18.115 (QA fix TEST-001/002) — a seção real até a URL, com o apiClient espião.
      "components/funnels/__tests__/lps-na-etapa-de-vendas-fio-18115.test.tsx",
    ],
    /**
     * Story 18.80 (gate do @qa) — o fuso do runner é FIXADO no do usuário.
     *
     * Sem isto a suíte protegia menos em CI do que na máquina do time. Medido:
     * reintroduzir `.toISOString()` no fim da janela de
     * `spreadsheet-filters.ts` derrubava **8 testes em America/Sao_Paulo e
     * ZERO em UTC** — e o GitHub Actions roda em UTC.
     *
     * Ou seja: o defeito subiria com o CI verde, e só quem rodasse local veria
     * vermelho. Uma proteção que não existe no lugar onde é consultada.
     *
     * `America/Sao_Paulo` e não UTC porque é onde o navegador do usuário está,
     * e o código lê `new Date()` do navegador. Testar no fuso de produção é o
     * que faz o teste falar do produto.
     */
    env: { TZ: "America/Sao_Paulo" },
    // Só remendos do jsdom (ver o arquivo). Em `node` não faz nada.
    setupFiles: ["./vitest.setup.ts"],
  },
});
