// Aplica a migration 0190_tracking_leads.sql — a tabela do lead que o coletor
// captou no `submit` do formulário.
//
// ⚠️ A DATABASE_URL local aponta para PRODUÇÃO (ver memória `db-dev-equals-prod`).
// Rodar isto é mexer em produção. Só depois do merge.
//
// ⚠️ E ANTES do deploy da API: o `schema.ts` passa a declarar `trackingLeads`, e
// a rota do coletor passa a inserir nela. Mesmo cuidado da 0188 e 0189.
//
// Idempotente (`CREATE TABLE IF NOT EXISTS` + `CREATE INDEX IF NOT EXISTS`).
import "dotenv/config";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const sql = readFileSync(path.join(__dirname, "../db/migrations/0190_tracking_leads.sql"), "utf-8");

async function main() {
  const antes = await pool.query<{ existe: boolean }>(
    `SELECT to_regclass('public.tracking_leads') IS NOT NULL AS existe`,
  );
  console.log(`antes: tabela ${antes.rows[0]?.existe ? "JÁ existe" : "não existe"}`);

  await pool.query(sql);
  console.log("migration 0190 aplicada\n");

  const colunas = await pool.query<{ column_name: string; data_type: string; is_nullable: string }>(
    `SELECT column_name, data_type, is_nullable
     FROM information_schema.columns
     WHERE table_name = 'tracking_leads'
     ORDER BY ordinal_position`,
  );
  if (colunas.rowCount === 0) throw new Error("a tabela não existe depois de aplicar");
  console.log(`tracking_leads: ${colunas.rowCount} colunas`);
  for (const c of colunas.rows) {
    console.log(`  ${c.column_name}: ${c.data_type}, nulo=${c.is_nullable}`);
  }

  const indices = await pool.query<{ indexname: string }>(
    `SELECT indexname FROM pg_indexes WHERE tablename = 'tracking_leads' ORDER BY indexname`,
  );
  console.log(`\níndices: ${indices.rows.map((r) => r.indexname).join(", ")}`);

  const checks = await pool.query<{ conname: string }>(
    `SELECT conname FROM pg_constraint
     WHERE conrelid = 'public.tracking_leads'::regclass AND contype = 'c'`,
  );
  console.log(`CHECKs: ${checks.rows.map((r) => r.conname).join(", ") || "nenhum"}`);

  // Prova que o CHECK morde: linha sem e-mail nem telefone tem de ser recusada.
  // Em transação desfeita — não escreve nada em produção.
  await pool.query("BEGIN");
  let recusou = false;
  try {
    await pool.query(
      `INSERT INTO tracking_leads (funnel_id, visitor_id, session_id, path, aparelho)
       VALUES ((SELECT id FROM funnels LIMIT 1), 'checagem', 'checagem', '/x', 'mobile')`,
    );
  } catch {
    recusou = true;
  }
  await pool.query("ROLLBACK");
  console.log(`CHECK sem contato: ${recusou ? "recusou (correto)" : "ACEITOU — o CHECK não está valendo"}`);
  if (!recusou) throw new Error("o CHECK tracking_leads_tem_contato não está valendo");

  const n = await pool.query<{ total: string }>(`SELECT count(*)::text AS total FROM tracking_leads`);
  console.log(`\nleads gravados: ${n.rows[0]?.total} (zero é o esperado numa tabela nova)`);
}

main()
  .then(() => pool.end())
  .catch(async (e) => {
    console.error(e);
    await pool.end();
    process.exit(1);
  });
