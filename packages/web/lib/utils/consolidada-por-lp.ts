/**
 * Story 18.110 — a Tx Conv. Consolidada de cada LP na tabela "Desempenho de
 * Testes de LPs" do lançamento.
 *
 * Desde a fatia A da 18.91 a coluna saía com `null` fixo ("pendente"): as
 * visitas por LP nunca eram lidas. A API agora devolve, no bloco `paginas` de
 * `GET …/visitas-da-lp`, os visitantes únicos do Plausible de cada LP (caminho
 * EXATO) e do conjunto delas. Este módulo decide o que cada célula mostra.
 *
 * Regras:
 * - **Linha (AC3, opção A do gestor):** o resultado que a linha já mostra
 *   ("Ing. Únicos" na Paga, "Leads" na Gratuita) ÷ visitantes únicos da LP.
 * - **Total (AC4; numerador da Story 18.111):** o resultado das LPs medidas ÷
 *   visitantes únicos do CONJUNTO delas (consulta própria) — nunca a soma das
 *   linhas (a mesma pessoa vê a A e a B).
 * - **Nunca um número que mistura bases (AC6):** modo rótulo e a linha "Sem
 *   link resolvido" não são uma página (`sem_url`); Hot/Cold ou Vídeo/Estático
 *   recortam o resultado mas não as visitas (`filtro_sem_visitas`).
 * - **Nunca 0% sem conta (AC7):** sem fonte, erro, janela diferente, API antiga
 *   ou LP de outro domínio viram "—" com o motivo no tooltip. LP sem visita na
 *   janela segue `txConvConsolidada`: "—" sem motivo.
 */
import {
  txConvConsolidada,
  type MotivoSemConsolidada,
  type TxConvConsolidada,
} from "@loyola-x/shared/src/taxa-conversao-lp";
import { ehApiAtras, type ErroLido } from "@/lib/utils/mensagem-de-api-atras";
import { fmtInt } from "@/lib/utils/format-number";
import { CHAVE_SEM_LINK, ROTULO_SEM_LINK } from "@/lib/utils/lps-do-lancamento";
import type { TipoDeMidia } from "@/lib/utils/filtro-de-midia-do-criativo";
import type { RespostaVisitasDaLp, VisitasDaPagina } from "@/lib/utils/visitas-da-lp";

export type EstadoDasVisitasPorPagina =
  | { tipo: "carregando" }
  | { tipo: "sem"; motivo: MotivoSemConsolidada; detalhe?: string }
  | {
      tipo: "ok";
      site: string;
      porLpKey: Map<string, VisitasDaPagina>;
      conjunto: number | null;
      erroConjunto?: string;
    };

/** Os filtros da seção que as visitas NÃO acompanham (C4 do @po). */
export interface FiltrosDaConsolidada {
  publico: "todos" | "hot" | "cold";
  midia: TipoDeMidia;
}

/**
 * As `lpKey` que vão para a API: as linhas que são uma página (modo URL), sem a
 * "Sem link resolvido" — ela também fica FORA do conjunto do Total (AC6).
 * Ordenadas e sem repetição: a chave do cache não depende da ordem da tela.
 */
export function lpKeysDasVisitas(rows: ReadonlyArray<{ lpKey?: string }>): string[] {
  const chaves = rows.flatMap((r) => (r.lpKey !== undefined && r.lpKey !== CHAVE_SEM_LINK ? [r.lpKey] : []));
  return [...new Set(chaves)].sort();
}

/**
 * O pedido à API: a rota da 18.108 com as `lpKey` em `paginas` repetido. A
 * janela é a mesma régua da Dados diários (`days` até o `ate` do navegador).
 */
export function caminhoDaConsultaDasLps(a: {
  projectId: string;
  funnelId: string;
  stageId: string;
  days: number;
  ate: string;
  lpKeys: readonly string[];
}): string {
  const paginas = a.lpKeys.map((k) => `&paginas=${encodeURIComponent(k)}`).join("");
  return `/api/projects/${a.projectId}/funnels/${a.funnelId}/stages/${a.stageId}/visitas-da-lp?days=${a.days}&ate=${a.ate}${paginas}`;
}

