/**
 * Story 18.112 — planilhas geradas com semente fixa, passando pelos ramos da regra
 * da coluna "Leads": formatos de `utm_content`, Lead Form, temperatura, origem,
 * data, coluna mapeada e ausente, e a reserva por posição. Contatos fictícios.
 */
export type Aba = { headers: string[]; rows: string[][]; columnMapping: Record<string, string | undefined> | null };

export const AD = "120250000000000001";
export const CONTEUDOS = [
  AD, `_${AD}`, `ag:${AD}`, `ag:_${AD}`, "120250000000000002", "", "   ", "{{ad.id}}", `{"co":"${AD}","v":1}`, '{"url":"x"}',
  '{"org","org"}', "BIO-Hot", "lpc_cold", "ad_lpredirect", "5511900000001",
];
export const TERMOS = ["hot_lpa", "COLD_lpb", "lpa", "", "hot cold", "vencedores_lpredirect", "LPREDIRECT hot", "broad", " Hot "];
const ORIGENS = ["meta", "Meta ", "meta-ads", "google-ads", "google", "ig", ""];
const DATAS = [
  "30/11/2026", "01/11/2026", "31/10/2026", "2026-11-15", "2026-11-30T23:30:00-03:00", "2026-12-01T02:00:00Z", "01/12/2026",
  "", "sem data", "15/11/2026 10:20",
];
const NOMES = ["adv01", " adv01 ", "ADV01", "", "ad02"];
/** Cabeçalhos por papel: o reconhecido, o que só o mapeamento acha, e sem o papel. */
const CABECALHOS = {
  date: ["data", "Created_Time", null],
  utm_content: ["content", " UTM_Content ", "co=", "ad_id", null],
  utm_term: ["utm_term", "Term", "t=", "adset", null],
  utm_source: ["source", "UTM_SOURCE", "platform", null],
  "ad name": ["Ad Name", "nome do anúncio", "adname", null],
} as const;

export function sorteador(semente: number) {
  let x = semente;
  const numero = () => {
    x = (x * 1103515245 + 12345) % 2147483648;
    return x / 2147483648;
  };
  return { numero, um: <T>(lista: readonly T[]): T => lista[Math.floor(numero() * lista.length)]! };
}

/**
 * `emails`: acrescenta uma coluna de e-mail mapeada, em posição sorteada (pode cair
 * na 5 ou na 7, a reserva da regra), com um e-mail por linha vindo de `emails()`.
 */
export function abaSorteada(s: ReturnType<typeof sorteador>, emails?: () => string): Aba {
  const papeis = Object.keys(CABECALHOS) as (keyof typeof CABECALHOS)[];
  const colunas: { papel: string; nome: string }[] = [];
  const columnMapping: Record<string, string | undefined> = {};
  for (const papel of papeis) {
    const nome = s.um<string | null>(CABECALHOS[papel]);
    if (nome) colunas.push({ papel, nome });
    if (papel !== "ad name" && s.numero() < 0.6) columnMapping[papel] = s.numero() < 0.15 ? "coluna que sumiu" : (nome ?? "");
  }
  if (emails) {
    colunas.push({ papel: "email", nome: "E-mail" });
    columnMapping.email = "E-mail";
  }
  // As posições 5 e 7 (a reserva) caem em colunas diferentes a cada aba.
  for (let i = 0; i < 4; i++) colunas.push({ papel: "outra", nome: `x${i}` });
  colunas.sort(() => s.numero() - 0.5);
  const valores: Record<string, readonly string[]> = {
    date: DATAS, utm_content: CONTEUDOS, utm_term: TERMOS, utm_source: ORIGENS, "ad name": NOMES, outra: [...CONTEUDOS, ...TERMOS],
  };
  const rows = Array.from({ length: 40 }, () => {
    const row = colunas.map((c) => (c.papel === "email" ? emails!() : s.um(valores[c.papel]!)));
    // Linha curta, como o Sheets devolve (não com e-mail: cortaria a pessoa).
    return !emails && s.numero() < 0.1 ? row.slice(0, 3) : row;
  });
  return { headers: colunas.map((c) => c.nome), rows, columnMapping: !emails && s.numero() < 0.1 ? null : columnMapping };
}
