/**
 * Story 18.104 (AC6) — o cache da resposta de `creative-performance` (tabelas
 * de Criativos e de LPs) vive 2 h em `public_metrics_cache`. Corrigir a
 * planilha de vendas da etapa limpava só o cache dos dados da planilha
 * (`clearSheetDataCache`), não esta resposta: a tabela de LPs seguia com o
 * número antigo (o zero) por até 2 h.
 *
 * A chave começa por `${stageId}:` (uma por `days`, venda e conjunto de
 * campanhas), então a etapa inteira sai por esse prefixo.
 */
import { createHash } from "node:crypto";
import { and, eq, like } from "drizzle-orm";
import { publicMetricsCache } from "../db/schema.js";
import type { Database } from "../db/client.js";

export const CREATIVE_PERF_SCOPE = "creative-performance";

/**
 * Story 18.109 — a impressão digital das campanhas aplicadas, para a chave.
 * Sem ela, trocar as campanhas da etapa seguia servindo por até 2 h a resposta
 * calculada com as antigas. Só os ids contam: ordem, repetição e nome não mudam.
 */
export function impressaoDasCampanhas(ids: readonly string[]): string {
  return createHash("sha1").update([...new Set(ids)].sort().join(",")).digest("hex").slice(0, 10);
}

/**
 * Story 18.109 — a resposta ainda tem anúncio cuja URL a auto-cura vai buscar
 * (as duas causas curáveis de `listasDaCura`)? Ela nasce provisória: guardada
 * por 2 h, deixaria a LP em "Sem link resolvido" com a URL já no banco.
 */
export function temUrlACurar(payload: unknown): boolean {
  const anuncios = (payload as { lpPorAnuncio?: { anuncios?: { causa?: string | null }[] } } | null)
    ?.lpPorAnuncio?.anuncios;
  return (anuncios ?? []).some((a) => a.causa === "fora_do_cache" || a.causa === "cache_desatualizado");
}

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
