import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { Pool } from "pg";

// Colunas `last_account_status` e `last_status_at` em `meta_ads_accounts` — o
// último status conhecido da conta, que torna o aviso por transição possível
// (Story 52.1).
// Runner idempotente e AUTOSSUFICIENTE (Pool próprio):
//   pnpm --filter @loyola-x/api exec tsx migrate-0194.ts
//
// Aplica src/db/migrations/0194_status_da_conta_meta.sql.

config();

const ARQUIVO = "src/db/migrations/0194_status_da_conta_meta.sql";

async function migrate(): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    console.error("DATABASE_URL não definida — abortando migration 0194.");
    process.exit(1);
  }

  const raiz = path.dirname(fileURLToPath(import.meta.url));
  const sql = readFileSync(path.join(raiz, ARQUIVO), "utf8");

  const pool = new Pool({
    connectionString,
    ssl: process.env.NODE_ENV === "production" ? { rejectUnauthorized: false } : false,
  });

  try {
    const antes = await pool.query(
      `SELECT count(*)::int n FROM information_schema.columns
        WHERE table_name = 'meta_ads_accounts'
          AND column_name IN ('last_account_status','last_status_at');`,
    );
    console.log(`Antes — ${antes.rows[0].n} de 2 colunas existem.`);

    await pool.query(sql);

    const { rows: colunas } = await pool.query(
      `SELECT column_name, data_type, is_nullable
         FROM information_schema.columns
        WHERE table_name = 'meta_ads_accounts'
          AND column_name IN ('last_account_status','last_status_at')
        ORDER BY column_name;`,
    );
    console.log("Depois — colunas:", colunas);

    const { rows: contas } = await pool.query(
      `SELECT count(*)::int total,
              count(last_account_status)::int com_status
         FROM meta_ads_accounts WHERE is_active = true;`,
    );
    console.log(`Depois — ${contas[0].total} conta(s) ativa(s), ${contas[0].com_status} com status lido.`);

    console.log("Migration 0194 aplicada.");
  } catch (err) {
    console.error("Migration error:", err);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

void migrate();
