/**
 * Story 18.113 — o formato da resposta de
 * `GET /api/projects/:projectId/funnels/:funnelId/criativos` (contrato 73).
 *
 * A API manda só contagens e somas por criativo (A-4 do @architect): o CPL, o
 * ROAS e o % Faixa A+B são calculados no web, num lugar só. Nenhum e-mail,
 * telefone, nome de pessoa ou hash sai daqui (AC12).
 *
 * ## Módulo folha, só tipos e constantes, sem imports
 *
 * O web importa por `@loyola-x/shared/src/criativos-do-funil`; a API, pelo
 * índice (`@loyola-x/shared`). Ver a tabela em `index.ts`.
 */

/** As somas de uma linha (criativo, não identificado ou Total). */
export interface SomasDoCriativo {
  /** Gasto da Meta com o imposto aplicado por dia do insight, em R$ com 2 casas. */
  investimento: number;
  /** Pessoas cujo primeiro cadastro no funil caiu neste criativo. */
  leads: number;
  /** Desses leads, os casados com uma resposta classificada A, B, C ou D. */
  leadsComFaixa: number;
  /** Desses leads com faixa, os A ou B. */
  leadsAB: number;
  /** Compradores únicos (um por e-mail no funil inteiro). */
  vendas: number;
  /** Soma das vendas da planilha (ou da Kiwify) desses compradores; `null` = funil sem fonte de vendas. */
  faturamento: number | null;
}

/** Uma linha da tabela por criativo. */
export interface LinhaDoCriativo extends SomasDoCriativo {
  /** `chaveDoCriativo(nome do anúncio)`. */
  chave: string;
  /** O nome mostrado (a própria chave: sem o sufixo de cópia, com a caixa do anúncio). */
  nome: string;
  /** O anúncio de maior gasto do criativo — para a miniatura e o tipo (`useAdCreatives`). */
  adIdRepresentante: string;
  /** Quantos anúncios (ad_id) o criativo teve no período. */
  anuncios: number;
  /** Em quantas campanhas do funil esses anúncios rodaram. */
  campanhas: number;
}

export type PresetDaJanelaDosCriativos = "dias" | "lancamento";

/** A janela aplicada, ecoada para a web conferir com o que pediu (AC12). */
export interface JanelaDosCriativosDoFunil {
  preset: PresetDaJanelaDosCriativos;
  /** `days` pedido no preset `dias`; `null` no "Lançamento inteiro". */
  days: number | null;
  /** Primeiro dia (`YYYY-MM-DD`); `null` só no "Lançamento inteiro" de funil sem gasto. */
  inicio: string | null;
  /** Último dia (`YYYY-MM-DD`), hoje no fuso do negócio. */
  fim: string;
}

/**
 * Por que a seção não tem número (AC11, motivos 3 a 5):
 * - `sem_campanhas`: nenhuma campanha no funil nem nas etapas;
 * - `sem_conta_meta`: o projeto não tem conta da Meta ligada;
 * - `sem_gasto`: "Lançamento inteiro" pedido e nenhuma campanha do funil gastou;
 * - `sem_leads`: nenhuma planilha de leads nem compradores em etapa de captação
 *   (o investimento continua com número).
 */
export type MotivoDosCriativosDoFunil = "sem_campanhas" | "sem_conta_meta" | "sem_gasto" | "sem_leads";

export interface EtapaDoAviso {
  id: string;
  nome: string;
}

export interface CriativosDoFunilResposta {
  janela: JanelaDosCriativosDoFunil;
  /** O primeiro dia com gasto > 0 das campanhas do funil (até 730 dias); `null` = nunca gastou. */
  primeiroDiaComGasto: string | null;
  motivo: MotivoDosCriativosDoFunil | null;
  /** Todas as linhas de criativo; a ordenação e o top 10 são da web. */
  linhas: LinhaDoCriativo[];
  /** Leads, faixas e vendas que não deu para ligar a um anúncio do funil. Sem investimento. */
  naoIdentificado: Omit<SomasDoCriativo, "investimento">;
  /** Soma das linhas de criativo e da de não identificado. */
  total: SomasDoCriativo;
  /** AC8: o gasto por anúncio contra o gasto por campanha, os dois com imposto. */
  conciliacao: {
    gastoDasCampanhas: number;
    gastoDosAnuncios: number;
    /** `gastoDasCampanhas − gastoDosAnuncios`: positivo = falta gasto por anúncio. */
    diferenca: number;
    /** `|diferenca| ≤ R$ 1`. */
    fecha: boolean;
  };
  fontes: {
    /** Alguma etapa de captação tem Lead Scoring conectado. */
    temLeadScoring: boolean;
    /** Alguma etapa tem fonte de vendas `capture`/`main_product` (planilha ou Kiwify). */
    temVendas: boolean;
  };
  avisos: {
    /** AC11 motivo 6: etapas `free`/`application` sem planilha `leads`. */
    etapasSemPlanilhaDeLeads: EtapaDoAviso[];
    /** A pesquisa destas etapas falhou: as colunas de faixa ficam em "—". */
    etapasComFalhaNaPesquisa: EtapaDoAviso[];
    /** Planilhas sem coluna de data utilizável (não recortadas pela janela). */
    planilhasSemColunaDeData: string[];
    /**
     * Vendas válidas do período sem e-mail (fora da seção, AC10), mais as vendas
     * sem e-mail que a fonte Kiwify descartou (`semEmail`, Q4 do @po).
     */
    vendasSemEmail: number;
    /** Linhas descartadas por data ilegível. */
    linhasSemData: number;
    /**
     * Q1 do @po: pessoas com lead pago de origem que não é a Meta (ex.:
     * `google-ads`) e nenhum cadastro Meta na janela. Ficam fora da seção (ela
     * é só Meta) e não disputam o primeiro cadastro; a metodologia mostra o número.
     */
    leadsDeOutrasOrigensPagas: number;
    /**
     * Q5 do @po: planilhas de leads sem a coluna `utm_source` mapeada (rótulo).
     * Sem ela nenhum lead é pago (18.89), então a planilha conta 0 lead aqui.
     */
    planilhasSemUtmSource: string[];
  };
  /** Quando o sync da Meta terminou pela última vez (ISO), `null` = nunca. */
  metaAtualizadoEm: string | null;
  _cache: { hit: boolean; computedAt: string; stale?: boolean };
}

/**
 * O 503 da rota. `calculando`: a conta passou de 30 s e segue em segundo plano
 * (a web tenta de novo uma vez, depois de 10 s). `falha_leitura`: uma planilha
 * de leads ou de vendas não pôde ser lida e não havia cache; `fonte` é o nome
 * da etapa.
 */
export type ErroDosCriativosDoFunil =
  | { error: string; motivo: "calculando" }
  | { error: string; motivo: "falha_leitura"; fonte: string };
