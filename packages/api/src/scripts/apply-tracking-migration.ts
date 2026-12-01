// Aplica a migration 0187_tracking_proprio.sql (tracking_events + a chave
// pública no funil).
//
// Mesmo padrão dos outros apply-* — usa a DATABASE_URL do .env. Idempotente:
// toda instrução é `IF NOT EXISTS` ou bloco que engole `duplicate_object`, então
// rodar duas vezes produz o mesmo resultado.
//
// ⚠️ A DATABASE_URL local aponta para PRODUÇÃO (ver memória `db-dev-equals-prod`).
// Rodar isto é mexer em produção. Só depois do merge.
//
// O relatório no fim confirma o que foi criado: sem ele, "rodou sem erro" e
// "criou o que devia" são a mesma mensagem.
import "dotenv/config";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { Pool } from "pg";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const sql = readFileSync(
  path.join(__dirname, "../db/migrations/0187_tracking_proprio.sql"),
  "utf-8",
);

async function main() {
  await pool.query(sql);
  console.log("migration 0187 aplicada\n");

  const colunas = await pool.query<{ column_name: string; data_type: string }>(
    `SELECT column_name, data_type
     FROM information_schema.columns
     WHERE table_name = 'tracking_events'
     ORDER BY ordinal_position`,
  );
  console.log(`tracking_events: ${colunas.rowCount} colunas`);
  for (const c of colunas.rows) {
    console.log(`  ${c.column_name.padEnd(14)} ${c.data_type}`);
  }

  const indices = await pool.query<{ indexname: string }>(
    `SELECT indexname FROM pg_indexes WHERE tablename = 'tracking_events' ORDER BY indexname`,
  );
  console.log(`\nindices: ${indices.rows.map((i) => i.indexname).join(", ")}`);

  const chave = await pool.query<{ n: number }>(
    `SELECT count(*)::int AS n
     FROM information_schema.columns
     WHERE table_name = 'funnels' AND column_name = 'tracking_key'`,
  );
  console.log(`\nfunnels.tracking_key: ${chave.rows[0].n === 1 ? "existe" : "FALTANDO"}`);

  // Quantos funis já têm tracking ligado. Na primeira execução é zero — ligar é
  // decisão de quem opera, feita na tela, um funil por vez.
  const ligados = await pool.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM funnels WHERE tracking_key IS NOT NULL`,
  );
  console.log(`funis com tracking ligado: ${ligados.rows[0].n}`);

  const eventos = await pool.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM tracking_events`,
  );
  console.log(`eventos gravados: ${eventos.rows[0].n}`);
}

main()
  .then(() => pool.end())
  .catch((err) => {
    console.error(err);
    pool.end();
    process.exit(1);
  });
