/**
 * Shared types for the "Planilhas Genéricas no Funil" feature (EPIC-17).
 * Mirrors the backend schema in packages/api/src/db/schema.ts (funnelSpreadsheets).
 */

// "applications" = formulário de aplicação do comercial que roda depois do
// lançamento pago. Tipo próprio porque o gráfico de volume diário localiza a
// planilha pelo tipo, no funil atual e no de comparação.
export type FunnelSpreadsheetType =
  | "leads"
  | "sales"
  | "custom"
  | "applications"
  /**
   * Story 29.55 — os dois tipos do perpétuo, que esta feature NÃO cria nem
   * edita, mas RECEBE: a listagem do backend devolve tudo do funil sem filtrar
   * por tipo, então eles chegam aqui. Fora do union, o badge renderizava sem
   * texto (`TYPE_LABEL[type]` = `undefined`) e o `tsc` não avisava, porque o
   * tipo mentia sobre o que a API devolve.
   */
  | "perpetual_sales"
  | "perpetual_upsell";

export interface ColumnMapping {
  name?: string;
  email?: string;
  phone?: string;
  date?: string;
  status?: string;
  value?: string;
  /** Story 18.17: coluna da planilha com a faixa de scoring (A/B/C/D) */
  faixa?: string;
  /**
   * A página que captou o lead, como a própria planilha escreve — na captação
   * do fzm4 são slugs do teste de LP (`fzm4dez26-captura-a/b/c`).
   *
   * No mapeamento aparece junto dos UTMs, por ser origem do lead, mas não é
   * um utm: quem preenche é o formulário da página, não o link do anúncio — e
   * por isso ela sobrevive ao lead que chega sem utm nenhum.
   */
  pagina?: string;
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_content?: string;
  utm_term?: string;
}

export interface FunnelSpreadsheet {
  id: string;
  funnelId: string;
  stageId: string | null;
  label: string;
  type: FunnelSpreadsheetType;
  spreadsheetId: string;
  spreadsheetName: string;
  sheetName: string;
  columnMapping: ColumnMapping;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface FunnelSpreadsheetRow {
  values: string[];
  named: Partial<Record<keyof ColumnMapping, string>>;
}

export interface FunnelSpreadsheetData {
  headers: string[];
  rows: FunnelSpreadsheetRow[];
  mapping: ColumnMapping;
  totalRows: number;
}

/**
 * Fonte de leads por webhook: uma planilha virtual cujas linhas moram no X, não
 * no Google. O backend marca com este prefixo no `spreadsheetId`
 * (`services/webhook-leads.ts`), e a tela usa isso para não oferecer "abrir a
 * planilha" nem "mapear colunas" onde não há planilha.
 */
export const PREFIXO_FONTE_WEBHOOK = "webhook:";

export function ehFonteDeWebhook(s: Pick<FunnelSpreadsheet, "spreadsheetId">): boolean {
  return s.spreadsheetId.startsWith(PREFIXO_FONTE_WEBHOOK);
}
