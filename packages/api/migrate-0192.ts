import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { Pool } from "pg";

// Tabelas `whatsapp_accounts` e `whatsapp_account_projects` — a credencial da
// conta de WhatsApp (Story 50.1).
// Runner idempotente e AUTOSSUFICIENTE (Pool próprio):
//   pnpm --filter @loyola-x/api exec tsx migrate-0192.ts
//
// Aplica src/db/migrations/0192_contas_de_whatsapp.sql.

config();

const ARQUIVO = "src/db/migrations/0192_contas_de_whatsapp.sql";

async function migrate(): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    console.error("DATABASE_URL não definida — abortando migration 0192.");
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
      `SELECT to_regclass('public.whatsapp_accounts')         IS NOT NULL AS contas,
              to_regclass('public.whatsapp_account_projects') IS NOT NULL AS vinculos;`,
    );
    console.log("Antes — tabelas existem:", antes.rows[0]);

    await pool.query(sql);

    for (const tabela of ["whatsapp_accounts", "whatsapp_account_projects"]) {
      const { rows: colunas } = await pool.query(
        `SELECT column_name, data_type, is_nullable
           FROM information_schema.columns
          WHERE table_name = $1
          ORDER BY ordinal_position;`,
        [tabela],
      );
      console.log(`Depois — ${tabela}: ${colunas.length} colunas`, colunas);
      const { rows: indices } = await pool.query(
        `SELECT indexname FROM pg_indexes WHERE tablename = $1 ORDER BY indexname;`,
        [tabela],
      );
      console.log(
        `Depois — ${tabela}: índices`,
        indices.map((i) => i.indexname),
      );
      const { rows: linhas } = await pool.query(`SELECT count(*)::int n FROM ${tabela};`);
      console.log(`Depois — ${tabela}: ${linhas[0].n} linha(s).`);
    }

    console.log("Migration 0192 aplicada.");
  } catch (err) {
    console.error("Migration error:", err);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

void migrate();
