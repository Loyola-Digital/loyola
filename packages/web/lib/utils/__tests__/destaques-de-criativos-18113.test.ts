/**
 * Story 18.113 — o lado web da seção "Criativos do funil": razões, os três
 * destaques, a ordem da tabela (T5, AC13 d, e, f, l) e o estado da seção
 * (T6, AC11, AC12). Cada teste diz a mutação que o derruba.
 */
import { describe, expect, it } from "vitest";
import type { CriativosDoFunilResposta, LinhaDoCriativo } from "@loyola-x/shared/src/criativos-do-funil";
import {
  MINIMOS_DOS_DESTAQUES,
  MOTIVO_SEM_ANUNCIO,
  MOTIVO_SEM_GASTO,
  MOTIVO_SEM_LEAD_SCORING,
  MOTIVO_SEM_LISTA_DE_LEADS,
  MOTIVO_SEM_PLANILHA_DE_VENDAS,
  ORDEM_INICIAL,
  cplDe,
  escolherDestaques,
  metricasDaLinha,
  motivoSemFaixas,
  ordenarLinhas,
  pctABDe,
  proximaOrdem,
  roasDe,
} from "../destaques-de-criativos";
import {
  DEMORA_DA_NOVA_TENTATIVA_MS,
  avisosDosCriativos,
  criativosHref,
  decidirCriativosDoFunil,
  deveTentarDeNovo,
  ecoBate,
  mostraCartaoDosCriativos,
  parametroDoPeriodo,
  podePedirOsCriativos,
  rotuloDaJanela,
  textosDaMetodologia,
} from "../criativos-do-funil";

const linha = (nome: string, s: Partial<LinhaDoCriativo> = {}): LinhaDoCriativo => ({
  chave: nome,
  nome,
  adIdRepresentante: `ad-${nome}`,
  anuncios: 1,
  campanhas: 1,
  investimento: 100,
  leads: 10,
  leadsComFaixa: 10,
  leadsAB: 5,
  vendas: 2,
  faturamento: 300,
  ...s,
});

const resposta = (r: Partial<CriativosDoFunilResposta> = {}): CriativosDoFunilResposta => ({
  janela: { preset: "dias", days: 30, inicio: "2025-11-01", fim: "2025-11-30" },
  primeiroDiaComGasto: "2025-09-01",
  motivo: null,
  linhas: [],
  naoIdentificado: { leads: 0, leadsComFaixa: 0, leadsAB: 0, vendas: 0, faturamento: 0 },
  total: { investimento: 0, leads: 0, leadsComFaixa: 0, leadsAB: 0, vendas: 0, faturamento: 0 },
  conciliacao: { gastoDasCampanhas: 0, gastoDosAnuncios: 0, diferenca: 0, fecha: true },
  fontes: { temLeadScoring: true, temVendas: true },
  avisos: {
    etapasSemPlanilhaDeLeads: [],
    etapasComFalhaNaPesquisa: [],
    planilhasSemColunaDeData: [],
    vendasSemEmail: 0,
    linhasSemData: 0,
    leadsDeOutrasOrigensPagas: 0,
    planilhasSemUtmSource: [],
  },
  metaAtualizadoEm: "2025-11-30T10:00:00.000Z",
  _cache: { hit: false, computedAt: "2025-11-30T15:00:00.000Z" },
  ...r,
});

const vencedor = (r: CriativosDoFunilResposta, tipo: "cpl" | "roas" | "ab") =>
  escolherDestaques(r).find((c) => c.tipo === tipo)!;

