import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  MENSAGEM_SEM_CONSOLIDADA,
  mensagemDaConsolidada,
  type MotivoSemConsolidada,
} from "@loyola-x/shared/src/taxa-conversao-lp";
import {
  caminhoDaConsultaDasLps,
  consolidadaDaLinhaDeLp,
  consolidadaDoTotalDeLps,
  estadoDasVisitasPorPagina,
  lpKeysDasVisitas,
  motivoDosFiltros,
  type EstadoDasVisitasPorPagina,
  type FiltrosDaConsolidada,
} from "../consolidada-por-lp";
import { CHAVE_SEM_LINK } from "../lps-do-lancamento";
import type { RespostaVisitasDaLp } from "../visitas-da-lp";

/**
 * Story 18.110 — a Tx Conv. Consolidada por LP na tabela "Desempenho de Testes
 * de LPs". Cada caso diz a mutação que o derruba (Dev Agent Record da story).
 */

const SITE = "lps.danilogato.com.br";
const LP_A = `${SITE}/dg-pg06-captura-a`;
const LP_B = `${SITE}/dg-pg06-captura-b`;
const LP_FORA = "outra.com.br/captura";
const PEDIDA = { desde: "2026-09-11", ate: "2026-12-09" };
const TODOS: FiltrosDaConsolidada = { publico: "todos", midia: "todos" };

function resposta(paginas: RespostaVisitasDaLp["paginas"], janela = PEDIDA): RespostaVisitasDaLp {
  return { ...janela, fonte: "plausible", porDia: [], periodo: 10, ...(paginas ? { paginas } : {}) };
}

/** Os números reais da T0 (dg-pg06, 11/09–09/12/2026): A, B e o conjunto. */
const OK = estadoDasVisitasPorPagina({
  carregando: false,
  dados: resposta({
    site: SITE,
    porPagina: [
      { lpKey: LP_A, caminho: "/dg-pg06-captura-a", visitantes: 4130 },
      { lpKey: LP_B, caminho: "/dg-pg06-captura-b", visitantes: 2141 },
      { lpKey: LP_FORA, motivo: "fora_do_site", host: "outra.com.br" },
    ],
    conjunto: 5900,
  }),
  pedida: PEDIDA,
});

const linha = (lpKey: string | undefined, resultado: number | null, estado: EstadoDasVisitasPorPagina = OK, filtros = TODOS) =>
  consolidadaDaLinhaDeLp({ lpKey, resultado, estado, filtros });

describe("estadoDasVisitasPorPagina — da resposta ao estado (AC5, AC7, AC9)", () => {
  it("resposta nova → ok, indexada pelo lpKey", () => {
    expect(OK.tipo).toBe("ok");
    expect(OK.tipo === "ok" && OK.porLpKey.get(LP_A)).toMatchObject({ visitantes: 4130 });
  });

  // Mutação W1: decidir a API antiga pelos itens (`porPagina.length === 0`) → a nova com a lista vazia vira api_atras.
  it("API antiga (sem o bloco `paginas` no topo) → api_atras; a nova com a lista vazia NÃO", () => {
    expect(estadoDasVisitasPorPagina({ carregando: false, dados: resposta(undefined), pedida: PEDIDA })).toEqual({
      tipo: "sem",
      motivo: "api_atras",
    });
    const vazia = estadoDasVisitasPorPagina({
      carregando: false,
      dados: resposta({ site: SITE, porPagina: [], conjunto: null }),
      pedida: PEDIDA,
    });
    expect(vazia.tipo).toBe("ok");
  });

  it("rota inexistente (404 Not Found da API anterior à 18.108) → api_atras", () => {
    expect(
      estadoDasVisitasPorPagina({ carregando: false, erro: { status: 404, mensagem: "Not Found" }, pedida: PEDIDA }),
    ).toEqual({ tipo: "sem", motivo: "api_atras" });
  });

  it("falha de rede → erro com o texto", () => {
    const r = estadoDasVisitasPorPagina({ carregando: false, erro: { status: 500, mensagem: "boom" }, pedida: PEDIDA });
    expect(r).toMatchObject({ tipo: "sem", motivo: "erro" });
    expect(r.tipo === "sem" && r.detalhe).toMatch(/boom/);
  });

  // Mutação W2: tirar a conferência do eco → a janela diferente vira número.
  it("(f) eco diferente da janela da tabela → erro com as duas janelas (AC5)", () => {
    const r = estadoDasVisitasPorPagina({
      carregando: false,
      dados: resposta({ site: SITE, porPagina: [], conjunto: 1 }, { desde: "2026-09-10", ate: "2026-12-08" }),
      pedida: PEDIDA,
    });
    expect(r).toEqual({
      tipo: "sem",
      motivo: "erro",
      detalhe: "As visitas vieram para 2026-09-10 a 2026-12-08, e a tabela mostra 2026-09-11 a 2026-12-09.",
    });
  });

  it("motivo da API (sem_fonte, ga4_pendente, erro com texto) passa adiante", () => {
    for (const motivo of ["sem_fonte", "ga4_pendente"] as const) {
      expect(
        estadoDasVisitasPorPagina({
          carregando: false,
          dados: resposta({ site: null, motivo, porPagina: [], conjunto: null }),
          pedida: PEDIDA,
        }),
      ).toEqual({ tipo: "sem", motivo });
    }
    expect(
      estadoDasVisitasPorPagina({
        carregando: false,
        dados: resposta({ site: SITE, motivo: "erro", erro: "Invalid API key", porPagina: [], conjunto: null }),
        pedida: PEDIDA,
      }),
    ).toEqual({ tipo: "sem", motivo: "erro", detalhe: "Invalid API key" });
  });
});

