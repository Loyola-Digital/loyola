/**
 * Story 18.103 (AC6) — o dia de uma célula de data da planilha, em UM lugar só.
 *
 * Nasceu em `packages/web/lib/utils/spreadsheet-filters.ts`, onde decide em que
 * dia cada lead cai na tabela "Dados diários" (`Total Leads`). A 18.103 passou a
 * contar leads por faixa NA API, e o lead tem que cair no MESMO dia nas duas
 * colunas: com duas funções de data, um formato que só uma delas entende põe a
 * mesma pessoa em dias diferentes, e nada na tela avisa.
 *
 * O corpo é o de antes, sem mudança: o web reexporta daqui.
 *
 * NÃO é módulo folha (importa `./dia-do-negocio.js`), então o web importa pela
 * raiz `@loyola-x/shared`, como a API. Por subpath o Turbopack não resolve o
 * `.js` e o build quebra (teste `subpath-do-shared-18103`).
 */
import { diaDoInstante } from "./dia-do-negocio.js";

/**
 * Normaliza string de data em diferentes formatos (ISO, BR DD/MM/YYYY, ou parseável pelo Date)
 * para o formato canônico YYYY-MM-DD.
 *
 * Retorna null quando a string não pode ser normalizada.
 */
export function normaliseDate(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  // Story 18.100 (AC5): instante com fuso (`2026-10-28T22:54:52-05:00`, a aba do
  // Lead Form) vai para o dia de São Paulo, como a API já fazia. O `slice`
  // abaixo usaria o dia do PRÓPRIO offset. Dia escrito e ISO sem fuso seguem.
  const diaDeSaoPaulo = diaDoInstante(trimmed);
  if (diaDeSaoPaulo) return diaDeSaoPaulo;
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return trimmed.slice(0, 10);
  const brMatch = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\D|$)/);
  if (brMatch) {
    const [, d, m, y] = brMatch;
    return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  }
  const ts = Date.parse(trimmed);
  if (!isNaN(ts)) return new Date(ts).toISOString().slice(0, 10);
  return null;
}
