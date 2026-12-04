"use client";

import { useEffect, useMemo, useState } from "react";
import { Loader2, Plus, Trash2, Wallet } from "lucide-react";
import { toast } from "sonner";
import type { ManualSale } from "@loyola-x/shared";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAddSalePayment, useDeleteSalePayment } from "@/lib/hooks/use-manual-sales";
import { parseBrCurrency } from "@/lib/utils/moeda-br";
import {
  recebidoPorParcela,
  resumoDeRecebimentos,
  statusDaParcela,
} from "@/lib/utils/recebimentos-da-venda";

interface SalePaymentsDialogProps {
  projectId: string;
  funnelId: string;
  stageId: string;
  /** Venda aberta no diálogo. null = fechado. */
  sale: ManualSale | null;
  onClose: () => void;
}

const AVULSO = "avulso";

function formatCurrency(v: number): string {
  return v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function formatDia(key: string | null): string {
  if (!key) return "—";
  const m = key.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : key;
}

function hojeComoChave(): string {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

/**
 * O log de recebimentos de uma venda de evento: o que foi combinado, o que já
 * entrou (com o dia em que entrou) e o formulário pra lançar a entrada nova.
 *
 * Não existe editar um lançamento — corrigir é apagar e lançar de novo. É um
 * livro de caixa: a linha vale pelo que foi registrado, não pela última versão.
 */
export function SalePaymentsDialog({
  projectId,
  funnelId,
  stageId,
  sale,
  onClose,
}: SalePaymentsDialogProps) {
  const addPayment = useAddSalePayment(projectId, funnelId, stageId);
  const deletePayment = useDeleteSalePayment(projectId, funnelId, stageId);

  const [valor, setValor] = useState("");
  const [dia, setDia] = useState(hojeComoChave());
  const [parcela, setParcela] = useState<string>(AVULSO);
  const [forma, setForma] = useState("PIX");
  const [obs, setObs] = useState("");
  // Confirmação de exclusão na própria linha: diálogo dentro de diálogo rouba o
  // foco e some atrás do primeiro.
  const [confirmandoId, setConfirmandoId] = useState<string | null>(null);

  const payments = useMemo(() => sale?.payments ?? [], [sale]);
  const resumo = useMemo(
    () =>
      sale
        ? resumoDeRecebimentos(sale)
        : null,
    [sale],
  );
  const porParcela = useMemo(() => recebidoPorParcela(payments), [payments]);

  // Ao abrir (ou quando o log muda), o formulário já vem na próxima parcela em
  // aberto com o valor combinado — o lançamento comum é "entrou a parcela".
  useEffect(() => {
    if (!sale) return;
    const r = resumoDeRecebimentos(sale);
    setParcela(r.proximaParcela != null ? String(r.proximaParcela) : AVULSO);
    const faltaNaParcela =
      r.proximaParcela != null && sale.installmentAmount != null
        ? sale.installmentAmount - (recebidoPorParcela(sale.payments ?? []).get(r.proximaParcela) ?? 0)
        : null;
    setValor(faltaNaParcela != null && faltaNaParcela > 0 ? faltaNaParcela.toFixed(2).replace(".", ",") : "");
    setDia(hojeComoChave());
    setForma(sale.paymentMethod?.trim() || "PIX");
    setObs("");
    setConfirmandoId(null);
    // Depende do ID e da quantidade de lançamentos (não do objeto): assim o
    // formulário se reinicia ao abrir e depois de cada recebimento lançado, e
    // não no meio da digitação por causa de um refetch.
  }, [sale?.id, payments.length]);

  if (!sale || !resumo) return null;

  const temAcordo = sale.installmentCount != null && sale.installmentAmount != null;

  async function handleAdd() {
    const amount = parseBrCurrency(valor);
    if (amount == null) {
      toast.error("Informe o valor que entrou (ex: 1.000,00)");
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) {
      toast.error("Informe a data em que o dinheiro entrou");
      return;
    }
    try {
      await addPayment.mutateAsync({
        saleId: sale!.id,
        amount,
        paidAt: dia,
        method: forma.trim() || undefined,
        installmentNumber: parcela === AVULSO ? null : Number(parcela),
        note: obs.trim() || undefined,
      });
      toast.success(`Recebimento de ${formatCurrency(amount)} lançado`);
      setValor("");
      setObs("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao lançar o recebimento");
    }
  }

  async function handleDelete(paymentId: string) {
    try {
      await deletePayment.mutateAsync({ saleId: sale!.id, paymentId });
      toast.success("Recebimento apagado");
      setConfirmandoId(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao apagar o recebimento");
    }
  }

  return (
    <Dialog open={!!sale} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Wallet className="h-4 w-4 text-emerald-500" />
            Recebimentos — {sale.customerName}
          </DialogTitle>
          <DialogDescription>
            {sale.product ? `${sale.product} · ` : ""}
            venda de {formatCurrency(sale.value)}
            {sale.refundedAt ? " · venda reembolsada" : ""}
          </DialogDescription>
        </DialogHeader>

        {/* Quanto entrou contra quanto falta */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {[
            { rotulo: "Faturado", valor: sale.value, cor: "" },
            { rotulo: "Coletado na venda", valor: resumo.sinal, cor: "" },
            { rotulo: "Recebido depois", valor: resumo.recebidoEmParcelas, cor: "text-emerald-500" },
            {
              rotulo: resumo.saldo < 0 ? "Recebido a mais" : "Falta receber",
              valor: Math.abs(resumo.saldo),
              cor: resumo.saldo > 0 ? "text-amber-500" : "text-emerald-500",
            },
          ].map((c) => (
            <div key={c.rotulo} className="rounded-lg border border-border/40 px-3 py-2">
              <p className="text-[10px] uppercase tracking-wide text-muted-foreground">{c.rotulo}</p>
              <p className={`text-sm font-semibold tabular-nums ${c.cor}`}>{formatCurrency(c.valor)}</p>
            </div>
          ))}
        </div>

        {temAcordo && (
          <p className="text-xs text-muted-foreground">
            Combinado: <strong>{sale.installmentCount}x de {formatCurrency(sale.installmentAmount!)}</strong>
            {sale.firstInstallmentDate ? ` a partir de ${formatDia(sale.firstInstallmentDate)}` : ""} ·{" "}
            {resumo.parcelasPagas} de {sale.installmentCount} quitada
            {resumo.parcelasPagas !== 1 ? "s" : ""}
            {resumo.proximaParcela != null && (
              <>
                {" "}· próxima: {resumo.proximaParcela}ª
                {resumo.vencimentoDaProxima ? ` (vence ${formatDia(resumo.vencimentoDaProxima)})` : ""}
              </>
            )}
          </p>
        )}

        {/* Lançar o que entrou */}
        <div className="rounded-lg border border-border/40 p-3 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div className="space-y-1">
              <Label htmlFor="rec-valor" className="text-xs">
                Valor que entrou *
              </Label>
              <Input
                id="rec-valor"
                value={valor}
                onChange={(e) => setValor(e.target.value)}
                placeholder="1.000,00"
                inputMode="decimal"
                className="h-9 tabular-nums"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="rec-dia" className="text-xs">
                Data em que entrou *
              </Label>
              <Input
                id="rec-dia"
                type="date"
                value={dia}
                onChange={(e) => setDia(e.target.value)}
                className="h-9"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="rec-parcela" className="text-xs">
                Parcela
              </Label>
              <Select value={parcela} onValueChange={setParcela}>
                <SelectTrigger id="rec-parcela" className="h-9">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={AVULSO}>Avulso (fora do acordo)</SelectItem>
                  {temAcordo &&
                    Array.from({ length: sale.installmentCount! }, (_, i) => i + 1).map((n) => {
                      const st = statusDaParcela(porParcela.get(n) ?? 0, sale.installmentAmount!);
                      return (
                        <SelectItem key={n} value={String(n)}>
                          {n}ª parcela
                          {st === "pago" ? " — quitada" : st === "parcial" ? " — parcial" : ""}
                        </SelectItem>
                      );
                    })}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="rec-forma" className="text-xs">
                Forma
              </Label>
              <Input
                id="rec-forma"
                value={forma}
                onChange={(e) => setForma(e.target.value)}
                placeholder="PIX"
                maxLength={40}
                className="h-9"
              />
            </div>
          </div>
          <div className="flex items-end gap-3">
            <div className="flex-1 space-y-1">
              <Label htmlFor="rec-obs" className="text-xs">
                Observação
              </Label>
              <Input
                id="rec-obs"
                value={obs}
                onChange={(e) => setObs(e.target.value)}
                placeholder="Opcional — ex: pagou no cartão da esposa"
                maxLength={500}
                className="h-9"
              />
            </div>
            <Button onClick={handleAdd} disabled={addPayment.isPending} className="gap-1.5">
              {addPayment.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Plus className="h-3.5 w-3.5" />
              )}
              Lançar
            </Button>
          </div>
        </div>

        {/* O log */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Log de recebimentos
            </h4>
            {payments.length > 0 && (
              <span className="text-xs text-muted-foreground tabular-nums">
                {payments.length} lançamento{payments.length !== 1 ? "s" : ""} ·{" "}
                {formatCurrency(resumo.recebidoEmParcelas)}
              </span>
            )}
          </div>

          {payments.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border/40 px-3 py-6 text-center text-xs text-muted-foreground">
              Nada lançado ainda. Quando o dinheiro entrar, registre aqui o valor e o dia.
            </p>
          ) : (
            <ul className="divide-y divide-border/30 rounded-lg border border-border/40">
              {payments.map((p) => (
                <li key={p.id} className="flex items-start justify-between gap-3 px-3 py-2">
                  <div className="min-w-0">
                    <p className="text-sm">
                      <span className="font-semibold tabular-nums">{formatCurrency(p.amount)}</span>
                      <span className="text-muted-foreground"> em {formatDia(p.paidAt)}</span>
                      {p.installmentNumber != null ? (
                        <span className="ml-1.5 inline-flex items-center rounded-full bg-emerald-100 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400">
                          {p.installmentNumber}
                          {sale.installmentCount ? `/${sale.installmentCount}` : "ª"}
                        </span>
                      ) : (
                        <span className="ml-1.5 inline-flex items-center rounded-full bg-muted px-1.5 py-0.5 text-[9px] font-semibold text-muted-foreground">
                          avulso
                        </span>
                      )}
                      {p.method && <span className="text-muted-foreground"> · {p.method}</span>}
                    </p>
                    {p.note && <p className="text-xs text-muted-foreground">{p.note}</p>}
                    <p className="text-[10px] text-muted-foreground/70">
                      lançado por {p.createdByName} em {formatDia(p.createdAt.slice(0, 10))}
                    </p>
                  </div>
                  {confirmandoId === p.id ? (
                    <span className="flex shrink-0 items-center gap-2 text-xs">
                      <button
                        type="button"
                        onClick={() => handleDelete(p.id)}
                        disabled={deletePayment.isPending}
                        className="font-semibold text-red-600 hover:underline"
                      >
                        Apagar
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmandoId(null)}
                        className="text-muted-foreground hover:underline"
                      >
                        Cancelar
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmandoId(p.id)}
                      className="shrink-0 text-muted-foreground transition-colors hover:text-red-600"
                      title="Apagar este lançamento"
                      aria-label="Apagar lançamento"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
