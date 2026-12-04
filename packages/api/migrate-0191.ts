import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { Pool } from "pg";

// Tabela `manual_sale_payments` — o log de recebimentos da venda de evento.
// Runner idempotente e AUTOSSUFICIENTE (Pool próprio):
//   pnpm --filter @loyola-x/api exec tsx migrate-0191.ts
//
// Aplica src/db/migrations/0191_recebimentos_da_venda.sql.

config();

const ARQUIVO = "src/db/migrations/0191_recebimentos_da_venda.sql";

async function migrate(): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    console.error("DATABASE_URL não definida — abortando migration 0191.");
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
      `SELECT to_regclass('public.manual_sale_payments') IS NOT NULL AS existe;`,
    );
    console.log("Antes — tabela existe:", antes.rows[0].existe);

    await pool.query(sql);

    const { rows: colunas } = await pool.query(
      `SELECT column_name, data_type, is_nullable
         FROM information_schema.columns
        WHERE table_name = 'manual_sale_payments'
        ORDER BY ordinal_position;`,
    );
    console.log(`Depois — ${colunas.length} colunas:`, colunas);
    const { rows: garantias } = await pool.query(
      `SELECT conname FROM pg_constraint
        WHERE conrelid = 'manual_sale_payments'::regclass ORDER BY conname;`,
    );
    console.log("Depois — garantias:", garantias.map((g) => g.conname));
    const { rows: linhas } = await pool.query(
      `SELECT count(*)::int n FROM manual_sale_payments;`,
    );
    console.log(`Depois — ${linhas[0].n} recebimento(s) gravado(s).`);
    console.log("Migration 0191 aplicada.");
  } catch (err) {
    console.error("Migration error:", err);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

void migrate();
