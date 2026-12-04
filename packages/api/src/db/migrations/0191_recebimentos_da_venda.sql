-- Livro de recebimentos da venda manual (Evento Presencial).
--
-- Até aqui a venda guardava só o ACORDO de parcelamento (10x de R$ 1.000 a
-- partir de tal dia), que o calendário e o alerta diário projetavam para
-- sempre — não havia onde dizer que a parcela entrou. Esta tabela é o fato
-- consumado: valor, dia em que o dinheiro caiu, meio, a qual parcela se refere
-- e quem lançou.
--
-- Idempotente.

CREATE TABLE IF NOT EXISTS "manual_sale_payments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "manual_sale_id" uuid NOT NULL REFERENCES "manual_sales"("id") ON DELETE CASCADE,
  "amount" numeric(12, 2) NOT NULL,
  "paid_at" date NOT NULL,
  "method" varchar(40),
  "installment_number" integer,
  "note" text,
  "created_by" uuid NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "idx_manual_sale_payments_sale"
  ON "manual_sale_payments" ("manual_sale_id", "paid_at");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'manual_sale_payments_amount_positive'
  ) THEN
    ALTER TABLE "manual_sale_payments"
      ADD CONSTRAINT "manual_sale_payments_amount_positive" CHECK (amount > 0);
  END IF;
END $$;
