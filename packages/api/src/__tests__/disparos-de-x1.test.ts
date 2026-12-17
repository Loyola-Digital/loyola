import { describe, expect, it } from "vitest";
import { modeloCasaComAEtapa, montarDisparos } from "../utils/disparos-de-x1.js";
import type { ChaveDaEtapa } from "../services/funnel-match-code.js";

const CHAVE: ChaveDaEtapa = { codigo: "dgpg05", sufixo: null, origem: "etapa" };
const SEM_CODIGO: ChaveDaEtapa = { codigo: null, sufixo: null, origem: "nenhuma" };

const analitico = (over = {}) => ({
  enviadas: 100,
  entregues: 95,
  lidas: 50,
  cliques: 10,
  cliquesUnicos: 9,
  custo: 6,
  custoPorClique: 0.6,
  botoes: ["GARANTIR AGORA"],
  ...over,
});

const base = {
  modelos: [
    {
      id: "T1",
      name: "dgpg05_imersao",
      botao: { texto: "GARANTIR AGORA", url: "https://links.danilogato.com.br/11olL" },
    },
  ],
  analitico: new Map([["T1", analitico()]]),
  utmPorModelo: new Map([
    ["T1", { estado: "ok" as const, campaign: "dgpg05", term: "alunos-antigos" }],
  ]),
  vendas: [{ chave: "TX1|Curso", termo: "alunos-antigos", bruto: 297 }],
  faltaColunaDeTermo: false,
  chave: CHAVE,
};

// A Meta recusa hífen em nome de modelo, mas o código do funil é escrito com
// hífen. Sem apagar os separadores, nenhum disparo casaria com nenhuma etapa —
// foi o que escondeu os 1.012 envios do `dgpg06_x1alu01_alunos` em 17/12/2026.
describe("modeloCasaComAEtapa", () => {
  it("casa dg-pg06 com dgpg06_x1alu01_alunos", () => {
    expect(
      modeloCasaComAEtapa("dgpg06_x1alu01_alunos", {
        codigo: "dg-pg06",
        sufixo: null,
        origem: "etapa",
      }),
    ).toBe(true);
  });

  // O caso que deixava a etapa de Vendas em branco: nome de modelo não carrega
  // `vendas-principal` (é rótulo de campanha da Meta), então exigir o sufixo
  // reprovava TODO modelo do funil.
  it("o sufixo de fase não é exigido do nome do modelo", () => {
    expect(
      modeloCasaComAEtapa("dgpg06_x1alu01_alunos", {
        codigo: "dg-pg06",
        sufixo: "vendas-principal",
        origem: "funil-com-fase",
      }),
    ).toBe(true);
  });

  it("código mais específico na etapa continua recortando", () => {
    const chave: ChaveDaEtapa = { codigo: "dgpg06_x1rc", sufixo: null, origem: "etapa" };
    expect(modeloCasaComAEtapa("dgpg06_x1rc01_rec_carrinho_1", chave)).toBe(true);
    expect(modeloCasaComAEtapa("dgpg06_x1alu01_alunos", chave)).toBe(false);
  });

  it("outro funil não casa", () => {
    expect(
      modeloCasaComAEtapa("dgpg05_imersao", { codigo: "dg-pg06", sufixo: null, origem: "etapa" }),
    ).toBe(false);
  });
});

