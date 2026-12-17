import { describe, expect, it } from "vitest";
import {
  aplicarOcultos,
  modeloCasaComAEtapa,
  montarDisparos,
  semCamposInternos,
  termoNoNomeDoModelo,
} from "../utils/disparos-de-x1.js";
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

// Regra 8 — o caso real: 3 vendas com `utm_term=x1alu01` ficavam "—" porque o
// modelo `dgpg06_x1alu01_alunos` não tem botão de URL para o Switchy resolver.
describe("termoNoNomeDoModelo", () => {
  it("acha o termo que é segmento do nome", () => {
    expect(termoNoNomeDoModelo("dgpg06_x1alu01_alunos", ["x1alu01", "cpl"])).toBe("x1alu01");
  });

  it("substring não basta — tem que ser segmento inteiro", () => {
    // "alu" está dentro de "x1alu01", mas não é um pedaço do nome.
    expect(termoNoNomeDoModelo("dgpg06_x1alu01_alunos", ["x1al"])).toBeNull();
  });

  it("termo curto demais não casa", () => {
    expect(termoNoNomeDoModelo("dgpg06_cpl_aviso", ["cpl"])).toBeNull();
  });

  it("dois termos no mesmo nome devolve null em vez de chutar", () => {
    expect(
      termoNoNomeDoModelo("dgpg06_x1alu01_x1ins01", ["x1alu01", "x1ins01"]),
    ).toBeNull();
  });

  it("ignora separador dos dois lados", () => {
    expect(termoNoNomeDoModelo("dgpg06_x1alu01_alunos", ["X1ALU01 "])).toBe("X1ALU01 ");
  });
});

describe("aplicarOcultos (regra 7)", () => {
  // Dois disparos para o MESMO público: a venda aparece nos dois e o total conta
  // uma vez (regra 2). É o caso que prova por que o recálculo precisa das chaves
  // em vez de somar a coluna.
  const doisNoMesmoTermo = montarDisparos({
    ...base,
    modelos: [
      { id: "T1", name: "dgpg05_a", botao: null },
      { id: "T2", name: "dgpg05_b", botao: null },
    ],
    analitico: new Map([
      ["T1", analitico({ custo: 6 })],
      ["T2", analitico({ custo: 4, enviadas: 50 })],
    ]),
    utmPorModelo: new Map([
      ["T1", { estado: "ok" as const, campaign: "dgpg05", term: "alunos-antigos" }],
      ["T2", { estado: "ok" as const, campaign: "dgpg05", term: "alunos-antigos" }],
    ]),
    vendas: [
      { chave: "TX1|C", termo: "alunos-antigos", bruto: 297 },
      { chave: "TX2|C", termo: "alunos-antigos", bruto: 100 },
    ],
  });

  it("lista sem oculto nenhum volta igualzinha", () => {
    const r = montarDisparos(base);
    expect(aplicarOcultos(r, [])).toBe(r);
    expect(aplicarOcultos(r, ["T-DE-OUTRA-ETAPA"])).toBe(r);
  });

  it("tira da tabela e dos totais, e devolve na lista de ocultos", () => {
    const r = aplicarOcultos(doisNoMesmoTermo, ["T2"]);
    expect(r.linhas).toHaveLength(1);
    expect(r.linhas[0].templateId).toBe("T1");
    expect(r.ocultos).toEqual([{ templateId: "T2", nome: "dgpg05_b", enviadas: 50 }]);
    expect(r.totais.enviadas).toBe(100);
    expect(r.totais.custo).toBe(6);
  });

  it("recontas as vendas DISTINTAS, não a soma da coluna", () => {
    // Os dois disparos mostram 2 vendas cada (mesmo termo); o total é 2, não 4.
    expect(doisNoMesmoTermo.totais).toMatchObject({ vendas: 2, faturamento: 397 });
    // Escondendo um, o total continua 2 — a venda é do termo, não do disparo.
    expect(aplicarOcultos(doisNoMesmoTermo, ["T2"]).totais).toMatchObject({
      vendas: 2,
      faturamento: 397,
    });
  });

  it("termo deixa de ser dividido quando o outro disparo sai da tabela", () => {
    expect(doisNoMesmoTermo.linhas[0].termoCompartilhadoCom).toBe(2);
    expect(aplicarOcultos(doisNoMesmoTermo, ["T2"]).linhas[0].termoCompartilhadoCom).toBe(1);
  });

  it("tudo oculto não é 'nenhum envio no periodo'", () => {
    expect(aplicarOcultos(doisNoMesmoTermo, ["T1", "T2"]).vazio).toBe("tudo-oculto");
    expect(aplicarOcultos(doisNoMesmoTermo, ["T2"]).vazio).toBeNull();
  });

  it("os campos internos do recálculo não vão para a tela", () => {
    const r = semCamposInternos(aplicarOcultos(doisNoMesmoTermo, ["T2"]));
    expect(r.valoresDeVenda).toBeUndefined();
    expect(r.linhas.every((l) => l.chavesDeVenda === undefined)).toBe(true);
    // E o que a tela usa continua lá.
    expect(r.linhas[0]).toMatchObject({ vendas: 2, faturamento: 397 });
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

  // Regra 8 ponta a ponta: sem botão, o termo sai do nome e a venda aparece.
  it("modelo sem botão casa a venda pelo nome do modelo", () => {
    const r = montarDisparos({
      ...base,
      modelos: [{ id: "T1", name: "dgpg05_x1alu01_alunos", botao: null }],
      utmPorModelo: new Map([["T1", { estado: "sem-botao" as const }]]),
      vendas: [{ chave: "TX1|C", termo: "x1alu01", bruto: 897 }],
    });
    expect(r.linhas[0]).toMatchObject({
      vendas: 1,
      faturamento: 897,
      utmTerm: "x1alu01",
      termoPeloNome: true,
      semVenda: null,
    });
  });

  it("sem botão e sem o termo no nome continua '—' com o motivo", () => {
    const r = montarDisparos({
      ...base,
      modelos: [{ id: "T1", name: "dgpg05_imersao", botao: null }],
      utmPorModelo: new Map([["T1", { estado: "sem-botao" as const }]]),
      vendas: [{ chave: "TX1|C", termo: "x1alu01", bruto: 897 }],
    });
    expect(r.linhas[0]).toMatchObject({ vendas: null, semVenda: "sem-botao" });
  });

  it("termo pelo botão continua mandando (não é marcado como pelo nome)", () => {
    expect(montarDisparos(base).linhas[0].termoPeloNome).toBe(false);
  });

  it("destino sem utm_term entra na tabela sem venda", () => {
    const r = montarDisparos({
      ...base,
      utmPorModelo: new Map([["T1", { estado: "destino-sem-term" as const }]]),
    });
    expect(r.linhas[0]).toMatchObject({ vendas: null, semVenda: "destino-sem-term" });
  });
});
