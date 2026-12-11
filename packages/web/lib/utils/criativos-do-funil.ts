/**
 * Story 18.113 (AC1, AC10, AC11, AC12) — o estado da seção "Criativos do funil"
 * na web: o período pedido, o eco da janela, os motivos do "—" na ordem do
 * AC11, os avisos e o texto da metodologia.
 *
 * Puro, sem React: o hook `useCriativosDoFunil` e a página só leem daqui. É o
 * que o vitest do web enxerga.
 */
import type {
  CriativosDoFunilResposta,
  ErroDosCriativosDoFunil,
  JanelaDosCriativosDoFunil,
} from "@loyola-x/shared/src/criativos-do-funil";
import { ehApiAtras, mensagemDeApiAtras, type ErroLido } from "./mensagem-de-api-atras";
import { MINIMOS_DOS_DESTAQUES, MOTIVO_SEM_LISTA_DE_LEADS } from "./destaques-de-criativos";

/** O período da seção: os presets de dias das etapas, ou "Lançamento inteiro" (decisão 8). */
export type PeriodoDosCriativos = number | "lancamento";

/** O padrão da página: 30 dias (AC1). */
export const PERIODO_PADRAO: PeriodoDosCriativos = 30;

export function criativosHref(projectId: string, funnelId: string): string {
  return `/projects/${projectId}/funnels/${funnelId}/criativos`;
}

/**
 * O cartão "Criativos" no hub do funil (AC1, AC12): só no lançamento, e nunca
 * para o convidado. Enquanto o papel carrega (`null`), não aparece — o
 * convidado não pode ver o cartão nem por um instante.
 */
export function mostraCartaoDosCriativos(funnelType: string | null | undefined, papel: string | null): boolean {
  return funnelType === "launch" && papel !== null && papel !== "guest";
}

/** O convidado não faz o pedido (AC12): a API responderia 403. */
export function podePedirOsCriativos(papel: string | null): boolean {
  return papel !== null && papel !== "guest";
}

/** A query do pedido: `?days=N` ou `?periodo=lancamento` (AC12). */
export function parametroDoPeriodo(periodo: PeriodoDosCriativos): string {
  return periodo === "lancamento" ? "periodo=lancamento" : `days=${periodo}`;
}

// ── A nova tentativa do 503 "calculando" ──────────────────────

/** A conta passou de 30 s na API e segue em segundo plano: tenta de novo depois disto. */
export const DEMORA_DA_NOVA_TENTATIVA_MS = 10_000;

type ErroDoPedido = Error & { status?: number; body?: unknown };

const corpoDoErro = (erro: unknown): Partial<ErroDosCriativosDoFunil> | null => {
  const corpo = (erro as ErroDoPedido | null)?.body;
  return corpo && typeof corpo === "object" ? (corpo as Partial<ErroDosCriativosDoFunil>) : null;
};

/**
 * O `retry` do react-query: só o 503 `calculando`, e uma vez só. Enquanto a
 * nova tentativa espera, o pedido segue "pendente" e a tela fica no esqueleto.
 */
export function deveTentarDeNovo(tentativasFalhas: number, erro: unknown): boolean {
  const e = erro as ErroDoPedido | null;
  return tentativasFalhas < 1 && e?.status === 503 && corpoDoErro(erro)?.motivo === "calculando";
}

// ── O estado da seção (AC11, na ordem) ────────────────────────

export type EstadoDosCriativosDoFunil =
  | { tipo: "carregando" }
  | { tipo: "convidado" }
  /** "—" na seção inteira, com o motivo. `dados` só quando a resposta é confiável (motivos 3 e 4). */
  | { tipo: "sem"; motivo: string; dados?: CriativosDoFunilResposta }
  | { tipo: "ok"; dados: CriativosDoFunilResposta };

const MOTIVO_DA_SECAO: Record<string, string> = {
  sem_campanhas: "Nenhuma campanha ligada a este funil ou às etapas dele.",
  sem_conta_meta: "Este projeto não tem conta da Meta ligada: sem ela, não há gasto por anúncio.",
  sem_gasto: "Nenhuma campanha do funil gastou ainda.",
};

const dataCurta = (ymd: string, comAno: boolean) => {
  const [a, m, d] = ymd.split("-");
  return comAno ? `${d}/${m}/${a.slice(2)}` : `${d}/${m}`;
};

/** "Últimos 30 dias (11/11 a 10/12)" ou "Lançamento inteiro (01/09/25 a 30/11/25)" (AC1). */
export function rotuloDaJanela(janela: JanelaDosCriativosDoFunil): string {
  if (janela.preset === "lancamento") {
    return janela.inicio
      ? `Lançamento inteiro (${dataCurta(janela.inicio, true)} a ${dataCurta(janela.fim, true)})`
      : "Lançamento inteiro";
  }
  const dias = `Últimos ${janela.days ?? "?"} dias`;
  return janela.inicio ? `${dias} (${dataCurta(janela.inicio, false)} a ${dataCurta(janela.fim, false)})` : dias;
}