describe("Story 18.113 — razões (AC3)", () => {
  // Mutação: dividir por Leads (e não pelos leads com faixa).
  it("(d) o % A+B divide pelos leads COM FAIXA: 20 leads, 10 com faixa, 4 A+B → 40%", () => {
    expect(pctABDe({ leadsComFaixa: 10, leadsAB: 4 }, null)).toEqual({ valor: 40, motivo: null });
    const m = metricasDaLinha(linha("V", { leads: 20, leadsComFaixa: 10, leadsAB: 4 }), null);
    expect(m.pctAB.valor).toBe(40);
  });

  // Mutação: tratar 0/0 (ou investimento 0) como 0.
  it("(f) custo sem gasto: CPL e ROAS em '—' com o motivo, nunca R$ 0", () => {
    expect(cplDe({ investimento: 0, leads: 8 })).toEqual({ valor: null, motivo: MOTIVO_SEM_GASTO });
    expect(roasDe({ investimento: 0, faturamento: 500 })).toEqual({ valor: null, motivo: MOTIVO_SEM_GASTO });
    expect(cplDe({ investimento: 50, leads: 0 }).valor).toBeNull();
    expect(cplDe({ investimento: 50, leads: 5 })).toEqual({ valor: 10, motivo: null });
    expect(roasDe({ investimento: 50, faturamento: 100 })).toEqual({ valor: 2, motivo: null });
  });

  it("faturamento null (sem fonte de vendas) → ROAS e faturamento em '—' com o motivo do AC6", () => {
    const m = metricasDaLinha(linha("V", { faturamento: null }), null);
    expect(m.roas).toEqual({ valor: null, motivo: MOTIVO_SEM_PLANILHA_DE_VENDAS });
    expect(m.faturamento).toEqual({ valor: null, motivo: MOTIVO_SEM_PLANILHA_DE_VENDAS });
  });

  it("não identificado: investimento, CPL e ROAS em '—' (nunca ratear); faixas e vendas com número", () => {
    const m = metricasDaLinha({ leads: 4, leadsComFaixa: 2, leadsAB: 1, vendas: 1, faturamento: 47, investimento: null }, null);
    expect(m.investimento).toEqual({ valor: null, motivo: MOTIVO_SEM_ANUNCIO });
    expect(m.cpl.valor).toBeNull();
    expect(m.roas.valor).toBeNull();
    expect(m.pctAB.valor).toBe(50);
    expect(m.vendas).toBe(1);
  });

  it("sem Lead Scoring, ou com a pesquisa falhando: as colunas de faixa ficam em '—' com o motivo", () => {
    const sem = motivoSemFaixas(resposta({ fontes: { temLeadScoring: false, temVendas: true } }));
    expect(sem).toBe(MOTIVO_SEM_LEAD_SCORING);
    const falha = motivoSemFaixas(
      resposta({
        avisos: { ...resposta().avisos, etapasComFalhaNaPesquisa: [{ id: "g", nome: "Gratuita" }] },
      }),
    );
    expect(falha).toMatch(/Gratuita não pôde ser lida/);
    const m = metricasDaLinha(linha("V"), falha);
    expect(m.leadsComFaixa.valor).toBeNull();
    expect(m.pctAB.motivo).toBe(falha);
  });
});

