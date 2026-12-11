"use client";

import { PRESETS as PRESETS_DE_DIAS } from "@/components/ui/day-range-picker";
import { Button } from "@/components/ui/button";
import type { PeriodoDosCriativos } from "@/lib/utils/criativos-do-funil";

export const TITULO_SEM_GASTO = "Nenhuma campanha do funil gastou ainda.";

/**
 * AC1 / decisão 8 — os presets de dias das etapas (os mesmos do
 * `DayRangePicker`, sem data custom) e "Lançamento inteiro". Este fica
 * desabilitado, com o `title`, quando a API disse que o funil nunca gastou
 * (`primeiroDiaComGasto === null`). Antes da primeira resposta (`undefined`),
 * fica habilitado: a API responde `sem_gasto` se for o caso.
 */
export function SeletorDePeriodo({
  periodo,
  onPeriodo,
  primeiroDiaComGasto,
}: {
  periodo: PeriodoDosCriativos;
  onPeriodo: (p: PeriodoDosCriativos) => void;
  primeiroDiaComGasto: string | null | undefined;
}) {
  const semGasto = primeiroDiaComGasto === null;
  return (
    <div role="group" aria-label="Período" className="flex flex-wrap items-center gap-1">
      {PRESETS_DE_DIAS.map((p) => (
        <Button
          key={p.days}
          size="sm"
          variant={periodo === p.days ? "default" : "outline"}
          aria-pressed={periodo === p.days}
          className="h-8 text-xs"
          onClick={() => onPeriodo(p.days)}
        >
          {p.label}
        </Button>
      ))}
      {/* O `title` fica no invólucro: botão desabilitado não recebe o mouse em todo navegador. */}
      <span title={semGasto ? TITULO_SEM_GASTO : undefined}>
        <Button
          size="sm"
          variant={periodo === "lancamento" ? "default" : "outline"}
          aria-pressed={periodo === "lancamento"}
          className="h-8 text-xs"
          disabled={semGasto}
          title={semGasto ? TITULO_SEM_GASTO : undefined}
          onClick={() => onPeriodo("lancamento")}
        >
          Lançamento inteiro
        </Button>
      </span>
    </div>
  );
}
