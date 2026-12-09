import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { computeCreativeSalesMetrics } from "../utils/creative-sales-metrics.js";
import {
  COLUNAS_DAS_FAIXAS,
  contarFaixasDosUnicos,
  estadoDasFaixasPorLp,
  somarFaixasPorChave,
  type FaixasDaLinha,
} from "../utils/faixas-por-lp.js";
import type { RespostaComFaixa } from "../utils/faixas-por-dia.js";
import { montarLpPorAnuncio, type LinhaDeAnuncio } from "../utils/lp-por-anuncio.js";

/**
 * Story 18.107 — Faixa A+B, Faixa C e Faixa D por LP (Captação Paga).
 *
 * As pessoas da faixa são os únicos do "Ing. Únicos" da linha (AC1), a faixa é
 * a do Lead Scoring (AC2), e em toda linha `A+B + C + D ≤ Ing. Únicos` (AC4).
 * Cada bloco diz a mutação que o derruba.
 */

// Colunas da planilha de vendas da fixture.
const IDX = { date: 0, utmContent: 1, bruto: 2, tx: 3, product: 4, email: 5, liquido: -1 };

// Os casos do AC8 (a): order bump, recompra, venda sem `co=`, sem e-mail, retry e valor 0.
const VENDAS: string[][] = [
  ["01/09/2026", "111", "100", "tx1", "Ingresso", "ana@x.com"], // captura antiga da Ana (LPA)
  ["05/09/2026", "222", "100", "tx2", "Ingresso", "ana@x.com"], // recompra mais recente (LPB) → dona do único
  ["05/09/2026", "222", "30", "tx2", "Order Bump", "ana@x.com"], // order bump: total, não único
  ["03/09/2026", "", "100", "tx3", "Ingresso", "bia@x.com"], // orgânica: sem co=, fora de tudo
  ["04/09/2026", "111", "100", "tx4", "Ingresso", ""], // sem e-mail → único avulso
  ["04/09/2026", "111", "100", "tx4", "Ingresso", ""], // retry do gateway (mesmo tx + produto)
  ["02/09/2026", "333", "100", "tx5", "Ingresso", " CAIO@X.com "], // anúncio fora da etapa
  ["06/09/2026", "111", "0", "tx6", "Ingresso", "dani@x.com"], // sem valor: não é venda
  ["02/09/2026", "111", "100", "tx7", "Ingresso", "eva@x.com"], // única captura da Eva (LPA)
];
const ORDER_BUMP = ["Order Bump"];

const objeto = (m: ReadonlyMap<string, unknown>) => Object.fromEntries([...m].sort(([a], [b]) => a.localeCompare(b)));

function resposta(email: string, faixa: string | null, telefone = ""): RespostaComFaixa {
  return { email, telefone, faixa };
}

// Anúncios das campanhas da etapa (`campaignByAdId` da rota): 111 → LPA hot, 222 → LPB cold.
const CAMPANHA_DO_ANUNCIO = new Map([
  ["111", "cap-lpa-hot"],
  ["222", "cap-lpb-cold"],
]);
const temLinha = (adId: string) => CAMPANHA_DO_ANUNCIO.has(adId);
const chaveDoRotulo = (adId: string) => {
  const c = CAMPANHA_DO_ANUNCIO.get(adId);
  if (!c) return null;
  const lp = c.match(/lp([a-z])/)![1].toUpperCase();
  return `LP${lp}__${c.includes("hot") ? "hot" : "cold"}`;
};

