/**
 * Story 18.108 — visitas da LP para a Tx Conv. Consolidada do lançamento.
 *
 * A Consolidada (Story 18.91) divide o resultado total (leads ou ingressos
 * únicos de todas as origens) pelos visitantes únicos da LP. A fatia A da 18.91
 * deixou o denominador como "pendente" fixo na web; esta story liga o Plausible.
 *
 * ## Qual fonte, e por que só o Plausible
 *
 * Mesma precedência da aba Analytics (`ga4-stage-tab.tsx`): ter um site do
 * Plausible no projeto desliga o GA4. O GA4 fica para outra story (decisão do
 * gestor, 04/12/2026: o do DG & CPDF segue desconectado). Por isso um projeto só
 * com GA4 recebe um motivo PRÓPRIO (`ga4_pendente`): dizer `sem_fonte` seria
 * afirmar que o projeto não tem fonte, e ele tem.
 *
 * ## Nunca 0 sem conta
 *
 * Sem filtro de página a etapa mediria o site inteiro (P16 da 18.91), e uma
 * falha do Plausible viraria "0 visitante", indistinguível de um dia sem
 * tráfego. Os dois casos saem como motivo, e a web mostra "—".
 *
 * Função pura: sem banco, sem rede, sem relógio.
 */

/** Por que não há visitas para a Consolidada (o subconjunto que a API decide). */
export type MotivoDasVisitas = "sem_fonte" | "ga4_pendente" | "sem_filtro" | "erro";

/**
 * Story 18.110 — por que NENHUMA LP da tabela tem visitas (o `sem_filtro` não
 * entra: a linha tem o próprio caminho e não depende do filtro da etapa).
 */
export type MotivoDasPaginas = "sem_fonte" | "ga4_pendente" | "erro";

/**
 * Story 18.110 — uma LP da tabela "Desempenho de Testes de LPs". `lpKey` volta
 * igual à que a web mandou (é por ela que a linha casa).
 */
export type VisitasDaPagina =
  | { lpKey: string; caminho: string; visitantes: number }
  /** A LP está em outro domínio: o Plausible do projeto não a mede. */
  | { lpKey: string; motivo: "fora_do_site"; host: string };

/** Story 18.110 — o bloco `paginas` (só quando o pedido traz `paginas`). */
export interface PaginasDaLp {
  /** O domínio que o Plausible do projeto mede; `null` sem Plausible. */
  site: string | null;
  motivo?: MotivoDasPaginas;
  erro?: string;
  /**
   * Uma entrada por LP pedida, na ordem do pedido. Vazia com `motivo`. Fica de
   * fora só a LP cujo caminho a API v1 do Plausible não conta exato (`*`, `|`,
   * `;`…): a web já mostra "—" com `erro` para a LP ausente.
   */
  porPagina: VisitasDaPagina[];
  /**
   * Visitantes únicos do CONJUNTO dos caminhos — consulta própria, nunca a soma
   * das LPs (a mesma pessoa vê a A e a B). `null` sem caminho para contar ou
   * quando a consulta do conjunto falhou (`erroConjunto`).
   */
  conjunto: number | null;
  erroConjunto?: string;
}

/** O corpo de `GET …/stages/:stageId/visitas-da-lp` (contrato 68; `paginas` no 71). */
export interface RespostaVisitasDaLp {
  desde: string;
  ate: string;
  /** De onde vieram as visitas; `null` quando não houve consulta. */
  fonte: "plausible" | null;
  motivo?: MotivoDasVisitas;
  /** Texto do Plausible (ou da configuração) quando `motivo === "erro"`. */
  erro?: string;
  /** Só os dias da janela com visita, em ordem crescente. */
  porDia: { dia: string; visitantes: number }[];
  /** Visitantes únicos da janela inteira (consulta própria, nunca a soma dos dias). */
  periodo: number | null;
  /**
   * Story 18.110 (contrato 71) — os visitantes de cada LP da tabela de testes.
   * Presente em TODA resposta cujo pedido traz `paginas` (mesmo vazio): a web
   * separa a API antiga pela ausência deste campo, nunca pelos itens.
   */
  paginas?: PaginasDaLp;
}

