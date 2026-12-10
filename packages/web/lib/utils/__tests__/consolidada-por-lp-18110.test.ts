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
  type UnidadeDoTotal,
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

/** O Total a partir das linhas (Story 18.111): `[lpKey, resultado]` de cada uma. */
const total = (
  linhas: [string | undefined, number | null][],
  estado: EstadoDasVisitasPorPagina = OK,
  { filtros = TODOS, unidade = "ingressos únicos" as UnidadeDoTotal, motivo = null as string | null } = {},
) =>
  consolidadaDoTotalDeLps({
    linhas: linhas.map(([lpKey, resultado]) => ({ lpKey, resultado })),
    unidade,
    motivoSemResultado: motivo,
    estado,
    filtros,
  });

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
    expect(total([[LP_A, 5]], estado).taxa.motivo).toBe(motivo);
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
    expect(total([[LP_A, 1], [LP_B, 2]], estado).taxa.valor).toBeCloseTo(20); // 3 ÷ 15; a soma daria 15%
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
    expect(total([[LP_A, 3]], estado)).toEqual({
      taxa: {
        valor: null,
        motivo: "erro",
        detalhe: "O Plausible recusou a consulta do conjunto das LPs: timeout",
      },
    });
    expect(linha(LP_A, 3, estado).valor).toBeCloseTo(30);
  });

  it("P-2: Hot/Cold ou Vídeo/Estático no Total → filtro_sem_visitas", () => {
    expect(total([[LP_A, 3]], OK, { filtros: { publico: "hot", midia: "todos" } }).taxa.motivo).toBe("filtro_sem_visitas");
    expect(total([[LP_A, 3]], OK, { filtros: { publico: "todos", midia: "video" } }).taxa.motivo).toBe("filtro_sem_visitas");
  });

  it("modo rótulo → sem_url; só a linha sem link → sem_url", () => {
    expect(total([[undefined, 1], [undefined, 2]])).toEqual({ taxa: { valor: null, motivo: "sem_url" } });
    const soSemLink = total([[CHAVE_SEM_LINK, 3]]);
    expect(soSemLink.taxa).toMatchObject({ valor: null, motivo: "sem_url" });
    expect(soSemLink.nota).toBeUndefined();
  });

  it("todas as LPs fora do site (conjunto não consultado) → fora_do_site", () => {
    const estado = estadoDasVisitasPorPagina({
      carregando: false,
      dados: resposta({ site: SITE, porPagina: [{ lpKey: LP_FORA, motivo: "fora_do_site", host: "outra.com.br" }], conjunto: null }),
      pedida: PEDIDA,
    });
    const esperado = {
      taxa: {
        valor: null,
        motivo: "fora_do_site",
        detalhe: `Esta LP está em outra.com.br, e o Plausible do projeto mede ${SITE}.`,
      },
    };
    expect(total([[LP_FORA, 3]], estado)).toEqual(esperado);
    // Story 18.111 (AC3): com a "Sem link" junto, nada foi medido: o mesmo motivo, nunca 0%.
    expect(total([[LP_FORA, 3], [CHAVE_SEM_LINK, 2]], estado)).toEqual(esperado);
  });
});

