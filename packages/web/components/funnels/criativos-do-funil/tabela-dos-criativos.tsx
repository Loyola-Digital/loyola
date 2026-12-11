"use client";

import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import type { LinhaDoCriativo, SomasDoCriativo } from "@loyola-x/shared/src/criativos-do-funil";
import type { MetaAdCreative } from "@/lib/hooks/use-traffic-analytics";
import {
  COLUNAS_DA_TABELA,
  LINHAS_DO_TOPO,
  metricasDaLinha,
  type ColunaDaTabela,
  type MetricasDaLinha,
  type OrdemDaTabela,
} from "@/lib/utils/destaques-de-criativos";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { MiniaturaDoCriativo, tipoDoCriativo } from "./miniatura";
import { ValorDaMetrica, type FormatoDaMetrica } from "./celula";

const FORMATO: Record<Exclude<ColunaDaTabela, "nome">, FormatoDaMetrica> = {
  investimento: "moeda",
  leads: "inteiro",
  cpl: "moeda",
  leadsComFaixa: "inteiro",
  pctAB: "pct",
  vendas: "inteiro",
  faturamento: "moeda",
  roas: "roas",
};

const COLUNAS_DE_NUMERO = COLUNAS_DA_TABELA.filter((c) => c.id !== "nome") as {
  id: Exclude<ColunaDaTabela, "nome">;
}[];

const GRUPOS = (["Criativo", "Captação", "Receita"] as const).map((g) => ({
  grupo: g,
  colunas: COLUNAS_DA_TABELA.filter((c) => c.grupo === g).length,
}));

function CelulasDeNumero({ m }: { m: MetricasDaLinha }) {
  return (
    <>
      {COLUNAS_DE_NUMERO.map((c) => (
        <td key={c.id} className="px-3 py-2 text-right tabular-nums" data-coluna={c.id}>
          <ValorDaMetrica metrica={m[c.id]} formato={FORMATO[c.id]} />
        </td>
      ))}
    </>
  );
}

/**
 * A tabela por criativo (AC7). Controlada: a ordem e o "mostrar todas" moram na
 * seção, que também decide quais miniaturas pedir.
 */
export function TabelaDosCriativos({
  linhasOrdenadas,
  ordem,
  onOrdenar,
  mostrarTodas,
  onMostrarTodas,
  naoIdentificado,
  total,
  motivoDasFaixas,
  criativoDe,
  onAbrir,
}: {
  linhasOrdenadas: readonly LinhaDoCriativo[];
  ordem: OrdemDaTabela;
  onOrdenar: (coluna: ColunaDaTabela) => void;
  mostrarTodas: boolean;
  onMostrarTodas: (todas: boolean) => void;
  naoIdentificado: Omit<SomasDoCriativo, "investimento">;
  total: SomasDoCriativo;
  motivoDasFaixas: string | null;
  criativoDe: (adId: string) => MetaAdCreative | undefined;
  onAbrir: (linha: LinhaDoCriativo) => void;
}) {
  const visiveis = mostrarTodas ? linhasOrdenadas : linhasOrdenadas.slice(0, LINHAS_DO_TOPO);
  return (
    <div className="space-y-2">
      <div className="overflow-x-auto rounded-xl border border-border">
        <table className="w-full text-sm">
          <thead className="bg-muted/40 text-xs">
            <tr>
              {GRUPOS.map((g) => (
                <th
                  key={g.grupo}
                  scope="colgroup"
                  colSpan={g.colunas}
                  className="border-b border-border px-3 py-1.5 text-center font-semibold text-muted-foreground"
                >
                  {g.grupo}
                </th>
              ))}
            </tr>
            <tr>
              {COLUNAS_DA_TABELA.map((c) => {
                const ativa = ordem.coluna === c.id;
                const Seta = !ativa ? ArrowUpDown : ordem.direcao === "asc" ? ArrowUp : ArrowDown;
                return (
                  <th
                    key={c.id}
                    scope="col"
                    aria-sort={ativa ? (ordem.direcao === "asc" ? "ascending" : "descending") : "none"}
                    className={cn("px-3 py-2 font-medium", c.id === "nome" ? "text-left" : "text-right")}
                  >
                    <button
                      type="button"
                      title={c.conta}
                      onClick={() => onOrdenar(c.id)}
                      data-ordenar={c.id}
                      className={cn(
                        "inline-flex items-center gap-1 rounded hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        ativa ? "text-foreground" : "text-muted-foreground",
                      )}
                    >
                      {c.rotulo}
                      <Seta className="h-3 w-3" aria-hidden />
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {visiveis.map((l) => {
              const creative = criativoDe(l.adIdRepresentante);
              const tipo = tipoDoCriativo(creative);
              return (
                <tr key={l.chave} className="border-t border-border/60" data-linha="criativo">
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-3">
                      <MiniaturaDoCriativo nome={l.nome} creative={creative} tamanho={52} onAbrir={() => onAbrir(l)} />
                      <div className="min-w-0">
                        <p className="max-w-[280px] truncate font-medium" title={l.nome}>
                          {l.nome}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {tipo ? `${tipo} · ` : ""}
                          {l.anuncios} {l.anuncios === 1 ? "anúncio" : "anúncios"} em {l.campanhas}{" "}
                          {l.campanhas === 1 ? "campanha" : "campanhas"}
                        </p>
                      </div>
                    </div>
                  </td>
                  <CelulasDeNumero m={metricasDaLinha(l, motivoDasFaixas)} />
                </tr>
              );
            })}
            <tr className="border-t border-border/60 bg-muted/20" data-linha="nao-identificado">
              <td className="px-3 py-2">
                <p className="font-medium">Meta Ads, anúncio não identificado</p>
                <p className="text-xs text-muted-foreground">
                  Leads, faixas e vendas sem anúncio do funil. Sem investimento: nunca rateado.
                </p>
              </td>
              <CelulasDeNumero m={metricasDaLinha({ ...naoIdentificado, investimento: null }, motivoDasFaixas)} />
            </tr>
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-border font-bold" data-linha="total">
              <td className="px-3 py-2">Total</td>
              <CelulasDeNumero m={metricasDaLinha(total, motivoDasFaixas)} />
            </tr>
          </tfoot>
        </table>
      </div>
      {linhasOrdenadas.length > LINHAS_DO_TOPO && (
        <Button variant="ghost" size="sm" onClick={() => onMostrarTodas(!mostrarTodas)}>
          {mostrarTodas ? `Mostrar só as ${LINHAS_DO_TOPO} primeiras` : `Mostrar todas as ${linhasOrdenadas.length} linhas`}
        </Button>
      )}
    </div>
  );
}
