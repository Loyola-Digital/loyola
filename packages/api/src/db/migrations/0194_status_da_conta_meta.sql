-- Story 52.1 — o último `account_status` conhecido de cada conta de anúncio.
--
-- A Meta não tem webhook de falha de pagamento: a única forma de saber é olhar o
-- `account_status`. O ciclo que já roda a cada 15 min passa a olhar, e estas
-- colunas são o que torna o aviso por TRANSIÇÃO possível — sem elas seriam 7
-- contas × 96 ciclos = 672 mensagens por dia dizendo a mesma coisa.
--
-- `last_account_status` NULL = nunca lido. A primeira leitura de conta sã não
-- alerta; de conta já travada, alerta (ver `utils/status-da-conta-meta.ts`).
--
-- Idempotente — pode rodar duas vezes.

ALTER TABLE meta_ads_accounts
  ADD COLUMN IF NOT EXISTS last_account_status integer,
  ADD COLUMN IF NOT EXISTS last_status_at timestamptz;
