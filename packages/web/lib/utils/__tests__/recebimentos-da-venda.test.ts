import { describe, expect, it } from "vitest";
import type { ManualSalePayment } from "@loyola-x/shared";
import {
  recebidoPorParcela,
  resumoDeRecebimentos,
  somaMesesComClamp,
  statusDaParcela,
} from "@/lib/utils/recebimentos-da-venda";

const pagamento = (
  amount: number,
  installmentNumber: number | null,
  paidAt = "2027-01-10",
): ManualSalePayment => ({
  id: `p-${installmentNumber ?? "avulso"}-${amount}-${paidAt}`,
  amount,
  paidAt,
  method: "PIX",
  installmentNumber,
  note: null,
  createdByName: "Financeiro",
  createdAt: `${paidAt}T12:00:00.000Z`,
});

/** O caso do pedido: venda de R$ 10.000 em 10x de R$ 1.000 a partir de 10/01. */
const venda = (payments: ManualSalePayment[] = [], valorRecebido: number | null = null) => ({
  value: 10000,
  valorRecebido,
  installmentCount: 10,
  installmentAmount: 1000,
  firstInstallmentDate: "2027-01-10",
  payments,
});

describe("resumoDeRecebimentos", () => {
  it("venda recém-lançada: nada recebido, saldo é o faturado inteiro", () => {
    const r = resumoDeRecebimentos(venda());
    expect(r.totalRecebido).toBe(0);
    expect(r.saldo).toBe(10000);
    expect(r.parcelasPagas).toBe(0);
    expect(r.proximaParcela).toBe(1);
    expect(r.vencimentoDaProxima).toBe("2027-01-10");
  });

  it("três parcelas pagas: conta as pagas e aponta a 4ª como próxima", () => {
    const r = resumoDeRecebimentos(
      venda([
        pagamento(1000, 1, "2027-01-10"),
        pagamento(1000, 2, "2027-02-11"),
        pagamento(1000, 3, "2027-03-10"),
      ]),
    );
    expect(r.recebidoEmParcelas).toBe(3000);
    expect(r.parcelasPagas).toBe(3);
    expect(r.proximaParcela).toBe(4);
    expect(r.vencimentoDaProxima).toBe("2027-04-10");
    expect(r.saldo).toBe(7000);
  });

  // O sinal (campo "Coletado") é dinheiro que entrou na venda — conta no total,
  // mas não quita parcela nenhuma.
  it("sinal entra no total recebido sem quitar parcela", () => {
    const r = resumoDeRecebimentos(venda([], 2500));
    expect(r.sinal).toBe(2500);
    expect(r.totalRecebido).toBe(2500);
    expect(r.saldo).toBe(7500);
    expect(r.parcelasPagas).toBe(0);
    expect(r.proximaParcela).toBe(1);
  });

  // Parcela paga pela metade NÃO é parcela paga — senão o calendário mente.
  it("parcela pela metade não conta como paga e segue sendo a próxima", () => {
    const r = resumoDeRecebimentos(venda([pagamento(400, 1)]));
    expect(r.parcelasPagas).toBe(0);
    expect(r.proximaParcela).toBe(1);
    expect(r.recebidoEmParcelas).toBe(400);
  });

  it("duas entradas na mesma parcela somam e a quitam", () => {
    const r = resumoDeRecebimentos(venda([pagamento(400, 1), pagamento(600, 1, "2027-01-20")]));
    expect(r.parcelasPagas).toBe(1);
    expect(r.proximaParcela).toBe(2);
  });

  // Pagou a 3ª antes da 2ª: a próxima sugerida é a mais antiga em aberto.
  it("parcela fora de ordem: a próxima é a mais antiga em aberto", () => {
    const r = resumoDeRecebimentos(venda([pagamento(1000, 3, "2027-03-10")]));
    expect(r.parcelasPagas).toBe(1);
    expect(r.proximaParcela).toBe(1);
  });

  it("acordo todo quitado: sem próxima parcela", () => {
    const pagos = Array.from({ length: 10 }, (_, i) => pagamento(1000, i + 1));
    const r = resumoDeRecebimentos(venda(pagos));
    expect(r.parcelasPagas).toBe(10);
    expect(r.proximaParcela).toBeNull();
    expect(r.vencimentoDaProxima).toBeNull();
    expect(r.saldo).toBe(0);
  });

  it("venda à vista (sem acordo): sem parcelas, mas o avulso conta no recebido", () => {
    const r = resumoDeRecebimentos({
      value: 3000,
      valorRecebido: null,
      installmentCount: null,
      installmentAmount: null,
      firstInstallmentDate: null,
      payments: [pagamento(3000, null)],
    });
    expect(r.acordoTotal).toBeNull();
    expect(r.parcelasTotal).toBeNull();
    expect(r.proximaParcela).toBeNull();
    expect(r.totalRecebido).toBe(3000);
    expect(r.saldo).toBe(0);
  });

  it("recebeu mais que o faturado: saldo negativo em vez de zero mascarado", () => {
    const r = resumoDeRecebimentos(venda([pagamento(1000, 1)], 9500));
    expect(r.totalRecebido).toBe(10500);
    expect(r.saldo).toBe(-500);
  });
});

describe("recebidoPorParcela", () => {
  it("ignora o avulso, que não pertence a parcela nenhuma", () => {
    const mapa = recebidoPorParcela([pagamento(500, 2), pagamento(800, null)]);
    expect(mapa.get(2)).toBe(500);
    expect(mapa.size).toBe(1);
  });
});

describe("statusDaParcela", () => {
  it("classifica aberto, parcial e pago", () => {
    expect(statusDaParcela(0, 1000)).toBe("aberto");
    expect(statusDaParcela(400, 1000)).toBe("parcial");
    expect(statusDaParcela(1000, 1000)).toBe("pago");
  });

  it("sobra de arredondamento conta como pago", () => {
    expect(statusDaParcela(999.995, 1000)).toBe("pago");
  });
});

describe("somaMesesComClamp", () => {
  // Acordo que começa dia 31: fevereiro não tem 31, e a parcela não pode
  // escorregar pra março.
  it("dia 31 cai no último dia do mês curto", () => {
    const d = somaMesesComClamp(new Date(2027, 0, 31), 1);
    expect(d.getMonth()).toBe(1);
    expect(d.getDate()).toBe(28);
  });
});
