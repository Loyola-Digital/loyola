/**
 * Story 18.113 — a conta pura dos Criativos do funil (AC2–AC5, AC8, AC13).
 *
 * Funil de 3 etapas: Gratuita (leads da planilha), Paga (ingressos) e carrinho
 * (produto principal). Contatos fictícios. Cada teste diz a mutação que o derruba.
 */
import { describe, expect, it } from "vitest";
import { chaveDoCriativo } from "@loyola-x/shared";
import {
  contarCriativosDoFunil,
  type CadastroDoFunil,
  type EntradaDosCriativosDoFunil,
  type VendaDoFunil,
} from "../utils/criativos-do-funil.js";
import type { LinhaDeGastoDoAnuncio } from "../services/meta-ad-daily.js";

const GRATUITA = { id: "etapa-gratuita", ordem: 0 };
const PAGA = { id: "etapa-paga", ordem: 1 };
const CARRINHO = { id: "etapa-carrinho", ordem: 2 };

const X = "120250000000000001";
const X_COPIA = "120250000000000011";
const Y = "120250000000000002";
const R = "120250000000000003"; // remarketing do carrinho
const FORA = "120259999999999999"; // anúncio que não é das campanhas do funil

const gasto = (adId: string, adName: string | null, dia: string, spend: number, campaignId = "camp-1"): LinhaDeGastoDoAnuncio => ({
  adId,
  adName,
  campaignId,
  dia,
  spend,
});

let ordemLead = 0;
const lead = (
  etapa: { id: string; ordem: number },
  dia: string | null,
  contato: { email?: string; telefone?: string },
  conteudo: string,
): CadastroDoFunil => ({
  etapaId: etapa.id,
  ordemDaEtapa: etapa.ordem,
  ordemNaEtapa: ordemLead++,
  dia,
  email: contato.email ?? "",
  telefone: contato.telefone ?? "",
  conteudo,
});

let ordemVenda = 0;
const venda = (
  etapa: { id: string; ordem: number },
  dia: string,
  email: string,
  valor: number,
  conteudo: string,
  opcoes: { tx?: string; produto?: string; ingresso?: boolean } = {},
): VendaDoFunil => {
  const i = ordemVenda++;
  return {
    etapaId: etapa.id,
    ordemDaEtapa: etapa.ordem,
    ordemNaEtapa: i,
    dia,
    email,
    valor,
    conteudo,
    chaveDeRetry: opcoes.tx ? `tx|${opcoes.tx}|${opcoes.produto ?? ""}` : `${etapa.id}|row|${i}`,
    ehIngressoDaPaga: opcoes.ingresso ?? false,
  };
};

const entrada = (e: Partial<EntradaDosCriativosDoFunil>): EntradaDosCriativosDoFunil => ({
  gasto: [gasto(X, "Vídeo 3", "2025-11-01", 100), gasto(Y, "Imagem 7", "2025-11-01", 50), gasto(R, "Remarketing", "2025-11-01", 30)],
  gastoDasCampanhasPorDia: [{ dia: "2025-11-01", spend: 180 }],
  cadastros: [],
  vendas: [],
  temVendas: true,
  pesquisas: [],
  pesquisaFalhou: false,
  ...e,
});

const linha = (r: ReturnType<typeof contarCriativosDoFunil>, chave: string) => r.linhas.find((l) => l.chave === chave);

