/**
 * Story 18.113 — a rota real `GET …/funnels/:funnelId/criativos` sobre um banco
 * falso que HONRA o `where` (lição da 18.99: banco falso que ignora o filtro
 * aprova consulta sem ele).
 *
 * O predicado é lido pelo `PgDialect`: `=`, `>=`, `<=` e `in (...)` sobre
 * colunas, ligados por `and`. Outra forma (`or`, `like`, `is null`) é ignorada —
 * as fixtures não dependem dela. `orderBy` ordena pelas colunas pedidas.
 *
 * Quem usa faz o `vi.mock` de `services/google-sheets.js` e de
 * `services/traffic-analytics.js` no próprio arquivo.
 */
import Fastify from "fastify";
import fp from "fastify-plugin";
import { getTableName, is, Column, SQL, type Table } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import type { Database } from "../../db/client.js";

export type LinhaDoBanco = Record<string, unknown>;
export type BancoFalso = Record<string, LinhaDoBanco[]>;

const dialeto = new PgDialect();
const camel = (s: string) => s.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());

function filtrar(linhas: LinhaDoBanco[], cond: SQL | undefined, tabela: string): LinhaDoBanco[] {
  if (!cond) return linhas;
  const { sql, params } = dialeto.sqlToQuery(cond);
  const re = new RegExp(`"${tabela}"\\."(\\w+)" (=|>=|<=|in) (\\([^)]*\\)|\\$\\d+)`, "g");
  const testes: ((l: LinhaDoBanco) => boolean)[] = [];
  for (const m of sql.matchAll(re)) {
    const campo = camel(m[1]);
    const valores = [...m[3].matchAll(/\$(\d+)/g)].map((x) => params[Number(x[1]) - 1]);
    const op = m[2];
    testes.push((l) => {
      const v = l[campo] as string | number;
      if (op === "in") return valores.includes(v);
      if (op === "=") return v === valores[0];
      if (op === ">=") return String(v) >= String(valores[0]);
      return String(v) <= String(valores[0]);
    });
  }
  return linhas.filter((l) => testes.every((t) => t(l)));
}

function ordenar(linhas: LinhaDoBanco[], criterios: unknown[]): LinhaDoBanco[] {
  const campos = criterios.map((c) => {
    if (is(c, Column)) return { campo: camel((c as Column).name), desc: false };
    const { sql } = dialeto.sqlToQuery(c as SQL);
    const m = sql.match(/"(\w+)"(?: (asc|desc))?$/);
    return { campo: camel(m?.[1] ?? ""), desc: m?.[2] === "desc" };
  });
  return [...linhas].sort((a, b) => {
    for (const { campo, desc } of campos) {
      const x = String(a[campo] ?? "");
      const y = String(b[campo] ?? "");
      if (x !== y) return (x < y ? -1 : 1) * (desc ? -1 : 1);
    }
    return 0;
  });
}

export interface OpcoesDaRota {
  banco: BancoFalso;
  papel: () => string;
  /** Nome da tabela de cada consulta. */
  consultas?: string[];
  orcamentoMs?: number;
}

export function bancoFalso({ banco, consultas }: OpcoesDaRota): Database {
  const select = () => {
    let tabela = "";
    let cond: SQL | undefined;
    let ordem: unknown[] = [];
    const resultado = () => {
      consultas?.push(tabela);
      const linhas = filtrar([...(banco[tabela] ?? [])], cond, tabela);
      return ordem.length ? ordenar(linhas, ordem) : linhas;
    };
    const c: Record<string, unknown> = {
      from: (t: Table) => ((tabela = getTableName(t)), c),
      where: (w: SQL) => ((cond = w), c),
      orderBy: (...o: unknown[]) => ((ordem = o), c),
      innerJoin: () => c,
      limit: () => c,
      then: (ok: (v: unknown) => unknown, erro: (e: unknown) => unknown) =>
        Promise.resolve().then(resultado).then(ok, erro),
    };
    return c;
  };
  const insert = (t: Table) => ({
    values: (v: LinhaDoBanco) => ({
      onConflictDoUpdate: () => {
        const tabela = getTableName(t);
        const linhas = (banco[tabela] ??= []);
        const i = linhas.findIndex(
          (l) => l.projectId === v.projectId && l.scope === v.scope && l.key === v.key,
        );
        if (i >= 0) linhas[i] = v;
        else linhas.push(v);
        return Promise.resolve();
      },
    }),
  });
  return { select, insert } as unknown as Database;
}

export async function montarRotaDosCriativos(opcoes: OpcoesDaRota) {
  const app = Fastify();
  await app.register(
    fp(async (instancia) => {
      instancia.decorate("db", bancoFalso(opcoes));
    }),
  );
  app.addHook("onRequest", async (req) => {
    Object.assign(req, { userId: "u1", userRole: opcoes.papel() });
  });
  const { default: rotas } = await import("../../routes/criativos-do-funil.js");
  await app.register(rotas, { orcamentoMs: opcoes.orcamentoMs });
  await app.ready();
  return app;
}
