/**
 * Story 18.104 (AC6) — o cache da resposta de `creative-performance` (tabelas
 * de Criativos e de LPs) vive 2 h em `public_metrics_cache`. Corrigir a
 * planilha de vendas da etapa limpava só o cache dos dados da planilha
 * (`clearSheetDataCache`), não esta resposta: a tabela de LPs seguia com o
 * número antigo (o zero) por até 2 h.
 *
 * A chave é `${stageId}:${days}:${versão}` (uma por `days`), então a etapa
 * inteira sai pelo prefixo `${stageId}:`.
 */
import { and, eq, like } from "drizzle-orm";
import { publicMetricsCache } from "../db/schema.js";
import type { Database } from "../db/client.js";

export const CREATIVE_PERF_SCOPE = "creative-performance";

/** O começo de toda chave da etapa (`chaveDoCacheCreativePerformance`). */
export function prefixoDoCacheDaEtapa(stageId: string): string {
  return `${stageId}:`;
}

/** A condição que apaga todas as entradas da etapa, e só elas. */
export function condicaoDoCacheDaEtapa(projectId: string, stageId: string) {
  return and(
    eq(publicMetricsCache.projectId, projectId),
    eq(publicMetricsCache.scope, CREATIVE_PERF_SCOPE),
    like(publicMetricsCache.key, `${prefixoDoCacheDaEtapa(stageId)}%`),
  );
}

/**
 * Esquece a resposta guardada da etapa. Chamado DEPOIS do write da planilha.
 * Falha aqui não desfaz a edição: no pior caso, o número velho dura até o TTL.
 */
export async function esquecerCreativePerformanceDaEtapa(
  db: Database,
  projectId: string,
  stageId: string,
  avisar: (err: unknown) => void,
): Promise<void> {
  try {
    await db.delete(publicMetricsCache).where(condicaoDoCacheDaEtapa(projectId, stageId));
  } catch (err) {
    avisar(err);
  }
}
