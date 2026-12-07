"use client";

/**
 * Story 51.2 — o funil do app do Lyrio, do PostHog, na etapa.
 *
 * O que esta tela existe para mostrar: o pedaço que o RevenueCat não vê. Ele
 * começa a contar quando alguém já pagou; as ~9.800 pessoas que abrem o quiz e
 * as ~6.000 que chegam ao paywall não apareciam em nenhum lugar do painel.
 *
 * Duas honestidades ficam na cara, não no rodapé:
 *
 * 1. **Não é funil ordenado.** Cada degrau conta pessoas distintas que
 *    disparam aquele evento na janela, tenham passado pelos anteriores ou não.
 *    A taxa é razão entre dois públicos, não conversão pessoa a pessoa.
 * 2. **Trial e compra aqui contam PESSOA**, e o bloco do RevenueCat acima conta
 *    assinatura. Os dois números não batem por construção, e quem manda no
 *    dinheiro é o RevenueCat.
 */

import { Activity, AlertTriangle, TrendingDown } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { useFunilDoApp, type DegrauDoFunil } from "@/lib/hooks/use-funil-do-app";

function numero(n: number): string {
  return n.toLocaleString("pt-BR");
}

function pct(v: number | null): string {
  return v === null ? "—" : `${(v * 100).toFixed(1)}%`;
}

/** Os dois últimos degraus vêm do RevenueCat via PostHog — contam pessoa. */
const DEGRAUS_DO_REVENUECAT = new Set(["rc_trial_started_event", "rc_initial_purchase_event"]);

function Degrau({
  d,
  topo,
  vazamento,
}: {
  d: DegrauDoFunil;
  topo: number;
  vazamento: boolean;
}) {
  // Barra proporcional ao topo: é o que faz o degrau estreito salta aos olhos.
  const largura = topo > 0 ? Math.max((d.pessoas / topo) * 100, 0.5) : 0;

  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <span className="flex items-center gap-1.5 text-sm">
          {d.rotulo}
          {DEGRAUS_DO_REVENUECAT.has(d.evento) && (
            <Badge
              variant="outline"
              className="text-[9px]"
              title="Vem do RevenueCat pelo PostHog e conta PESSOA. O bloco do RevenueCat conta assinatura — os dois não batem por construção."
            >
              do app
            </Badge>
          )}
        </span>
        <span className="text-sm tabular-nums">
          <strong>{numero(d.pessoas)}</strong>
          <span className="ml-1.5 text-xs text-muted-foreground">
            {pct(d.taxaDoAnterior)} do anterior
          </span>
          <span className="ml-1.5 text-xs text-muted-foreground/70">
            {pct(d.taxaDoTopo)} do topo
          </span>
        </span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-muted">
        <div
          className={vazamento ? "h-full rounded-full bg-destructive/70" : "h-full rounded-full bg-primary/70"}
          style={{ width: `${largura}%` }}
        />
      </div>
    </div>
  );
}

export function LyrioFunilDoApp({
  funnelId,
  stageId,
  days = 30,
}: {
  funnelId: string;
  stageId: string;
  days?: number;
}) {
  const { data, isLoading, error } = useFunilDoApp({ funnelId, stageId, days });

  if (isLoading) {
    return (
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-muted-foreground">Funil do app</h2>
        <Skeleton className="h-56 rounded-xl" />
      </section>
    );
  }

  if (error) {
    return (
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-muted-foreground">Funil do app</h2>
        <div className="rounded-2xl border border-destructive/30 bg-destructive/5 p-5 text-sm">
          <div className="flex items-center gap-2 font-medium">
            <AlertTriangle className="h-4 w-4 text-destructive" />
            Não foi possível ler o PostHog
          </div>
          <p className="mt-1 text-muted-foreground">
            {error instanceof Error ? error.message : "Erro desconhecido"}
          </p>
        </div>
      </section>
    );
  }

  if (!data) return null;

  if (data.vazio === "sem-credencial" || data.semDado) {
    return (
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-muted-foreground">Funil do app</h2>
        <div className="rounded-2xl border border-border/30 bg-card/60 p-8 text-center">
          <Activity className="mx-auto mb-3 h-8 w-8 text-muted-foreground" />
          <p className="font-medium">
            {data.vazio === "sem-credencial"
              ? "PostHog não conectado nesta empresa"
              : "Nenhum evento do app no período"}
          </p>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
            {data.vazio === "sem-credencial"
              ? "Cadastre o projeto do PostHog em Ajustes → Tráfego para este bloco se encher."
              : "O projeto está conectado, mas não registrou nenhum dos eventos do funil nesta janela."}
          </p>
        </div>
      </section>
    );
  }

  const topo = data.degraus[0]?.pessoas ?? 0;

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-muted-foreground">
          <Activity className="h-4 w-4 text-orange-500" />
          Funil do app — últimos {days} dias
        </h2>
        {data.maiorVazamento && (
          <span className="flex items-center gap-1.5 text-xs text-destructive">
            <TrendingDown className="h-3.5 w-3.5" />
            maior queda: {numero(data.maiorVazamento.pessoas)} pessoas entre{" "}
            {data.maiorVazamento.de} e {data.maiorVazamento.para}
          </span>
        )}
      </div>

      <div className="space-y-3 rounded-2xl border border-border/30 bg-card/60 p-5">
        {data.degraus.map((d, i) => (
          <Degrau
            key={d.evento}
            d={d}
            topo={topo}
            vazamento={
              !!data.maiorVazamento &&
              i > 0 &&
              data.degraus[i - 1].rotulo === data.maiorVazamento.de &&
              d.rotulo === data.maiorVazamento.para
            }
          />
        ))}

        <p className="border-t border-border/30 pt-3 text-[11px] leading-snug text-muted-foreground">
          Cada degrau conta <strong>pessoas distintas</strong> que dispararam aquele evento
          na janela — não é um funil ordenado, então quem chega ao paywall sem terminar o
          quiz entra só no degrau do paywall. Trial e compra vêm do RevenueCat pelo PostHog
          e contam pessoa; a verdade do dinheiro é o bloco do RevenueCat acima, que conta
          assinatura.
        </p>
      </div>

      {data.uso.length > 0 && (
        <div className="rounded-2xl border border-border/30 bg-card/60 p-5">
          <h3 className="text-xs font-semibold text-muted-foreground">
            Uso do produto — pessoas no período
          </h3>
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {data.uso.map((u) => (
              <div key={u.evento} className="rounded-lg border border-border/40 px-3 py-2">
                <div className="text-lg font-semibold tabular-nums">{numero(u.pessoas)}</div>
                <div className="text-[11px] leading-snug text-muted-foreground">{u.rotulo}</div>
              </div>
            ))}
          </div>
          <p className="mt-3 text-[11px] leading-snug text-muted-foreground">
            Públicos pequenos perto do topo do funil, de propósito: é aqui que se vê se quem
            assinou usa o app.
          </p>
        </div>
      )}
    </section>
  );
}
