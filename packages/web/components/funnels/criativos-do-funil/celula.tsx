"use client";

import type { Metrica } from "@/lib/utils/destaques-de-criativos";
import { fmtCurrency, fmtInt, fmtPercent } from "@/lib/utils/format-number";

export type FormatoDaMetrica = "moeda" | "inteiro" | "pct" | "roas";

/** ROAS como na galeria Top Criativos (`top-creatives-gallery.tsx`): `2.35x`. */
export function fmtRoas(v: number): string {
  return `${v.toFixed(2)}x`;
}

export function formatarMetrica(valor: number, formato: FormatoDaMetrica): string {
  if (formato === "moeda") return fmtCurrency(valor);
  if (formato === "pct") return fmtPercent(valor);
  if (formato === "roas") return fmtRoas(valor);
  return fmtInt(valor);
}

/**
 * O valor de uma métrica, ou "—" com o motivo no `title` (AC11: nunca 0 sem
 * conta). Contagem simples (`number`) sempre tem número.
 */
export function ValorDaMetrica({ metrica, formato }: { metrica: Metrica | number; formato: FormatoDaMetrica }) {
  if (typeof metrica === "number") return <>{formatarMetrica(metrica, formato)}</>;
  if (metrica.valor === null) {
    return (
      <span className="cursor-help text-muted-foreground" title={metrica.motivo}>
        —
      </span>
    );
  }
  return <>{formatarMetrica(metrica.valor, formato)}</>;
}
