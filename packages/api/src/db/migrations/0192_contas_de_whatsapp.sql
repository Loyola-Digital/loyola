-- Story 50.1 — a credencial da conta de WhatsApp (WABA).
--
-- Credencial PRÓPRIA, separada de `meta_ads_accounts`: o token do WhatsApp não
-- tem `ads_read` e o de anúncios não tem `whatsapp_business_management`. Também
-- é por segurança de dados — apagar uma linha de `meta_ads_accounts` anula
-- `funnels.meta_account_id`, `funnel_stages.meta_account_id` e
-- `stage_lead_capi.meta_account_id` (ON DELETE SET NULL). Esta tabela não é
-- referenciada por etapa nenhuma: apagar uma conta aqui não apaga configuração.
--
-- `waba_id` é DIGITADO: `/me/assigned_whatsapp_business_accounts` devolve
-- `{"data":[]}` para a conta do Danilo (ela vive na BM 372302800255461), então
-- não há listagem de onde descobri-lo.
--
-- Idempotente — pode rodar duas vezes.

CREATE TABLE IF NOT EXISTS whatsapp_accounts (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_name           varchar(100) NOT NULL,
  waba_id                varchar(50)  NOT NULL,
  access_token_encrypted text         NOT NULL,
  access_token_iv        text         NOT NULL,
  -- A conta medida fatura em USD. Guardado porque o `template_analytics`
  -- devolve custo sem dizer a moeda.
  currency               varchar(3)   NOT NULL DEFAULT 'USD',
  is_active              boolean      NOT NULL DEFAULT true,
  created_by             uuid         NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at             timestamptz  NOT NULL DEFAULT now(),
  updated_at             timestamptz  NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_whatsapp_waba_id
  ON whatsapp_accounts (waba_id);
CREATE INDEX IF NOT EXISTS idx_whatsapp_accounts_created_by
  ON whatsapp_accounts (created_by);

CREATE TABLE IF NOT EXISTS whatsapp_account_projects (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid        NOT NULL REFERENCES whatsapp_accounts(id) ON DELETE CASCADE,
  project_id uuid        NOT NULL REFERENCES projects(id)          ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_whatsapp_account_project UNIQUE (account_id, project_id)
);

CREATE INDEX IF NOT EXISTS idx_whatsapp_account_projects_account
  ON whatsapp_account_projects (account_id);
CREATE INDEX IF NOT EXISTS idx_whatsapp_account_projects_project
  ON whatsapp_account_projects (project_id);
