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

/** O corpo de `GET …/stages/:stageId/visitas-da-lp` (contrato 68). */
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
}

export type FonteDasVisitas =
  | { tipo: "plausible"; filtro: string }
  | { tipo: "motivo"; motivo: MotivoDasVisitas; erro?: string };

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
