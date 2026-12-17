"use client";

/**
 * Story 50.3 — a tabela de disparos de X1 da etapa.
 *
 * Uma linha por modelo de mensagem que teve envio no período. Duas coisas que a
 * tela precisa dizer em voz alta, e não esconder atrás de um número bonito:
 *
 * 1. `utm_term` é o PÚBLICO, não o disparo. Dois disparos para o mesmo público
 *    dividem a venda, e a linha mostra o selo "termo dividido". O total conta
 *    cada venda uma vez — por isso ele NÃO é a soma da coluna, e o rodapé diz.
 * 2. Venda `null` é "—" com o motivo no hover, nunca 0. A maioria dos modelos da
 *    conta não tem botão de link, e zero diria que o disparo não vendeu.
 *
 * 3. A tabela lista os disparos do FUNIL (nome de modelo não carrega a fase da
 *    etapa), então cada linha tem o botão de tirar da etapa. O que foi tirado
 *    some da tabela e dos totais, e fica no painel de ocultos para voltar.
 *
 * O custo vem na moeda da conta de WhatsApp (USD) porque não há câmbio
 * configurado no projeto.
 */

import { useState } from "react";
import { AlertTriangle, EyeOff, MessageCircle, RotateCcw, Tag, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  useDisparosDeX1,
  type DisparoOculto,
  type LinhaDeDisparo,
  type MotivoSemVenda,
} from "@/lib/hooks/use-disparos-de-x1";
import { useFunnelStage, useUpdateStage } from "@/lib/hooks/use-funnel-stages";

const MOTIVO: Record<MotivoSemVenda, string> = {
  "sem-botao": "O modelo não tem botão de link — não há utm para casar a venda.",
  "fora-do-switchy": "O botão não aponta para um link do encurtador cadastrado.",
  "destino-sem-term": "O destino do link não tem utm_term.",
  "sem-planilha": "A etapa não tem planilha de vendas (ou ela não pôde ser lida).",
  "sem-coluna-de-termo": "A planilha de vendas não tem coluna de utm_term.",
};

const VAZIO: Record<"sem-codigo" | "sem-credencial" | "sem-disparo" | "tudo-oculto", string> = {
  "sem-codigo":
    "Esta etapa não tem código de match. Preencha o código da etapa para ela saber quais disparos são dela.",
  "sem-credencial":
    "Nenhuma conta de WhatsApp vinculada a esta empresa. Cadastre em Ajustes → Tráfego.",
  "sem-disparo": "Nenhum disparo desta etapa teve envio no período.",
  "tudo-oculto":
    "Todos os disparos desta etapa foram escondidos. Devolva algum abaixo para a tabela voltar.",
};

function numero(n: number): string {
  return n.toLocaleString("pt-BR");
}

function moeda(valor: number, sigla: string): string {
  // `USD` com locale pt-BR sai como "US$ 117,79" — é o que o painel deve mostrar
  // enquanto não há câmbio configurado.
  try {
    return valor.toLocaleString("pt-BR", {
      style: "currency",
      currency: sigla,
      minimumFractionDigits: 2,
    });
  } catch {
    return `${sigla} ${valor.toFixed(2)}`;
  }
}

function porcento(parte: number, total: number): string {
  if (total <= 0) return "—";
  return `${((parte / total) * 100).toFixed(1)}%`;
}

/** Célula de valor que pode legitimamente não existir. */
function Ausente({ motivo }: { motivo: string }) {
  return (
    <span className="cursor-help text-muted-foreground" title={motivo}>
      —
    </span>
  );
}

