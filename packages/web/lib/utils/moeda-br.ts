/**
 * Entrada e saída de dinheiro em formato brasileiro nos formulários.
 *
 * Vivia dentro do `manual-sale-dialog.tsx`; saiu para cá quando o diálogo de
 * recebimentos passou a precisar da mesma leitura — um parser de moeda copiado
 * é um parser que divergeria do outro na primeira correção.
 */

/** Número → texto editável no campo ("1234.5" → "1234,50"). */
export function formatBrCurrencyFromNumber(value: number): string {
  return value.toFixed(2).replace(".", ",");
}

/**
 * Texto digitado → número. Aceita "1.234,56", "1234,56" e "1234.56".
 * Devolve null para vazio, lixo ou valor não positivo — quem chama decide a
 * mensagem de erro.
 */
export function parseBrCurrency(input: string): number | null {
  const cleaned = input.replace(/[^\d.,-]/g, "").trim();
  if (!cleaned) return null;
  const hasComma = cleaned.includes(",");
  const normalized = hasComma ? cleaned.replace(/\./g, "").replace(",", ".") : cleaned;
  const v = parseFloat(normalized);
  if (!isFinite(v) || v <= 0) return null;
  return v;
}
