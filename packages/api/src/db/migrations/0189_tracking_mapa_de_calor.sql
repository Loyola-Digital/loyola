-- ============================================================================
-- 0189 — as duas medidas que faltavam para DESENHAR o mapa de calor
-- ============================================================================
--
-- A coleta de clique já guarda `x` e `y` como FRAÇÃO 0..1 do documento desde a
-- 0187, e isso foi a decisão certa: pixel absoluto só vale na largura em que
-- foi medido. Mas fração não desenha sozinha — ela só volta a ser posição
-- contra duas coisas que a 0187 não guardava:
--
--   `altura`  a altura do documento em px no momento do evento. É o
--             denominador do `y`. Sem ela, `y = 0,63` não tem onde cair.
--             Guardada por evento (não por página) porque a mesma página tem
--             alturas diferentes por largura de tela, e porque muda quando a
--             página muda — a mediana por (página, aparelho) é o número que o
--             desenho usa, e ela se atualiza sozinha.
--
--   `host`    o domínio da página. O `caminhoLimpo` joga o host fora de
--             propósito (é ele que carrega `?email=` e companhia), então
--             sobrava só o caminho — e caminho não dá para carregar como
--             fundo. Guardar o host é o que evita um cadastro manual de
--             domínio por campanha. Não é dado pessoal: é o site do expert,
--             público, e o mesmo para todos os visitantes.
--
-- Nenhuma das duas é obrigatória: evento antigo tem NULL e o desenho oferece
-- ajuste na mão. Coletar é o que faz o ajuste deixar de ser necessário.
--
-- `largura` (que já existia) é a da JANELA, usada para a faixa de aparelho.
-- A largura do DOCUMENTO não entra: o desenho renderiza o fundo na largura
-- nominal da faixa, então o eixo x é fração daquela largura e fecha.
-- ============================================================================

ALTER TABLE "tracking_events"
  ADD COLUMN IF NOT EXISTS "altura" integer,
  ADD COLUMN IF NOT EXISTS "host" text;

COMMENT ON COLUMN "tracking_events"."altura" IS
  'Altura do documento em px no momento do evento. Denominador do y — é o que transforma a fração em posição no mapa de calor.';

COMMENT ON COLUMN "tracking_events"."host" IS
  'Domínio da página (site público do expert, não dado pessoal). O caminho sozinho não dá para carregar como fundo do mapa.';