function Linha({
  l,
  sigla,
  onOcultar,
}: {
  l: LinhaDeDisparo;
  sigla: string;
  /** `null` = quem está vendo não pode mexer na etapa. */
  onOcultar: (() => void) | null;
}) {
  const motivo = l.semVenda ? MOTIVO[l.semVenda] : null;
  const dividido = l.termoCompartilhadoCom > 1;

  return (
    <TableRow>
      <TableCell className="max-w-[260px]">
        <div className="truncate font-medium" title={l.nome}>
          {l.nome}
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-1">
          {l.botao && (
            <span className="text-[11px] text-muted-foreground">{l.botao}</span>
          )}
          {l.utmTerm && (
            <Badge
              variant="outline"
              className="gap-1 text-[10px]"
              title={
                l.termoPeloNome
                  ? `O termo "${l.utmTerm}" foi lido do NOME deste modelo, não do link: ele não tem botão de URL. A venda casa porque a planilha traz o mesmo utm_term.`
                  : `utm_term do destino do botão: ${l.utmTerm}`
              }
            >
              {l.termoPeloNome && <Tag className="h-3 w-3" />}
              {l.utmTerm}
            </Badge>
          )}
          {dividido && (
            <Badge
              variant="secondary"
              className="gap-1 text-[10px]"
              title={`Este termo é de ${l.termoCompartilhadoCom} disparos. A venda aparece em todos eles; o total abaixo conta cada venda uma vez.`}
            >
              <Users className="h-3 w-3" />
              termo dividido com {l.termoCompartilhadoCom - 1}
            </Badge>
          )}
        </div>
      </TableCell>
      <TableCell className="text-right tabular-nums">{numero(l.enviadas)}</TableCell>
      <TableCell className="text-right tabular-nums">
        {numero(l.entregues)}
        <span className="ml-1 text-[11px] text-muted-foreground">
          {porcento(l.entregues, l.enviadas)}
        </span>
      </TableCell>
      <TableCell className="text-right tabular-nums">
        {numero(l.lidas)}
        <span className="ml-1 text-[11px] text-muted-foreground">
          {porcento(l.lidas, l.entregues)}
        </span>
      </TableCell>
      <TableCell className="text-right tabular-nums">
        {numero(l.cliques)}
        {l.cliquesUnicos !== l.cliques && (
          <span className="ml-1 text-[11px] text-muted-foreground" title="pessoas distintas">
            ({numero(l.cliquesUnicos)})
          </span>
        )}
        <span className="ml-1 text-[11px] text-muted-foreground">
          {porcento(l.cliques, l.entregues)}
        </span>
      </TableCell>
      <TableCell className="text-right tabular-nums">{moeda(l.custo, sigla)}</TableCell>
      <TableCell className="text-right tabular-nums">
        {l.custoPorClique === null ? (
          <Ausente motivo="Nenhum clique no período." />
        ) : (
          moeda(l.custoPorClique, sigla)
        )}
      </TableCell>
      <TableCell className="text-right tabular-nums">
        {l.vendas === null ? <Ausente motivo={motivo ?? "—"} /> : numero(l.vendas)}
      </TableCell>
      <TableCell className="text-right tabular-nums">
        {l.faturamento === null ? (
          <Ausente motivo={motivo ?? "—"} />
        ) : (
          l.faturamento.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
        )}
      </TableCell>
      <TableCell className="text-right tabular-nums">
        {l.custoPorVenda === null ? (
          <Ausente motivo={motivo ?? "Nenhuma venda casada no período."} />
        ) : (
          moeda(l.custoPorVenda, sigla)
        )}
      </TableCell>
      <TableCell className="w-10 text-right">
        {onOcultar && (
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7 text-muted-foreground hover:text-foreground"
            title="Tirar este disparo desta etapa (dá para devolver depois)"
            onClick={onOcultar}
          >
            <EyeOff className="h-3.5 w-3.5" />
            <span className="sr-only">Tirar {l.nome} desta etapa</span>
          </Button>
        )}
      </TableCell>
    </TableRow>
  );
}