describe("Story 18.107 — AC8 (a): computeCreativeSalesMetrics estendida devolve os mesmos quatro mapas", () => {
  // Reversão: trocar o `newer` do dedup (ex.: manter a PRIMEIRA captura) leva o
  // único da Ana para o 111 e derruba `ingressosUnicosByAdId`/`revenueUnicoByAdId`.
  it("fixture dos casos: os quatro mapas de antes, valor a valor", () => {
    const m = computeCreativeSalesMetrics(VENDAS, IDX, ORDER_BUMP);
    expect(objeto(m.ingressosTotaisByAdId)).toEqual({ "111": 3, "222": 2, "333": 1 });
    expect(objeto(m.revenueTotalByAdId)).toEqual({ "111": 300, "222": 130, "333": 100 });
    expect(objeto(m.ingressosUnicosByAdId)).toEqual({ "111": 2, "222": 1, "333": 1 });
    expect(objeto(m.revenueUnicoByAdId)).toEqual({ "111": 200, "222": 100, "333": 100 });
  });

  it("o mapa novo sai da MESMA decisão: e-mail → anúncio do único; avulso fora", () => {
    const m = computeCreativeSalesMetrics(VENDAS, IDX, ORDER_BUMP);
    expect(objeto(m.adIdDoUnicoPorEmail)).toEqual({ "ana@x.com": "222", "caio@x.com": "333", "eva@x.com": "111" });
    // Por anúncio: e-mails + avulsos = Ing. Únicos (o avulso do 111 é o +1).
    const porAnuncio = new Map<string, number>();
    for (const adId of m.adIdDoUnicoPorEmail.values()) porAnuncio.set(adId, (porAnuncio.get(adId) ?? 0) + 1);
    expect(objeto(porAnuncio)).toEqual({ "111": 1, "222": 1, "333": 1 });
  });

  // Fixture real da 18.85 (bbe-pr2, 27 linhas). Valores medidos com a função do
  // `main` (487832b9) ANTES da extensão — a extensão não pode mexer neles.
  it("fixture real bbe-pr2: os quatro mapas iguais aos do main", () => {
    const fx = JSON.parse(
      readFileSync(new URL("./fixtures/bbe-pr2-vendas-janela.json", import.meta.url), "utf-8"),
    ) as { rows: string[][] };
    const m = computeCreativeSalesMetrics(fx.rows, IDX, []);
    const esperado = JSON.parse(
      readFileSync(new URL("./fixtures/bbe-pr2-quatro-mapas-18107.json", import.meta.url), "utf-8"),
    ) as Record<string, Record<string, number>>;
    expect(objeto(m.ingressosTotaisByAdId)).toEqual(esperado.ingressosTotaisByAdId);
    expect(objeto(m.ingressosUnicosByAdId)).toEqual(esperado.ingressosUnicosByAdId);
    expect(objeto(m.revenueTotalByAdId)).toEqual(esperado.revenueTotalByAdId);
    expect(objeto(m.revenueUnicoByAdId)).toEqual(esperado.revenueUnicoByAdId);
    // Coerência: cada único com e-mail aponta para um anúncio que tem único.
    for (const adId of m.adIdDoUnicoPorEmail.values()) expect(m.ingressosUnicosByAdId.get(adId)).toBeGreaterThan(0);
  });
});

describe("Story 18.107 — AC8 (b): a pessoa vai à linha do único (captura mais recente com co=)", () => {
  const m = computeCreativeSalesMetrics(VENDAS, IDX, ORDER_BUMP);

  // Reversão: usar a primeira captura (ou a regra de `atribuirVendasAosAnuncios`)
  // põe a Ana no 111 (LPA) e o teste cai.
  it("Ana: captura antiga na LPA, recompra na LPB → conta na LPB; Eva (só LPA) → LPA", () => {
    const r = contarFaixasDosUnicos([resposta("ana@x.com", "A"), resposta("eva@x.com", "D")], m.adIdDoUnicoPorEmail, temLinha);
    expect(objeto(r.porAnuncio)).toEqual({ "111": { ab: 0, c: 0, d: 1 }, "222": { ab: 1, c: 0, d: 0 } });
  });

  it("modo rótulo: soma por LP×temperatura pela cadeia anúncio → campanha → LP", () => {
    const r = contarFaixasDosUnicos([resposta("ana@x.com", "A"), resposta("eva@x.com", "B")], m.adIdDoUnicoPorEmail, temLinha);
    expect(objeto(somarFaixasPorChave(r.porAnuncio, chaveDoRotulo))).toEqual({
      LPA__hot: { ab: 1, c: 0, d: 0 },
      LPB__cold: { ab: 1, c: 0, d: 0 },
    });
  });

  it("modo URL: a faixa entra no anúncio de `lpPorAnuncio`, ao lado do Ing. Únicos", () => {
    const r = contarFaixasDosUnicos([resposta("ana@x.com", "A")], m.adIdDoUnicoPorEmail, temLinha);
    const linhas: LinhaDeAnuncio[] = [
      { ad_id: "111", campaign_id: "c1", campaign_name: "cap-lpa-hot", spend: "10", actions: [] },
      { ad_id: "222", campaign_id: "c2", campaign_name: "cap-lpb-cold", spend: "10", actions: [] },
    ];
    const lp = montarLpPorAnuncio({
      anuncios: linhas,
      campanhas: [],
      campanhasPermitidas: [],
      links: new Map(),
      vendas: { vendas: new Map(), ingressos: m },
      faixas: r.porAnuncio,
    });
    const porId = Object.fromEntries(lp.anuncios.map((a) => [a.adId, { unicos: a.ingressosUnicos, faixas: a.faixas }]));
    expect(porId).toEqual({
      "111": { unicos: 2, faixas: undefined },
      "222": { unicos: 1, faixas: { ab: 1, c: 0, d: 0 } },
    });
  });

  it("a primeira resposta da pessoa vence; faixa fora de A/B/C/D não conta", () => {
    const r = contarFaixasDosUnicos(
      [resposta("ANA@x.com ", "C"), resposta("ana@x.com", "A"), resposta("eva@x.com", "E")],
      m.adIdDoUnicoPorEmail,
      temLinha,
    );
    expect(objeto(r.porAnuncio)).toEqual({ "222": { ab: 0, c: 1, d: 0 } });
    expect(r).toMatchObject({ respostas: 3, casadas: 3, semLinha: 0 });
  });
});