/** Do resultado da consulta ao estado das visitas por LP (AC5, AC7, AC9). */
export function estadoDasVisitasPorPagina(entrada: {
  carregando: boolean;
  dados?: RespostaVisitasDaLp | null;
  erro?: ErroLido | null;
  pedida: { desde: string; ate: string };
}): EstadoDasVisitasPorPagina {
  const { carregando, dados, erro, pedida } = entrada;
  if (erro) {
    if (ehApiAtras(erro)) return { tipo: "sem", motivo: "api_atras" };
    return { tipo: "sem", motivo: "erro", detalhe: `Não foi possível carregar as visitas das LPs: ${erro.mensagem}` };
  }
  if (carregando || !dados) return { tipo: "carregando" };
  // AC9: a API antiga (contrato < 71) responde a rota SEM o bloco no topo —
  // mesmo quando a lista de LPs volta vazia, o bloco vem na nova.
  const paginas = dados.paginas;
  if (!paginas) return { tipo: "sem", motivo: "api_atras" };
  if (paginas.motivo) {
    return paginas.erro
      ? { tipo: "sem", motivo: paginas.motivo, detalhe: paginas.erro }
      : { tipo: "sem", motivo: paginas.motivo };
  }
  // AC5: uma API que ignorasse a janela responderia 200 com outro período.
  if (dados.desde !== pedida.desde || dados.ate !== pedida.ate) {
    return {
      tipo: "sem",
      motivo: "erro",
      detalhe: `As visitas vieram para ${dados.desde} a ${dados.ate}, e a tabela mostra ${pedida.desde} a ${pedida.ate}.`,
    };
  }
  if (!paginas.site) {
    return { tipo: "sem", motivo: "erro", detalhe: "A resposta das visitas das LPs veio sem o site do Plausible." };
  }
  return {
    tipo: "ok",
    site: paginas.site,
    porLpKey: new Map(paginas.porPagina.map((p) => [p.lpKey, p])),
    conjunto: paginas.conjunto,
    ...(paginas.erroConjunto ? { erroConjunto: paginas.erroConjunto } : {}),
  };
}

/** `filtro_sem_visitas` com o recorte que está ligado — ou `null` com os dois em Todos. */
export function motivoDosFiltros(
  filtros: FiltrosDaConsolidada | undefined,
): { motivo: "filtro_sem_visitas"; detalhe: string } | null {
  if (!filtros) return null;
  const partes = [
    ...(filtros.publico !== "todos" ? ["Hot/Cold"] : []),
    ...(filtros.midia !== "todos" ? ["formato do criativo"] : []),
  ];
  if (partes.length === 0) return null;
  return {
    motivo: "filtro_sem_visitas",
    detalhe: `As visitas da LP não se separam por ${partes.join(" nem pelo ")}. Volte para Todos para ver a Consolidada.`,
  };
}

const SEM_LINK_DETALHE =
  "Esta linha junta os anúncios sem link resolvido: não há página para contar as visitas, e ela fica fora do Total.";

function foraDoSite(host: string, site: string): TxConvConsolidada {
  return {
    valor: null,
    motivo: "fora_do_site",
    detalhe: `Esta LP está em ${host}, e o Plausible do projeto mede ${site}.`,
  };
}

/** Quando o resultado da linha não existe (Paga sem atribuição de venda): "—" com o motivo das vendas. */
type SemResultado = string | null | undefined;

function semVendas(motivo: SemResultado): TxConvConsolidada {
  return motivo ? { valor: null, motivo: "sem_vendas", detalhe: motivo } : { valor: null, motivo: "sem_vendas" };
}

function estadoSem(estado: Extract<EstadoDasVisitasPorPagina, { tipo: "sem" }>): TxConvConsolidada {
  return txConvConsolidada(0, estado.detalhe ? { motivo: estado.motivo, detalhe: estado.detalhe } : { motivo: estado.motivo });
}

/**
 * Consolidada de UMA linha. `lpKey` ausente = modo rótulo (LP × temperatura).
 * `resultado` é o "Ing. Únicos" (Paga) ou os "Leads" (Gratuita) da linha.
 */
export function consolidadaDaLinhaDeLp(a: {
  lpKey: string | undefined;
  resultado: number | null;
  motivoSemResultado?: SemResultado;
  estado: EstadoDasVisitasPorPagina;
  filtros?: FiltrosDaConsolidada;
}): TxConvConsolidada {
  if (a.lpKey === undefined) return { valor: null, motivo: "sem_url" };
  if (a.lpKey === CHAVE_SEM_LINK) return { valor: null, motivo: "sem_url", detalhe: SEM_LINK_DETALHE };
  const filtro = motivoDosFiltros(a.filtros);
  if (filtro) return { valor: null, ...filtro };
  // Um motivo das VISITAS ganha do das vendas (mesma regra de `consolidadaComVendas`, 18.108).
  if (a.estado.tipo === "sem") return estadoSem(a.estado);
  if (a.resultado === null) return semVendas(a.motivoSemResultado);
  if (a.estado.tipo === "carregando") return { valor: null };
  const pagina = a.estado.porLpKey.get(a.lpKey);
  if (!pagina) {
    return { valor: null, motivo: "erro", detalhe: "A resposta das visitas não trouxe esta LP." };
  }
  if ("motivo" in pagina) return foraDoSite(pagina.host, a.estado.site);
  return txConvConsolidada(a.resultado, pagina.visitantes);
}