/** O rótulo do que a web PEDIU, para comparar com o eco. */
export function rotuloDoPedido(periodo: PeriodoDosCriativos): string {
  return periodo === "lancamento" ? "Lançamento inteiro" : `Últimos ${periodo} dias`;
}

/**
 * O eco bate com o pedido? A API antiga ignoraria `periodo=lancamento` e
 * responderia 30 dias: sem esta conferência, a linha de contexto diria
 * "Lançamento inteiro" sobre números de 30 dias (AC12, PO-06).
 */
export function ecoBate(janela: JanelaDosCriativosDoFunil | null | undefined, periodo: PeriodoDosCriativos): boolean {
  if (!janela || typeof janela !== "object") return false;
  if (periodo === "lancamento") return janela.preset === "lancamento";
  return janela.preset === "dias" && janela.days === periodo;
}

export function decidirCriativosDoFunil(entrada: {
  papel: string | null;
  dados: CriativosDoFunilResposta | undefined;
  erro: unknown;
  pedido: PeriodoDosCriativos;
}): EstadoDosCriativosDoFunil {
  const { papel, dados, erro, pedido } = entrada;
  if (papel === null) return { tipo: "carregando" };
  if (papel === "guest") return { tipo: "convidado" };

  if (erro) {
    const e = erro as ErroDoPedido;
    const lido: ErroLido = { status: e.status ?? 0, mensagem: e.message ?? "" };
    // 1. API atrás (404 `Not Found`).
    if (ehApiAtras(lido)) return { tipo: "sem", motivo: mensagemDeApiAtras(lido, "criativos do funil")! };
    const corpo = corpoDoErro(erro);
    if (lido.status === 503 && corpo?.motivo === "calculando") {
      return { tipo: "sem", motivo: "A conta ainda está sendo feita na API. Tente de novo em instantes." };
    }
    if (lido.status === 503 && corpo?.motivo === "falha_leitura") {
      return {
        tipo: "sem",
        motivo: `Não foi possível ler as planilhas da etapa ${corpo.fonte ?? "?"}. Nenhum número parcial é mostrado.`,
      };
    }
    return { tipo: "sem", motivo: `Não foi possível carregar os criativos do funil: ${lido.mensagem}` };
  }
  if (!dados) return { tipo: "carregando" };

  // 2. O eco da janela: ausente ou diferente do pedido → "—" na seção inteira.
  if (!ecoBate(dados.janela, pedido)) {
    const eco = dados.janela && typeof dados.janela === "object" ? rotuloDaJanela(dados.janela) : null;
    return {
      tipo: "sem",
      motivo: eco
        ? `A tela pediu "${rotuloDoPedido(pedido)}", e a API respondeu para "${eco}". A seção fica em branco até as duas janelas baterem.`
        : `A tela pediu "${rotuloDoPedido(pedido)}", e a API não disse para qual janela respondeu (provavelmente está atrás do painel). A seção fica em branco.`,
    };
  }

  // 3 e 4. Sem campanhas, sem conta da Meta, sem gasto no "Lançamento inteiro".
  if (dados.motivo && MOTIVO_DA_SECAO[dados.motivo]) {
    return { tipo: "sem", motivo: MOTIVO_DA_SECAO[dados.motivo], dados };
  }
  // 5 a 7 são avisos e "—" por cartão/coluna: a seção segue com número.
  return { tipo: "ok", dados };
}

// ── Avisos acima da tabela (AC8, AC11 5 e 6, Q5) ──────────────

