"use client";

/**
 * O painel do tracking próprio da campanha.
 *
 * Está em aba separada e marcada "em teste" de propósito: a aba Analytics (GA4 /
 * Plausible) continua lá, intocada, e a comparação entre as duas durante alguns
 * dias é o que valida esta. Elas NÃO vão bater ao centavo, e isso é esperado —
 * ver o aviso de divergência no fim do arquivo.
 *
 * A ordem das seções é a ordem da pergunta de quem opera:
 *   1. está chegando?        → ao vivo
 *   2. quanto, e virou lead? → totais e por dia
 *   3. onde?                 → por página
 *   4. de onde veio?         → origem, campanha, aparelho
 *   5. o que atrapalhou?     → rolagem, clique morto, clique de raiva
 */

import { useMemo, useState } from "react";
import {
  Activity,
  Check,
  Copy,
  Flame,
  Hand,
  ListFilter,
  Loader2,
  MousePointerClick,
  Plus,
  Power,
  RefreshCw,
  Smartphone,
  Timer,
  UserPlus,
  TriangleAlert,
  Users,
  X,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip as ReTooltip,
  XAxis,
  YAxis,
} from "recharts";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MapaDeCalor } from "@/components/funnels/tracking-mapa-de-calor";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useUserRole } from "@/lib/hooks/use-user-role";
import {
  type TrackingResumo,
  useAtivarTracking,
  useDesligarTracking,
  useSalvarCaminhos,
  useTrackingCliques,
  useTrackingConfig,
  useTrackingLeads,
  useTrackingResumo,
} from "@/lib/hooks/use-tracking";

const nf = new Intl.NumberFormat("pt-BR");
const pf = new Intl.NumberFormat("pt-BR", { style: "percent", maximumFractionDigits: 1 });

const PERIODOS = [
  { dias: 1, label: "Hoje" },
  { dias: 7, label: "7 dias" },
  { dias: 30, label: "30 dias" },
  { dias: 90, label: "90 dias" },
];

const APARELHOS: Record<string, string> = {
  mobile: "Celular",
  tablet: "Tablet",
  desktop: "Computador",
};

