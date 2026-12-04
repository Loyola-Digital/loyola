import type { ManualSale, ManualSalePayment } from "@loyola-x/shared";

/**
 * O que já entrou de uma venda de evento, contra o que foi combinado.
 *
 * A venda guarda duas coisas diferentes que é fácil confundir: o `valorRecebido`
 * ("Coletado") é o dinheiro que entrou na hora da venda — o sinal —, e o
 * parcelamento é só a combinação do que vem depois. O log de recebimentos
 * (`payments`) é o que entrou de fato depois disso. Tudo aqui parte desses três.
 */

/** Status de uma parcela do acordo diante do que já entrou nela. */
export type StatusDaParcela = "pago" | "parcial" | "aberto";

/**
 * Soma months preservando o dia do vencimento, com clamp pro último dia do mês
 * curto (31/01 + 1 mês → 28/02).
 *
 * Mesma regra do servidor (`event-payment-alerts.ts`) — manter as duas em
 * sincronia; é ela que decide em que dia cada parcela cai.
 */
export function somaMesesComClamp(base: Date, meses: number): Date {
  const y = base.getFullYear();
  const m = base.getMonth() + meses;
  const ultimoDia = new Date(y, m + 1, 0).getDate();
  return new Date(y, m, Math.min(base.getDate(), ultimoDia));
}

/** Parse local de YYYY-MM-DD (sem o deslocamento de fuso do construtor ISO). */
export function parseDia(key: string): Date | null {
  const m = key.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return isNaN(d.getTime()) ? null : d;
}

export function diaComoChave(d: Date): string {
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

/** Quanto entrou em cada parcela. Recebimento avulso (sem nº) fica de fora. */
export function recebidoPorParcela(payments: ManualSalePayment[]): Map<number, number> {
  const mapa = new Map<number, number>();
  for (const p of payments) {
    if (p.installmentNumber == null) continue;
    mapa.set(p.installmentNumber, (mapa.get(p.installmentNumber) ?? 0) + p.amount);
  }
  return mapa;
}

/**
 * Status de uma parcela. `combinado` é o valor mensal do acordo.
 *
 * O meio centavo de tolerância é o mesmo do servidor: sobra de arredondamento
 * não deixa uma parcela eternamente "parcial".
 */
export function statusDaParcela(
  recebido: number,
  combinado: number,
): StatusDaParcela {
  if (recebido <= 0) return "aberto";
  if (combinado - recebido <= 0.009) return "pago";
  return "parcial";
}

export interface ResumoDeRecebimentos {
  /** Sinal lançado na venda (campo "Coletado"). */
  sinal: number;
  /** Soma de tudo que foi lançado no log de recebimentos. */
  recebidoEmParcelas: number;
  /** Sinal + recebimentos: o dinheiro que entrou desta venda. */
  totalRecebido: number;
  /** Faturado − total recebido. Negativo é cobrança a mais, e aparece como tal. */
  saldo: number;
  /** Total combinado no parcelamento (parcelas × valor), null = à vista. */
  acordoTotal: number | null;
  /** Quantas parcelas do acordo estão quitadas. */
  parcelasPagas: number;
  /** Total de parcelas combinadas. null = venda sem parcelamento. */
  parcelasTotal: number | null;
  /** Nº da 1ª parcela ainda não quitada — o que a tela sugere ao lançar. */
  proximaParcela: number | null;
  /** Vencimento dessa próxima parcela (YYYY-MM-DD). */
  vencimentoDaProxima: string | null;
}

/** O retrato de uma venda: o que foi combinado, o que entrou e o que falta. */
export function resumoDeRecebimentos(
  sale: Pick<
    ManualSale,
    "value" | "valorRecebido" | "installmentCount" | "installmentAmount" | "firstInstallmentDate"
  > & { payments?: ManualSalePayment[] },
): ResumoDeRecebimentos {
  const payments = sale.payments ?? [];
  const sinal = sale.valorRecebido ?? 0;
  const recebidoEmParcelas = payments.reduce((acc, p) => acc + p.amount, 0);
  const totalRecebido = sinal + recebidoEmParcelas;

  const count = sale.installmentCount;
  const amount = sale.installmentAmount;
  const acordoTotal = count != null && amount != null ? count * amount : null;

  let parcelasPagas = 0;
  let proximaParcela: number | null = null;
  if (count != null && amount != null) {
    const porParcela = recebidoPorParcela(payments);
    for (let n = 1; n <= count; n++) {
      if (statusDaParcela(porParcela.get(n) ?? 0, amount) === "pago") {
        parcelasPagas += 1;
      } else if (proximaParcela == null) {
        proximaParcela = n;
      }
    }
  }

  let vencimentoDaProxima: string | null = null;
  if (proximaParcela != null && sale.firstInstallmentDate) {
    const primeira = parseDia(sale.firstInstallmentDate);
    if (primeira) {
      vencimentoDaProxima = diaComoChave(somaMesesComClamp(primeira, proximaParcela - 1));
    }
  }

  return {
    sinal,
    recebidoEmParcelas,
    totalRecebido,
    saldo: sale.value - totalRecebido,
    acordoTotal,
    parcelasPagas,
    parcelasTotal: count,
    proximaParcela,
    vencimentoDaProxima,
  };
}