describe("Story 18.113 — chaveDoCriativo (AC2, AC13 n)", () => {
  it("tira o sufixo de cópia no fim, colapsa espaços e mantém a caixa", () => {
    expect(chaveDoCriativo("  Vídeo   3 ")).toBe("Vídeo 3");
    expect(chaveDoCriativo("Vídeo 3 — Cópia")).toBe("Vídeo 3");
    expect(chaveDoCriativo("Vídeo 3 - Cópia")).toBe("Vídeo 3");
    expect(chaveDoCriativo("Vídeo 3 - Cópia 2")).toBe("Vídeo 3");
    expect(chaveDoCriativo("Vídeo 3 (cópia)")).toBe("Vídeo 3");
    expect(chaveDoCriativo("Vídeo 3 - COPIA")).toBe("Vídeo 3");
    expect(chaveDoCriativo("Vídeo 3 – Cópia – Cópia")).toBe("Vídeo 3");
    expect(chaveDoCriativo("VÍDEO 3")).toBe("VÍDEO 3");
  });

  // Q2 do @po. Mutação: tirar "copy" da expressão.
  it("tira também o sufixo em inglês (Copy), em qualquer caixa", () => {
    expect(chaveDoCriativo("Vídeo 3 - Copy")).toBe("Vídeo 3");
    expect(chaveDoCriativo("Vídeo 3 - Copy 2")).toBe("Vídeo 3");
    expect(chaveDoCriativo("Vídeo 3 (Copy)")).toBe("Vídeo 3");
    expect(chaveDoCriativo("Vídeo 3 – COPY")).toBe("Vídeo 3");
    expect(chaveDoCriativo("Vídeo 3 - Copy - Cópia")).toBe("Vídeo 3");
    expect(chaveDoCriativo("Copywriting")).toBe("Copywriting");
    expect(chaveDoCriativo("Anúncio copy")).toBe("Anúncio copy");
  });

  it("não tira 'cópia' no meio nem sem separador", () => {
    expect(chaveDoCriativo("Cópia do roteiro")).toBe("Cópia do roteiro");
    expect(chaveDoCriativo("Anúncio de cópia")).toBe("Anúncio de cópia");
    expect(chaveDoCriativo("Cópia")).toBe("Cópia");
    expect(chaveDoCriativo(null)).toBe("");
  });
});