/** Os disparos tirados da etapa, com o botão de devolver cada um. */
function PainelDeOcultos({
  ocultos,
  onDevolver,
  onDevolverTodos,
}: {
  ocultos: DisparoOculto[];
  onDevolver: ((templateId: string) => void) | null;
  onDevolverTodos: (() => void) | null;
}) {
  if (ocultos.length === 0) return null;
  return (
    <div className="rounded-2xl border border-dashed border-border/50 bg-muted/20 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <EyeOff className="h-3.5 w-3.5" />
          {ocultos.length} disparo(s) fora desta etapa — não entram nos totais
        </p>
        {onDevolverTodos && (
          <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={onDevolverTodos}>
            <RotateCcw className="mr-1 h-3 w-3" />
            Devolver todos
          </Button>
        )}
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {ocultos.map((o) => (
          <button
            key={o.templateId}
            type="button"
            disabled={!onDevolver}
            onClick={() => onDevolver?.(o.templateId)}
            title={`Devolver este disparo para a tabela (${numero(o.enviadas)} enviadas)`}
            className="group flex items-center gap-1.5 rounded-full border border-border/50 bg-background px-2.5 py-1 text-[11px] text-muted-foreground transition-colors enabled:hover:border-border enabled:hover:text-foreground disabled:cursor-default"
          >
            <span className="max-w-[220px] truncate">{o.nome}</span>
            <span className="tabular-nums opacity-60">{numero(o.enviadas)}</span>
            {onDevolver && <RotateCcw className="h-3 w-3 opacity-0 group-hover:opacity-100" />}
          </button>
        ))}
      </div>
    </div>
  );
}

