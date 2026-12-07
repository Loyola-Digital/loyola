"use client";

/**
 * Story 51.1 — a seção do PostHog em Ajustes → Tráfego.
 *
 * Junto das contas de anúncio e de WhatsApp: é a mesma pessoa cadastrando o
 * mesmo tipo de credencial, e a chave é por EMPRESA — trocar não exige deploy.
 */

import { useState } from "react";
import { Activity, Link2, Loader2, Plus, Trash2, Unlink } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  useCreatePosthogConnection,
  useDeletePosthogConnection,
  useLinkPosthogProject,
  useUnlinkPosthogProject,
  usePosthogConnections,
  type PosthogConnection,
} from "@/lib/hooks/use-posthog-connections";
import { useProjects } from "@/lib/hooks/use-projects";

const HOST_PADRAO = "https://us.posthog.com";

export function ConexoesDePosthog() {
  const { data: conexoes, isLoading } = usePosthogConnections();
  const { data: projetos } = useProjects();
  const criar = useCreatePosthogConnection();
  const apagar = useDeletePosthogConnection();
  const vincular = useLinkPosthogProject();
  const desvincular = useUnlinkPosthogProject();

  const [nome, setNome] = useState("");
  const [host, setHost] = useState(HOST_PADRAO);
  const [projectId, setProjectId] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [erro, setErro] = useState("");
  const [paraApagar, setParaApagar] = useState<PosthogConnection | null>(null);

  function handleCriar() {
    setErro("");
    if (!nome.trim() || !host.trim() || !projectId.trim() || !apiKey.trim()) {
      setErro("Preencha nome, host, project id e a chave.");
      return;
    }
    criar.mutate(
      {
        connectionName: nome.trim(),
        host: host.trim(),
        projectId: projectId.trim(),
        apiKey: apiKey.trim(),
      },
      {
        onSuccess: (c) => {
          setNome("");
          setHost(HOST_PADRAO);
          setProjectId("");
          setApiKey("");
          // O nome que o PostHog devolveu confirma que é o projeto certo.
          toast.success(`Conectado: ${c.nomeNoPosthog} (${c.fuso})`);
        },
        onError: (e) => setErro(e instanceof Error ? e.message : "Falha ao conectar"),
      },
    );
  }

  function handleApagar() {
    if (!paraApagar) return;
    apagar.mutate(paraApagar.id, {
      onSuccess: () => {
        toast.success("Conexão removida");
        setParaApagar(null);
      },
      onError: (e) => toast.error(e instanceof Error ? e.message : "Falha ao remover"),
    });
  }

  return (
    <div className="space-y-6 border-t border-border/30 pt-8">
      <div>
        <h2 className="flex items-center gap-2 text-lg font-bold">
          <Activity className="h-5 w-5 text-orange-500" />
          PostHog / Produto
        </h2>
        <p className="mt-0.5 text-sm text-muted-foreground">
          O projeto do PostHog de onde vem o funil do app. Habilita o bloco
          &quot;Funil do app&quot; na etapa do Lyrio da empresa vinculada.
        </p>
      </div>

      <div className="space-y-4 rounded-2xl border border-border/30 bg-card/60 p-5">
        <h3 className="text-sm font-semibold">Conectar projeto do PostHog</h3>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1.5">
            <Label htmlFor="phNome" className="text-xs">
              Nome
            </Label>
            <Input
              id="phNome"
              placeholder="Lyrio (app)"
              value={nome}
              onChange={(e) => setNome(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="phHost" className="text-xs">
              Host
            </Label>
            <Input id="phHost" value={host} onChange={(e) => setHost(e.target.value)} />
            <p className="text-[11px] leading-snug text-muted-foreground">
              Só <code className="text-[10px]">posthog.com</code> por https — a conta na
              Europa usa <code className="text-[10px]">eu.posthog.com</code>.
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="phProject" className="text-xs">
              Project ID
            </Label>
            <Input
              id="phProject"
              placeholder="388531"
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
            />
            <p className="text-[11px] leading-snug text-muted-foreground">
              O número que aparece na URL do PostHog, em{" "}
              <code className="text-[10px]">/project/…</code>.
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="phKey" className="text-xs">
              Personal API Key
            </Label>
            <Input
              id="phKey"
              type="password"
              placeholder="phx_..."
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
            />
            <p className="text-[11px] leading-snug text-muted-foreground">
              Escopos de leitura: <code className="text-[10px]">query</code> e{" "}
              <code className="text-[10px]">project</code>.
            </p>
          </div>
        </div>
        {erro && <p className="text-sm text-destructive">{erro}</p>}
        <Button onClick={handleCriar} disabled={criar.isPending}>
          {criar.isPending ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Plus className="h-4 w-4" />
          )}
          Conectar projeto
        </Button>
      </div>

      {isLoading && <Skeleton className="h-28 rounded-xl" />}

      {!isLoading && (!conexoes || conexoes.length === 0) && (
        <div className="rounded-2xl border border-border/30 bg-card/60 p-8 text-center">
          <Activity className="mx-auto mb-3 h-8 w-8 text-muted-foreground" />
          <p className="font-medium">Nenhum projeto do PostHog conectado</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Sem ele, o bloco do funil do app fica vazio.
          </p>
        </div>
      )}

      {conexoes && conexoes.length > 0 && (
        <div className="space-y-4">
          {conexoes.map((conexao) => {
            const vinculados = new Set(conexao.projects.map((p) => p.projectId));
            const disponiveis = (projetos ?? []).filter((p) => !vinculados.has(p.id));

            return (
              <div
                key={conexao.id}
                className="space-y-3 rounded-2xl border border-border/30 bg-card/60 p-5"
              >
                <div className="flex items-center justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold">{conexao.connectionName}</span>
                      <Badge variant="outline" className="text-[10px]">
                        projeto {conexao.projectId}
                      </Badge>
                      <Badge variant="secondary" className="text-[10px]">
                        {conexao.host.replace(/^https:\/\//, "")}
                      </Badge>
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Criada em {new Date(conexao.createdAt).toLocaleDateString("pt-BR")}
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-destructive/70 hover:text-destructive"
                    onClick={() => setParaApagar(conexao)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {conexao.projects.map((p) => (
                    <Badge
                      key={p.projectId}
                      variant="secondary"
                      className="flex items-center gap-1 pr-1"
                    >
                      <Link2 className="h-3 w-3" />
                      {p.projectName}
                      <button
                        type="button"
                        onClick={() =>
                          desvincular.mutate({
                            connectionId: conexao.id,
                            projectId: p.projectId,
                          })
                        }
                        className="ml-1 rounded-full p-0.5 transition-colors hover:bg-destructive/20"
                      >
                        <Unlink className="h-3 w-3 text-destructive/70" />
                      </button>
                    </Badge>
                  ))}

                  {disponiveis.length > 0 && (
                    <Select
                      onValueChange={(projectId) =>
                        vincular.mutate({ connectionId: conexao.id, projectId })
                      }
                    >
                      <SelectTrigger className="h-7 w-[160px] text-xs">
                        <SelectValue placeholder="Vincular empresa..." />
                      </SelectTrigger>
                      <SelectContent>
                        {disponiveis.map((p) => (
                          <SelectItem key={p.id} value={p.id}>
                            {p.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <AlertDialog
        open={paraApagar !== null}
        onOpenChange={(aberto) => {
          if (!aberto) setParaApagar(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remover conexão do PostHog?</AlertDialogTitle>
            <AlertDialogDescription>
              A conexão <strong>{paraApagar?.connectionName}</strong> será removida
              permanentemente e o bloco do funil do app ficará vazio. Nenhuma configuração
              de funil ou etapa é afetada.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleApagar}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Remover
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
