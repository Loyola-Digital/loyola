// Aplica a migration 0188_tracking_caminhos_da_campanha.sql — a lista de
// caminhos que são de cada campanha, para o tracking próprio.
//
// Mesmo padrão dos outros apply-*: usa a DATABASE_URL do .env. Idempotente
// (`ADD COLUMN IF NOT EXISTS`), então rodar duas vezes dá o mesmo resultado.
//
// ⚠️ A DATABASE_URL local aponta para PRODUÇÃO (ver memória `db-dev-equals-prod`).
// Rodar isto é mexer em produção. Só depois do merge.
//
// ⚠️ E ANTES do deploy da API: a partir deste merge o `schema.ts` declara
// `funnels.tracking_paths`, e o Drizzle põe toda coluna declarada no SELECT —
// sem a coluna no banco, a listagem de funis quebra. Foi o mesmo cuidado da
// 0187.
//
// O relatório no fim confirma o que mudou: sem ele, "rodou sem erro" e "fez o
// que devia" são a mesma mensagem.
import "dotenv/config";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { Pool } from "pg";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const sql = readFileSync(
  path.join(__dirname, "../db/migrations/0188_tracking_caminhos_da_campanha.sql"),
  "utf-8",
);

async function main() {
  const antes = await pool.query<{ n: string }>(
    `SELECT count(*)::text AS n FROM information_schema.columns
     WHERE table_name = 'funnels' AND column_name = 'tracking_paths'`,
  );
  console.log(`antes: coluna tracking_paths existe? ${antes.rows[0]?.n === "1" ? "sim" : "não"}`);

  await pool.query(sql);
  console.log("migration 0188 aplicada\n");

  const coluna = await pool.query<{
    column_name: string;
    data_type: string;
    is_nullable: string;
    column_default: string | null;
  }>(
    `SELECT column_name, data_type, is_nullable, column_default
     FROM information_schema.columns
     WHERE table_name = 'funnels' AND column_name = 'tracking_paths'`,
  );
  if (coluna.rowCount === 0) throw new Error("a coluna não existe depois de aplicar");
  const c = coluna.rows[0]!;
  console.log(`funnels.${c.column_name}: ${c.data_type}, nulo=${c.is_nullable}, default=${c.column_default}`);

  const estado = await pool.query<{ total: string; com_tracking: string; com_caminhos: string }>(
    `SELECT
       count(*)::text                                            AS total,
       count(tracking_key)::text                                 AS com_tracking,
       count(*) FILTER (WHERE jsonb_array_length(tracking_paths) > 0)::text AS com_caminhos
     FROM funnels`,
  );
  const e = estado.rows[0]!;
  console.log(
    `funis: ${e.total} no total, ${e.com_tracking} com tracking ligado, ${e.com_caminhos} com caminhos selecionados`,
  );

  // Prova que o SELECT que o Drizzle vai emitir funciona.
  const amostra = await pool.query(
    `SELECT id, name, tracking_key, tracking_paths FROM funnels WHERE tracking_key IS NOT NULL`,
  );
  console.log("\nfunis com tracking:");
  for (const r of amostra.rows as { name: string; tracking_paths: unknown }[]) {
    console.log(`  ${r.name}: ${JSON.stringify(r.tracking_paths)}`);
  }
}

main()
  .then(() => pool.end())
  .catch(async (e) => {
    console.error(e);
    await pool.end();
    process.exit(1);
  });