describe("Story 18.113 — os três destaques (AC6)", () => {
  it("os mínimos da decisão do gestor numa constante só", () => {
    expect(MINIMOS_DOS_DESTAQUES).toEqual({ leadsParaCpl: 5, vendasParaRoas: 2, leadsComFaixaParaAB: 10 });
  });

  // Mutação: tirar o mínimo de leads do CPL.
  it("(e) CPL: 1 lead a R$ 2 não ganha; com 5 leads ganha", () => {
    const barato = linha("Barato", { investimento: 2, leads: 1 });
    const certo = linha("Certo", { investimento: 50, leads: 5 });
    expect(vencedor(resposta({ linhas: [barato, certo] }), "cpl").vencedor?.nome).toBe("Certo");
    expect(vencedor(resposta({ linhas: [barato, certo] }), "cpl").valor).toBe(10);
    expect(vencedor(resposta({ linhas: [barato, { ...barato, leads: 5, nome: "B5", chave: "B5" }] }), "cpl").vencedor?.nome).toBe("B5");
    const s = vencedor(resposta({ linhas: [barato] }), "cpl");
    expect(s.vencedor).toBeNull();
    expect(s.motivo).toBe("Nenhum no período: conta entre os criativos com 5 leads ou mais.");
  });

  // Mutação: tirar o mínimo de vendas do ROAS.
  it("(e) ROAS: 1 venda não disputa; 2 vendas disputam", () => {
    const uma = linha("Uma", { vendas: 1, faturamento: 5000, investimento: 100 });
    const duas = linha("Duas", { vendas: 2, faturamento: 300, investimento: 100 });
    expect(vencedor(resposta({ linhas: [uma, duas] }), "roas").vencedor?.nome).toBe("Duas");
    const s = vencedor(resposta({ linhas: [uma] }), "roas");
    expect(s.motivo).toBe("Nenhum no período: conta entre os criativos com 2 vendas ou mais.");
  });

  // Mutação: tirar o mínimo de leads com faixa do % A+B.
  it("(e) % A+B: 9 leads com faixa não disputa; 10 disputam", () => {
    const nove = linha("Nove", { leadsComFaixa: 9, leadsAB: 9 });
    const dez = linha("Dez", { leadsComFaixa: 10, leadsAB: 3 });
    const c = vencedor(resposta({ linhas: [nove, dez] }), "ab");
    expect(c.vencedor?.nome).toBe("Dez");
    expect(c.valor).toBe(30);
    expect(c.apoio).toBe("3 de 10 leads com faixa (10 leads no total)");
    expect(vencedor(resposta({ linhas: [nove] }), "ab").motivo).toBe(
      "Nenhum no período: conta entre os criativos com 10 leads com faixa ou mais.",
    );
  });

  // Mutação: deixar investimento 0 disputar o CPL.
  it("(f) criativo com leads e investimento 0 não disputa o CPL nem o ROAS", () => {
    const gratis = linha("Grátis", { investimento: 0, leads: 50, vendas: 5 });
    const pago = linha("Pago", { investimento: 500, leads: 5 });
    expect(vencedor(resposta({ linhas: [gratis, pago] }), "cpl").vencedor?.nome).toBe("Pago");
    expect(vencedor(resposta({ linhas: [gratis] }), "roas").vencedor).toBeNull();
  });

  // Mutação: tirar uma régua do desempate (o vencedor passa a depender da ordem).
  it("(l) desempate estável: mais leads, depois maior investimento, depois o nome — em qualquer ordem", () => {
    const a = linha("Alfa", { investimento: 50, leads: 5 }); // CPL 10
    const b = linha("Beta", { investimento: 100, leads: 10 }); // CPL 10, mais leads
    const c = linha("Gama", { investimento: 100, leads: 10 }); // empata com Beta em tudo, menos o nome
    for (const ordem of [[a, b, c], [c, b, a], [b, c, a], [a, c, b]]) {
      expect(vencedor(resposta({ linhas: ordem }), "cpl").vencedor?.nome).toBe("Beta");
    }
    const x = linha("Xis", { vendas: 2, faturamento: 200, investimento: 100 });
    const y = linha("Ypsilon", { vendas: 4, faturamento: 400, investimento: 200 });
    const z = linha("Zeta", { vendas: 4, faturamento: 300, investimento: 150 });
    for (const ordem of [[x, y, z], [z, y, x], [y, x, z]]) {
      // Os três com ROAS 2: mais vendas (Y e Z); depois o maior investimento (Y).
      expect(vencedor(resposta({ linhas: ordem }), "roas").vencedor?.nome).toBe("Ypsilon");
    }
    const p = linha("Pi", { leadsComFaixa: 20, leadsAB: 10, investimento: 10 });
    const q = linha("Qui", { leadsComFaixa: 20, leadsAB: 10, investimento: 10 });
    for (const ordem of [[p, q], [q, p]]) {
      expect(vencedor(resposta({ linhas: ordem }), "ab").vencedor?.nome).toBe("Pi");
    }
  });

  // No CPL, a contagem e o investimento andam juntos (CPL igual ⇒ mais leads = mais gasto).
  // No ROAS e no % A+B não: aqui cada régua decide sozinha.
  // Mutação: tirar a contagem do desempate (venceria o de maior investimento).
  it("(l) no ROAS e no % A+B, a contagem vem antes do investimento", () => {
    const maisVendas = linha("Zulu", { vendas: 4, faturamento: 200, investimento: 100 });
    const maisGasto = linha("Alfa", { vendas: 2, faturamento: 300, investimento: 150 });
    for (const ordem of [[maisVendas, maisGasto], [maisGasto, maisVendas]]) {
      expect(vencedor(resposta({ linhas: ordem }), "roas").vencedor?.nome).toBe("Zulu");
    }
    const maisFaixa = linha("Zulu", { leadsComFaixa: 20, leadsAB: 10, investimento: 10 });
    const maisGastoAB = linha("Alfa", { leadsComFaixa: 10, leadsAB: 5, investimento: 500 });
    for (const ordem of [[maisFaixa, maisGastoAB], [maisGastoAB, maisFaixa]]) {
      expect(vencedor(resposta({ linhas: ordem }), "ab").vencedor?.nome).toBe("Zulu");
    }
  });

  // Mutação: tirar o investimento do desempate (venceria o nome em ordem alfabética).
  it("(l) mesma métrica e mesma contagem: vence o maior investimento, e só depois o nome", () => {
    const menor = linha("Alfa", { vendas: 2, faturamento: 200, investimento: 100 });
    const maior = linha("Zulu", { vendas: 2, faturamento: 400, investimento: 200 });
    for (const ordem of [[menor, maior], [maior, menor]]) {
      expect(vencedor(resposta({ linhas: ordem }), "roas").vencedor?.nome).toBe("Zulu");
    }
  });

  it("sem a fonte: ROAS e % A+B dizem o que conectar; sem lista de leads, CPL também", () => {
    const r = resposta({ linhas: [linha("V")], fontes: { temLeadScoring: false, temVendas: false } });
    expect(vencedor(r, "roas").motivo).toBe(MOTIVO_SEM_PLANILHA_DE_VENDAS);
    expect(vencedor(r, "ab").motivo).toBe(MOTIVO_SEM_LEAD_SCORING);
    expect(vencedor(resposta({ linhas: [linha("V")], motivo: "sem_leads" }), "cpl").motivo).toBe(MOTIVO_SEM_LISTA_DE_LEADS);
  });

  it("linhas de apoio do CPL e do ROAS", () => {
    const v = linha("V", { investimento: 1234.5, leads: 10, vendas: 3, faturamento: 4000 });
    const r = resposta({ linhas: [v] });
    expect(vencedor(r, "cpl").apoio).toMatch(/^10 leads · R\$\s1\.234,50$/);
    expect(vencedor(r, "roas").apoio).toMatch(/^3 vendas · R\$\s4\.000,00$/);
  });
});

