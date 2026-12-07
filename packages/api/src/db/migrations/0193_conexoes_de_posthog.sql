-- Story 51.1 — a credencial do PostHog, preenchida pela tela de Ajustes.
--
-- Mesmo molde de `meta_ads_accounts` e `whatsapp_accounts` (migration 0192):
-- credencial própria, cifrada no banco, vinculada por empresa. NÃO vai para
-- variável de ambiente — o pedido era justamente poder preencher no dash.
--
-- `project_id` é o id numérico do projeto no PostHog (ex.: 388531), guardado
-- como texto porque é identificador e não número de conta.
--
-- Nada referencia esta tabela: apagar uma conexão não apaga configuração de
-- funil nem de etapa.
--
-- Idempotente — pode rodar duas vezes.

CREATE TABLE IF NOT EXISTS posthog_connections (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  connection_name    varchar(100) NOT NULL,
  -- Só host do PostHog Cloud ou subdomínio .posthog.com (validado na API, para
  -- a credencial não virar um proxy para endereço interno).
  host               varchar(255) NOT NULL DEFAULT 'https://us.posthog.com',
  project_id         varchar(50)  NOT NULL,
  api_key_encrypted  text         NOT NULL,
  api_key_iv         text         NOT NULL,
  is_active          boolean      NOT NULL DEFAULT true,
  created_by         uuid         NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at         timestamptz  NOT NULL DEFAULT now(),
  updated_at         timestamptz  NOT NULL DEFAULT now()
);

-- O mesmo projeto do PostHog não entra duas vezes no mesmo host.
CREATE UNIQUE INDEX IF NOT EXISTS uq_posthog_host_project
  ON posthog_connections (host, project_id);
CREATE INDEX IF NOT EXISTS idx_posthog_connections_created_by
  ON posthog_connections (created_by);

CREATE TABLE IF NOT EXISTS posthog_connection_projects (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  connection_id uuid        NOT NULL REFERENCES posthog_connections(id) ON DELETE CASCADE,
  project_id    uuid        NOT NULL REFERENCES projects(id)           ON DELETE CASCADE,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_posthog_connection_project UNIQUE (connection_id, project_id)
);

CREATE INDEX IF NOT EXISTS idx_posthog_connection_projects_connection
  ON posthog_connection_projects (connection_id);
CREATE INDEX IF NOT EXISTS idx_posthog_connection_projects_project
  ON posthog_connection_projects (project_id);