function erro(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** 95s → "1m 35s". Segundo cru em tela de operação não se lê. */
function duracao(seg: number): string {
  if (seg <= 0) return "—";
  if (seg < 60) return `${seg}s`;
  const m = Math.floor(seg / 60);
  const s = seg % 60;
  return s === 0 ? `${m}m` : `${m}m ${s}s`;
}

/** Dia e hora curtos — a lista de leads é lida "quem entrou agora". */
function quando(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * O telefone volta a ter máscara só para LER.
 *
 * O banco guarda dígitos de propósito (é o que faz casar com a planilha de
 * vendas); a formatação é da tela. Qualquer tamanho fora do padrão brasileiro
 * sai como veio, em vez de virar um número errado bem formatado.
 */
function telefoneBonito(t: string): string {
  const d = t.replace(/\D/g, "");
  const br = d.length === 13 && d.startsWith("55") ? d.slice(2) : d;
  if (br.length === 11) return `(${br.slice(0, 2)}) ${br.slice(2, 7)}-${br.slice(7)}`;
  if (br.length === 10) return `(${br.slice(0, 2)}) ${br.slice(2, 6)}-${br.slice(6)}`;
  return t;
}

function diaCurto(iso: string): string {
  const [, m, d] = iso.split("-");
  return `${d}/${m}`;
}

export function TrackingDashboard({
  projectId,
  funnelId,
}: {
  projectId: string;
  funnelId: string;
}) {
  const role = useUserRole();
  const podeEditar = role !== null && role !== "guest";
  const [dias, setDias] = useState(7);

  const config = useTrackingConfig(projectId, funnelId);
  const ativo = config.data?.ativo ?? false;
  const resumo = useTrackingResumo(projectId, funnelId, dias, ativo);

  if (config.isLoading) return <Skeleton className="h-64" />;

  if (config.isError) {
    return (
      <div className="flex items-center gap-2 text-sm text-red-500">
        <span>Não deu para carregar a configuração do tracking.</span>
        <Button variant="ghost" size="sm" className="gap-1" onClick={() => config.refetch()}>
          <RefreshCw className="h-3.5 w-3.5" /> Tentar de novo
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <Instalacao
        projectId={projectId}
        funnelId={funnelId}
        podeEditar={podeEditar}
        ativo={ativo}
        snippet={config.data?.snippet ?? null}
        ultimoEventoEm={config.data?.ultimoEventoEm ?? null}
      />

      {!ativo ? null : resumo.isLoading ? (
        <Skeleton className="h-96" />
      ) : resumo.isError ? (
        <div className="flex items-center gap-2 text-sm text-red-500">
          <span>Não deu para carregar os números.</span>
          <Button variant="ghost" size="sm" className="gap-1" onClick={() => resumo.refetch()}>
            <RefreshCw className="h-3.5 w-3.5" /> Tentar de novo
          </Button>
        </div>
      ) : resumo.data ? (
        <>
          <PaginasDaCampanha
            projectId={projectId}
            funnelId={funnelId}
            podeEditar={podeEditar}
            dados={resumo.data}
          />
          <AoVivo dados={resumo.data} />
          <div className="flex items-center gap-1.5">
            {PERIODOS.map((p) => (
              <Button
                key={p.dias}
                variant={dias === p.dias ? "default" : "outline"}
                size="sm"
                onClick={() => setDias(p.dias)}
              >
                {p.label}
              </Button>
            ))}
          </div>
          <Totais dados={resumo.data} />
          <PorDia dados={resumo.data} />
          <Leads
            projectId={projectId}
            funnelId={funnelId}
            dias={dias}
            podeVer={podeEditar}
            marcados={resumo.data.totais.leads}
          />
          <PorPagina dados={resumo.data} />
          <div className="grid gap-6 lg:grid-cols-2">
            <PorOrigem dados={resumo.data} />
            <PorCampanha dados={resumo.data} />
          </div>
          <PorAparelho dados={resumo.data} />
          <Atrito projectId={projectId} funnelId={funnelId} dias={dias} dados={resumo.data} />
          <Divergencia />
        </>
      ) : null}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// Instalação
// ─────────────────────────────────────────────────────────────

// ─────────────────────────────────────────────────────────────
// Páginas desta campanha
// ─────────────────────────────────────────────────────────────

/**
 * Qual tráfego entra na conta desta campanha.
 *
 * O GTM é do domínio inteiro: a tag dispara em toda LP do expert, de todas as
 * campanhas, porque o acionador é "todas as páginas" — e pedir pro expert
 * montar um acionador por campanha é pedir pra dar errado. Então a separação
 * acontece aqui.
 *
 * Sem seleção, mostra tudo (modo descoberta) — é assim que se descobre quais
 * caminhos existem naquele domínio. Com seleção, mostra só o que casa, e os
 * caminhos de fora continuam listados com a contagem de gente: é o que impede
 * um pedaço mal digitado de esconder tráfego real em silêncio.
 *
 * Filtro de LEITURA. Desmarcar devolve o número — nada é descartado na coleta.
 */
function PaginasDaCampanha({
  projectId,
  funnelId,
  podeEditar,
  dados,
}: {
  projectId: string;
  funnelId: string;
  podeEditar: boolean;
  dados: TrackingResumo;
}) {
  const salvar = useSalvarCaminhos(projectId, funnelId);
  // `null` = espelhando o que está salvo. Sem useEffect de sincronia: salvar
  // com sucesso volta pra null e o espelho volta a valer.
  const [rascunho, setRascunho] = useState<string[] | null>(null);
  const [novo, setNovo] = useState("");

  const atual = rascunho ?? dados.caminhos;
  const mudou =
    rascunho !== null &&
    (rascunho.length !== dados.caminhos.length ||
      rascunho.some((c) => !dados.caminhos.includes(c)));

  // Os caminhos observados, de dentro e de fora, com quantas pessoas trouxeram.
  const observados = useMemo(() => {
    const mapa = new Map<string, number>();
    for (const p of dados.porPagina) mapa.set(p.path, p.visitantes);
    for (const f of dados.foraDaCampanha) mapa.set(f.path, f.visitantes);
    return [...mapa].sort((a, b) => b[1] - a[1]);
  }, [dados.porPagina, dados.foraDaCampanha]);

  // Mesmo casamento por substring do servidor, só para decidir se o chip já
  // está coberto. É a única duplicação, e é de uma linha.
  const coberto = (path: string) => atual.some((c) => path.toLowerCase().includes(c));

  const mexer = (proximo: string[]) => setRascunho(proximo);
  const adicionar = (c: string) => {
    const limpo = c.trim().toLowerCase();
    if (!limpo || limpo === "/" || atual.includes(limpo)) return;
    mexer([...atual, limpo]);
    setNovo("");
  };

  const aplicar = () => {
    salvar.mutate(atual, {
      onSuccess: (r) => {
        setRascunho(null);
        toast.success(
          r.caminhos.length === 0
            ? "Seleção limpa — mostrando tudo que chega"
            : `${r.caminhos.length} ${r.caminhos.length === 1 ? "caminho" : "caminhos"} nesta campanha`,
        );
      },
      onError: (e) => toast.error(erro(e)),
    });
  };

  const foraComGente = dados.foraDaCampanha.filter((f) => f.visitantes > 0);

  return (
    <div className="rounded-xl border p-4 space-y-3">
      <div className="flex items-start gap-2">
        <ListFilter className="h-4 w-4 shrink-0 text-emerald-500 mt-0.5" />
        <div className="min-w-0">
          <p className="font-semibold text-sm">Páginas desta campanha</p>
          <p className="text-xs text-muted-foreground">
            {atual.length === 0
              ? "Nada selecionado: o GTM é do domínio inteiro, então os números abaixo incluem as outras campanhas do mesmo expert. Marque as páginas desta."
              : "Só o que casa com estes pedaços entra na conta. É filtro de leitura — desmarcar devolve o número, nada é descartado na coleta."}
          </p>
        </div>
      </div>

      {atual.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {atual.map((c) => (
            <span
              key={c}
              className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 border border-emerald-500/30 pl-2.5 pr-1 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-400"
            >
              {c}
              {podeEditar && (
                <button
                  type="button"
                  aria-label={`Tirar ${c} da campanha`}
                  className="rounded-full p-0.5 hover:bg-emerald-500/20"
                  onClick={() => mexer(atual.filter((x) => x !== c))}
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </span>
          ))}
        </div>
      )}

      {observados.some(([p]) => !coberto(p)) && (
        <div className="space-y-1.5">
          <p className="text-xs text-muted-foreground">
            {atual.length === 0
              ? "Chegando neste domínio — clique para marcar como desta campanha:"
              : "Chegando e ficando de fora da conta:"}
          </p>
          <div className="flex flex-wrap gap-1.5">
            {observados
              .filter(([p]) => !coberto(p))
              .map(([path, visitantes]) => (
                <button
                  key={path}
                  type="button"
                  disabled={!podeEditar}
                  onClick={() => adicionar(path)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-dashed px-2.5 py-0.5 text-xs text-muted-foreground hover:border-emerald-500/50 hover:text-foreground disabled:cursor-default disabled:hover:border-dashed"
                >
                  {podeEditar && <Plus className="h-3 w-3" />}
                  <span className="font-mono">{path}</span>
                  <span className="tabular-nums opacity-60">{nf.format(visitantes)}</span>
                </button>
              ))}
          </div>
        </div>
      )}

      {podeEditar && (
        <div className="flex flex-wrap items-center gap-2">
          <Input
            value={novo}
            onChange={(e) => setNovo(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                adicionar(novo);
              }
            }}
            placeholder="ou um pedaço do slug, ex: dg-pg06"
            className="h-8 w-full sm:w-72 text-xs"
          />
          <Button variant="outline" size="sm" onClick={() => adicionar(novo)} disabled={!novo.trim()}>
            Adicionar
          </Button>
          {mudou && (
            <Button size="sm" onClick={aplicar} disabled={salvar.isPending} className="gap-1.5">
              {salvar.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Check className="h-3.5 w-3.5" />
              )}
              Salvar
            </Button>
          )}
          {mudou && (
            <Button variant="ghost" size="sm" onClick={() => setRascunho(null)}>
              Desfazer
            </Button>
          )}
        </div>
      )}

      {/* Um pedaço digitado errado zera a tela. Esta linha é o que permite
          perceber isso em vez de achar que o script parou de funcionar. */}
      {atual.length > 0 && foraComGente.length > 0 && (
        <p className="text-xs text-amber-600 dark:text-amber-500">
          {nf.format(foraComGente.reduce((t, f) => t + f.visitantes, 0))} pessoa(s) em{" "}
          {foraComGente.length} página(s) estão fora desta conta. Se alguma for desta campanha,
          marque acima.
        </p>
      )}
    </div>
  );
}

function Instalacao({
  projectId,
  funnelId,
  podeEditar,
  ativo,
  snippet,
  ultimoEventoEm,
}: {
  projectId: string;
  funnelId: string;
  podeEditar: boolean;
  ativo: boolean;
  snippet: string | null;
  ultimoEventoEm: string | null;
}) {
  const ligar = useAtivarTracking(projectId, funnelId);
  const desligar = useDesligarTracking(projectId, funnelId);
  const [copiado, setCopiado] = useState(false);

  async function copiar() {
    if (!snippet) return;
    try {
      await navigator.clipboard.writeText(snippet);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2000);
    } catch {
      toast.error("O navegador não liberou a área de transferência — copie na mão.");
    }
  }

  if (!ativo) {
    return (
      <div className="rounded-xl border border-border/40 bg-card/60 p-5 space-y-3">
        <div className="flex items-center gap-2">
          <Activity className="h-4 w-4 text-emerald-500" />
          <h2 className="text-sm font-semibold">Tracking desligado nesta campanha</h2>
        </div>
        <p className="text-sm text-muted-foreground max-w-2xl">
          Ligar gera uma chave e uma linha de código para colar no GTM do expert. A partir daí os
          acessos, a rolagem, o tempo de leitura e os cliques desta campanha passam a cair aqui —
          num domínio nosso, que bloqueador de anúncio não derruba.
        </p>
        <Button
          size="sm"
          className="gap-1.5"
          disabled={!podeEditar || ligar.isPending}
          onClick={() =>
            ligar.mutate(false, {
              onError: (e) => toast.error(erro(e)),
            })
          }
        >
          {ligar.isPending ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Power className="h-3.5 w-3.5" />
          )}
          Ligar o tracking
        </Button>
        {!podeEditar && (
          <p className="text-xs text-muted-foreground">Convidado não liga nem desliga tracking.</p>
        )}
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-5 space-y-4">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-emerald-500" />
            <h2 className="text-sm font-semibold">Cole esta linha no GTM</h2>
            <Badge variant="outline" className="text-[10px]">
              Em teste
            </Badge>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            No GTM do expert: <strong>Nova tag → HTML personalizado</strong>, cole isto, e o
            acionador <strong>All Pages</strong>. Nada mais para configurar — a chave já diz de qual
            campanha é.
          </p>
        </div>
        <div className="text-right shrink-0">
          <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Último evento</p>
          <p className="text-sm font-medium">
            {ultimoEventoEm
              ? new Date(ultimoEventoEm).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })
              : "nenhum ainda"}
          </p>
        </div>
      </div>

      {snippet && (
        <div className="flex items-stretch gap-2">
          <code className="flex-1 min-w-0 rounded-lg bg-background/80 border border-border/40 px-3 py-2 text-xs font-mono break-all">
            {snippet}
          </code>
          <Button variant="outline" size="sm" className="gap-1.5 shrink-0" onClick={copiar}>
            {copiado ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
            {copiado ? "Copiado" : "Copiar"}
          </Button>
        </div>
      )}

      <div className="rounded-lg border border-border/40 bg-background/50 px-3 py-2">
        <p className="text-xs text-muted-foreground">
          <strong className="text-foreground">Para contar lead:</strong> na tag de envio do
          formulário, chame <code className="font-mono text-[11px]">_lx.lead()</code>. É o que fecha
          a conversão visitante → lead. Nome, e-mail e telefone <strong>não</strong> passam por
          aqui: a identidade do lead continua entrando pelo webhook de leads, e esta tabela não
          guarda dado pessoal.
        </p>
      </div>

      {podeEditar && (
        <div className="flex items-center gap-2 pt-1">
          <Button
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs gap-1"
            disabled={ligar.isPending}
            onClick={() => {
              if (
                !window.confirm(
                  "Trocar a chave invalida a tag que já está no GTM — a coleta para até alguém colar a nova. Trocar mesmo?",
                )
              )
                return;
              ligar.mutate(true, {
                onSuccess: () => toast.success("Chave trocada. Cole a linha nova no GTM."),
                onError: (e) => toast.error(erro(e)),
              });
            }}
          >
            <RefreshCw className="h-3 w-3" /> Trocar a chave
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs gap-1 text-red-500 hover:text-red-500"
            disabled={desligar.isPending}
            onClick={() => {
              if (!window.confirm("Desligar para de coletar. O que já foi gravado fica. Desligar?"))
                return;
              desligar.mutate(undefined, {
                onSuccess: () => toast.success("Tracking desligado."),
                onError: (e) => toast.error(erro(e)),
              });
            }}
          >
            <Power className="h-3 w-3" /> Desligar
          </Button>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// Seções de leitura
// ─────────────────────────────────────────────────────────────

function Secao({
  titulo,
  children,
  acao,
}: {
  titulo: string;
  children: React.ReactNode;
  acao?: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-border/40 bg-card/60 overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-5 py-3 border-b border-border/20">
        <h3 className="text-sm font-semibold">{titulo}</h3>
        {acao}
      </div>
      <div className="p-5">{children}</div>
    </div>
  );
}

function Vazio({ texto }: { texto: string }) {
  return <p className="text-sm text-muted-foreground">{texto}</p>;
}

function Numero({
  rotulo,
  valor,
  detalhe,
  icone: Icone,
  destaque,
}: {
  rotulo: string;
  valor: string;
  detalhe?: string;
  icone: typeof Users;
  destaque?: boolean;
}) {
  return (
    <div
      className={`rounded-xl border p-4 ${
        destaque ? "border-emerald-500/30 bg-emerald-500/5" : "border-border/40 bg-card/60"
      }`}
    >
      <div className="flex items-center gap-1.5 text-muted-foreground">
        <Icone className="h-3.5 w-3.5" />
        <p className="text-[11px] uppercase tracking-wide">{rotulo}</p>
      </div>
      <p className="mt-1.5 text-2xl font-bold tabular-nums">{valor}</p>
      {detalhe && <p className="text-xs text-muted-foreground">{detalhe}</p>}
    </div>
  );
}

function AoVivo({ dados }: { dados: TrackingResumo }) {
  const { aoVivo } = dados;
  return (
    <Secao
      titulo="Agora (últimos 30 minutos)"
      acao={
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
          atualiza a cada 30s
        </span>
      }
    >
      {aoVivo.visitantes === 0 ? (
        <Vazio texto="Ninguém nos últimos 30 minutos. Se você acabou de colar a tag, abra a página num celular e volte aqui." />
      ) : (
        <div className="flex flex-wrap items-start gap-8">
          <div>
            <p className="text-4xl font-bold tabular-nums text-emerald-500">
              {nf.format(aoVivo.visitantes)}
            </p>
            <p className="text-xs text-muted-foreground">
              {aoVivo.visitantes === 1 ? "pessoa" : "pessoas"} · {nf.format(aoVivo.pageviews)}{" "}
              {aoVivo.pageviews === 1 ? "visualização" : "visualizações"}
            </p>
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            {aoVivo.porPagina.map((p) => (
              <div key={p.path} className="flex items-center justify-between gap-3 text-sm">
                <span className="truncate font-mono text-xs">{p.path}</span>
                <span className="tabular-nums shrink-0">{nf.format(p.visitantes)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </Secao>
  );
}

function Totais({ dados }: { dados: TrackingResumo }) {
  const t = dados.totais;
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
      <Numero
        rotulo="Visitantes"
        valor={nf.format(t.visitantes)}
        detalhe={`${nf.format(t.sessoes)} sessões`}
        icone={Users}
      />
      <Numero
        rotulo="Visualizações"
        valor={nf.format(t.pageviews)}
        icone={Activity}
      />
      <Numero
        rotulo="Leads"
        valor={nf.format(t.leads)}
        detalhe={`${pf.format(t.taxaLead)} dos visitantes`}
        icone={Check}
        destaque
      />
      <Numero
        rotulo="Tempo na página"
        valor={duracao(t.tempoMedioSegundos)}
        detalhe="média por sessão, só aba visível"
        icone={Timer}
      />
      <Numero
        rotulo="Rolagem"
        valor={t.scrollMedio === null ? "—" : `${t.scrollMedio}%`}
        detalhe="média da página rolada"
        icone={MousePointerClick}
      />
      <Numero
        rotulo="Cliques"
        valor={nf.format(t.cliques)}
        detalhe={`${nf.format(t.cliquesMortos)} em nada · ${nf.format(t.cliquesRaiva)} de raiva`}
        icone={Hand}
      />
    </div>
  );
}

function PorDia({ dados }: { dados: TrackingResumo }) {
  const linhas = useMemo(
    () => dados.porDia.map((d) => ({ ...d, dia: diaCurto(d.dia) })),
    [dados.porDia],
  );

  return (
    <Secao titulo="Dia a dia">
      {linhas.length === 0 ? (
        <Vazio texto="Sem dados no período." />
      ) : (
        <div className="h-56">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={linhas}>
              <CartesianGrid strokeDasharray="3 3" className="stroke-border/30" vertical={false} />
              <XAxis dataKey="dia" tick={{ fontSize: 11 }} stroke="currentColor" className="text-muted-foreground" />
              <YAxis tick={{ fontSize: 11 }} stroke="currentColor" className="text-muted-foreground" allowDecimals={false} />
              <ReTooltip
                contentStyle={{ fontSize: 12, borderRadius: 8 }}
                formatter={(v, nome) => [
                  nf.format(Number(v ?? 0)),
                  nome === "visitantes" ? "Visitantes" : "Leads",
                ]}
              />
              <Bar dataKey="visitantes" name="visitantes" fill="#3b82f6" radius={[3, 3, 0, 0]} />
              <Bar dataKey="leads" name="leads" fill="#10b981" radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </Secao>
  );
}

// ─────────────────────────────────────────────────────────────
// Leads captados
// ─────────────────────────────────────────────────────────────

/**
 * Quem se inscreveu, lido direto do formulário da página.
 *
 * O coletor ouve o `submit` de qualquer formulário da LP e manda o que a pessoa
 * digitou — sem tag no GTM, sem webhook, sem o expert configurar nada. É a
 * ÚNICA parte deste tracking com dado pessoal, e isso dita duas coisas aqui: a
 * busca é separada do resumo (nada disso viaja a cada recarga do "ao vivo") e o
 * convidado não vê a lista — a API devolve vazia para ele, a tela só explica.
 *
 * A lista vem desduplicada (uma linha por pessoa, a mais RECENTE, que é a que
 * tem o formulário corrigido), e a contagem de envios fica ao lado: reenvio é
 * informação, não ruído a esconder.
 */
function Leads({
  projectId,
  funnelId,
  dias,
  podeVer,
  marcados,
}: {
  projectId: string;
  funnelId: string;
  dias: number;
  podeVer: boolean;
  /** Conversões marcadas no evento — pode ser maior que `pessoas`. */
  marcados: number;
}) {
  const consulta = useTrackingLeads(projectId, funnelId, dias, true);
  const dados = consulta.data;

  // As colunas extras são os campos que o formulário DAQUELA campanha tem —
  // não há como saber antes, então saem do que chegou. Teto de 4 para a tabela
  // não virar planilha horizontal; o resto fica no `title` da célula.
  const extras = useMemo(() => {
    const chaves = new Set<string>();
    for (const l of dados?.leads ?? []) for (const k of Object.keys(l.campos)) chaves.add(k);
    return [...chaves].slice(0, 4);
  }, [dados]);

  async function copiarEmails() {
    const lista = (dados?.leads ?? [])
      .map((l) => l.email)
      .filter((e): e is string => Boolean(e))
      .join(", ");
    if (!lista) return;
    try {
      await navigator.clipboard.writeText(lista);
      toast.success("E-mails copiados");
    } catch (e) {
      toast.error(erro(e));
    }
  }

  return (
    <Secao
      titulo="Leads captados"
      acao={
        dados && dados.pessoas > 0 ? (
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground tabular-nums">
              {nf.format(dados.pessoas)} {dados.pessoas === 1 ? "pessoa" : "pessoas"}
              {dados.envios > dados.pessoas ? ` · ${nf.format(dados.envios)} envios` : ""}
            </span>
            {podeVer && dados.leads.some((l) => l.email) && (
              <Button variant="ghost" size="sm" className="gap-1" onClick={copiarEmails}>
                <Copy className="h-3.5 w-3.5" /> Copiar e-mails
              </Button>
            )}
          </div>
        ) : null
      }
    >
      {consulta.isLoading ? (
        <Skeleton className="h-24" />
      ) : consulta.isError ? (
        <div className="flex items-center gap-2 text-sm text-red-500">
          <span>Não deu para carregar os leads.</span>
          <Button variant="ghost" size="sm" className="gap-1" onClick={() => consulta.refetch()}>
            <RefreshCw className="h-3.5 w-3.5" /> Tentar de novo
          </Button>
        </div>
      ) : !dados || dados.pessoas === 0 ? (
        marcados > 0 ? (
          // O caso que importa diagnosticar: a conversão foi contada, mas
          // nenhum contato veio junto. Quase sempre é popup que não usa
          // `<form>` — e aí a saída é uma linha de JS, não uma tag no GTM.
          <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-xs">
            <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
            <div className="space-y-1">
              <p className="font-medium">
                {nf.format(marcados)} {marcados === 1 ? "conversão" : "conversões"} contada
                {marcados === 1 ? "" : "s"}, nenhuma com contato.
              </p>
              <p className="text-muted-foreground">
                O coletor lê o formulário quando a página dispara um <code>submit</code>. Se o
                popup monta o envio em JavaScript sem <code>&lt;form&gt;</code>, ele não tem o que
                ler — nesse caso chame{" "}
                <code>_lx.lead({"{"}email: …, telefone: …, nome: …{"}"})</code> junto do envio.
              </p>
            </div>
          </div>
        ) : (
          <Vazio texto="Ninguém se inscreveu ainda. Quando alguém enviar um formulário da página, o lead aparece aqui sozinho — não precisa configurar nada." />
        )
      ) : !podeVer ? (
        <Vazio
          texto={`${nf.format(dados.pessoas)} ${dados.pessoas === 1 ? "pessoa se inscreveu" : "pessoas se inscreveram"}. A lista com nome e contato fica fora da visão de convidado.`}
        />
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Quando</TableHead>
                <TableHead>Nome</TableHead>
                <TableHead>E-mail</TableHead>
                <TableHead>Telefone</TableHead>
                <TableHead>Página</TableHead>
                <TableHead>Origem</TableHead>
                {extras.map((k) => (
                  <TableHead key={k}>{k}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {dados.leads.map((l) => (
                <TableRow key={l.id}>
                  <TableCell className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">
                    {quando(l.criadoEm)}
                  </TableCell>
                  <TableCell className="text-sm">{l.nome ?? "—"}</TableCell>
                  <TableCell className="font-mono text-xs">{l.email ?? "—"}</TableCell>
                  <TableCell className="whitespace-nowrap text-xs tabular-nums">
                    {l.telefone ? telefoneBonito(l.telefone) : "—"}
                  </TableCell>
                  <TableCell className="max-w-[160px] truncate font-mono text-xs" title={l.path}>
                    {l.path}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {l.utmSource ?? l.referrer ?? "direto"}
                    {l.utmCampaign ? ` · ${l.utmCampaign}` : ""}
                  </TableCell>
                  {extras.map((k) => (
                    <TableCell
                      key={k}
                      className="max-w-[140px] truncate text-xs"
                      title={l.campos[k] ?? ""}
                    >
                      {l.campos[k] ?? "—"}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {dados.pessoas > dados.leads.length && (
            <p className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground">
              <UserPlus className="h-3.5 w-3.5" />
              Mostrando os {nf.format(dados.leads.length)} mais recentes de{" "}
              {nf.format(dados.pessoas)}.
            </p>
          )}
        </div>
      )}
    </Secao>
  );
}

function PorPagina({ dados }: { dados: TrackingResumo }) {
  return (
    <Secao titulo="Por página">
      {dados.porPagina.length === 0 ? (
        <Vazio texto="Sem dados no período." />
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Página</TableHead>
                <TableHead>Etapa</TableHead>
                <TableHead className="text-right">Visitantes</TableHead>
                <TableHead className="text-right">Views</TableHead>
                <TableHead className="text-right">Leads</TableHead>
                <TableHead className="text-right">Taxa</TableHead>
                <TableHead className="text-right">Rolagem</TableHead>
                <TableHead className="text-right">Tempo</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {dados.porPagina.map((p) => (
                <TableRow key={p.path}>
                  <TableCell className="font-mono text-xs max-w-[280px] truncate">{p.path}</TableCell>
                  <TableCell className="text-xs">
                    {p.stageName ?? (
                      // Página que nenhuma etapa reclamou. O caminho para
                      // resolver é preencher o filtro de página da etapa (o
                      // mesmo campo que a aba Analytics já usa) — não há
                      // cadastro novo a fazer.
                      <span className="text-muted-foreground italic">sem etapa</span>
                    )}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{nf.format(p.visitantes)}</TableCell>
                  <TableCell className="text-right tabular-nums">{nf.format(p.pageviews)}</TableCell>
                  <TableCell className="text-right tabular-nums">{nf.format(p.leads)}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {p.leads > 0 ? pf.format(p.taxaLead) : "—"}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {p.scrollMedio === null ? "—" : `${p.scrollMedio}%`}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {duracao(p.tempoMedioSegundos)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </Secao>
  );
}

function PorOrigem({ dados }: { dados: TrackingResumo }) {
  return (
    <Secao titulo="De onde vieram">
      {dados.porOrigem.length === 0 ? (
        <Vazio texto="Sem dados no período." />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Origem</TableHead>
              <TableHead className="text-right">Visitantes</TableHead>
              <TableHead className="text-right">Leads</TableHead>
              <TableHead className="text-right">Taxa</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {dados.porOrigem.map((o) => (
              <TableRow key={`${o.origem}|${o.midia ?? ""}`}>
                <TableCell className="text-sm">
                  {o.origem}
                  {o.midia && <span className="text-muted-foreground"> / {o.midia}</span>}
                </TableCell>
                <TableCell className="text-right tabular-nums">{nf.format(o.visitantes)}</TableCell>
                <TableCell className="text-right tabular-nums">{nf.format(o.leads)}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {o.leads > 0 ? pf.format(o.taxaLead) : "—"}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Secao>
  );
}

function PorCampanha({ dados }: { dados: TrackingResumo }) {
  return (
    <Secao titulo="Por campanha de UTM">
      {dados.porCampanha.length === 0 ? (
        <Vazio texto="Nenhum acesso trouxe utm_campaign. Os links do Switchy já saem com UTM — vale conferir se o anúncio está usando eles." />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Campanha</TableHead>
              <TableHead className="text-right">Visitantes</TableHead>
              <TableHead className="text-right">Leads</TableHead>
              <TableHead className="text-right">Taxa</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {dados.porCampanha.map((c) => (
              <TableRow key={`${c.campanha}|${c.conteudo ?? ""}`}>
                <TableCell className="text-sm max-w-[260px] truncate">
                  {c.campanha}
                  {c.conteudo && (
                    <span className="text-muted-foreground"> · {c.conteudo}</span>
                  )}
                </TableCell>
                <TableCell className="text-right tabular-nums">{nf.format(c.visitantes)}</TableCell>
                <TableCell className="text-right tabular-nums">{nf.format(c.leads)}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {c.leads > 0 ? pf.format(c.taxaLead) : "—"}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Secao>
  );
}

function PorAparelho({ dados }: { dados: TrackingResumo }) {
  const total = dados.totais.visitantes || 1;
  return (
    <Secao titulo="Aparelho">
      {dados.porAparelho.length === 0 ? (
        <Vazio texto="Sem dados no período." />
      ) : (
        <div className="grid gap-3 sm:grid-cols-3">
          {dados.porAparelho.map((a) => (
            <div key={a.aparelho} className="rounded-xl border border-border/40 p-4">
              <div className="flex items-center gap-1.5 text-muted-foreground">
                <Smartphone className="h-3.5 w-3.5" />
                <p className="text-[11px] uppercase tracking-wide">
                  {APARELHOS[a.aparelho] ?? a.aparelho}
                </p>
              </div>
              <p className="mt-1.5 text-xl font-bold tabular-nums">{nf.format(a.visitantes)}</p>
              <p className="text-xs text-muted-foreground">
                {pf.format(a.visitantes / total)} do tráfego · {nf.format(a.leads)} leads
                {a.leads > 0 && ` (${pf.format(a.taxaLead)})`}
              </p>
            </div>
          ))}
        </div>
      )}
    </Secao>
  );
}

/**
 * Onde as pessoas clicam, e o que as irritou.
 *
 * Esta é a resposta do mapa de calor sem o mapa: a pergunta real é "no que
 * clicam e o que atrapalha", e uma lista ordenada responde isso sem precisar do
 * print da página por faixa de tela. O dado já é guardado em fração do documento
 * (0..1) mais seletor, que é o formato de que o mapa desenhado vai precisar —
 * então ele entra depois sem recoletar nada.
 */
function Atrito({
  projectId,
  funnelId,
  dias,
  dados,
}: {
  projectId: string;
  funnelId: string;
  dias: number;
  dados: TrackingResumo;
}) {
  const [path, setPath] = useState<string | undefined>(undefined);
  const [aparelho, setAparelho] = useState<string | undefined>(undefined);
  const cliques = useTrackingCliques(projectId, funnelId, dias, { path, aparelho }, true);

  const paginas = dados.porPagina.slice(0, 8);

  return (
    <Secao
      titulo="No que as pessoas clicam"
      acao={
        <div className="flex flex-wrap items-center gap-1">
          <Button
            variant={path === undefined ? "secondary" : "ghost"}
            size="sm"
            className="h-6 px-2 text-[11px]"
            onClick={() => setPath(undefined)}
          >
            Todas
          </Button>
          {paginas.map((p) => (
            <Button
              key={p.path}
              variant={path === p.path ? "secondary" : "ghost"}
              size="sm"
              className="h-6 px-2 text-[11px] font-mono max-w-[160px] truncate"
              onClick={() => setPath(p.path)}
            >
              {p.path}
            </Button>
          ))}
          <span className="mx-1 h-4 w-px bg-border" />
          {["mobile", "desktop"].map((a) => (
            <Button
              key={a}
              variant={aparelho === a ? "secondary" : "ghost"}
              size="sm"
              className="h-6 px-2 text-[11px]"
              onClick={() => setAparelho(aparelho === a ? undefined : a)}
            >
              {APARELHOS[a]}
            </Button>
          ))}
        </div>
      }
    >
      {cliques.isLoading ? (
        <Skeleton className="h-40" />
      ) : !cliques.data || cliques.data.porElemento.length === 0 ? (
        <Vazio texto="Nenhum clique registrado com esse filtro." />
      ) : (
        <div className="space-y-5">
          {/* O mapa desenhado exige UMA página e UMA faixa de tela: a largura
              decide o layout que a pessoa viu, e a altura do documento é medida
              por faixa. Com "Todas" não há fundo nem régua — então em vez de
              desenhar errado, diz o que falta escolher. */}
          {path && aparelho ? (
            <MapaDeCalor cliques={cliques.data} path={path} aparelho={aparelho} />
          ) : (
            <p className="inline-flex items-center gap-1.5 rounded-lg border border-dashed px-3 py-2 text-xs text-muted-foreground">
              <Flame className="h-3.5 w-3.5 text-orange-500" />
              Para ver o mapa de calor desenhado, escolha uma página e uma faixa de tela acima.
            </p>
          )}

        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Elemento</TableHead>
                <TableHead>Página</TableHead>
                <TableHead className="text-right">Cliques</TableHead>
                <TableHead className="text-right">Pessoas</TableHead>
                <TableHead className="text-right">Altura</TableHead>
                <TableHead>Sinal</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {cliques.data.porElemento.slice(0, 30).map((c) => (
                <TableRow key={`${c.seletor}|${c.path}|${c.aparelho}`}>
                  <TableCell className="max-w-[260px]">
                    <p className="text-sm truncate">{c.rotulo ?? <span className="text-muted-foreground italic">sem texto</span>}</p>
                    <p className="text-[10px] font-mono text-muted-foreground truncate">{c.seletor}</p>
                  </TableCell>
                  <TableCell className="font-mono text-xs max-w-[160px] truncate">{c.path}</TableCell>
                  <TableCell className="text-right tabular-nums">{nf.format(c.cliques)}</TableCell>
                  <TableCell className="text-right tabular-nums">{nf.format(c.visitantes)}</TableCell>
                  <TableCell className="text-right tabular-nums text-xs text-muted-foreground">
                    {/* Fração da página — é o que diz se o clique está acima ou
                        abaixo da dobra, sem precisar do print. */}
                    {c.y === null ? "—" : `${Math.round(c.y * 100)}%`}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      {!c.interativo && (
                        <Badge variant="outline" className="text-[10px] gap-1 border-amber-500/40 text-amber-600 dark:text-amber-400">
                          <TriangleAlert className="h-2.5 w-2.5" /> clicou em nada
                        </Badge>
                      )}
                      {c.raiva > 0 && (
                        <Badge variant="outline" className="text-[10px] gap-1 border-red-500/40 text-red-600 dark:text-red-400">
                          <Hand className="h-2.5 w-2.5" /> {nf.format(c.raiva)} de raiva
                        </Badge>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <p className="mt-3 text-xs text-muted-foreground">
            <strong className="text-foreground">Clicou em nada</strong> = o clique não caiu em link
            nem botão. É o sinal mais barato de &quot;a pessoa achou que aquilo era clicável&quot;.{" "}
            <strong className="text-foreground">Raiva</strong> = três cliques ou mais no mesmo ponto
            em um segundo.
          </p>
        </div>
        </div>
      )}
    </Secao>
  );
}

/**
 * O aviso que evita a conversa de "o tracking está errado".
 *
 * Os números NÃO vão bater com o GA4, e a diferença tem causas conhecidas e
 * esperadas. Dizer isso na tela é mais barato que explicar por mensagem toda vez
 * que alguém comparar as duas abas.
 */
function Divergencia() {
  return (
    <div className="rounded-xl border border-border/40 bg-muted/30 p-4">
      <p className="text-xs font-semibold mb-1.5">Por que não bate com a aba Analytics</p>
      <ul className="text-xs text-muted-foreground space-y-1 list-disc pl-4">
        <li>
          <strong className="text-foreground">Aqui tende a ser MAIOR:</strong> o endpoint é domínio
          nosso, que bloqueador de anúncio não derruba. O GA4 perde essa visita inteira.
        </li>
        <li>
          <strong className="text-foreground">Aqui tende a ser MENOR:</strong> respeitamos
          &quot;Não me rastreie&quot; do navegador — o GA4 ignora esse sinal. É o que torna este
          tracking defensável sem banner de consentimento.
        </li>
        <li>
          <strong className="text-foreground">Visitante</strong> aqui é um id sorteado e guardado no
          navegador, sem cookie: limpar o navegador ou trocar de aparelho conta como pessoa nova.
        </li>
        <li>
          <strong className="text-foreground">Tempo</strong> conta só aba visível. Aba aberta em
          segundo plano não é leitura.
        </li>
      </ul>
    </div>
  );
}