describe("Story 18.113 — a ordem da tabela (AC7)", () => {
  it("começa pelo investimento, do maior; custo começa do menor; clicar de novo inverte", () => {
    expect(ORDEM_INICIAL).toEqual({ coluna: "investimento", direcao: "desc" });
    expect(proximaOrdem(ORDEM_INICIAL, "cpl")).toEqual({ coluna: "cpl", direcao: "asc" });
    expect(proximaOrdem({ coluna: "cpl", direcao: "asc" }, "cpl")).toEqual({ coluna: "cpl", direcao: "desc" });
    expect(proximaOrdem(ORDEM_INICIAL, "investimento")).toEqual({ coluna: "investimento", direcao: "asc" });
    expect(proximaOrdem(ORDEM_INICIAL, "roas")).toEqual({ coluna: "roas", direcao: "desc" });
  });

  // Mutação: deixar o "—" seguir a direção (ele subiria no CPL crescente invertido).
  it("'—' vai sempre para o fim, nas duas direções", () => {
    const semGasto = linha("Sem gasto", { investimento: 0, leads: 3 });
    const caro = linha("Caro", { investimento: 300, leads: 3 });
    const barato = linha("Barato", { investimento: 30, leads: 3 });
    const nomes = (ls: LinhaDoCriativo[]) => ls.map((l) => l.nome);
    expect(nomes(ordenarLinhas([semGasto, caro, barato], { coluna: "cpl", direcao: "asc" }, null))).toEqual(["Barato", "Caro", "Sem gasto"]);
    expect(nomes(ordenarLinhas([semGasto, caro, barato], { coluna: "cpl", direcao: "desc" }, null))).toEqual(["Caro", "Barato", "Sem gasto"]);
    expect(nomes(ordenarLinhas([barato, caro], { coluna: "nome", direcao: "asc" }, null))).toEqual(["Barato", "Caro"]);
  });
});