export function X1DisparosTable({
  projectId,
  funnelId,
  stageId,
  days = 30,
}: {
  projectId: string;
  funnelId: string;
  stageId: string;
  days?: number;
}) {
  const { data, isLoading, error } = useDisparosDeX1({ funnelId, stageId, days });
  // A lista COMPLETA de ocultos vem da ETAPA, não de `data.ocultos`: aquela só
  // traz os que casam com esta etapa hoje, e gravar a partir dela apagaria em
  // silêncio o que foi escondido antes de o código da etapa mudar.
  const { data: stage } = useFunnelStage(projectId, funnelId, stageId);
  const updateStage = useUpdateStage(projectId, funnelId, stageId);
  const ocultosDaEtapa = stage?.x1Ocultos ?? [];

  // `?? []` porque a API pode servir um payload de uma versão anterior do cache
  // (é o que o stale-on-error faz quando a Meta cai), e ele não tem o campo.
  const ocultosNaTela = data?.ocultos ?? [];
  // O painel de ocultos fica fechado: é configuração, e quem abre a aba quer ver
  // a tabela. O contador no cabeçalho é o que lembra que existe algo escondido.
  const [verOcultos, setVerOcultos] = useState(false);

  const salvar = (lista: string[]) => updateStage.mutate({ x1Ocultos: lista });
  // Sem a etapa carregada não dá para gravar sem risco de apagar o que já existe.
  const podeMexer = Boolean(stage) && !updateStage.isPending;
  const ocultar = podeMexer
    ? (templateId: string) => salvar([...ocultosDaEtapa, templateId])
    : null;
  const devolver = podeMexer
    ? (templateId: string) => salvar(ocultosDaEtapa.filter((id) => id !== templateId))
    : null;
  const devolverTodos =
    podeMexer && ocultosNaTela.length > 0
      ? () => {
          const devolvidos = new Set(ocultosNaTela.map((o) => o.templateId));
          salvar(ocultosDaEtapa.filter((id) => !devolvidos.has(id)));
        }
      : null;

  if (isLoading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-10 rounded-lg" />
        <Skeleton className="h-40 rounded-lg" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-2xl border border-destructive/30 bg-destructive/5 p-6 text-sm">
        <div className="flex items-center gap-2 font-medium">
          <AlertTriangle className="h-4 w-4 text-destructive" />
          Não foi possível ler os disparos
        </div>
        <p className="mt-1 text-muted-foreground">
          {error instanceof Error ? error.message : "Erro desconhecido"}
        </p>
      </div>
    );
  }

  if (!data) return null;

  if (data.vazio) {
    return (
      <div className="space-y-3">
        <div className="rounded-2xl border border-border/30 bg-card/60 p-8 text-center">
          <MessageCircle className="mx-auto mb-3 h-8 w-8 text-muted-foreground" />
          <p className="font-medium">Nenhum disparo para mostrar</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
            {VAZIO[data.vazio]}
          </p>
        </div>
        <PainelDeOcultos
          ocultos={ocultosNaTela}
          onDevolver={devolver}
          onDevolverTodos={devolverTodos}
        />
      </div>
    );
  }

  const sigla = data.moeda || "USD";
  const comVenda = data.linhas.filter((l) => l.semVenda === null).length;
  const semBotao = data.linhas.filter((l) => l.semVenda === "sem-botao").length;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <MessageCircle className="h-4 w-4 text-green-600" />
          Disparos de X1 — últimos {days} dias
        </h3>
        <div className="flex items-center gap-2">
          <p className="text-xs text-muted-foreground">
            {data.linhas.length} disparo(s) · {comVenda} com venda rastreável
            {semBotao > 0 && ` · ${semBotao} sem botão de link`}
          </p>
          {ocultosNaTela.length > 0 && (
            <Button
              variant="ghost"
              size="sm"
              className="h-7 gap-1.5 text-xs text-muted-foreground"
              onClick={() => setVerOcultos((v) => !v)}
            >
              <EyeOff className="h-3.5 w-3.5" />
              {ocultosNaTela.length} fora da etapa
            </Button>
          )}
        </div>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-border/30">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Disparo</TableHead>
              <TableHead className="text-right">Enviadas</TableHead>
              <TableHead className="text-right">Entregues</TableHead>
              <TableHead className="text-right">Lidas</TableHead>
              <TableHead className="text-right">Cliques</TableHead>
              <TableHead className="text-right">Custo</TableHead>
              <TableHead className="text-right">Custo/clique</TableHead>
              <TableHead className="text-right">Vendas</TableHead>
              <TableHead className="text-right">Faturamento</TableHead>
              <TableHead className="text-right">Custo/venda</TableHead>
              <TableHead className="w-10" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.linhas.map((l) => (
              <Linha
                key={l.templateId}
                l={l}
                sigla={sigla}
                onOcultar={ocultar ? () => ocultar(l.templateId) : null}
              />
            ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell className="font-semibold">Total</TableCell>
              <TableCell className="text-right font-semibold tabular-nums">
                {numero(data.totais.enviadas)}
              </TableCell>
              <TableCell colSpan={3} />
              <TableCell className="text-right font-semibold tabular-nums">
                {moeda(data.totais.custo, sigla)}
              </TableCell>
              <TableCell />
              <TableCell className="text-right font-semibold tabular-nums">
                {data.totais.vendas === null ? (
                  <Ausente motivo="Nenhuma linha tem venda rastreável." />
                ) : (
                  numero(data.totais.vendas)
                )}
              </TableCell>
              <TableCell className="text-right font-semibold tabular-nums">
                {data.totais.faturamento === null ? (
                  <Ausente motivo="Nenhuma linha tem venda rastreável." />
                ) : (
                  data.totais.faturamento.toLocaleString("pt-BR", {
                    style: "currency",
                    currency: "BRL",
                  })
                )}
              </TableCell>
              <TableCell />
              <TableCell />
            </TableRow>
          </TableFooter>
        </Table>
      </div>

      {verOcultos && (
        <PainelDeOcultos
          ocultos={ocultosNaTela}
          onDevolver={devolver}
          onDevolverTodos={devolverTodos}
        />
      )}

      <p className="text-[11px] leading-snug text-muted-foreground">
        O custo vem da Meta em <strong>{sigla}</strong>; o faturamento, da planilha de
        vendas em R$. A venda é casada pelo <code>utm_term</code>, que identifica o{" "}
        <strong>público</strong> e não o disparo — por isso o total conta cada venda uma
        vez, e não é a soma da coluna quando há termo dividido. O selo{" "}
        <Tag className="inline h-3 w-3 align-text-top" /> marca o termo lido do{" "}
        <strong>nome do modelo</strong>, para os disparos sem botão de link.
      </p>
    </div>
  );
}
