/**
 * Story 18.115 — as abas da tela da etapa de Vendas e o `?tab=` que ela aceita.
 *
 * A etapa de Vendas não passa por `montarMenuDeAbas()` (render dedicado em
 * `page.tsx`), então o `?tab=` dali não chega aqui. Esta tela aceita os
 * `value`s das próprias abas — inclusive `ga4`, o mesmo da Captação, para o
 * link da Analytics servir nas duas. Qualquer outro valor abre o Dashboard.
 */
export const ABAS_DA_ETAPA_DE_VENDAS = ["dashboard", "spreadsheet", "x1", "mautic", "ga4"] as const;

export type AbaDaEtapaDeVendas = (typeof ABAS_DA_ETAPA_DE_VENDAS)[number];

export function abaInicialDaEtapaDeVendas(pedida: string | null | undefined): AbaDaEtapaDeVendas {
  return (ABAS_DA_ETAPA_DE_VENDAS as readonly string[]).includes(pedida ?? "")
    ? (pedida as AbaDaEtapaDeVendas)
    : "dashboard";
}