describe("a linha (AC2, AC3, AC6, AC7)", () => {
  it("Ing. Únicos ÷ visitantes únicos da LP × 100 (T0: 64 ÷ 4130)", () => {
    expect(linha(LP_A, 64).valor).toBeCloseTo((64 / 4130) * 100);
    expect(linha(LP_B, 42).valor).toBeCloseTo((42 / 2141) * 100);
  });

  // Mutação W3: casar a linha por `startsWith`/`includes` → a A pegaria a AB.
  it("a linha casa pelo lpKey exato: a AB, ausente na resposta, não leva o número da A", () => {
    const r = linha(`${LP_A}b`, 5);
    expect(r).toMatchObject({ valor: null, motivo: "erro" });
  });

  it("(c) LP de outro domínio → fora_do_site com o host e o domínio do Plausible", () => {
    const r = linha(LP_FORA, 5);
    expect(r.motivo).toBe("fora_do_site");
    expect(mensagemDaConsolidada(r)).toBe(`Esta LP está em outra.com.br, e o Plausible do projeto mede ${SITE}.`);
  });

  it("(d) modo rótulo (sem lpKey) → sem_url", () => {
    const r = linha(undefined, 5);
    expect(r).toEqual({ valor: null, motivo: "sem_url" });
    expect(mensagemDaConsolidada(r)).toBe(MENSAGEM_SEM_CONSOLIDADA.sem_url);
  });

  it("(i) linha 'Sem link resolvido' → sem_url", () => {
    const r = linha(CHAVE_SEM_LINK, 5);
    expect(r.motivo).toBe("sem_url");
    expect(mensagemDaConsolidada(r)).toMatch(/sem link resolvido.*fora do Total/);
  });

  // Mutação W4: ignorar os filtros → Hot/Cold mostraria o número com a base filtrada.
  it("(d) Hot/Cold ou Vídeo/Estático → filtro_sem_visitas, com o recorte ligado; Todos → número", () => {
    const hot = linha(LP_A, 64, OK, { publico: "hot", midia: "todos" });
    expect(hot).toMatchObject({ valor: null, motivo: "filtro_sem_visitas" });
    expect(mensagemDaConsolidada(hot)).toBe(
      "As visitas da LP não se separam por Hot/Cold. Volte para Todos para ver a Consolidada.",
    );
    const video = linha(LP_A, 64, OK, { publico: "todos", midia: "video" });
    expect(mensagemDaConsolidada(video)).toBe(
      "As visitas da LP não se separam por formato do criativo. Volte para Todos para ver a Consolidada.",
    );
    const os2 = linha(LP_A, 64, OK, { publico: "cold", midia: "estatico" });
    expect(mensagemDaConsolidada(os2)).toMatch(/Hot\/Cold nem pelo formato do criativo/);
    expect(linha(LP_A, 64, OK, TODOS).valor).not.toBeNull();
    expect(motivoDosFiltros(TODOS)).toBeNull();
  });

  it("LP sem visita na janela → '—' sem motivo (txConvConsolidada), nunca 0%", () => {
    const zero = estadoDasVisitasPorPagina({
      carregando: false,
      dados: resposta({ site: SITE, porPagina: [{ lpKey: LP_A, caminho: "/a", visitantes: 0 }], conjunto: 0 }),
      pedida: PEDIDA,
    });
    expect(linha(LP_A, 3, zero)).toEqual({ valor: null });
  });

  it("Paga sem atribuição de venda (resultado null) → sem_vendas com o motivo das vendas", () => {
    const r = consolidadaDaLinhaDeLp({ lpKey: LP_A, resultado: null, motivoSemResultado: "Conecte a planilha", estado: OK, filtros: TODOS });
    expect(r).toEqual({ valor: null, motivo: "sem_vendas", detalhe: "Conecte a planilha" });
  });

  it("carregando → '—' sem motivo", () => {
    expect(linha(LP_A, 3, { tipo: "carregando" })).toEqual({ valor: null });
  });
});