// Cada caso diz a mutação que o derruba (Dev Agent Record da 18.111).
describe("Story 18.111 — o Total conta só as LPs medidas", () => {
  /** A (100) e B (50) medidas, uma LP em outro site; conjunto 120. */
  const estadoCom = (extra: Partial<NonNullable<RespostaVisitasDaLp["paginas"]>> = {}) =>
    estadoDasVisitasPorPagina({
      carregando: false,
      dados: resposta({
        site: SITE,
        porPagina: [
          { lpKey: LP_A, caminho: "/a", visitantes: 100 },
          { lpKey: LP_B, caminho: "/b", visitantes: 50 },
          { lpKey: LP_FORA, motivo: "fora_do_site", host: "outra.com.br" },
        ],
        conjunto: 120,
        ...extra,
      }),
      pedida: PEDIDA,
    });
  const MISTO = estadoCom();

  // Mutação M1: a "Sem link" de volta no numerador → 7 ÷ 120.
  it("(a) com a linha 'Sem link': o resultado dela fica fora", () => {
    expect(total([[LP_A, 4], [LP_B, 2], [CHAVE_SEM_LINK, 1]], MISTO).taxa.valor).toBeCloseTo((6 / 120) * 100);
  });

  // Mutação M2: a LP em outro site de volta no numerador → 11 ÷ 120.
  it("(b) com uma LP em outro site: o resultado dela fica fora", () => {
    expect(total([[LP_A, 4], [LP_B, 2], [LP_FORA, 5]], MISTO).taxa.valor).toBeCloseTo((6 / 120) * 100);
  });

  // Mutação M3: sem a checagem da LP ausente → 4 ÷ 120, com base incerta.
  it("(c) LP que a resposta não trouxe: '—' com erro, nunca um número", () => {
    const porPagina = [{ lpKey: LP_A, caminho: "/a", visitantes: 100 }];
    expect(total([[LP_A, 4], [LP_B, 2]], estadoCom({ porPagina }))).toEqual({
      taxa: { valor: null, motivo: "erro", detalhe: "A resposta das visitas não trouxe todas as LPs." },
    });
    // O erro do conjunto, quando vem, é o que aparece (v1 com caminho reservado).
    expect(total([[LP_A, 4], [LP_B, 2]], estadoCom({ porPagina, conjunto: null, erroConjunto: "caminho reservado" }))).toEqual({
      taxa: { valor: null, motivo: "erro", detalhe: "caminho reservado" },
    });
  });

  // Mutação M4: exigir visitantes > 0 para contar a linha → 4 ÷ 100.
  it("(e) P-2: a LP medida com 0 visitante e resultado > 0 entra no numerador, sem nota", () => {
    const estado = estadoCom({
      porPagina: [
        { lpKey: LP_A, caminho: "/a", visitantes: 100 },
        { lpKey: LP_B, caminho: "/b", visitantes: 0 },
      ],
      conjunto: 100,
    });
    expect(linha(LP_B, 2, estado)).toEqual({ valor: null });
    const t = total([[LP_A, 4], [LP_B, 2]], estado);
    expect(t.taxa.valor).toBeCloseTo(6);
    expect(t.nota).toBeUndefined();
  });

  it("linhas medidas com resultado 0: 0% é conta feita", () => {
    expect(total([[LP_A, 0], [LP_B, 0]], MISTO)).toEqual({ taxa: { valor: 0 } });
  });

  // Mutação M5: a nota sem depender de haver número.
  it("conjunto com 0 visitante: '—' sem motivo e sem nota", () => {
    expect(total([[LP_A, 4], [LP_B, 2], [CHAVE_SEM_LINK, 1]], estadoCom({ conjunto: 0 }))).toEqual({ taxa: { valor: null } });
  });

  // Mutação M6: `resultado: null` contado como 0 → 0,00%.
  it("Paga sem atribuição de venda: '—' com o motivo das vendas, nunca 0%", () => {
    expect(total([[LP_A, null], [CHAVE_SEM_LINK, null]], MISTO, { motivo: "Conecte a planilha" })).toEqual({
      taxa: { valor: null, motivo: "sem_vendas", detalhe: "Conecte a planilha" },
    });
  });

  it("carregando: '—' sem motivo e sem nota", () => {
    expect(total([[LP_A, 4], [CHAVE_SEM_LINK, 1]], { tipo: "carregando" })).toEqual({ taxa: { valor: null } });
  });

  describe("(f) a nota diz o que ficou de fora (texto do AC4)", () => {
    // Mutações M7 (sem a parte da "Sem link") e M8 (sem a parte do outro site).
    it("as duas partes", () => {
      expect(total([[LP_A, 64], [LP_B, 44], [CHAVE_SEM_LINK, 4], [LP_FORA, 2]], MISTO).nota).toBe(
        'Conta 108 de 114 ingressos únicos. Fora da conta: 4 da linha "Sem link resolvido" (não há página para medir) e 2 de LPs em outro site (o Plausible do projeto mede só lps.danilogato.com.br).',
      );
    });

    it("só a 'Sem link' (a LP em outro site com 0 não aparece)", () => {
      expect(total([[LP_A, 4], [LP_B, 2], [CHAVE_SEM_LINK, 1], [LP_FORA, 0]], MISTO).nota).toBe(
        'Conta 6 de 7 ingressos únicos. Fora da conta: 1 da linha "Sem link resolvido" (não há página para medir).',
      );
    });

    it("só outro site, na Gratuita: 'leads' (a 'Sem link' com 0 não aparece)", () => {
      expect(total([[LP_A, 1000], [LP_B, 234], [CHAVE_SEM_LINK, 0], [LP_FORA, 5]], MISTO, { unidade: "leads" }).nota).toBe(
        "Conta 1.234 de 1.239 leads. Fora da conta: 5 de LPs em outro site (o Plausible do projeto mede só lps.danilogato.com.br).",
      );
    });

    // QA da 18.111, Q6. Mutação: a nota só com taxa maior que zero.
    it("Total em 0%, com resultado fora da conta: a nota aparece", () => {
      expect(total([[LP_A, 0], [LP_B, 0], [CHAVE_SEM_LINK, 3]], MISTO)).toEqual({
        taxa: { valor: 0 },
        nota: 'Conta 0 de 3 ingressos únicos. Fora da conta: 3 da linha "Sem link resolvido" (não há página para medir).',
      });
    });

    // QA da 18.111, Q13. Mutação: só a última LP em outro site conta (`=` no lugar de `+=`).
    it("duas LPs em outro site: a soma das duas", () => {
      const outra = `${LP_FORA}-2`;
      const estado = estadoCom({
        porPagina: [
          { lpKey: LP_A, caminho: "/a", visitantes: 100 },
          { lpKey: LP_FORA, motivo: "fora_do_site", host: "outra.com.br" },
          { lpKey: outra, motivo: "fora_do_site", host: "outra.com.br" },
        ],
      });
      expect(total([[LP_A, 6], [LP_FORA, 5], [outra, 2]], estado)).toEqual({
        taxa: { valor: 5 },
        nota: `Conta 6 de 13 ingressos únicos. Fora da conta: 7 de LPs em outro site (o Plausible do projeto mede só ${SITE}).`,
      });
    });

    // Mutação M9: a nota aparecer sem nada de fora.
    it("nada de fora, ou linha de fora com resultado 0: sem nota", () => {
      expect(total([[LP_A, 4], [LP_B, 2]], MISTO)).toEqual({ taxa: { valor: 5 } });
      expect(total([[LP_A, 4], [LP_B, 2], [CHAVE_SEM_LINK, 0], [LP_FORA, 0]], MISTO)).toEqual({ taxa: { valor: 5 } });
    });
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
