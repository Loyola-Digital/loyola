/**
 * `funnel_spreadsheets` tem dois dialetos de `column_mapping` e quem lê venda
 * só fala um deles — ver `traduzirMapeamentoDaTela`.
 *
 * O caso real: cinco planilhas vinculadas pela tela genérica estavam entrando
 * como fonte de venda com `valorBruto` inexistente, e cada linha valia R$ 0,00.
 * Sete notificações saíram assim antes de alguém ver, a mais antiga de
 * 9/jul/2026 — zero parece dado, não defeito.
 */

import { describe, expect, it } from "vitest";
import { traduzirMapeamentoDaTela } from "../services/sales-daily-sync.js";

describe("tradução do mapeamento da tela genérica", () => {
  it("value/date/name/phone viram o dialeto de venda", () => {
    const traduzido = traduzirMapeamentoDaTela({
      email: "E-mail",
      value: "Preço Original",
      date: "Data Criação",
      name: "Nome",
      phone: "Telefone",
      status: "Evento",
    }) as Record<string, string>;

    expect(traduzido.valorBruto).toBe("Preço Original");
    expect(traduzido.dataVenda).toBe("Data Criação");
    expect(traduzido.customerName).toBe("Nome");
    expect(traduzido.telefone).toBe("Telefone");
    // O que já estava continua lá: a tradução PREENCHE, não substitui.
    expect(traduzido.email).toBe("E-mail");
    expect(traduzido.status).toBe("Evento");
  });

  it("quem já fala o dialeto de venda passa intacto", () => {
    const original = {
      email: "E-mail",
      valorBruto: "Preço Original",
      dataVenda: "Data Criação",
      productName: "Produto",
      transactionId: "Transaction",
      // `value` aqui é de outra coisa e NÃO pode sobrescrever o valorBruto acima.
      value: "Coluna Qualquer",
    };
    const traduzido = traduzirMapeamentoDaTela(original) as Record<string, string>;
    expect(traduzido.valorBruto).toBe("Preço Original");
    expect(traduzido.dataVenda).toBe("Data Criação");
    expect(traduzido.productName).toBe("Produto");
  });

  it("mapeamento ausente ou torto não derruba a resolução de fontes", () => {
    expect(traduzirMapeamentoDaTela(null)).toBeNull();
    expect(traduzirMapeamentoDaTela(undefined)).toBeUndefined();
    expect(traduzirMapeamentoDaTela("texto")).toBe("texto");
    expect(traduzirMapeamentoDaTela({})).toEqual({});
  });

  it("campo de outro tipo não vira coluna", () => {
    const traduzido = traduzirMapeamentoDaTela({ value: 42, date: null }) as Record<string, unknown>;
    expect(traduzido.valorBruto).toBeUndefined();
    expect(traduzido.dataVenda).toBeUndefined();
  });
});