export type FonteDasVisitas =
  | { tipo: "plausible"; filtro: string }
  | { tipo: "motivo"; motivo: MotivoDasVisitas; erro?: string };

/**
 * Story 18.110 — a mesma precedência de `decidirFonteDasVisitas`, sem o filtro
 * da etapa: cada LP da tabela já é um caminho exato.
 */
export function decidirFonteDasPaginas(entrada: {
  temSitePlausible: boolean;
  temInstanciaPlausible: boolean;
  temGa4: boolean;
}): { tipo: "plausible" } | { tipo: "motivo"; motivo: MotivoDasPaginas; erro?: string } {
  const fonte = decidirFonteDasVisitas({ ...entrada, filtro: "-" });
  if (fonte.tipo === "plausible") return { tipo: "plausible" };
  const motivo = fonte.motivo as MotivoDasPaginas;
  return fonte.erro ? { tipo: "motivo", motivo, erro: fonte.erro } : { tipo: "motivo", motivo };
}

/** Host sem `www.` e sem ponto final, em minúsculas (a mesma regra de `normalizeLpUrl`). */
function hostComparavel(host: string): string {
  return host.trim().toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
}

/**
 * Story 18.110 (AC2) — do `lpKey` da linha (`host/caminho`, sem protocolo) ao
 * caminho da página no Plausible. O host é descartado (o `event:page` é só o
 * caminho), a query string, o fragmento e a barra final saem. Se o host não for
 * o do site do Plausible, a LP fica fora (`fora_do_site`): contar o caminho no
 * site errado daria o número de OUTRA página com o mesmo nome.
 */
export function caminhoDaLpKey(
  lpKey: string,
  site: string,
): { tipo: "ok"; caminho: string } | { tipo: "fora_do_site"; host: string } {
  const semEsquema = lpKey.trim().replace(/^https?:\/\//i, "");
  const barra = semEsquema.indexOf("/");
  const host = barra === -1 ? semEsquema : semEsquema.slice(0, barra);
  const resto = barra === -1 ? "/" : semEsquema.slice(barra);
  if (hostComparavel(host) !== hostComparavel(site)) return { tipo: "fora_do_site", host: host.toLowerCase() };
  const limpo = resto.split("?")[0]!.split("#")[0]!.replace(/\/+$/, "");
  return { tipo: "ok", caminho: limpo || "/" };
}

/** Qual fonte usar — ou por que não há nenhuma. */
export function decidirFonteDasVisitas(entrada: {
  temSitePlausible: boolean;
  temInstanciaPlausible: boolean;
  temGa4: boolean;
  filtro: string | null | undefined;
}): FonteDasVisitas {
  if (!entrada.temSitePlausible) {
    return { tipo: "motivo", motivo: entrada.temGa4 ? "ga4_pendente" : "sem_fonte" };
  }
  if (!entrada.temInstanciaPlausible) {
    // O projeto escolheu um site, mas a instância (URL + chave) sumiu da
    // configuração global: é falha de configuração, não ausência de fonte.
    return {
      tipo: "motivo",
      motivo: "erro",
      erro: "O Plausible não está configurado (URL e chave da instância) — veja as Configurações.",
    };
  }
  const filtro = entrada.filtro?.trim() ?? "";
  if (!filtro) return { tipo: "motivo", motivo: "sem_filtro" };
  return { tipo: "plausible", filtro };
}

/** Recorta a série na janela e ordena; dias fora da janela não entram. */
export function porDiaNaJanela(
  porDia: ReadonlyMap<string, number>,
  janela: { desde: string; ate: string },
): { dia: string; visitantes: number }[] {
  return [...porDia]
    .filter(([dia, v]) => dia >= janela.desde && dia <= janela.ate && v > 0)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([dia, visitantes]) => ({ dia, visitantes }));
}