describe("montarDisparos", () => {
  it("casa a venda pelo utm_term e deriva custo por venda", () => {
    const r = montarDisparos(base);
    expect(r.linhas[0]).toMatchObject({ vendas: 1, faturamento: 297, custoPorVenda: 6 });
    expect(r.totais).toMatchObject({ enviadas: 100, vendas: 1, faturamento: 297 });
  });

  // Review Focus 1 — sem código, a aba não mostra o acervo da conta.
  it("etapa sem código não devolve linha nenhuma", () => {
    const r = montarDisparos({ ...base, chave: SEM_CODIGO });
    expect(r.linhas).toEqual([]);
    expect(r.vazio).toBe("sem-codigo");
  });

  it("modelo de outra campanha fica fora", () => {
    const r = montarDisparos({
      ...base,
      modelos: [{ id: "T1", name: "bbe_pr2_aviso", botao: null }],
      utmPorModelo: new Map([["T1", { estado: "sem-botao" as const }]]),
    });
    expect(r.linhas).toEqual([]);
    expect(r.vazio).toBe("sem-disparo");
  });

  it("sem botão, casa pelo nome do modelo e não mente venda", () => {
    const r = montarDisparos({
      ...base,
      modelos: [{ id: "T1", name: "dgpg05_aviso", botao: null }],
      utmPorModelo: new Map([["T1", { estado: "sem-botao" as const }]]),
    });
    // Review Focus 3 — "—", não 0.
    expect(r.linhas[0]).toMatchObject({
      vendas: null,
      faturamento: null,
      custoPorVenda: null,
      semVenda: "sem-botao",
    });
    expect(r.linhas[0].custo).toBe(6);
  });

  // Review Focus 4 — termo compartilhado: repete a linha, marca, e o total conta uma vez.
  it("dois disparos no mesmo termo repetem a venda e o total conta uma", () => {
    const r = montarDisparos({
      ...base,
      modelos: [
        { id: "T1", name: "dgpg05_a", botao: { texto: "B", url: "u1" } },
        { id: "T2", name: "dgpg05_b", botao: { texto: "B", url: "u2" } },
      ],
      analitico: new Map([
        ["T1", analitico()],
        ["T2", analitico({ custo: 4 })],
      ]),
      utmPorModelo: new Map([
        ["T1", { estado: "ok" as const, campaign: "dgpg05", term: "alunos-antigos" }],
        ["T2", { estado: "ok" as const, campaign: "dgpg05", term: "alunos-antigos" }],
      ]),
    });
    expect(r.linhas.map((l) => l.vendas)).toEqual([1, 1]);
    expect(r.linhas.map((l) => l.termoCompartilhadoCom)).toEqual([2, 2]);
    expect(r.totais.vendas).toBe(1);
    expect(r.totais.faturamento).toBe(297);
  });

  // Review Focus 5 — sem planilha não é tabela de zeros.
  it("sem planilha de vendas, toda linha diz por quê", () => {
    const r = montarDisparos({ ...base, vendas: null });
    expect(r.linhas[0]).toMatchObject({ vendas: null, semVenda: "sem-planilha" });
    expect(r.totais.vendas).toBeNull();
  });

  it("planilha sem coluna de termo é outro motivo", () => {
    const r = montarDisparos({ ...base, vendas: [], faltaColunaDeTermo: true });
    expect(r.linhas[0].semVenda).toBe("sem-coluna-de-termo");
  });

  it("modelo sem envio no período sai da tabela", () => {
    const r = montarDisparos({
      ...base,
      analitico: new Map([["T1", analitico({ enviadas: 0 })]]),
    });
    expect(r.linhas).toEqual([]);
  });

  it("casa o termo ignorando caixa e espaço", () => {
    const r = montarDisparos({
      ...base,
      vendas: [{ chave: "TX1|C", termo: " Alunos-Antigos ", bruto: 10 }],
    });
    expect(r.linhas[0].vendas).toBe(1);
  });

  // Destino com termo mas sem campanha não pode desaparecer em silêncio: cai no
  // nome do modelo, como quem não tem botão.
  it("destino com termo e sem utm_campaign casa pelo nome", () => {
    const r = montarDisparos({
      ...base,
      utmPorModelo: new Map([
        ["T1", { estado: "ok" as const, campaign: null, term: "alunos-antigos" }],
      ]),
    });
    expect(r.linhas).toHaveLength(1);
    expect(r.linhas[0].vendas).toBe(1);
  });

  it("destino sem utm_term entra na tabela sem venda", () => {
    const r = montarDisparos({
      ...base,
      utmPorModelo: new Map([["T1", { estado: "destino-sem-term" as const }]]),
    });
    expect(r.linhas[0]).toMatchObject({ vendas: null, semVenda: "destino-sem-term" });
  });
});
