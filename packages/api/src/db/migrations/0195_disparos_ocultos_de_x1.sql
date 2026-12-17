-- Story 50.3 — os disparos de X1 que a etapa não mostra.
--
-- A aba X1 lista os disparos do FUNIL, porque nome de modelo de WhatsApp não
-- carrega a fase da etapa (a Meta só aceita `[a-z0-9_]`, e `vendas-principal` é
-- rótulo derivado do nome da etapa — ver `modeloCasaComAEtapa`). Resultado: a
-- etapa de Vendas e a de Captação Paga recebem o mesmo conjunto de disparos.
--
-- Esta coluna é como quem configurou tira da tabela o que não é da etapa. Lista
-- de `template_id` da Meta, POR ETAPA: o mesmo disparo pode ser da Captação sem
-- ser da Vendas, então um campo no funil não serviria.
--
-- `'[]'` = nada oculto, que é o estado de todas as etapas que já existem.
--
-- Idempotente — pode rodar duas vezes.

ALTER TABLE "funnel_stages"
  ADD COLUMN IF NOT EXISTS "x1_ocultos" jsonb DEFAULT '[]'::jsonb NOT NULL;
