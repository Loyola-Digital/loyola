import { describe, expect, it } from "vitest";
import {
  buildAlertMessage,
  vencimentosDoDia,
  type AcordoDaVenda,
} from "../services/event-payment-alerts.js";

/** Acordo de 10x R$ 1.000 a partir de 10/01/2027 — o caso do pedido. */
const acordo = (recebidoPorParcela?: Map<number, number>): AcordoDaVenda => ({
  customerName: "Cliente Teste",
  product: "Imersão",
  installmentCount: 10,
  installmentAmount: 1000,
  firstInstallmentDate: "2027-01-10",
  refundedAt: null,
  recebidoPorParcela,
});

describe("vencimentosDoDia", () => {
  it("cobra a parcela do dia quando nada entrou nela", () => {
    const due = vencimentosDoDia([acordo()], "2027-03-10");
    expect(due).toHaveLength(1);
    expect(due[0].installmentNumber).toBe(3);
    expect(due[0].amount).toBe(1000);
    expect(due[0].jaRecebido).toBe(0);
  });

  // O ponto do log: dinheiro que já está na conta não pode virar cobrança.
  it("parcela quitada não vira cobrança", () => {
    const due = vencimentosDoDia([acordo(new Map([[3, 1000]]))], "2027-03-10");
    expect(due).toEqual([]);
  });

  it("parcela paga pela metade cobra só o que falta", () => {
    const due = vencimentosDoDia([acordo(new Map([[3, 400]]))], "2027-03-10");
    expect(due).toHaveLength(1);
    expect(due[0].amount).toBe(600);
    expect(due[0].jaRecebido).toBe(400);
  });

  // Recebimento lançado na parcela 2 não quita a 3 — cada entrada aponta a sua.
  it("pagamento de outra parcela não quita a do dia", () => {
    const due = vencimentosDoDia([acordo(new Map([[2, 1000]]))], "2027-03-10");
    expect(due).toHaveLength(1);
    expect(due[0].installmentNumber).toBe(3);
    expect(due[0].amount).toBe(1000);
  });

  // Sobra de centavo é arredondamento do valor combinado, não dívida.
  it("resto de meio centavo não vira cobrança", () => {
    const due = vencimentosDoDia([acordo(new Map([[3, 999.995]]))], "2027-03-10");
    expect(due).toEqual([]);
  });

  it("venda reembolsada não cobra", () => {
    const due = vencimentosDoDia([{ ...acordo(), refundedAt: new Date() }], "2027-03-10");
    expect(due).toEqual([]);
  });
});

describe("buildAlertMessage", () => {
  it("parcela pela metade diz o que falta e o que já entrou", () => {
    const due = vencimentosDoDia([acordo(new Map([[3, 400]]))], "2027-03-10");
    const msg = buildAlertMessage("Evento SP", "2027-03-10", due, []);
    expect(msg).toContain("parcela 3/10");
    // `Intl` usa espaço inquebrável (U+00A0) entre "R$" e o número.
    expect(msg).toContain("resta R$ 600,00");
    expect(msg).toContain("R$ 400,00 já recebido");
  });

  it("parcela intocada mostra só o valor combinado", () => {
    const due = vencimentosDoDia([acordo()], "2027-03-10");
    const msg = buildAlertMessage("Evento SP", "2027-03-10", due, []);
    expect(msg).toContain("parcela 3/10 · R$ 1.000,00");
    expect(msg).not.toContain("já recebido");
  });
});
