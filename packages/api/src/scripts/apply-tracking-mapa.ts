// Aplica a migration 0189_tracking_mapa_de_calor.sql — `altura` e `host` nos
// eventos, que são o denominador do `y` e o fundo do mapa de calor.
//
// Mesmo padrão dos outros apply-*: usa a DATABASE_URL do .env. Idempotente
// (`ADD COLUMN IF NOT EXISTS`), então rodar duas vezes dá o mesmo resultado.
//
// ⚠️ A DATABASE_URL local aponta para PRODUÇÃO (ver memória `db-dev-equals-prod`).
// Rodar isto é mexer em produção. Só depois do merge.
//
// ⚠️ E ANTES do deploy da API: o `schema.ts` passa a declarar as duas colunas, e
// o Drizzle põe toda coluna declarada no SELECT. Mesmo cuidado da 0187 e 0188.
//
// As duas colunas são NULÁVEIS de propósito: evento já gravado continua válido,
// só não desenha mapa até chegar evento novo. Nenhum backfill é possível — a
// altura só existe no navegador de quem visitou.
import "dotenv/config";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { Pool } from "pg";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const sql = readFileSync(
  path.join(__dirname, "../db/migrations/0189_tracking_mapa_de_calor.sql"),
  "utf-8",
);

async function main() {
  const antes = await pool.query<{ column_name: string }>(
    `SELECT column_name FROM information_schema.columns
     WHERE table_name = 'tracking_events' AND column_name IN ('altura','host')`,
  );
  console.log(
    `antes: ${antes.rowCount} de 2 colunas existem${antes.rowCount ? ` (${antes.rows.map((r) => r.column_name).join(", ")})` : ""}`,
  );

  await pool.query(sql);
  console.log("migration 0189 aplicada\n");

  const depois = await pool.query<{
    column_name: string;
    data_type: string;
    is_nullable: string;
  }>(
    `SELECT column_name, data_type, is_nullable
     FROM information_schema.columns
     WHERE table_name = 'tracking_events' AND column_name IN ('altura','host')
     ORDER BY column_name`,
  );
  if (depois.rowCount !== 2) throw new Error("as duas colunas não existem depois de aplicar");
  for (const c of depois.rows) {
    console.log(`  tracking_events.${c.column_name}: ${c.data_type}, nulo=${c.is_nullable}`);
  }

  const estado = await pool.query<{ total: string; com_altura: string; com_host: string }>(
    `SELECT count(*)::text AS total,
            count(altura)::text AS com_altura,
            count(host)::text   AS com_host
     FROM tracking_events`,
  );
  const e = estado.rows[0]!;
  console.log(
    `\neventos: ${e.total} no total · ${e.com_altura} com altura · ${e.com_host} com host`,
  );
  console.log("(zero nos dois é o esperado: só evento novo traz as medidas)");
}

main()
  .then(() => pool.end())
  .catch(async (e) => {
    console.error(e);
    await pool.end();
    process.exit(1);
  });
