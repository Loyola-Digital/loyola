"use client";

import { useMemo, useState } from "react";
import { Check, ChevronLeft, ChevronRight, CalendarClock, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SalePaymentsDialog } from "@/components/funnels/sale-payments-dialog";
import { useManualSales } from "@/lib/hooks/use-manual-sales";
import {
  diaComoChave,
  parseDia,
  recebidoPorParcela,
  somaMesesComClamp,
  statusDaParcela,
  type StatusDaParcela,
} from "@/lib/utils/recebimentos-da-venda";
import type { ManualSale } from "@loyola-x/shared";

interface EventPaymentCalendarProps {
  projectId: string;
  funnelId: string;
  stageId: string;
}

/** Um pagamento previsto (parcela de um acordo) numa data específica. */
interface PaymentOccurrence {
  dateKey: string; // YYYY-MM-DD local
  customerName: string;
  product: string | null;
  /** Valor combinado da parcela. */
  amount: number;
  /** Quanto já entrou nesta parcela (log de recebimentos). */
  recebido: number;
  status: StatusDaParcela;
  installmentNumber: number;
  installmentTotal: number;
  saleId: string;
}

function formatCurrency(v: number): string {
  return v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

/** Gera as ocorrências mensais de todos os acordos de parcelamento ativos. */
function buildOccurrences(sales: ManualSale[]): Map<string, PaymentOccurrence[]> {
  const byDay = new Map<string, PaymentOccurrence[]>();
  for (const sale of sales) {
    if (sale.refundedAt) continue; // venda reembolsada não gera cobrança
    if (
      sale.installmentCount == null ||
      sale.installmentAmount == null ||
      !sale.firstInstallmentDate
    ) {
      continue;
    }
    const first = parseDia(sale.firstInstallmentDate);
    if (!first) continue;
    const porParcela = recebidoPorParcela(sale.payments ?? []);
    for (let i = 0; i < sale.installmentCount; i++) {
      const due = somaMesesComClamp(first, i);
      const key = diaComoChave(due);
      const arr = byDay.get(key) ?? [];
      const recebido = porParcela.get(i + 1) ?? 0;
      arr.push({
        dateKey: key,
        customerName: sale.customerName,
        product: sale.product,
        amount: sale.installmentAmount,
        recebido,
        status: statusDaParcela(recebido, sale.installmentAmount),
        installmentNumber: i + 1,
        installmentTotal: sale.installmentCount,
        saleId: sale.id,
      });
      byDay.set(key, arr);
    }
  }
  return byDay;
}

const WEEKDAY_LABELS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

const MONTH_LABELS = [
  "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
  "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro",
];

/**
 * Calendário de pagamento do parcelamento (Evento Presencial): projeta as
 * parcelas combinadas nas vendas (valor mensal + 1ª parcela + nº de parcelas)
 * numa grade mensal navegável — o que entra em cada data.
 */
export function EventPaymentCalendar({ projectId, funnelId, stageId }: EventPaymentCalendarProps) {
  // Janela larga (2 anos de vendas retroativas): os acordos projetam parcelas
  // pro futuro a partir da venda — independente do range do resto da tela.
  const { data, isLoading } = useManualSales(projectId, funnelId, stageId, 730);

  const today = new Date();
  const [viewYear, setViewYear] = useState(today.getFullYear());
  const [viewMonth, setViewMonth] = useState(today.getMonth()); // 0-based

  const [detailDay, setDetailDay] = useState<string | null>(null);
  // Venda com o log aberto a partir do calendário — é daqui que o
  // financeiro costuma lançar: vê a parcela do dia e registra o que entrou.
  const [paymentsSaleId, setPaymentsSaleId] = useState<string | null>(null);

  const occurrencesByDay = useMemo(
    () => buildOccurrences(data?.sales ?? []),
    [data?.sales],
  );

  // A venda viva (recarregada a cada lançamento) para o diálogo de log.
  const vendasPorId = useMemo(
    () => new Map((data?.sales ?? []).map((s) => [s.id, s])),
    [data?.sales],
  );

  const hasAnyPlan = occurrencesByDay.size > 0;

  // Grade do mês: começa no domingo da semana do dia 1 e fecha no sábado da
  // semana do último dia — sempre semanas completas.
  const gridDays = useMemo(() => {
    const firstOfMonth = new Date(viewYear, viewMonth, 1);
    const start = new Date(viewYear, viewMonth, 1 - firstOfMonth.getDay());
    const lastOfMonth = new Date(viewYear, viewMonth + 1, 0);
    const end = new Date(viewYear, viewMonth, lastOfMonth.getDate() + (6 - lastOfMonth.getDay()));
    const days: Date[] = [];
    for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
      days.push(new Date(d));
    }
    return days;
  }, [viewYear, viewMonth]);

  const monthTotal = useMemo(() => {
    let total = 0;
    let recebido = 0;
    let count = 0;
    let quitadas = 0;
    for (const [key, occs] of occurrencesByDay) {
      const d = parseDia(key);
      if (d && d.getFullYear() === viewYear && d.getMonth() === viewMonth) {
        for (const o of occs) {
          total += o.amount;
          recebido += Math.min(o.recebido, o.amount);
          count += 1;
          if (o.status === "pago") quitadas += 1;
        }
      }
    }
    return { total, recebido, falta: Math.max(0, total - recebido), count, quitadas };
  }, [occurrencesByDay, viewYear, viewMonth]);

  function shiftMonth(delta: number) {
    const d = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(d.getFullYear());
    setViewMonth(d.getMonth());
  }

  function goToday() {
    const now = new Date();
    setViewYear(now.getFullYear());
    setViewMonth(now.getMonth());
  }

  if (isLoading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-9 w-64" />
        <Skeleton className="h-96" />
      </div>
    );
  }

  const todayKey = diaComoChave(today);
  const detailOccurrences = detailDay ? occurrencesByDay.get(detailDay) ?? [] : [];
  const detailDate = detailDay ? parseDia(detailDay) : null;

  return (
    <div className="space-y-4">
      {/* Header: navegação + resumo do mês */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2">
          <Button variant="outline" size="icon" className="h-8 w-8" onClick={() => shiftMonth(-1)}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button variant="outline" size="sm" className="h-8 text-xs" onClick={goToday}>
            Hoje
          </Button>
          <Button variant="outline" size="icon" className="h-8 w-8" onClick={() => shiftMonth(1)}>
            <ChevronRight className="h-4 w-4" />
          </Button>
          <h3 className="text-base font-semibold ml-1">
            {MONTH_LABELS[viewMonth]} {viewYear}
          </h3>
        </div>
        <div className="text-sm text-right">
          <span className="text-muted-foreground">Previsto no mês: </span>
          <span className="font-semibold text-emerald-500">{formatCurrency(monthTotal.total)}</span>
          <span className="text-xs text-muted-foreground ml-1.5">
            ({monthTotal.count} parcela{monthTotal.count !== 1 ? "s" : ""})
          </span>
          {monthTotal.recebido > 0 && (
            <p className="text-xs text-muted-foreground">
              Recebido: <strong className="text-emerald-500">{formatCurrency(monthTotal.recebido)}</strong>
              {" "}· falta {formatCurrency(monthTotal.falta)} ({monthTotal.quitadas} de {monthTotal.count} quitada
              {monthTotal.quitadas !== 1 ? "s" : ""})
            </p>
          )}
        </div>
      </div>

      {!hasAnyPlan && (
        <div className="rounded-lg border border-dashed border-border/40 p-6 text-center space-y-1">
          <CalendarClock className="h-6 w-6 mx-auto text-muted-foreground" />
          <p className="text-sm text-muted-foreground">Nenhum parcelamento cadastrado ainda.</p>
          <p className="text-xs text-muted-foreground">
            Ao lançar (ou editar) uma venda, preencha a seção{" "}
            <strong>Parcelamento</strong> — valor mensal, nº de parcelas e data da 1ª parcela.
          </p>
        </div>
      )}

      {/* Grade do calendário */}
      <div className="rounded-xl border border-border/30 overflow-hidden">
        <div className="grid grid-cols-7 border-b border-border/30 bg-muted/30">
          {WEEKDAY_LABELS.map((w) => (
            <div key={w} className="px-2 py-1.5 text-center text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              {w}
            </div>
          ))}
        </div>
        <div className="grid grid-cols-7">
          {gridDays.map((day) => {
            const key = diaComoChave(day);
            const inMonth = day.getMonth() === viewMonth;
            const isToday = key === todayKey;
            const occs = occurrencesByDay.get(key) ?? [];
            const dayTotal = occs.reduce((s, o) => s + o.amount, 0);
            const dayFalta = occs.reduce((s, o) => s + Math.max(0, o.amount - o.recebido), 0);
            const dayQuitado = dayFalta <= 0.009;
            const visible = occs.slice(0, 3);
            const hidden = occs.length - visible.length;
            return (
              <button
                key={key}
                type="button"
                disabled={occs.length === 0}
                onClick={() => setDetailDay(key)}
                className={`relative min-h-[92px] border-b border-r border-border/20 p-1.5 text-left align-top transition-colors last:border-r-0 ${
                  inMonth ? "" : "bg-muted/20 opacity-50"
                } ${occs.length > 0 ? "cursor-pointer hover:bg-muted/30" : "cursor-default"}`}
              >
                <span
                  className={`inline-flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-medium ${
                    isToday ? "bg-primary text-primary-foreground" : "text-muted-foreground"
                  }`}
                >
                  {day.getDate()}
                </span>
                <div className="mt-0.5 space-y-0.5">
                  {visible.map((o, i) => (
                    <div
                      key={`${o.saleId}-${o.installmentNumber}-${i}`}
                      className={`truncate rounded px-1 py-0.5 text-[10px] leading-tight ${
                        o.status === "pago"
                          ? "bg-emerald-500/20 text-emerald-700 dark:text-emerald-300"
                          : o.status === "parcial"
                            ? "bg-amber-500/10 text-amber-600 dark:text-amber-400"
                            : "bg-muted text-muted-foreground"
                      }`}
                      title={
                        o.status === "pago"
                          ? `${o.customerName} · parcela ${o.installmentNumber}/${o.installmentTotal} · ${formatCurrency(o.amount)} — recebido`
                          : o.status === "parcial"
                            ? `${o.customerName} · parcela ${o.installmentNumber}/${o.installmentTotal} · recebido ${formatCurrency(o.recebido)} de ${formatCurrency(o.amount)}`
                            : `${o.customerName} · parcela ${o.installmentNumber}/${o.installmentTotal} · ${formatCurrency(o.amount)} — a receber`
                      }
                    >
                      {o.status === "pago" && <Check className="mr-0.5 inline h-2.5 w-2.5" />}
                      <span className="font-medium">{o.customerName.split(" ")[0]}</span>{" "}
                      {formatCurrency(o.amount)}
                    </div>
                  ))}
                  {hidden > 0 && (
                    <div className="text-[10px] text-muted-foreground px-1">+{hidden} mais</div>
                  )}
                </div>
                {occs.length > 0 && (
                  <div
                    className={`absolute bottom-1 right-1.5 text-[10px] font-semibold tabular-nums ${
                      dayQuitado ? "text-emerald-500" : "text-muted-foreground"
                    }`}
                    title={dayQuitado ? "Tudo deste dia já entrou" : `Falta ${formatCurrency(dayFalta)} de ${formatCurrency(dayTotal)}`}
                  >
                    {dayQuitado ? formatCurrency(dayTotal) : formatCurrency(dayFalta)}
                  </div>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Detalhe do dia */}
      <Dialog open={!!detailDay} onOpenChange={(open) => !open && setDetailDay(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              Pagamentos de{" "}
              {detailDate
                ? detailDate.toLocaleDateString("pt-BR", { day: "2-digit", month: "long", year: "numeric" })
                : ""}
            </DialogTitle>
            <DialogDescription>
              {detailOccurrences.length} parcela{detailOccurrences.length !== 1 ? "s" : ""} ·{" "}
              total {formatCurrency(detailOccurrences.reduce((s, o) => s + o.amount, 0))}
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-80 space-y-2 overflow-y-auto">
            {detailOccurrences.map((o, i) => (
              <div
                key={`${o.saleId}-${o.installmentNumber}-${i}`}
                className="flex items-center justify-between gap-3 rounded-md border border-border/40 px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{o.customerName}</p>
                  <p className="text-xs text-muted-foreground">
                    Parcela {o.installmentNumber}/{o.installmentTotal}
                    {o.product ? ` · ${o.product}` : ""}
                  </p>
                  {o.status === "pago" ? (
                    <p className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                      <Check className="mr-0.5 inline h-3 w-3" />
                      recebido
                    </p>
                  ) : o.status === "parcial" ? (
                    <p className="text-[11px] text-amber-600 dark:text-amber-400">
                      recebido {formatCurrency(o.recebido)} · falta{" "}
                      {formatCurrency(o.amount - o.recebido)}
                    </p>
                  ) : (
                    <p className="text-[11px] text-muted-foreground">a receber</p>
                  )}
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <span
                    className={`text-sm font-semibold tabular-nums ${
                      o.status === "pago" ? "text-emerald-500" : "text-muted-foreground"
                    }`}
                  >
                    {formatCurrency(o.amount)}
                  </span>
                  <button
                    type="button"
                    onClick={() => setPaymentsSaleId(o.saleId)}
                    className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground hover:underline"
                  >
                    <Wallet className="h-3 w-3" />
                    {o.status === "pago" ? "ver log" : "lançar"}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      <SalePaymentsDialog
        projectId={projectId}
        funnelId={funnelId}
        stageId={stageId}
        sale={paymentsSaleId ? vendasPorId.get(paymentsSaleId) ?? null : null}
        onClose={() => setPaymentsSaleId(null)}
      />
    </div>
  );
}
