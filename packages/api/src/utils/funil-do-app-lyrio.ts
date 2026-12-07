/**
 * O funil do app do Lyrio, como o PostHog o conta.
 *
 * Este é o pedaço que o Loyola X não via: o RevenueCat começa a contar quando
 * alguém já pagou, então as 9.776 pessoas que abrem o quiz e as 6.017 que veem o
 * paywall não existiam em nenhuma tela. Medido no projeto 388531 em 07/12/2026,
 * janela de 30 dias.
 *
 * ⚠️ **Não é um funil ordenado.** Cada degrau é a contagem de pessoas DISTINTAS
 * que disparam aquele evento na janela, independentemente de terem passado pelos
 * degraus anteriores — quem instala o app e vai direto ao paywall entra no
 * degrau do paywall e não no do quiz. A taxa entre degraus, portanto, é uma
 * razão entre dois públicos, não uma conversão pessoa a pessoa.
 *
 * ponytail: contagem por evento em UMA consulta; funil ordenado de verdade pede
 * `windowFunnel` no HogQL (uma consulta por janela, bem mais caro) — vale fazer
 * se alguém precisar da conversão pessoa a pessoa.
 *
 * Os dois últimos degraus (trial e compra) vêm dos eventos que o RevenueCat
 * manda ao PostHog. Eles existem aqui só para o funil fechar; a verdade do
 * dinheiro continua no bloco do RevenueCat, que conta ASSINATURA e não pessoa —
 * os dois números não batem por construção.
 */

export interface DegrauConfigurado {
  evento: string;
  rotulo: string;
}

/** Do quiz à compra, na ordem em que o app apresenta. */
export const DEGRAUS_DO_FUNIL: readonly DegrauConfigurado[] = [
  { evento: "onboarding_quiz_started", rotulo: "Quiz iniciado" },
  { evento: "onboarding_quiz_finished", rotulo: "Quiz terminado" },
  { evento: "onboarding_score_shown", rotulo: "Score mostrado" },
  { evento: "onboarding_plan_revealed", rotulo: "Plano revelado" },
  { evento: "onboarding_pledge_signed", rotulo: "Pledge assinado" },
  { evento: "onboarding_paywall_seen", rotulo: "Paywall visto" },
  { evento: "rc_trial_started_event", rotulo: "Trial iniciado" },
  { evento: "rc_initial_purchase_event", rotulo: "Compra" },
] as const;

/**
 * O uso do produto — quem assinou, usa? Fora do funil de propósito: são
 * públicos pequenos (dezenas/centenas) e não degraus de uma jornada.
 *
 * Cancelamento, expiração e churn ficam FORA: são do RevenueCat, que já tem
 * bloco próprio na tela. Duas fontes para o mesmo número são duas verdades.
 */
export const USO_DO_APP: readonly DegrauConfigurado[] = [
  { evento: "habit_completed", rotulo: "Hábito concluído" },
  { evento: "focus_session_started", rotulo: "Sessão de foco" },
  { evento: "emergency_mode_activated", rotulo: "Modo emergência" },
  { evento: "nuclear_mode_activated", rotulo: "Modo nuclear" },
  { evento: "app_block_rule_created", rotulo: "Regra de bloqueio" },
  { evento: "journal_tab_opened", rotulo: "Diário" },
  { evento: "community_screen_opened", rotulo: "Comunidade" },
] as const;

export interface DegrauDoFunil extends DegrauConfigurado {
  pessoas: number;
  /** Razão sobre o degrau anterior. `null` no primeiro e quando o anterior é 0. */
  taxaDoAnterior: number | null;
  /** Razão sobre o primeiro degrau. `null` quando o topo é 0. */
  taxaDoTopo: number | null;
}

export interface ItemDeUso extends DegrauConfigurado {
  pessoas: number;
}

export interface FunilDoApp {
  degraus: DegrauDoFunil[];
  uso: ItemDeUso[];
  /** Onde mais gente se perde, em pessoas. `null` sem dado. */
  maiorVazamento: { de: string; para: string; pessoas: number } | null;
  /** Nenhum evento na janela — a tela avisa em vez de mostrar zeros. */
  semDado: boolean;
}

/** Os eventos que a consulta tem de pedir. Um esquecido aqui viraria zero na tela. */
export function eventosConsultados(): string[] {
  return [...DEGRAUS_DO_FUNIL, ...USO_DO_APP].map((d) => d.evento);
}

/** `evento → pessoas distintas na janela` vira os degraus e o uso. Pura. */
export function montarFunilDoApp(pessoasPorEvento: Map<string, number>): FunilDoApp {
  const pessoasDe = (evento: string) => pessoasPorEvento.get(evento) ?? 0;

  const topo = pessoasDe(DEGRAUS_DO_FUNIL[0].evento);

  const degraus: DegrauDoFunil[] = DEGRAUS_DO_FUNIL.map((d, i) => {
    const pessoas = pessoasDe(d.evento);
    const anterior = i === 0 ? null : pessoasDe(DEGRAUS_DO_FUNIL[i - 1].evento);
    return {
      ...d,
      pessoas,
      // Anterior zerado não é "0% de conversão": é uma razão que não existe.
      taxaDoAnterior: anterior === null || anterior === 0 ? null : pessoas / anterior,
      taxaDoTopo: i === 0 ? (topo === 0 ? null : 1) : topo === 0 ? null : pessoas / topo,
    };
  });

  const uso: ItemDeUso[] = USO_DO_APP.map((u) => ({ ...u, pessoas: pessoasDe(u.evento) }))
    .filter((u) => u.pessoas > 0)
    .sort((a, b) => b.pessoas - a.pessoas);

  const semDado = degraus.every((d) => d.pessoas === 0) && uso.length === 0;

  let maiorVazamento: FunilDoApp["maiorVazamento"] = null;
  if (!semDado) {
    for (let i = 1; i < degraus.length; i++) {
      const perda = degraus[i - 1].pessoas - degraus[i].pessoas;
      if (perda > 0 && (!maiorVazamento || perda > maiorVazamento.pessoas)) {
        maiorVazamento = {
          de: degraus[i - 1].rotulo,
          para: degraus[i].rotulo,
          pessoas: perda,
        };
      }
    }
  }

  return { degraus, uso, maiorVazamento, semDado };
}