describe("(e) cada motivo do AC7 vira '—' com o texto", () => {
  const casos: [MotivoSemConsolidada, string | undefined][] = [
    ["sem_fonte", undefined],
    ["ga4_pendente", undefined],
    ["api_atras", undefined],
    ["erro", "O Plausible recusou a consulta das visitas por LP: x"],
  ];
  it.each(casos)("%s", (motivo, detalhe) => {
    const estado: EstadoDasVisitasPorPagina = detalhe ? { tipo: "sem", motivo, detalhe } : { tipo: "sem", motivo };
    const r = linha(LP_A, 5, estado);
    expect(r.valor).toBeNull();
    expect(r.motivo).toBe(motivo);
    expect(mensagemDaConsolidada(r)).toBe(detalhe ?? MENSAGEM_SEM_CONSOLIDADA[motivo]);
    const t = consolidadaDoTotalDeLps({ lpKeys: [LP_A], resultado: 5, estado, filtros: TODOS });
    expect(t.motivo).toBe(motivo);
  });

  it("os motivos novos têm texto próprio", () => {
    expect(MENSAGEM_SEM_CONSOLIDADA.sem_url).toBe(
      "A linha é LP × temperatura, e as visitas do Plausible são por página. Use o modo URL.",
    );
    expect(MENSAGEM_SEM_CONSOLIDADA.filtro_sem_visitas).toMatch(/Volte para Todos/);
    expect(MENSAGEM_SEM_CONSOLIDADA.fora_do_site).toMatch(/domínio/);
  });
});

describe("o Total (AC4, AC6, P-2)", () => {
  // Mutação W5: o Total dividir pela soma das linhas → 15% em vez de 20%.
  it("(b) resultado do Total ÷ visitantes do CONJUNTO, nunca a soma das linhas", () => {
    const estado = estadoDasVisitasPorPagina({
      carregando: false,
      dados: resposta({
        site: SITE,
        porPagina: [
          { lpKey: LP_A, caminho: "/a", visitantes: 10 },
          { lpKey: LP_B, caminho: "/b", visitantes: 10 },
        ],
        conjunto: 15,
      }),
      pedida: PEDIDA,
    });
    const t = consolidadaDoTotalDeLps({ lpKeys: [LP_A, LP_B], resultado: 3, estado, filtros: TODOS });
    expect(t.valor).toBeCloseTo(20); // 3 ÷ 15; a soma daria 15%
  });

  it("o conjunto falhou → Total '—' com erro; as linhas mantêm o número", () => {
    const estado = estadoDasVisitasPorPagina({
      carregando: false,
      dados: resposta({
        site: SITE,
        porPagina: [{ lpKey: LP_A, caminho: "/a", visitantes: 10 }],
        conjunto: null,
        erroConjunto: "O Plausible recusou a consulta do conjunto das LPs: timeout",
      }),
      pedida: PEDIDA,
    });
    expect(consolidadaDoTotalDeLps({ lpKeys: [LP_A], resultado: 3, estado, filtros: TODOS })).toEqual({
      valor: null,
      motivo: "erro",
      detalhe: "O Plausible recusou a consulta do conjunto das LPs: timeout",
    });
    expect(linha(LP_A, 3, estado).valor).toBeCloseTo(30);
  });

  it("P-2: Hot/Cold ou Vídeo/Estático no Total → filtro_sem_visitas", () => {
    expect(consolidadaDoTotalDeLps({ lpKeys: [LP_A], resultado: 3, estado: OK, filtros: { publico: "hot", midia: "todos" } }).motivo).toBe(
      "filtro_sem_visitas",
    );
  });

  it("modo rótulo → sem_url; só a linha sem link → sem_url", () => {
    expect(consolidadaDoTotalDeLps({ lpKeys: [undefined, undefined], resultado: 3, estado: OK, filtros: TODOS }).motivo).toBe("sem_url");
    expect(consolidadaDoTotalDeLps({ lpKeys: [CHAVE_SEM_LINK], resultado: 3, estado: OK, filtros: TODOS }).motivo).toBe("sem_url");
  });

  it("todas as LPs fora do site (conjunto não consultado) → fora_do_site", () => {
    const estado = estadoDasVisitasPorPagina({
      carregando: false,
      dados: resposta({ site: SITE, porPagina: [{ lpKey: LP_FORA, motivo: "fora_do_site", host: "outra.com.br" }], conjunto: null }),
      pedida: PEDIDA,
    });
    expect(consolidadaDoTotalDeLps({ lpKeys: [LP_FORA], resultado: 3, estado, filtros: TODOS }).motivo).toBe("fora_do_site");
  });
});