describe("Story 18.107 — AC8 (c): quem a tabela não põe em LP fica fora das faixas e conta no cabeçalho", () => {
  const m = computeCreativeSalesMetrics(VENDAS, IDX, ORDER_BUMP);

  // Reversão: contar a resposta de quem não tem único (ou de anúncio fora da
  // etapa) em alguma linha derruba `porAnuncio` e `semLinha`.
  it("Bia (venda sem co=), Caio (anúncio fora da etapa) e quem só tem telefone → semLinha", () => {
    const r = contarFaixasDosUnicos(
      [
        resposta("bia@x.com", "A"),
        resposta("caio@x.com", "B"),
        resposta("", "A", "(11) 99999-8888"),
        resposta("", "A", ""), // sem identificador: nem resposta conta
        resposta("ana@x.com", "D"),
      ],
      m.adIdDoUnicoPorEmail,
      temLinha,
    );
    expect(objeto(r.porAnuncio)).toEqual({ "222": { ab: 0, c: 0, d: 1 } });
    expect(r).toMatchObject({ respostas: 4, casadas: 1, semLinha: 3 });
  });
});

describe("Story 18.107 — AC8 (f): invariante A+B + C + D ≤ Ing. Únicos em cada linha", () => {
  // Reversão: contar cada RESPOSTA (e não a pessoa) põe 2 na linha da Ana,
  // acima do 1 ingresso único dela.
  it("por anúncio (modo URL) e por LP×temperatura (modo rótulo), com respostas repetidas", () => {
    const m = computeCreativeSalesMetrics(VENDAS, IDX, ORDER_BUMP);
    const respostas = [
      resposta("ana@x.com", "A"),
      resposta("ana@x.com", "A"),
      resposta("eva@x.com", "C"),
      resposta("eva@x.com", "B"),
      resposta("caio@x.com", "A"),
      resposta("bia@x.com", "D"),
    ];
    const r = contarFaixasDosUnicos(respostas, m.adIdDoUnicoPorEmail, temLinha);
    const soma = (f: FaixasDaLinha) => f.ab + f.c + f.d;
    for (const [adId, f] of r.porAnuncio) expect(soma(f)).toBeLessThanOrEqual(m.ingressosUnicosByAdId.get(adId) ?? 0);

    const unicosPorChave = new Map<string, number>();
    for (const [adId, n] of m.ingressosUnicosByAdId) {
      const k = chaveDoRotulo(adId);
      if (k) unicosPorChave.set(k, (unicosPorChave.get(k) ?? 0) + n);
    }
    for (const [k, f] of somarFaixasPorChave(r.porAnuncio, chaveDoRotulo)) {
      expect(soma(f)).toBeLessThanOrEqual(unicosPorChave.get(k) ?? 0);
    }
    expect(soma(r.porAnuncio.get("222")!)).toBe(1);
  });
});

