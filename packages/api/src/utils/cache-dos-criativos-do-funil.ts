/**
 * Story 18.113 (@architect, §3) — o cache da resposta de
 * `GET …/funnels/:funnelId/criativos` em `public_metrics_cache`, no padrão de
 * `cache-da-creative-performance.ts`.
 *
 * A chave leva a janela JÁ resolvida (`inicio`, `fim`), e não `days`/`periodo`:
 * o início do "Lançamento inteiro" depende do gasto, e o fim muda à meia-noite.
 * Assim o eco da `janela` (AC12) nunca diverge do que está guardado.
 *
 * O prefixo `${funnelId}:` apaga todas as entradas do funil: a planilha de
 * vendas de qualquer etapa muda o ROAS da seção.
 */
import { and, eq, like } from "drizzle-orm";
import { publicMetricsCache } from "../db/schema.js";
import type { Database } from "../db/client.js";

export const CRIATIVOS_DO_FUNIL_SCOPE = "criativos-do-funil";

/**
 * Versão da chave. Sobe quando o formato ou a regra da resposta mudar — sem
 * subir, o cache serviria a resposta antiga por até 2 h depois do deploy (a
 * mesma lição da `v10` da 18.83/18.107).
 *
 * `v1` (Story 18.113) = a primeira resposta.
 * `v2` (Story 18.113, Q1–Q5 do @po) = lead pago que não é da Meta sai da seção,
 * "Copy" sai do nome, reembolso da Kiwify sai, e os avisos
 * `leadsDeOutrasOrigensPagas`/`planilhasSemUtmSource` entram no payload.
 */
export const VERSAO_DO_CACHE_CRIATIVOS_DO_FUNIL = "v2";

/** TTL da resposta guardada: 2 h, o mesmo da creative-performance. */
export const TTL_DO_CACHE_CRIATIVOS_DO_FUNIL_MS = 2 * 60 * 60 * 1000;

export function prefixoDoCacheDoFunil(funnelId: string): string {
  return `${funnelId}:`;
}

/** `inicio` `null` só no "Lançamento inteiro" sem gasto — que não vai para o cache. */
export function chaveDoCacheCriativosDoFunil(funnelId: string, inicio: string, fim: string): string {
  return `${prefixoDoCacheDoFunil(funnelId)}${inicio}:${fim}:${VERSAO_DO_CACHE_CRIATIVOS_DO_FUNIL}`;
}

/** A condição que apaga todas as entradas do funil, e só elas. */
export function condicaoDoCacheDoFunil(projectId: string, funnelId: string) {
  return and(
    eq(publicMetricsCache.projectId, projectId),
    eq(publicMetricsCache.scope, CRIATIVOS_DO_FUNIL_SCOPE),
    like(publicMetricsCache.key, `${prefixoDoCacheDoFunil(funnelId)}%`),
  );
}

/**
 * Esquece as respostas guardadas do funil. Chamado DEPOIS do write da planilha
 * de vendas. Falha aqui não desfaz a edição: no pior caso, o número velho dura
 * até o TTL.
 */
export async function esquecerCriativosDoFunil(
  db: Database,
  projectId: string,
  funnelId: string,
  avisar: (err: unknown) => void,
): Promise<void> {
  try {
    await db.delete(publicMetricsCache).where(condicaoDoCacheDoFunil(projectId, funnelId));
  } catch (err) {
    avisar(err);
  }
}
