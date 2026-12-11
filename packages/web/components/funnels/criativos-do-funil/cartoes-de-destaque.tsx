"use client";

import { DollarSign, Sparkles, TrendingUp } from "lucide-react";
import type { LinhaDoCriativo } from "@loyola-x/shared/src/criativos-do-funil";
import type { MetaAdCreative } from "@/lib/hooks/use-traffic-analytics";
import type { CartaoDeDestaque, TipoDoDestaque } from "@/lib/utils/destaques-de-criativos";
import { MiniaturaDoCriativo } from "./miniatura";
import { formatarMetrica, type FormatoDaMetrica } from "./celula";

const ICONE: Record<TipoDoDestaque, typeof DollarSign> = { cpl: DollarSign, roas: TrendingUp, ab: Sparkles };
const FORMATO: Record<TipoDoDestaque, FormatoDaMetrica> = { cpl: "moeda", roas: "roas", ab: "pct" };

/** Os três cartões de destaque, na ordem do AC6. */
export function CartoesDeDestaque({
  cartoes,
  criativoDe,
  onAbrir,
}: {
  cartoes: readonly CartaoDeDestaque[];
  criativoDe: (adId: string) => MetaAdCreative | undefined;
  onAbrir: (linha: LinhaDoCriativo) => void;
}) {
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
      {cartoes.map((c) => {
        const Icone = ICONE[c.tipo];
        return (
          <section
            key={c.tipo}
            aria-label={c.titulo}
            data-destaque={c.tipo}
            className="rounded-xl border border-border bg-card p-4"
          >
            <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
              <Icone className="h-3.5 w-3.5" />
              {c.titulo}
            </div>
            {c.vencedor ? (
              <div className="mt-3 flex items-start gap-3">
                <MiniaturaDoCriativo
                  nome={c.vencedor.nome}
                  creative={criativoDe(c.vencedor.adIdRepresentante)}
                  tamanho={64}
                  onAbrir={() => onAbrir(c.vencedor!)}
                />
                <div className="min-w-0">
                  <p className="text-2xl font-bold tabular-nums" data-valor>
                    {formatarMetrica(c.valor ?? 0, FORMATO[c.tipo])}
                  </p>
                  <p className="truncate text-sm font-medium" title={c.vencedor.nome} data-vencedor>
                    {c.vencedor.nome}
                  </p>
                  <p className="text-xs text-muted-foreground">{c.apoio}</p>
                </div>
              </div>
            ) : (
              <div className="mt-3">
                <p className="text-2xl font-bold text-muted-foreground" data-valor>
                  —
                </p>
                <p className="mt-1 text-xs text-muted-foreground" data-motivo>
                  {c.motivo}
                </p>
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