describe("Story 18.113 — o estado da seção (AC11, AC12)", () => {
  const ok = resposta({ linhas: [linha("V")] });
  const erro = (status: number, mensagem: string, body?: unknown) => Object.assign(new Error(mensagem), { status, body });

  // Mutação: aceitar a resposta sem conferir o eco (a API antiga ignora `periodo`).
  it("(t) eco da janela ausente ou diferente → '—' na seção inteira, com as duas janelas", () => {
    expect(ecoBate(ok.janela, 30)).toBe(true);
    expect(ecoBate(ok.janela, 7)).toBe(false);
    expect(ecoBate(ok.janela, "lancamento")).toBe(false);
    expect(ecoBate(undefined, 30)).toBe(false);
    const diferente = decidirCriativosDoFunil({ papel: "admin", dados: ok, erro: null, pedido: "lancamento" });
    expect(diferente).toEqual({
      tipo: "sem",
      motivo: 'A tela pediu "Lançamento inteiro", e a API respondeu para "Últimos 30 dias (01/11 a 30/11)". A seção fica em branco até as duas janelas baterem.',
    });
    const semEco = decidirCriativosDoFunil({
      papel: "admin",
      dados: { ...ok, janela: undefined } as unknown as CriativosDoFunilResposta,
      erro: null,
      pedido: 30,
    });
    expect(semEco.tipo).toBe("sem");
    expect(semEco.tipo === "sem" && semEco.motivo).toMatch(/não disse para qual janela/);
    expect(decidirCriativosDoFunil({ papel: "admin", dados: ok, erro: null, pedido: 30 })).toEqual({ tipo: "ok", dados: ok });
  });

  it("(k) a ordem dos motivos: API atrás vem primeiro; sem campanhas e sem conta da Meta seguram a seção; sem leads segue", () => {
    expect(decidirCriativosDoFunil({ papel: "admin", dados: undefined, erro: erro(404, "Not Found"), pedido: 30 })).toEqual({
      tipo: "sem",
      motivo: expect.stringMatching(/^A API ainda não tem as rotas de criativos do funil/),
    });
    const semCampanhas = resposta({ motivo: "sem_campanhas" });
    expect(decidirCriativosDoFunil({ papel: "admin", dados: semCampanhas, erro: null, pedido: 30 })).toEqual({
      tipo: "sem",
      motivo: "Nenhuma campanha ligada a este funil ou às etapas dele.",
      dados: semCampanhas,
    });
    // Eco errado com motivo: o eco vem antes (motivo 2 antes do 3).
    expect(
      decidirCriativosDoFunil({ papel: "admin", dados: semCampanhas, erro: null, pedido: 7 }).tipo === "sem" &&
        (decidirCriativosDoFunil({ papel: "admin", dados: semCampanhas, erro: null, pedido: 7 }) as { motivo: string }).motivo,
    ).toMatch(/^A tela pediu/);
    expect(decidirCriativosDoFunil({ papel: "admin", dados: resposta({ motivo: "sem_conta_meta" }), erro: null, pedido: 30 }).tipo).toBe("sem");
    expect(decidirCriativosDoFunil({ papel: "admin", dados: resposta({ motivo: "sem_leads" }), erro: null, pedido: 30 }).tipo).toBe("ok");
    expect(decidirCriativosDoFunil({ papel: null, dados: ok, erro: null, pedido: 30 })).toEqual({ tipo: "carregando" });
    expect(decidirCriativosDoFunil({ papel: "admin", dados: undefined, erro: null, pedido: 30 })).toEqual({ tipo: "carregando" });
  });

  it("503: falha de leitura diz a etapa; 'calculando' depois da nova tentativa pede para tentar de novo", () => {
    expect(
      decidirCriativosDoFunil({
        papel: "admin",
        dados: undefined,
        erro: erro(503, "x", { error: "x", motivo: "falha_leitura", fonte: "Carrinho" }),
        pedido: 30,
      }),
    ).toEqual({ tipo: "sem", motivo: "Não foi possível ler as planilhas da etapa Carrinho. Nenhum número parcial é mostrado." });
    expect(
      decidirCriativosDoFunil({ papel: "admin", dados: undefined, erro: erro(503, "x", { motivo: "calculando" }), pedido: 30 }),
    ).toEqual({ tipo: "sem", motivo: "A conta ainda está sendo feita na API. Tente de novo em instantes." });
  });

  // Mutação: tentar de novo em qualquer erro, mais de uma vez, ou nunca.
  it("a nova tentativa: só o 503 'calculando', uma vez, depois de 10 s", () => {
    expect(DEMORA_DA_NOVA_TENTATIVA_MS).toBe(10_000);
    expect(deveTentarDeNovo(0, erro(503, "x", { motivo: "calculando" }))).toBe(true);
    expect(deveTentarDeNovo(1, erro(503, "x", { motivo: "calculando" }))).toBe(false);
    expect(deveTentarDeNovo(0, erro(503, "x", { motivo: "falha_leitura", fonte: "Paga" }))).toBe(false);
    expect(deveTentarDeNovo(0, erro(500, "x", { motivo: "calculando" }))).toBe(false);
    expect(deveTentarDeNovo(0, erro(404, "Not Found"))).toBe(false);
  });

  // Mutação: mostrar o cartão no perpétuo, para o convidado, ou enquanto o papel carrega.
  it("o cartão do hub: só no lançamento, nunca para o convidado; o convidado não pede", () => {
    expect(mostraCartaoDosCriativos("launch", "admin")).toBe(true);
    expect(mostraCartaoDosCriativos("launch", "member")).toBe(true);
    expect(mostraCartaoDosCriativos("launch", "guest")).toBe(false);
    expect(mostraCartaoDosCriativos("launch", null)).toBe(false);
    expect(mostraCartaoDosCriativos("perpetual", "admin")).toBe(false);
    expect(mostraCartaoDosCriativos("mobile", "admin")).toBe(false);
    expect(podePedirOsCriativos("guest")).toBe(false);
    expect(podePedirOsCriativos(null)).toBe(false);
    expect(podePedirOsCriativos("admin")).toBe(true);
    expect(decidirCriativosDoFunil({ papel: "guest", dados: ok, erro: null, pedido: 30 })).toEqual({ tipo: "convidado" });
    expect(criativosHref("p", "f")).toBe("/projects/p/funnels/f/criativos");
  });

  it("o pedido e o rótulo da janela (AC1)", () => {
    expect(parametroDoPeriodo(30)).toBe("days=30");
    expect(parametroDoPeriodo("lancamento")).toBe("periodo=lancamento");
    expect(rotuloDaJanela({ preset: "dias", days: 30, inicio: "2026-11-11", fim: "2026-12-10" })).toBe(
      "Últimos 30 dias (11/11 a 10/12)",
    );
    expect(rotuloDaJanela({ preset: "lancamento", days: null, inicio: "2025-09-01", fim: "2025-11-30" })).toBe(
      "Lançamento inteiro (01/09/25 a 30/11/25)",
    );
  });
});