describe("Story 18.107 — AC5: o estado das faixas por LP", () => {
  const base = { ehPaga: true, leadScoringConectado: true, atribuicaoRodou: true, pesquisaLida: true };

  // Reversão: trocar a ordem dos `if` muda o motivo mostrado quando dois faltam.
  it("na ordem do critério: Lead Scoring → atribuição → leitura → ok", () => {
    expect(estadoDasFaixasPorLp(base)).toBe("ok");
    expect(estadoDasFaixasPorLp({ ...base, leadScoringConectado: false, atribuicaoRodou: false })).toBe("sem_lead_scoring");
    expect(estadoDasFaixasPorLp({ ...base, atribuicaoRodou: false, pesquisaLida: false })).toBe("sem_atribuicao");
    expect(estadoDasFaixasPorLp({ ...base, pesquisaLida: false })).toBe("falha_pesquisa");
    expect(estadoDasFaixasPorLp({ ...base, ehPaga: false })).toBe("nao_se_aplica");
  });

  it("as colunas no topo são as da Dados diários (a web separa a API antiga por elas)", () => {
    expect([...COLUNAS_DAS_FAIXAS]).toEqual(["ab", "c", "d"]);
  });
});

describe("Story 18.107 — AC8 (i): nenhum dado pessoal cru na resposta", () => {
  // Reversão: pôr o mapa `adIdDoUnicoPorEmail` (ou a resposta da pesquisa) no
  // payload — o e-mail aparece no JSON.
  it("as contagens e o anúncio montado não carregam e-mail nem telefone", () => {
    const m = computeCreativeSalesMetrics(VENDAS, IDX, ORDER_BUMP);
    const r = contarFaixasDosUnicos(
      [resposta("ana@x.com", "A", "(11) 99999-8888"), resposta("eva@x.com", "D")],
      m.adIdDoUnicoPorEmail,
      temLinha,
    );
    const lp = montarLpPorAnuncio({
      anuncios: [{ ad_id: "222", campaign_id: "c2", campaign_name: "cap-lpb-cold", spend: "1", actions: [] }],
      campanhas: [],
      campanhasPermitidas: [],
      links: new Map(),
      vendas: { vendas: new Map(), ingressos: m },
      faixas: r.porAnuncio,
    });
    const json = JSON.stringify({
      faixasPorLp: { colunas: COLUNAS_DAS_FAIXAS, respostas: r.respostas, casadas: r.casadas, semLinha: r.semLinha },
      porAnuncio: objeto(r.porAnuncio),
      lpPorAnuncio: lp,
    });
    expect(json).not.toMatch(/@|99999|8888/);
  });

  it("na rota, o payload leva `faixasPorLp` (contagens) e nunca o mapa de e-mails nem as respostas", () => {
    const rota = readFileSync(new URL("../routes/stage-creative-performance.ts", import.meta.url), "utf-8");
    const payload = rota.slice(rota.indexOf("const payload = {"), rota.indexOf("// Grava no cache (upsert)"));
    expect(payload).toMatch(/\bfaixasPorLp,/);
    expect(payload).not.toMatch(/adIdDoUnicoPorEmail|pesquisaDaEtapa|respostas:/);
  });
});

describe("Story 18.107 — fio da rota", () => {
  const rota = readFileSync(new URL("../routes/stage-creative-performance.ts", import.meta.url), "utf-8");
  const leadScoring = readFileSync(new URL("../routes/lead-scoring.ts", import.meta.url), "utf-8");

  // Reversão: contar as faixas pela atribuição de vendas (18.104) ou por outro
  // universo de anúncios que não o do `addUniqueToLp`.
  it("as faixas saem do único de computeCreativeSalesMetrics, no universo do Ing. Únicos", () => {
    expect(rota).toMatch(
      /contarFaixasDosUnicos\(\s*pesquisaDaEtapa\.respostas,\s*creativeSaleMetrics\.adIdDoUnicoPorEmail,\s*\(adId\) => campaignByAdId\.has\(adId\),/,
    );
    expect(rota).toMatch(/faixas: faixasPorAnuncio,/);
  });

  // Reversão: a tabela de LPs lendo a coluna "Faixa" da pesquisa (C3) ou a rota
  // faixas-por-dia com uma classificação própria.
  it("AC2: a mesma leitura classificada nas duas tabelas (respostasComFaixaDaEtapa)", () => {
    expect(rota).toMatch(/respostasComFaixaDaEtapa\(fastify\.db, stageId, funnel\.projectId\)/);
    expect(leadScoring).toMatch(/const leitura = await respostasComFaixaDaEtapa\(fastify\.db, params\.data\.stageId/);
    expect(leadScoring.match(/classificarLeads\(/g)?.length).toBeGreaterThan(0);
  });

  it("AC7: a chave do cache subiu (payload novo)", () => {
    expect(rota).toMatch(/VERSAO_DO_CACHE_CREATIVE_PERFORMANCE = "v10"/);
  });
});