describe("(i) as LPs que vão para a API e para o conjunto do Total", () => {
  // Mutação W6: deixar a linha sem link no pedido → "—" entra no conjunto.
  it("sem a linha 'Sem link resolvido' e sem o modo rótulo; ordenadas e sem repetição", () => {
    expect(lpKeysDasVisitas([{ lpKey: LP_B }, { lpKey: CHAVE_SEM_LINK }, { lpKey: LP_A }, { lpKey: LP_A }, {}])).toEqual([LP_A, LP_B]);
  });

  it("o pedido leva cada lpKey em `paginas`, codificado, na janela da tabela", () => {
    expect(
      caminhoDaConsultaDasLps({ projectId: "p", funnelId: "f", stageId: "s", days: 90, ate: "2026-12-09", lpKeys: [LP_A, LP_B] }),
    ).toBe(
      `/api/projects/p/funnels/f/stages/s/visitas-da-lp?days=90&ate=2026-12-09&paginas=${encodeURIComponent(LP_A)}&paginas=${encodeURIComponent(LP_B)}`,
    );
  });
});

// O fio da seção (launch-dashboard) até a tabela: lido do código-fonte, como o
// gate da 18.91 faz. Cada `it` cai se o argumento ou a prop trocarem.
describe("Story 18.110 — o fio da seção até a tabela", () => {
  const ler = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
  const dashboard = ler("../../../components/funnels/launch-dashboard.tsx");
  const hook = ler("../../hooks/use-visitas-da-lp.ts");

  // Mutação W7: habilitar a consulta com filtro ligado, ou com outra lista de LPs.
  it("a seção consulta com as LPs da tabela e só com os dois filtros em Todos", () => {
    expect(dashboard).toContain("const lpKeysDaConsolidada = useMemo(() => lpKeysDasVisitas(lps), [lps]);");
    expect(dashboard).toMatch(
      /useVisitasDasLps\(\s*projectId,\s*funnelId,\s*stageId,\s*days,\s*lpKeysDaConsolidada,\s*publicoFilter === "todos" && midiaFilter === "todos",\s*\)/,
    );
  });

  // Mutação W8: não passar os filtros (ou passar trocados) à tabela.
  it("a tabela recebe as visitas e os dois filtros da seção", () => {
    expect(dashboard).toContain("() => ({ publico: publicoFilter, midia: midiaFilter }),");
    expect(dashboard).toContain("visitasDasLps={visitasDasLps}");
    expect(dashboard).toContain("filtrosDaConsolidada={filtrosDaConsolidada}");
  });

  it("o hook monta o pedido por `caminhoDaConsultaDasLps` e decide por `estadoDasVisitasPorPagina`", () => {
    expect(hook).toContain("caminhoDaConsultaDasLps({ projectId, funnelId, stageId: stageId!, days, ate, lpKeys })");
    expect(hook).toContain("estadoDasVisitasPorPagina({");
    expect(hook).not.toMatch(/useVisitasDasLps[\s\S]*refetchInterval/);
  });
});