describe("Story 18.113 — contarCriativosDoFunil", () => {
  // Mutação: contar por etapa (cada etapa com as suas pessoas) → Y ganha 1 lead.
  it("(a) a mesma pessoa em duas etapas conta 1 lead, no criativo do primeiro cadastro", () => {
    const r = contarCriativosDoFunil(
      entrada({
        cadastros: [lead(GRATUITA, "2025-11-02", { email: "ana@exemplo.test" }, X)],
        vendas: [venda(PAGA, "2025-11-05", "ANA@exemplo.test ", 47, Y, { ingresso: true })],
      }),
    );
    expect(linha(r, "Vídeo 3")).toMatchObject({ leads: 1, vendas: 1, faturamento: 47 });
    expect(linha(r, "Imagem 7")).toMatchObject({ leads: 0, vendas: 0, faturamento: 0 });
    expect(r.total.leads).toBe(1);
    expect(r.pessoas).toBe(1);
  });

  // Mutação: no mesmo dia, ignorar a ordem das etapas (ordem de entrada) → vai para Y.
  it("(a) mesmo dia: vale a ordem das etapas e depois a da planilha", () => {
    const r = contarCriativosDoFunil(
      entrada({
        vendas: [venda(PAGA, "2025-11-02", "ana@exemplo.test", 47, Y, { ingresso: true })],
        cadastros: [lead(GRATUITA, "2025-11-02", { email: "ana@exemplo.test" }, X)],
      }),
    );
    expect(linha(r, "Vídeo 3")?.leads).toBe(1);
    expect(linha(r, "Imagem 7")?.leads).toBe(0);
  });

  // Mutação: ler só as vendas da etapa do cadastro → a venda do carrinho some.
  it("(b) a venda de outra etapa (carrinho) vai para o criativo do primeiro cadastro", () => {
    const r = contarCriativosDoFunil(
      entrada({
        cadastros: [lead(GRATUITA, "2025-11-02", { email: "bia@exemplo.test" }, X)],
        vendas: [venda(CARRINHO, "2025-11-20", "bia@exemplo.test", 997, "")],
      }),
    );
    expect(linha(r, "Vídeo 3")).toMatchObject({ leads: 1, vendas: 1, faturamento: 997 });
    expect(r.naoIdentificado.vendas).toBe(0);
  });

  // Mutação: casar só por e-mail → a Bia (só telefone) some; deixar a última resposta vencer → Ana vira D.
  it("(c) a faixa casa por e-mail e, sem ele, por telefone; a primeira resposta vence", () => {
    const r = contarCriativosDoFunil(
      entrada({
        cadastros: [
          lead(GRATUITA, "2025-11-02", { email: "ana@exemplo.test" }, X),
          lead(GRATUITA, "2025-11-02", { telefone: "+55 (11) 90000-0002" }, X),
          lead(GRATUITA, "2025-11-02", { email: "caio@exemplo.test" }, X),
        ],
        pesquisas: [
          {
            etapaId: GRATUITA.id,
            ordemDaEtapa: GRATUITA.ordem,
            respostas: [
              { email: " ANA@exemplo.test", telefone: "", faixa: "A" },
              { email: "ana@exemplo.test", telefone: "", faixa: "D" },
              { email: "outra@exemplo.test", telefone: "11 90000-0002", faixa: "B" },
              { email: "caio@exemplo.test", telefone: "", faixa: "C" },
            ],
          },
        ],
      }),
    );
    expect(linha(r, "Vídeo 3")).toMatchObject({ leads: 3, leadsComFaixa: 3, leadsAB: 2 });
  });

  // Mutação: usar Leads como denominador (leadsComFaixa = leads) → 20 em vez de 10.
  it("(d) leads com faixa são só os que responderam e caíram em A–D", () => {
    const cadastros = Array.from({ length: 20 }, (_, i) =>
      lead(GRATUITA, "2025-11-03", { email: `p${i}@exemplo.test` }, X),
    );
    const faixas = ["A", "B", "A", "B", "C", "C", "D", "D", "D", "C"];
    const r = contarCriativosDoFunil(
      entrada({
        cadastros,
        pesquisas: [
          {
            etapaId: GRATUITA.id,
            ordemDaEtapa: 0,
            respostas: [
              ...faixas.map((faixa, i) => ({ email: `p${i}@exemplo.test`, telefone: "", faixa })),
              // Respondeu, mas o score não caiu em faixa nenhuma: não tem faixa.
              { email: "p15@exemplo.test", telefone: "", faixa: null },
            ],
          },
        ],
      }),
    );
    expect(linha(r, "Vídeo 3")).toMatchObject({ leads: 20, leadsComFaixa: 10, leadsAB: 4 });
  });

  // Mutação: esconder o criativo que rodou sem gastar, ou mandar os leads dele para "não identificado".
  it("(f) criativo que rodou sem gastar aparece com investimento 0 e os leads dele", () => {
    const r = contarCriativosDoFunil(
      entrada({
        gasto: [gasto(X, "Vídeo 3", "2025-11-01", 0)],
        gastoDasCampanhasPorDia: [{ dia: "2025-11-01", spend: 0 }],
        cadastros: [
          lead(GRATUITA, "2025-11-02", { email: "ana@exemplo.test" }, X),
          lead(GRATUITA, "2025-11-02", { email: "eva@exemplo.test" }, X),
        ],
      }),
    );
    expect(linha(r, "Vídeo 3")).toMatchObject({ investimento: 0, leads: 2 });
    expect(r.naoIdentificado.leads).toBe(0);
  });

  // Mutação: agrupar por `adName.trim()` (a regra da galeria) → duas linhas.
  it("(g) 'Vídeo 3' e 'Vídeo 3 — Cópia' são uma linha só, com os dois anúncios", () => {
    const r = contarCriativosDoFunil(
      entrada({
        gasto: [
          gasto(X, "Vídeo 3", "2025-11-01", 100, "camp-1"),
          gasto(X_COPIA, "Vídeo 3 — Cópia", "2025-11-01", 150, "camp-2"),
        ],
        gastoDasCampanhasPorDia: [{ dia: "2025-11-01", spend: 250 }],
        cadastros: [lead(GRATUITA, "2025-11-02", { email: "ana@exemplo.test" }, X_COPIA)],
      }),
    );
    expect(r.linhas).toHaveLength(1);
    expect(r.linhas[0]).toMatchObject({
      chave: "Vídeo 3",
      nome: "Vídeo 3",
      investimento: 250,
      leads: 1,
      anuncios: 2,
      campanhas: 2,
      adIdRepresentante: X_COPIA,
    });
  });

  // Mutação: nome do anúncio pela primeira linha, não pela mais recente → chave "Vídeo antigo".
  it("o nome do anúncio é o mais recente não nulo; sem nome, o próprio id", () => {
    const r = contarCriativosDoFunil(
      entrada({
        gasto: [
          gasto(X, "Vídeo antigo", "2025-11-01", 10),
          gasto(X, "Vídeo novo", "2025-11-03", 10),
          gasto(X, null, "2025-11-04", 10),
          gasto(Y, null, "2025-11-04", 5),
        ],
        gastoDasCampanhasPorDia: [{ dia: "2025-11-01", spend: 35 }],
      }),
    );
    expect(r.linhas.map((l) => l.chave).sort()).toEqual([Y, "Vídeo novo"].sort());
  });

  // Mutação: tirar a conciliação, ou comparar sem imposto de um lado só.
  it("(h) invariantes na linha e no Total, e a conciliação acusa o gasto que falta", () => {
    const r = contarCriativosDoFunil(
      entrada({
        gastoDasCampanhasPorDia: [{ dia: "2025-11-01", spend: 200 }],
        cadastros: [
          lead(GRATUITA, "2025-11-02", { email: "ana@exemplo.test" }, X),
          lead(GRATUITA, "2025-11-02", { email: "bia@exemplo.test" }, Y),
          lead(GRATUITA, "2025-11-02", { email: "caio@exemplo.test" }, "sem-anuncio"),
        ],
        pesquisas: [
          {
            etapaId: GRATUITA.id,
            ordemDaEtapa: 0,
            respostas: [
              { email: "ana@exemplo.test", telefone: "", faixa: "A" },
              { email: "caio@exemplo.test", telefone: "", faixa: "D" },
            ],
          },
        ],
      }),
    );
    for (const l of [...r.linhas, r.naoIdentificado, r.total]) {
      expect(l.leadsComFaixa).toBeLessThanOrEqual(l.leads);
      expect(l.leadsAB).toBeLessThanOrEqual(l.leadsComFaixa);
    }
    expect(r.total).toMatchObject({ investimento: 180, leads: 3, leadsComFaixa: 2, leadsAB: 1 });
    expect(r.conciliacao).toEqual({ gastoDasCampanhas: 200, gastoDosAnuncios: 180, diferenca: 20, fecha: false });

    const fecha = contarCriativosDoFunil(entrada({ gastoDasCampanhasPorDia: [{ dia: "2025-11-01", spend: 180.6 }] }));
    expect(fecha.conciliacao.fecha).toBe(true);
  });

  // Mutação: ratear o lead sem anúncio entre os criativos, ou descartá-lo.
  it("(i) lead pago sem anúncio reconhecido vai para 'não identificado', e o Total fecha com as pessoas", () => {
    const r = contarCriativosDoFunil(
      entrada({
        cadastros: [
          lead(GRATUITA, "2025-11-02", { email: "ana@exemplo.test" }, X),
          lead(GRATUITA, "2025-11-02", { email: "bia@exemplo.test" }, ""),
          lead(GRATUITA, "2025-11-02", { email: "caio@exemplo.test" }, FORA),
          lead(GRATUITA, "2025-11-02", { email: "dora@exemplo.test" }, "{{ad.id}}"),
        ],
        vendas: [venda(CARRINHO, "2025-11-20", "bia@exemplo.test", 997, X), venda(CARRINHO, "2025-11-20", "zeca@exemplo.test", 500, X)],
      }),
    );
    expect(r.naoIdentificado).toEqual({ leads: 3, leadsComFaixa: 0, leadsAB: 0, vendas: 2, faturamento: 1497 });
    expect(r.total.leads).toBe(4);
    expect(r.pessoas).toBe(4);
    const soma = r.linhas.reduce((s, l) => s + l.leads, 0) + r.naoIdentificado.leads;
    expect(soma).toBe(r.pessoas);
    expect(r.total.vendas).toBe(2);
    expect(linha(r, "Vídeo 3")?.vendas).toBe(0);
  });

  // Mutação: preferir o primeiro cadastro mesmo não identificado → Ana vai para "não identificado".
  it("(i) quem tem cadastro identificado fica nele, mesmo que o primeiro não seja", () => {
    const r = contarCriativosDoFunil(
      entrada({
        cadastros: [
          lead(GRATUITA, "2025-11-01", { email: "ana@exemplo.test" }, "bio"),
          lead(GRATUITA, "2025-11-04", { email: "ana@exemplo.test" }, Y),
        ],
      }),
    );
    expect(linha(r, "Imagem 7")?.leads).toBe(1);
    expect(r.naoIdentificado.leads).toBe(0);
  });

  // TEST-001 do gate. Mutações: a venda vai para o primeiro cadastro mesmo não
  // identificado (→ "não identificado"); a faixa sai da etapa do primeiro cadastro
  // bruto, e não do identificado (→ A, e não D).
  it("(i) a venda e a faixa de quem tem cadastro identificado também ficam nele", () => {
    const r = contarCriativosDoFunil(
      entrada({
        cadastros: [
          lead(GRATUITA, "2025-11-01", { email: "ana@exemplo.test" }, "bio"),
          lead(PAGA, "2025-11-04", { email: "ana@exemplo.test" }, Y),
        ],
        vendas: [venda(CARRINHO, "2025-11-20", "ana@exemplo.test", 997, R)],
        pesquisas: [
          { etapaId: GRATUITA.id, ordemDaEtapa: 0, respostas: [{ email: "ana@exemplo.test", telefone: "", faixa: "A" }] },
          { etapaId: PAGA.id, ordemDaEtapa: 1, respostas: [{ email: "ana@exemplo.test", telefone: "", faixa: "D" }] },
        ],
      }),
    );
    expect(linha(r, "Imagem 7")).toMatchObject({ leads: 1, leadsComFaixa: 1, leadsAB: 0, vendas: 1, faturamento: 997 });
    expect(r.naoIdentificado).toMatchObject({ leads: 0, leadsComFaixa: 0, vendas: 0, faturamento: 0 });
  });

  // TEST-004 do gate (Q14). Mutação: inverter a ordem da planilha no desempate.
  it("(a) mesmo dia e mesma etapa: vale a ordem da planilha (a linha de cima)", () => {
    const base = { etapaId: GRATUITA.id, ordemDaEtapa: 0, dia: "2025-11-02", email: "ana@exemplo.test", telefone: "" };
    // Entram fora de ordem de propósito: a linha 7 (X) antes da linha 3 (Y).
    const r = contarCriativosDoFunil(
      entrada({
        cadastros: [
          { ...base, ordemNaEtapa: 7, conteudo: X },
          { ...base, ordemNaEtapa: 3, conteudo: Y },
        ],
      }),
    );
    expect(linha(r, "Imagem 7")?.leads).toBe(1);
    expect(linha(r, "Vídeo 3")?.leads).toBe(0);
  });

  // TEST-004 do gate (Q9). Mutação: o cadastro sem data vai para o começo.
  it("cadastro sem data (planilha sem coluna de data) perde para o que tem data", () => {
    const r = contarCriativosDoFunil(
      entrada({
        cadastros: [
          lead(GRATUITA, null, { email: "ana@exemplo.test" }, X),
          lead(GRATUITA, "2025-11-20", { email: "ana@exemplo.test" }, Y),
        ],
      }),
    );
    expect(linha(r, "Imagem 7")?.leads).toBe(1);
    expect(linha(r, "Vídeo 3")?.leads).toBe(0);
  });

  // TEST-004 do gate (Q4). Mutação: a pessoa fica só com o telefone do primeiro
  // cadastro — a resposta casada só pelo telefone some.
  it("o telefone de um cadastro posterior entra na pessoa e casa a faixa", () => {
    const r = contarCriativosDoFunil(
      entrada({
        cadastros: [
          lead(GRATUITA, "2025-11-02", { email: "ana@exemplo.test" }, X),
          lead(GRATUITA, "2025-11-05", { email: "ana@exemplo.test", telefone: "11 98888-7777" }, X),
        ],
        pesquisas: [{ etapaId: GRATUITA.id, ordemDaEtapa: 0, respostas: [{ email: "", telefone: "11988887777", faixa: "A" }] }],
      }),
    );
    expect(linha(r, "Vídeo 3")).toMatchObject({ leads: 1, leadsComFaixa: 1, leadsAB: 1 });
  });

  // TEST-004 do gate (Q12, na conta). Mutação: não ordenar as pesquisas pela etapa —
  // as respostas chegam fora de ordem e a do Carrinho viria primeiro.
  it("faixa sem resposta na etapa do cadastro: a primeira das outras pela ordem da grade, e não pela de chegada", () => {
    const r = contarCriativosDoFunil(
      entrada({
        cadastros: [lead(GRATUITA, "2025-11-02", { email: "ana@exemplo.test" }, X)],
        pesquisas: [
          { etapaId: CARRINHO.id, ordemDaEtapa: 2, respostas: [{ email: "ana@exemplo.test", telefone: "", faixa: "D" }] },
          { etapaId: PAGA.id, ordemDaEtapa: 1, respostas: [{ email: "ana@exemplo.test", telefone: "", faixa: "B" }] },
        ],
      }),
    );
    expect(linha(r, "Vídeo 3")).toMatchObject({ leadsComFaixa: 1, leadsAB: 1 });
  });

  // TEST-003 do gate. Mutação: deixar entrar a venda de R$ 0 (`v.valor < 0`).
  it("comprador só com venda de R$ 0 não aparece em Vendas", () => {
    const r = contarCriativosDoFunil(
      entrada({
        cadastros: [lead(GRATUITA, "2025-11-02", { email: "ana@exemplo.test" }, X)],
        vendas: [
          venda(CARRINHO, "2025-11-20", "ana@exemplo.test", 0, X),
          venda(CARRINHO, "2025-11-20", "zeca@exemplo.test", 0, X),
        ],
      }),
    );
    expect(linha(r, "Vídeo 3")).toMatchObject({ vendas: 0, faturamento: 0 });
    expect(r.naoIdentificado.vendas).toBe(0);
    expect(r.total.vendas).toBe(0);
  });

  // Mutação: pôr e-mail ou telefone na saída.
  it("(j) nenhum dado pessoal na saída", () => {
    const r = contarCriativosDoFunil(
      entrada({
        cadastros: [lead(GRATUITA, "2025-11-02", { email: "ana@exemplo.test", telefone: "11 98888-7777" }, X)],
        vendas: [venda(CARRINHO, "2025-11-20", "ana@exemplo.test", 997, X)],
      }),
    );
    const json = JSON.stringify(r);
    expect(json).not.toMatch(/exemplo\.test|98888|88887777/);
  });

  // Mutação: casar o lead pelo nome com outra normalização que a do gasto → o lead fica em "não identificado".
  it("(n) uma chave só para o gasto e para o nome do lead; nome ambíguo não casa", () => {
    const r = contarCriativosDoFunil(
      entrada({
        gasto: [
          gasto("120250000000000101", "Vídeo 3", "2025-11-01", 10),
          gasto("120250000000000102", "Vídeo 3 - Cópia 2", "2025-11-01", 10),
          gasto("120250000000000103", "Vídeo 3 (cópia)", "2025-11-01", 10),
          gasto("120250000000000104", "AD01", "2025-11-01", 10),
          gasto("120250000000000105", "ad01", "2025-11-01", 10),
        ],
        gastoDasCampanhasPorDia: [{ dia: "2025-11-01", spend: 50 }],
        cadastros: [
          lead(GRATUITA, "2025-11-02", { email: "ana@exemplo.test" }, "Vídeo 3 - Cópia"),
          lead(GRATUITA, "2025-11-02", { email: "bia@exemplo.test" }, " vídeo 3 "),
          lead(GRATUITA, "2025-11-02", { email: "caio@exemplo.test" }, "AD01"),
        ],
      }),
    );
    expect(r.linhas.map((l) => l.chave).sort()).toEqual(["AD01", "Vídeo 3", "ad01"]);
    expect(linha(r, "Vídeo 3")).toMatchObject({ leads: 2, anuncios: 3, investimento: 30 });
    expect(linha(r, "AD01")?.leads).toBe(0);
    expect(linha(r, "ad01")?.leads).toBe(0);
    expect(r.naoIdentificado.leads).toBe(1);
  });

  // Mutação: ficar com o ingresso mais recente (`adIdDoUnicoPorEmail`) → Y.
  it("(o) na Paga, o comprador com dois ingressos fica no criativo do mais antigo", () => {
    const r = contarCriativosDoFunil(
      entrada({
        vendas: [
          venda(PAGA, "2025-11-09", "ana@exemplo.test", 47, Y, { ingresso: true, tx: "t2" }),
          venda(PAGA, "2025-11-03", "ana@exemplo.test", 47, X, { ingresso: true, tx: "t1" }),
        ],
      }),
    );
    expect(linha(r, "Vídeo 3")).toMatchObject({ leads: 1, vendas: 1, faturamento: 94 });
    expect(linha(r, "Imagem 7")).toMatchObject({ leads: 0, vendas: 0 });
  });

  // Mutação: aceitar como cadastro o ingresso sem anúncio (orgânico) → vira lead não identificado.
  it("(o) ingresso sem `co=` de anúncio não é cadastro; com anúncio fora do funil é cadastro não identificado", () => {
    const r = contarCriativosDoFunil(
      entrada({
        vendas: [
          venda(PAGA, "2025-11-03", "org@exemplo.test", 47, "bio", { ingresso: true }),
          venda(PAGA, "2025-11-03", "fora@exemplo.test", 47, FORA, { ingresso: true }),
        ],
      }),
    );
    expect(r.naoIdentificado).toMatchObject({ leads: 1, vendas: 2, faturamento: 94 });
    expect(r.pessoas).toBe(1);
  });

  // Mutação: atribuir a venda pelo `co=` dela → vai para o remarketing.
  it("(p) venda do carrinho com `co=` de remarketing vai para o criativo do primeiro cadastro", () => {
    const r = contarCriativosDoFunil(
      entrada({
        cadastros: [lead(GRATUITA, "2025-11-02", { email: "ana@exemplo.test" }, X)],
        vendas: [venda(CARRINHO, "2025-11-25", "ana@exemplo.test", 997, R)],
      }),
    );
    expect(linha(r, "Vídeo 3")).toMatchObject({ vendas: 1, faturamento: 997 });
    expect(linha(r, "Remarketing")).toMatchObject({ investimento: 30, vendas: 0, faturamento: 0 });
  });

  // Mutação: contar cada venda (e não o comprador) → 2 vendas.
  it("(q) ingresso e produto principal da mesma pessoa: 1 venda, faturamento somado; order bump soma", () => {
    const r = contarCriativosDoFunil(
      entrada({
        vendas: [
          venda(PAGA, "2025-11-03", "ana@exemplo.test", 47, X, { ingresso: true, tx: "t1", produto: "ingresso" }),
          venda(PAGA, "2025-11-03", "ana@exemplo.test", 27, X, { ingresso: true, tx: "t1", produto: "gravacao" }),
          venda(CARRINHO, "2025-11-25", "ana@exemplo.test", 997, "", { tx: "t9", produto: "curso" }),
          // Valor zero não é venda (18.49).
          venda(CARRINHO, "2025-11-26", "ana@exemplo.test", 0, ""),
        ],
      }),
    );
    expect(linha(r, "Vídeo 3")).toMatchObject({ leads: 1, vendas: 1, faturamento: 1071 });
  });

  // Mutação: aplicar o imposto pela data de hoje (como a `ad-breakdown`) → os 4 dias com imposto.
  it("(s) o imposto sai por dia do insight: sem imposto em 2025, com imposto em 2026", () => {
    const dias = ["2025-12-30", "2025-12-31", "2026-01-01", "2026-01-02"];
    const r = contarCriativosDoFunil(
      entrada({
        gasto: dias.map((d) => gasto(X, "Vídeo 3", d, 100)),
        gastoDasCampanhasPorDia: dias.map((dia) => ({ dia, spend: 100 })),
      }),
    );
    const esperado = Math.round((200 + 200 / (1 - 0.1215)) * 100) / 100;
    expect(linha(r, "Vídeo 3")?.investimento).toBe(esperado);
    expect(r.total.investimento).toBe(esperado);
    expect(r.conciliacao).toMatchObject({ gastoDasCampanhas: esperado, gastoDosAnuncios: esperado, diferenca: 0, fecha: true });
  });

  // Mutação: guardar o retry por etapa (e não no funil) → a venda conta duas vezes.
  it("(u) a mesma transação lida em duas etapas conta uma vez", () => {
    const r = contarCriativosDoFunil(
      entrada({
        cadastros: [lead(GRATUITA, "2025-11-02", { email: "ana@exemplo.test" }, X)],
        vendas: [
          venda(PAGA, "2025-11-25", "ana@exemplo.test", 997, "", { tx: "kw-1", produto: "curso" }),
          venda(CARRINHO, "2025-11-25", "ana@exemplo.test", 997, "", { tx: "kw-1", produto: "curso" }),
        ],
      }),
    );
    expect(linha(r, "Vídeo 3")).toMatchObject({ vendas: 1, faturamento: 997 });
  });

  // Decisão 6. Mutação: usar sempre a primeira pesquisa da ordem → Ana vira A.
  it("faixa: vale a etapa do primeiro cadastro; sem resposta nela, a primeira das outras na ordem", () => {
    const r = contarCriativosDoFunil(
      entrada({
        cadastros: [lead(GRATUITA, "2025-11-02", { email: "bia@exemplo.test" }, X)],
        vendas: [venda(PAGA, "2025-11-01", "ana@exemplo.test", 47, X, { ingresso: true })],
        pesquisas: [
          {
            etapaId: GRATUITA.id,
            ordemDaEtapa: 0,
            respostas: [
              { email: "ana@exemplo.test", telefone: "", faixa: "A" },
              { email: "bia@exemplo.test", telefone: "", faixa: "C" },
            ],
          },
          {
            etapaId: PAGA.id,
            ordemDaEtapa: 1,
            respostas: [{ email: "ana@exemplo.test", telefone: "", faixa: "D" }],
          },
        ],
      }),
    );
    // Ana: primeiro cadastro na Paga → D (não A). Bia: sem resposta na Paga, mas o cadastro é na Gratuita → C.
    expect(linha(r, "Vídeo 3")).toMatchObject({ leads: 2, leadsComFaixa: 2, leadsAB: 0 });
  });

  // Mutação: manter a faixa parcial quando uma pesquisa falhou.
  it("pesquisa com falha: nenhuma faixa conta (a web mostra '—')", () => {
    const r = contarCriativosDoFunil(
      entrada({
        cadastros: [lead(GRATUITA, "2025-11-02", { email: "ana@exemplo.test" }, X)],
        pesquisas: [{ etapaId: GRATUITA.id, ordemDaEtapa: 0, respostas: [{ email: "ana@exemplo.test", telefone: "", faixa: "A" }] }],
        pesquisaFalhou: true,
      }),
    );
    expect(r.total).toMatchObject({ leads: 1, leadsComFaixa: 0, leadsAB: 0 });
  });

  // Mutação: faturamento 0 quando não há fonte de vendas.
  it("sem fonte de vendas, o faturamento é null (e não 0)", () => {
    const r = contarCriativosDoFunil(entrada({ temVendas: false }));
    expect(r.total.faturamento).toBeNull();
    expect(r.naoIdentificado.faturamento).toBeNull();
    expect(r.linhas.every((l) => l.faturamento === null)).toBe(true);
  });

  // Q1 do @po. Mutação: contar quem tem cadastro Meta, ou contar a mesma pessoa duas vezes.
  it("lead pago de outra origem: conta só as pessoas sem cadastro Meta, uma vez cada", () => {
    const r = contarCriativosDoFunil(
      entrada({
        cadastros: [lead(GRATUITA, "2025-11-02", { email: "ana@exemplo.test", telefone: "11 98888-7777" }, X)],
        leadsDeOutrasOrigens: [
          { email: "ana@exemplo.test", telefone: "" }, // tem cadastro Meta
          { email: "", telefone: "11 98888-7777" }, // a Ana, pelo telefone
          { email: "gus@exemplo.test", telefone: "11 95555-4444" },
          { email: "", telefone: "(11) 95555-4444" }, // o Gus, pelo telefone
          { email: "GUS@exemplo.test", telefone: "" },
          { email: "", telefone: "" }, // sem contato: uma pessoa
        ],
      }),
    );
    expect(r.leadsDeOutrasOrigensPagas).toBe(2);
    expect(r.pessoas).toBe(1);
    expect(r.total.leads).toBe(1);
  });

  it("venda sem e-mail fica fora e é contada", () => {
    const r = contarCriativosDoFunil(entrada({ vendas: [venda(CARRINHO, "2025-11-25", "  ", 997, X)] }));
    expect(r.vendasSemEmail).toBe(1);
    expect(r.total.vendas).toBe(0);
  });

  it("a mesma pessoa por telefone e por e-mail+telefone é uma só", () => {
    const r = contarCriativosDoFunil(
      entrada({
        cadastros: [
          lead(GRATUITA, "2025-11-02", { email: "ana@exemplo.test", telefone: "11 98888-7777" }, X),
          lead(GRATUITA, "2025-11-03", { telefone: "(11) 98888-7777" }, Y),
        ],
      }),
    );
    expect(r.pessoas).toBe(1);
    expect(linha(r, "Vídeo 3")?.leads).toBe(1);
  });
});
