-- Tracking próprio: um script nosso, colado no GTM, gravando no nosso banco.
--
-- ## Por que não é mais um GA4
--
-- A aba Analytics da etapa já lê GA4 ou Plausible. Duas coisas aquilo não dá, e
-- são as duas que o dono do produto pediu:
--
-- 1. **O que o bloqueador come.** `googletagmanager.com` e `google-analytics.com`
--    estão em toda lista de bloqueio padrão; `api.loyoladigital.com` não está em
--    nenhuma. A diferença é visita que simplesmente não aparece no GA4.
-- 2. **Ligar no funil.** No GA4 a campanha é uma string de UTM que alguém digitou
--    certo. Aqui o evento nasce com `funnel_id` porque a CHAVE do script é do
--    funil — não há como escrever errado.
--
-- ## Transporte (vale para quem for mexer no `t.js`)
--
-- O envio é `fetch(keepalive)` com `sendBeacon` como RESERVA, e não o contrário.
-- Parece invertido: `sendBeacon` existe justamente para o descarregamento da
-- página. O problema é que o beacon sai como requisição de tipo `ping`, que as
-- listas de privacidade bloqueiam, e `sendBeacon` devolve `true` ao ENFILEIRAR
-- — mesmo quando a extensão cancela depois. Ou seja: falha em silêncio e o
-- fallback nunca roda. Com `fetch` o erro aparece e a reserva entra.
--
-- ## Por que o clique é FRAÇÃO, e não pixel
--
-- Pixel cru não sobrevive a troca de tela: o mesmo botão está em x=300 no
-- notebook e em x=120 no celular. Guardamos a fração do documento (0..1) mais o
-- seletor CSS do elemento, e separamos por faixa de aparelho. É o que a
-- Amplitude teve de reconstruir depois de nascer em pixel.
--
-- ## Sem dado pessoal
--
-- Esta tabela não tem e-mail, telefone, nome nem IP. O evento `lead` entra como
-- MARCA ("aqui alguém se inscreveu"), para a conversão visitante→lead fechar; a
-- identidade continua morando em `webhook_leads`, onde lead já mora. É o que
-- sustenta o legítimo interesse: first-party, sem cookie, sem terceiro.

-- ── Chave pública do funil ───────────────────────────────────────────────────
-- Fica no funil, e não em tabela à parte, porque o coletor resolve a chave em
-- TODA requisição: um índice único aqui é uma busca, não um join.
-- NULL = tracking desligado neste funil.
ALTER TABLE "funnels" ADD COLUMN IF NOT EXISTS "tracking_key" varchar(32);

CREATE UNIQUE INDEX IF NOT EXISTS "uq_funnels_tracking_key"
  ON "funnels" ("tracking_key")
  WHERE "tracking_key" IS NOT NULL;

-- ── Tipos ────────────────────────────────────────────────────────────────────
DO $$ BEGIN
  CREATE TYPE "tracking_evento" AS ENUM ('pageview','engajamento','scroll','clique','lead');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "tracking_aparelho" AS ENUM ('mobile','tablet','desktop');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ── Eventos ──────────────────────────────────────────────────────────────────
-- Append-only. As colunas específicas de cada tipo ficam nulas fora do seu tipo
-- em vez de num `jsonb`: `x`, `y` e `valor` são exatamente o que as agregações
-- somam, e extrair de jsonb em milhões de linhas é o caminho para a tela lenta.
CREATE TABLE IF NOT EXISTS "tracking_events" (
  "id"          bigserial PRIMARY KEY,
  "funnel_id"   uuid NOT NULL REFERENCES "funnels"("id") ON DELETE CASCADE,
  -- Resolvida pelo caminho da página contra os links já cadastrados na etapa.
  -- NULL = página que nenhuma etapa reclamou (aparece como "sem etapa").
  "stage_id"    uuid REFERENCES "funnel_stages"("id") ON DELETE SET NULL,
  "tipo"        "tracking_evento" NOT NULL,
  -- Anônimos e de primeira parte: id sorteado no navegador, sem cookie.
  "visitor_id"  varchar(36) NOT NULL,
  "session_id"  varchar(36) NOT NULL,
  -- Só o caminho. A query string inteira traria PII de formulário em GET.
  "path"        text NOT NULL,
  "aparelho"    "tracking_aparelho" NOT NULL,
  "largura"     integer,
  -- clique: fração 0..1 do documento (ver cabeçalho)
  "x"           real,
  "y"           real,
  "seletor"     text,
  "rotulo"      text,
  -- clique morto = clique que não caiu em elemento interativo. É o sinal mais
  -- barato que existe de "a pessoa achou que aquilo era botão".
  "interativo"  boolean,
  -- 3+ cliques no mesmo ponto em 1s. Marcado no navegador, onde o tempo entre
  -- cliques é conhecido sem janela de SQL.
  "raiva"       boolean,
  -- scroll: 25/50/75/100 · engajamento: segundos de aba visível
  "valor"       integer,
  "referrer"    text,
  "utm_source"   text,
  "utm_medium"   text,
  "utm_campaign" text,
  "utm_content"  text,
  "utm_term"     text,
  "criado_em"   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "idx_tracking_funnel_tempo"
  ON "tracking_events" ("funnel_id", "criado_em" DESC);

CREATE INDEX IF NOT EXISTS "idx_tracking_funnel_tipo"
  ON "tracking_events" ("funnel_id", "tipo", "criado_em" DESC);

-- O mapa de calor e o "top cliques" sempre filtram página + aparelho.
CREATE INDEX IF NOT EXISTS "idx_tracking_cliques"
  ON "tracking_events" ("funnel_id", "path", "aparelho", "criado_em" DESC)
  WHERE "tipo" = 'clique';

-- Contar sessão única e visitante único sem varrer a tabela inteira.
CREATE INDEX IF NOT EXISTS "idx_tracking_sessao"
  ON "tracking_events" ("funnel_id", "session_id");