/** O que o numerador do Total conta, no texto da nota: "Ing. Únicos" (Paga) ou "Leads" (Gratuita). */
/** Story 18.115: "vendas únicas" na etapa de Vendas (Produto Principal). */
export type UnidadeDoTotal = "ingressos únicos" | "vendas únicas" | "leads";

/** A Consolidada do Total e, quando há número e algo ficou de fora da conta, a nota do tooltip. */
export interface ConsolidadaDoTotal {
  taxa: TxConvConsolidada;
  nota?: string;
}

/** Story 18.111 (AC4): quanto entrou, quanto ficou de fora e por quê. Nada de fora → sem nota. */
function notaDoQueFicouDeFora(a: {
  medido: number;
  semLink: number;
  foraDoSite: number;
  unidade: UnidadeDoTotal;
  site: string;
}): string | undefined {
  const partes = [
    ...(a.semLink > 0 ? [`${fmtInt(a.semLink)} da linha "${ROTULO_SEM_LINK}" (não há página para medir)`] : []),
    ...(a.foraDoSite > 0
      ? [`${fmtInt(a.foraDoSite)} de LPs em outro site (o Plausible do projeto mede só ${a.site})`]
      : []),
  ];
  if (partes.length === 0) return undefined;
  const total = a.medido + a.semLink + a.foraDoSite;
  return `Conta ${fmtInt(a.medido)} de ${fmtInt(total)} ${a.unidade}. Fora da conta: ${partes.join(" e ")}.`;
}

/**
 * Consolidada do Total: resultado das LPs MEDIDAS ÷ visitantes únicos do
 * CONJUNTO delas (consulta própria). Os filtros valem como nas linhas (P-2 da 18.110).
 *
 * Story 18.111 (AC1): numerador e denominador contam as mesmas LPs. A linha "Sem
 * link resolvido" e as LPs em outro site não estão no conjunto, então o resultado
 * delas também não entra. LP medida com 0 visitante entra: o conjunto a consultou.
 */
export function consolidadaDoTotalDeLps(a: {
  /** Todas as linhas da tabela. `resultado: null` = a Paga está sem atribuição de venda. */
  linhas: ReadonlyArray<{ lpKey: string | undefined; resultado: number | null }>;
  unidade: UnidadeDoTotal;
  motivoSemResultado?: SemResultado;
  estado: EstadoDasVisitasPorPagina;
  filtros?: FiltrosDaConsolidada;
}): ConsolidadaDoTotal {
  const { linhas, estado } = a;
  if (linhas.length > 0 && linhas.every((l) => l.lpKey === undefined)) return { taxa: { valor: null, motivo: "sem_url" } };
  const filtro = motivoDosFiltros(a.filtros);
  if (filtro) return { taxa: { valor: null, ...filtro } };
  const paginas = lpKeysDasVisitas(linhas);
  // Só a linha "Sem link resolvido": não há página nenhuma para contar.
  if (paginas.length === 0) return { taxa: { valor: null, motivo: "sem_url", detalhe: SEM_LINK_DETALHE } };
  if (estado.tipo === "sem") return { taxa: estadoSem(estado) };
  if (linhas.some((l) => l.resultado === null)) return { taxa: semVendas(a.motivoSemResultado) };
  if (estado.tipo === "carregando") return { taxa: { valor: null } };
  if (estado.erroConjunto) return { taxa: { valor: null, motivo: "erro", detalhe: estado.erroConjunto } };
  if (estado.conjunto === null) {
    // Todas as LPs fora do domínio do site: o conjunto nem foi consultado.
    const primeira = paginas.map((k) => estado.porLpKey.get(k)).find((p) => p && "motivo" in p);
    if (primeira && "motivo" in primeira) return { taxa: foraDoSite(primeira.host, estado.site) };
    return { taxa: { valor: null, motivo: "erro", detalhe: "A resposta das visitas veio sem o conjunto das LPs." } };
  }
  // Sem a LP na resposta não dá para saber se o conjunto a contou: "—", nunca um número.
  if (paginas.some((k) => !estado.porLpKey.has(k))) {
    return { taxa: { valor: null, motivo: "erro", detalhe: "A resposta das visitas não trouxe todas as LPs." } };
  }

  let medido = 0;
  let semLink = 0;
  let deOutroSite = 0;
  for (const { lpKey, resultado } of linhas) {
    const pagina = lpKey === undefined ? undefined : estado.porLpKey.get(lpKey);
    // Depois da checagem acima, só a "Sem link resolvido" não tem página.
    if (!pagina) semLink += resultado ?? 0;
    else if ("motivo" in pagina) deOutroSite += resultado ?? 0;
    else medido += resultado ?? 0;
  }
  const taxa = txConvConsolidada(medido, estado.conjunto);
  if (taxa.valor === null) return { taxa };
  const nota = notaDoQueFicouDeFora({ medido, semLink, foraDoSite: deOutroSite, unidade: a.unidade, site: estado.site });
  return nota ? { taxa, nota } : { taxa };
}
