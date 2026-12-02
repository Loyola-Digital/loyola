-- ============================================================================
-- 0190 — o lead que o formulário entregou, à parte dos eventos
-- ============================================================================
--
-- O coletor passou a ouvir `submit` em qualquer formulário da página e a mandar
-- o que a pessoa digitou. Isso precisava de uma tabela NOVA, e não de colunas
-- em `tracking_events`, por três motivos independentes:
--
--   volume     um funil em dia de pico faz ~150 mil eventos; leads são
--              centenas. Carregar nome/e-mail/telefone em toda linha de
--              `pageview` e `scroll` é pagar PII no índice inteiro.
--   retenção   evento é descartável (há nota de job de purga na 0187). Lead
--              não: ele é o ativo da campanha e tem de sobreviver à limpeza.
--   cruzamento com venda é por e-mail, e a chave de junção merece seu próprio
--              índice em vez de um `WHERE tipo = 'lead'` sobre a tabela grande.
--
-- O evento `lead` CONTINUA em `tracking_events`, só com a marca: é dele que
-- sai a taxa visitante→lead, e ele existe mesmo quando nenhum contato veio
-- (popup que só avisa a conversão, `_lx.lead()` sem argumento).
--
-- APPEND-ONLY, como `webhook_leads` já é. Sem unique de e-mail de propósito: a
-- mesma pessoa reenviando o formulário é informação (ela voltou), e um upsert
-- apagaria o primeiro envio junto com a UTM que trouxe ela. Quem desduplica é
-- a leitura, com `DISTINCT ON`.
--
-- O CHECK é a última barreira: sem e-mail nem telefone não é lead, é formulário
-- de busca. O coletor e o `normalizarLead` já recusam antes; isto garante que
-- nenhum caminho novo escreva linha inútil.
--
-- Senha e cartão NUNCA chegam aqui: recusados no navegador por nome de campo e
-- de novo no servidor por `CAMPO_PROIBIDO`. CPF é aceito porque existe campanha
-- cujo campo de captura é ele.
-- ============================================================================

CREATE TABLE IF NOT EXISTS "tracking_leads" (
  "id"          bigserial PRIMARY KEY,
  "funnel_id"   uuid NOT NULL REFERENCES "funnels"("id") ON DELETE CASCADE,
  "stage_id"    uuid REFERENCES "funnel_stages"("id") ON DELETE SET NULL,
  "visitor_id"  varchar(36) NOT NULL,
  "session_id"  varchar(36) NOT NULL,
  "path"        text NOT NULL,
  "host"        text,
  "aparelho"    tracking_aparelho NOT NULL,
  "nome"        text,
  "email"       text,
  "telefone"    text,
  "campos"      jsonb NOT NULL DEFAULT '{}'::jsonb,
  "referrer"    text,
  "utm_source"  text,
  "utm_medium"  text,
  "utm_campaign" text,
  "utm_content" text,
  "utm_term"    text,
  "criado_em"   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "tracking_leads_tem_contato" CHECK ("email" IS NOT NULL OR "telefone" IS NOT NULL)
);

-- A listagem da tela: por funil, mais recente primeiro.
CREATE INDEX IF NOT EXISTS "idx_tracking_leads_funnel"
  ON "tracking_leads" ("funnel_id", "criado_em" DESC);

-- O cruzamento com a planilha de vendas, que casa por e-mail.
CREATE INDEX IF NOT EXISTS "idx_tracking_leads_email"
  ON "tracking_leads" ("funnel_id", "email")
  WHERE "email" IS NOT NULL;

COMMENT ON TABLE "tracking_leads" IS
  'Lead captado pelo coletor ao ver um submit na página. Append-only: reenvio do mesmo e-mail é linha nova, a leitura desduplica com DISTINCT ON.';

COMMENT ON COLUMN "tracking_leads"."telefone" IS
  'Só dígitos. A máscara da LP é decoração e guardar os dois formatos é como o cruzamento com vendas deixa de casar.';

COMMENT ON COLUMN "tracking_leads"."campos" IS
  'Os outros campos do formulário, pela chave que o HTML deu. Senha e cartão são recusados no navegador e no servidor.';
