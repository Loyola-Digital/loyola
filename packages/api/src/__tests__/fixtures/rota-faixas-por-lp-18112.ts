/**
 * Story 18.112 — a rota real `lead-scoring/faixas-por-lp` sobre um banco falso,
 * para o teste da API e para o teste de fio do web (da rota até a célula).
 *
 * O banco falso honra o `where` de `funnel_spreadsheets` (lê o predicado pelo
 * `PgDialect`): consulta sem a etapa ou sem o tipo devolve a planilha errada.
 *
 * Quem usa faz o `vi.mock` de `services/google-sheets.js` no próprio arquivo.
 */
import Fastify from "fastify";
import fp from "fastify-plugin";
import { getTableName, type SQL, type Table } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import type { Database } from "../../db/client.js";

export type LinhaDoBanco = Record<string, unknown>;
export type BancoFalso = Record<string, LinhaDoBanco[]>;

export interface OpcoesDaRota {
  banco: BancoFalso;
  /** Quem pede, lido a cada pedido. */
  papel: () => string;
  /** Recebe o nome da tabela de cada consulta feita. */
  consultas?: string[];
}

const dialeto = new PgDialect();

function consulta({ banco, consultas }: OpcoesDaRota): unknown {
  let tabela = "";
  let cond: SQL | undefined;
  let ordenada = false;
  const resultado = (): LinhaDoBanco[] => {
    consultas?.push(tabela);
    let linhas = [...(banco[tabela] ?? [])];
    if (tabela !== "funnel_spreadsheets") return linhas;
    const q = cond ? dialeto.sqlToQuery(cond) : { sql: "", params: [] as unknown[] };
    const igual = (coluna: string, campo: string) => {
      const m = q.sql.match(new RegExp(`"${coluna}" = \\$(\\d+)`));
      if (m) linhas = linhas.filter((l) => l[campo] === q.params[Number(m[1]) - 1]);
    };
    igual("stage_id", "stageId");
    igual("funnel_id", "funnelId");
    igual("type", "type");
    if (ordenada) linhas.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    return linhas;
  };
  const c: Record<string, unknown> = {
    from: (t: Table) => ((tabela = getTableName(t)), c),
    where: (w: SQL) => ((cond = w), c),
    orderBy: () => ((ordenada = true), c),
    innerJoin: () => c,
    limit: () => c,
    then: (ok: (v: unknown) => unknown, erro: (e: unknown) => unknown) =>
      Promise.resolve().then(resultado).then(ok, erro),
  };
  return c;
}

export async function montarRotaDeFaixas(opcoes: OpcoesDaRota) {
  const app = Fastify();
  await app.register(
    fp(async (instancia) => {
      instancia.decorate("db", { select: () => consulta(opcoes) } as unknown as Database);
    }),
  );
  app.addHook("onRequest", async (req) => {
    Object.assign(req, { userId: "u1", userRole: opcoes.papel() });
  });
  const { default: leadScoringRoutes } = await import("../../routes/lead-scoring.js");
  await app.register(leadScoringRoutes);
  await app.ready();
  return app;
}