describe("Story 18.113 — avisos e metodologia (AC8, AC10, AC11, Q1, Q5)", () => {
  // Mutação: esconder o aviso da conciliação, das etapas sem planilha ou das planilhas sem origem.
  it("os avisos acima da tabela", () => {
    const r = resposta({
      motivo: "sem_leads",
      conciliacao: { gastoDasCampanhas: 245, gastoDosAnuncios: 220, diferenca: 25, fecha: false },
      avisos: {
        ...resposta().avisos,
        etapasSemPlanilhaDeLeads: [{ id: "g", nome: "Gratuita" }],
        planilhasSemUtmSource: ["Leads LP"],
      },
    });
    const avisos = avisosDosCriativos(r);
    expect(avisos).toContain(MOTIVO_SEM_LISTA_DE_LEADS);
    expect(avisos).toContain("Sem planilha de leads, estas etapas não contam leads aqui: Gratuita.");
    expect(avisos).toContain(
      "Sem a coluna de origem (utm_source) mapeada, estas planilhas não contam leads pagos aqui: Leads LP.",
    );
    expect(avisos.some((a) => /^O gasto por anúncio não fecha com o das campanhas: faltam R\$\s25,00\.$/.test(a))).toBe(true);
    expect(avisosDosCriativos(resposta())).toEqual([]);
  });

  it("a metodologia traz os números: vendas sem e-mail, leads de outras origens, mínimos e etapas sem planilha", () => {
    const r = resposta({
      avisos: {
        ...resposta().avisos,
        vendasSemEmail: 3,
        leadsDeOutrasOrigensPagas: 2,
        etapasSemPlanilhaDeLeads: [{ id: "a", nome: "Aplicação" }],
      },
    });
    const t = textosDaMetodologia(r).join("\n");
    expect(t).toMatch(/3 vendas sem e-mail ficaram fora no período/);
    expect(t).toMatch(/2 pessoas com lead pago de outra origem/);
    expect(t).toMatch(/5 leads ou mais e investimento; Maior ROAS, 2 vendas ou mais/);
    expect(t).toMatch(/não para o anúncio do clique no checkout/);
    expect(t).toMatch(/vale o primeiro ingresso dela/);
    expect(t).toMatch(/estas etapas não contam leads aqui: Aplicação/);
  });
});
