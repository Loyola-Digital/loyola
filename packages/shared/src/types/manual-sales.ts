/**
 * Story 19.9 — Vendas PIX Direto lançadas manualmente no app.
 * Coexistem com vendas vindas da planilha Google Sheets, em seção separada.
 */

import type { MemberkitEnrollmentStatus } from "./memberkit.js";

export type InvoiceStatus = "emitida" | "pendente";

/**
 * Uma entrada de dinheiro de uma venda manual — o log de recebimentos.
 *
 * O parcelamento guardado na venda é a combinação (o que se espera receber);
 * cada `ManualSalePayment` é o que entrou de fato, com o dia em que caiu.
 */
export interface ManualSalePayment {
  id: string;
  amount: number;
  /** Dia em que o dinheiro entrou (YYYY-MM-DD) — não o dia do lançamento. */
  paidAt: string;
  /** PIX, Cartão, Boleto, Dinheiro… null = não informado. */
  method: string | null;
  /** A qual parcela do acordo se refere. null = avulso (reforço, acerto). */
  installmentNumber: number | null;
  note: string | null;
  /** Quem lançou, já pronto pra exibir. */
  createdByName: string;
  /** Quando foi lançado no sistema (ISO). */
  createdAt: string;
}

export interface ManualSale {
  id: string;
  /**
   * Existe comprovante (print/PDF) guardado para esta venda?
   *
   * Só a existência: o arquivo vem por uma rota própria, sob demanda. Trazer o
   * binário na listagem seria pago por toda tela que mostra venda manual.
   * Opcional porque as rotas antigas não devolvem o campo.
   */
  temComprovante?: boolean;
  stageId: string;
  customerName: string;
  customerEmail: string | null;
  customerPhone: string | null;
  value: number;
  sellerUserId: string | null;
  sellerName: string;
  saleDate: string;
  createdBy: string;
  createdAt: string;
  /** Story 19.9 ext: nome do produto vendido (texto livre, manual). */
  product: string | null;
  /**
   * Captação de Evento: como o ingresso foi pago (PIX, Cartão, Dinheiro…).
   * Preenchido pela leitura do comprovante ou à mão. null = não informado.
   */
  paymentMethod: string | null;
  /** Story 19.9 ext: status da NF — null = não preenchido. */
  invoiceStatus: InvoiceStatus | null;
  /** Story 19.10 — valor efetivamente recebido (Caixa) na venda de evento. */
  valorRecebido: number | null;
  /** Story 19.10 — texto livre da negociação (evento presencial). */
  negociacao: string | null;
  /** Story 19.15 — dados fiscais p/ nota (Evento Presencial). CPF normalizado (11 dígitos). */
  customerCpf: string | null;
  /** Story 19.15 — endereço do cliente p/ emissão da nota (Evento Presencial). */
  customerAddress: string | null;
  /** Story 19.15 — valor da nota fiscal, distinto do valor da venda (Evento Presencial). */
  valorNota: number | null;
  /** Story 19.11 — status da matrícula MemberKit desta venda. */
  memberkitStatus: MemberkitEnrollmentStatus | null;
  /** Story 19.11 — quando a matrícula foi sincronizada (ISO). */
  memberkitSyncedAt: string | null;
  /** Story 19.11 — id do membro retornado pelo MemberKit. */
  memberkitUserId: string | null;
  /** Parcelamento (Evento Presencial): nº de parcelas combinadas. null = à vista. */
  installmentCount: number | null;
  /** Parcelamento: valor combinado mensal de cada parcela. */
  installmentAmount: number | null;
  /** Parcelamento: data da 1ª parcela (YYYY-MM-DD); as demais vencem mensalmente. */
  firstInstallmentDate: string | null;
  /** Reembolso (Evento Presencial): quando a venda foi reembolsada (ISO). null = ativa. */
  refundedAt: string | null;
  /** Motivo do reembolso informado ao reembolsar. */
  refundReason: string | null;
  /**
   * Recebimentos já lançados nesta venda, do mais antigo pro mais recente.
   *
   * Opcional porque só a listagem da etapa traz o log; as rotas que devolvem
   * uma venda só (POST/PATCH/refund) omitem o campo.
   */
  payments?: ManualSalePayment[];
}

export interface ManualSaleSellerRanking {
  sellerUserId: string | null;
  sellerName: string;
  totalSales: number;
  totalRevenue: number;
}

export interface ManualSalesSummary {
  totalSales: number;
  totalRevenue: number;
  avgTicket: number;
  sellersRanking: ManualSaleSellerRanking[];
}

export interface ManualSalesResponse {
  sales: ManualSale[];
  summary: ManualSalesSummary;
}

export interface CreateManualSaleInput {
  customerName: string;
  customerEmail?: string;
  customerPhone?: string;
  value: number;
  /**
   * Vendedor como usuário da plataforma (etapas "sales"/"paid"). Story 19.10:
   * opcional — na etapa de Evento Presencial o vendedor é o Closer (texto livre,
   * via `sellerName`), que não é usuário do app. Informar `sellerUserId` OU `sellerName`.
   */
  sellerUserId?: string;
  /** Story 19.10 — nome do vendedor/closer (texto livre), usado quando não há `sellerUserId`. */
  sellerName?: string;
  saleDate: string;
  product?: string;
  invoiceStatus?: InvoiceStatus | null;
  /** Story 19.10 — valor efetivamente recebido (Caixa) na venda de evento. */
  valorRecebido?: number | null;
  /** Story 19.10 — texto livre da negociação (evento presencial); null limpa o campo. */
  negociacao?: string | null;
  /** Story 19.15 — CPF do cliente p/ nota (obrigatório no Evento Presencial). */
  customerCpf?: string | null;
  /** Story 19.15 — endereço do cliente p/ nota (obrigatório no Evento Presencial). */
  customerAddress?: string | null;
  /** Story 19.15 — valor da nota fiscal (obrigatório no Evento Presencial). */
  valorNota?: number | null;
  /** Parcelamento (Evento Presencial): nº de parcelas; null limpa o parcelamento. */
  installmentCount?: number | null;
  /** Parcelamento: valor combinado mensal de cada parcela. */
  installmentAmount?: number | null;
  /** Parcelamento: data da 1ª parcela (YYYY-MM-DD). */
  firstInstallmentDate?: string | null;
}

// NOTA (Story 19.15): a validação de CPF (isValidCpf/normalizeCpf) NÃO mora aqui
// como função exportada. `@loyola-x/shared` é consumido como type-only (web e
// api) — um value import dele quebra o build/runtime, pois `main` aponta pro
// `src/index.ts` cru, cujos re-exports `.js` não existem compilados. Os helpers
// estão inline em packages/api/.../manual-sales.ts e no manual-sale-dialog.tsx.
// Ver memória `web-shared-type-only`.
