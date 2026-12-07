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
 * O custo vem na moeda da conta de WhatsApp (USD) porque não há câmbio
 * configurado no projeto.
 */

import { AlertTriangle, MessageCircle, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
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
  type LinhaDeDisparo,
  type MotivoSemVenda,
} from "@/lib/hooks/use-disparos-de-x1";

const MOTIVO: Record<MotivoSemVenda, string> = {
  "sem-botao": "O modelo não tem botão de link — não há utm para casar a venda.",
  "fora-do-switchy": "O botão não aponta para um link do encurtador cadastrado.",
  "destino-sem-term": "O destino do link não tem utm_term.",
  "sem-planilha": "A etapa não tem planilha de vendas (ou ela não pôde ser lida).",
  "sem-coluna-de-termo": "A planilha de vendas não tem coluna de utm_term.",
};

const VAZIO: Record<"sem-codigo" | "sem-credencial" | "sem-disparo", string> = {
  "sem-codigo":
    "Esta etapa não tem código de match. Preencha o código da etapa para ela saber quais disparos são dela.",
  "sem-credencial":
    "Nenhuma conta de WhatsApp vinculada a esta empresa. Cadastre em Ajustes → Tráfego.",
  "sem-disparo": "Nenhum disparo desta etapa teve envio no período.",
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

function Linha({ l, sigla }: { l: LinhaDeDisparo; sigla: string }) {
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
            <Badge variant="outline" className="text-[10px]">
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
    </TableRow>
  );
}

export function X1DisparosTable({
  funnelId,
  stageId,
  days = 30,
}: {
  funnelId: string;
  stageId: string;
  days?: number;
}) {
  const { data, isLoading, error } = useDisparosDeX1({ funnelId, stageId, days });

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
      <div className="rounded-2xl border border-border/30 bg-card/60 p-8 text-center">
        <MessageCircle className="mx-auto mb-3 h-8 w-8 text-muted-foreground" />
        <p className="font-medium">Nenhum disparo para mostrar</p>
        <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
          {VAZIO[data.vazio]}
        </p>
      </div>
    );
  }

  const sigla = data.moeda || "USD";
  const comVenda = data.linhas.filter((l) => l.semVenda === null).length;
  const semBotao = data.linhas.filter((l) => l.semVenda === "sem-botao").length;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <MessageCircle className="h-4 w-4 text-green-600" />
          Disparos de X1 — últimos {days} dias
        </h3>
        <p className="text-xs text-muted-foreground">
          {data.linhas.length} disparo(s) · {comVenda} com venda rastreável
          {semBotao > 0 && ` · ${semBotao} sem botão de link`}
        </p>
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
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.linhas.map((l) => (
              <Linha key={l.templateId} l={l} sigla={sigla} />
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
            </TableRow>
          </TableFooter>
        </Table>
      </div>

      <p className="text-[11px] leading-snug text-muted-foreground">
        O custo vem da Meta em <strong>{sigla}</strong>; o faturamento, da planilha de
        vendas em R$. A venda é casada pelo <code>utm_term</code>, que identifica o{" "}
        <strong>público</strong> e não o disparo — por isso o total conta cada venda uma
        vez, e não é a soma da coluna quando há termo dividido.
      </p>
    </div>
  );
}