const fmtMoeda = (v: number) =>
  v.toLocaleString("pt-BR", { style: "currency", currency: "BRL", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtInteiro = (v: number) => v.toLocaleString("pt-BR", { maximumFractionDigits: 0 });

export function avisosDosCriativos(r: CriativosDoFunilResposta): string[] {
  const avisos: string[] = [];
  if (r.motivo === "sem_leads") avisos.push(MOTIVO_SEM_LISTA_DE_LEADS);
  const semLeads = r.avisos.etapasSemPlanilhaDeLeads ?? [];
  if (semLeads.length > 0) {
    avisos.push(`Sem planilha de leads, estas etapas não contam leads aqui: ${semLeads.map((e) => e.nome).join(", ")}.`);
  }
  const semOrigem = r.avisos.planilhasSemUtmSource ?? [];
  if (semOrigem.length > 0) {
    avisos.push(
      `Sem a coluna de origem (utm_source) mapeada, estas planilhas não contam leads pagos aqui: ${semOrigem.join(", ")}.`,
    );
  }
  if (!r.conciliacao.fecha) {
    const d = r.conciliacao.diferenca;
    avisos.push(
      d > 0
        ? `O gasto por anúncio não fecha com o das campanhas: faltam ${fmtMoeda(d)}.`
        : `O gasto por anúncio não fecha com o das campanhas: passa ${fmtMoeda(-d)}.`,
    );
  }
  const falhas = r.avisos.etapasComFalhaNaPesquisa ?? [];
  if (falhas.length > 0) {
    avisos.push(`A pesquisa destas etapas não pôde ser lida, e as faixas ficam em branco: ${falhas.map((e) => e.nome).join(", ")}.`);
  }
  const semData = r.avisos.planilhasSemColunaDeData ?? [];
  if (semData.length > 0) {
    avisos.push(`Sem coluna de data, estas planilhas não foram recortadas pelo período: ${semData.join(", ")}.`);
  }
  if (r.avisos.linhasSemData > 0) {
    avisos.push(`${fmtInteiro(r.avisos.linhasSemData)} linhas com data ilegível ficaram fora do período.`);
  }
  if (r._cache?.stale) {
    avisos.push(`A leitura de agora falhou: mostrando a última conta guardada (${horaDe(r._cache.computedAt)}).`);
  }
  return avisos;
}

const horaDe = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
};

/** "Gasto da Meta atualizado em 30/11, 07:00." (o `metaAtualizadoEm` da A-1). */
export function frescorDoGasto(metaAtualizadoEm: string | null): string {
  return metaAtualizadoEm
    ? `Gasto da Meta atualizado em ${horaDe(metaAtualizadoEm)}.`
    : "O gasto da Meta deste projeto ainda não foi sincronizado.";
}

// ── A metodologia (AC10) ──────────────────────────────────────

export function textosDaMetodologia(r: CriativosDoFunilResposta): string[] {
  const m = MINIMOS_DOS_DESTAQUES;
  const semLeads = r.avisos.etapasSemPlanilhaDeLeads ?? [];
  const semEmail = r.avisos.vendasSemEmail ?? 0;
  const outras = r.avisos.leadsDeOutrasOrigensPagas ?? 0;
  const textos = [
    "O criativo é o nome do anúncio, sem o sufixo de cópia (\"— Cópia\", \"- Copy\"), somado em todas as etapas do lançamento.",
    "Cada pessoa conta uma vez no funil, no criativo do primeiro cadastro dela: o dia mais antigo entre todas as etapas. Gasto, leads, faixas e vendas usam a mesma janela — cada lead pelo dia do cadastro, cada venda pelo dia da venda.",
    "Em \"Meta Ads, anúncio não identificado\" ficam os leads pagos, as faixas e as vendas que não deu para ligar a um anúncio do funil: sem anúncio no link, com um nome que não identifica um criativo só, ou com anúncio fora das campanhas do funil. Esse gasto nunca é rateado, e por isso o CPL de cada criativo pode ficar um pouco acima do real.",
    "Custo em branco (\"—\") quer dizer criativo sem gasto no período, e não custo zero.",
    "O % Faixa A+B conta só quem respondeu a pesquisa do Lead Scoring: leads A+B ÷ leads com faixa.",
    `Para disputar um cartão: Menor custo por lead, ${m.leadsParaCpl} leads ou mais e investimento; Maior ROAS, ${m.vendasParaRoas} vendas ou mais e investimento; Maior % Faixa A+B, ${m.leadsComFaixaParaAB} leads com faixa ou mais. Empate: mais leads (ou vendas, ou leads com faixa), depois o maior investimento, depois o nome.`,
    "A venda vai para o criativo que trouxe a pessoa primeiro, e não para o anúncio do clique no checkout. Por isso os anúncios de remarketing do carrinho aparecem com gasto e quase sem venda, e o ROAS daqui difere do \"Maiores ROAS\" de cada etapa.",
    "Na Captação Paga, a pessoa é o comprador do ingresso, e vale o primeiro ingresso dela (o \"Ing. Únicos\" da etapa fica com o mais recente).",
    `Entram as vendas do ingresso e do produto principal. Da Kiwify, só a venda paga: o reembolso sai. A planilha de vendas é lida sem coluna de status, então um reembolso que estiver nela conta como venda. ${
      semEmail > 0
        ? // Q6 do @po: o `semEmail` da Kiwify não segue a janela e pode contar a mesma
          // venda em duas etapas, então o número é um teto, não uma contagem exata.
          `Até ${fmtInteiro(semEmail)} ${semEmail === 1 ? "venda sem e-mail ficou" : "vendas sem e-mail ficaram"} fora no período.`
        : "Nenhuma venda sem e-mail ficou fora no período."
    }`,
    outras > 0
      ? `Esta seção é só da Meta: ${fmtInteiro(outras)} ${outras === 1 ? "pessoa com lead pago de outra origem (Google Ads, por exemplo) ficou" : "pessoas com lead pago de outra origem (Google Ads, por exemplo) ficaram"} fora.`
      : "Esta seção é só da Meta: nenhuma pessoa com lead pago de outra origem (Google Ads, por exemplo) ficou fora no período.",
  ];
  if (semLeads.length > 0) {
    textos.push(`Sem planilha de leads, estas etapas não contam leads aqui: ${semLeads.map((e) => e.nome).join(", ")}.`);
  }
  return textos;
}
