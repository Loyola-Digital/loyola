import { describe, expect, it } from "vitest";
import {
  avaliarStatus,
  descricaoDoStatus,
  textoDoAlerta,
  STATUS_SAUDAVEL,
} from "../utils/status-da-conta-meta.js";

const conta = { nome: "DaniloGato", metaAccountId: "1234567890" };

describe("avaliarStatus", () => {
  // Medido em 09/12/2026: as 7 contas conectadas estão todas em 1.
  it("ativa continuando ativa não alerta", () => {
    expect(avaliarStatus(STATUS_SAUDAVEL, STATUS_SAUDAVEL).alertar).toBe(false);
  });

  it("ativa para unsettled alerta como travado", () => {
    const r = avaliarStatus(STATUS_SAUDAVEL, 3);
    expect(r).toMatchObject({ alertar: true, tipo: "travou" });
  });

  it("ativa para grace period alerta como vai travar", () => {
    const r = avaliarStatus(STATUS_SAUDAVEL, 9);
    expect(r).toMatchObject({ alertar: true, tipo: "vai-travar" });
  });

  // O ponto do alerta por TRANSIÇÃO: 7 contas × 96 ciclos por dia seriam 672
  // mensagens dizendo a mesma coisa.
  it("status ruim que já era o anterior NÃO repete o alerta", () => {
    expect(avaliarStatus(3, 3).alertar).toBe(false);
    expect(avaliarStatus(9, 9).alertar).toBe(false);
  });

  it("piorar dentro do ruim alerta de novo", () => {
    // Grace period virou conta desativada: é notícia nova.
    expect(avaliarStatus(9, 2)).toMatchObject({ alertar: true, tipo: "travou" });
  });

  it("voltar para ativa alerta a recuperação", () => {
    expect(avaliarStatus(3, STATUS_SAUDAVEL)).toMatchObject({
      alertar: true,
      tipo: "voltou",
    });
  });

  // Primeira leitura: não há anterior. Alertar aqui mandaria um alerta de
  // estreia por conta já quebrada — o que é correto — mas NÃO por conta sã.
  it("primeira leitura de conta sã não alerta", () => {
    expect(avaliarStatus(null, STATUS_SAUDAVEL).alertar).toBe(false);
  });

  it("primeira leitura de conta já travada alerta", () => {
    expect(avaliarStatus(null, 2)).toMatchObject({ alertar: true, tipo: "travou" });
  });

  it("status desconhecido é tratado como travado, não ignorado", () => {
    const r = avaliarStatus(STATUS_SAUDAVEL, 42);
    expect(r.alertar).toBe(true);
    expect(r.tipo).toBe("travou");
  });
});

describe("descricaoDoStatus", () => {
  it("traduz os status que a Meta documenta", () => {
    expect(descricaoDoStatus(1)).toBe("ativa");
    expect(descricaoDoStatus(2)).toBe("desativada");
    expect(descricaoDoStatus(3)).toBe("pagamento falhou, com saldo devedor");
    expect(descricaoDoStatus(9)).toBe("cobrança falhou — ainda rodando, mas vai parar");
    expect(descricaoDoStatus(101)).toBe("encerrada");
  });

  it("status fora da tabela não vira string vazia", () => {
    expect(descricaoDoStatus(42)).toBe("status 42 (não documentado)");
  });
});

describe("textoDoAlerta", () => {
  it("diz a conta, o que aconteceu e o que fazer", () => {
    const t = textoDoAlerta(conta, avaliarStatus(STATUS_SAUDAVEL, 3), 3);
    expect(t).toContain("DaniloGato");
    expect(t).toContain("1234567890");
    expect(t).toContain("saldo devedor");
    // Sem menção inline: a API de chat do ClickUp não suporta (Story 38.3).
    expect(t).not.toContain("@");
  });

  it("a recuperação é curta e não parece alarme", () => {
    const t = textoDoAlerta(conta, avaliarStatus(3, STATUS_SAUDAVEL), STATUS_SAUDAVEL);
    expect(t).toContain("voltou");
    expect(t).not.toContain("⚠");
  });

  it("vai-travar diz que ainda está rodando", () => {
    const t = textoDoAlerta(conta, avaliarStatus(STATUS_SAUDAVEL, 9), 9);
    expect(t).toContain("ainda rodando");
  });
});
