// Aplica a migration 0195_disparos_ocultos_de_x1.sql — a lista de disparos de X1
// que cada etapa não mostra.
//
// Mesmo padrão dos outros apply-*: usa a DATABASE_URL do .env. Idempotente
// (`ADD COLUMN IF NOT EXISTS`), então rodar duas vezes dá o mesmo resultado.
//
// ⚠️ A DATABASE_URL local aponta para PRODUÇÃO (ver memória `db-dev-equals-prod`).
// Rodar isto é mexer em produção. Só depois do merge.
//
// ⚠️ E ANTES do deploy da API: o `schema.ts` passa a declarar a coluna, e o
// Drizzle põe toda coluna declarada no SELECT — sem a coluna no banco, todo
// SELECT de `funnel_stages` quebra. Mesmo cuidado da 0189.
import "dotenv/config";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { Pool } from "pg";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const sql = readFileSync(
  path.join(__dirname, "../db/migrations/0195_disparos_ocultos_de_x1.sql"),
  "utf-8",
);

async function main() {
  const antes = await pool.query(
    `SELECT column_name FROM information_schema.columns
     WHERE table_name = 'funnel_stages' AND column_name = 'x1_ocultos'`,
  );
  console.log(`antes: coluna ${antes.rowCount ? "JÁ EXISTE" : "não existe"}`);

  await pool.query(sql);
  console.log("migration 0195 aplicada\n");

  const depois = await pool.query<{
    data_type: string;
    is_nullable: string;
    column_default: string;
  }>(
    `SELECT data_type, is_nullable, column_default
     FROM information_schema.columns
     WHERE table_name = 'funnel_stages' AND column_name = 'x1_ocultos'`,
  );
  const c = depois.rows[0];
  if (!c) throw new Error("a coluna não existe depois de aplicar");
  console.log(
    `  funnel_stages.x1_ocultos: ${c.data_type}, nulo=${c.is_nullable}, default=${c.column_default}`,
  );

  const estado = await pool.query<{ total: string; com_oculto: string }>(
    `SELECT count(*)::text AS total,
            count(*) FILTER (WHERE jsonb_array_length(x1_ocultos) > 0)::text AS com_oculto
     FROM funnel_stages`,
  );
  const e = estado.rows[0]!;
  console.log(`\netapas: ${e.total} no total · ${e.com_oculto} com algum disparo oculto`);
  console.log("(zero com oculto é o esperado: ninguém escondeu nada ainda)");
}

main()
  .then(() => pool.end())
  .catch(async (e) => {
    console.error(e);
    await pool.end();
    process.exit(1);
  });
