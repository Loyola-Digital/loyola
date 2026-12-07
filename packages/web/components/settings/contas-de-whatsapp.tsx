"use client";

/**
 * Story 50.1 — a seção de contas de WhatsApp dentro de Ajustes → Tráfego.
 *
 * Mora junto das contas de anúncio porque é a mesma pessoa, no mesmo lugar,
 * cadastrando o mesmo tipo de credencial — e porque o disparo de X1 é canal
 * pago, não "outra integração".
 */

import { useState } from "react";
import { Link2, Loader2, MessageCircle, Plus, Trash2, Unlink } from "lucide-react";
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
  useCreateWhatsappAccount,
  useDeleteWhatsappAccount,
  useLinkWhatsappProject,
  useUnlinkWhatsappProject,
  useWhatsappAccounts,
  type WhatsappAccount,
} from "@/lib/hooks/use-whatsapp-accounts";
import { useProjects } from "@/lib/hooks/use-projects";

export function ContasDeWhatsapp() {
  const { data: contas, isLoading } = useWhatsappAccounts();
  const { data: projetos } = useProjects();
  const criar = useCreateWhatsappAccount();
  const apagar = useDeleteWhatsappAccount();
  const vincular = useLinkWhatsappProject();
  const desvincular = useUnlinkWhatsappProject();

  const [nome, setNome] = useState("");
  const [wabaId, setWabaId] = useState("");
  const [token, setToken] = useState("");
  const [erro, setErro] = useState("");
  const [paraApagar, setParaApagar] = useState<WhatsappAccount | null>(null);

  function handleCriar() {
    setErro("");
    if (!nome.trim() || !wabaId.trim() || !token.trim()) {
      setErro("Preencha nome, WABA ID e token.");
      return;
    }
    criar.mutate(
      { accountName: nome.trim(), wabaId: wabaId.trim(), accessToken: token.trim() },
      {
        onSuccess: (conta) => {
          setNome("");
          setWabaId("");
          setToken("");
          // O nome que a Meta devolveu é a confirmação de que o WABA é o certo.
          toast.success(`Conta conectada: ${conta.nomeNaMeta} (${conta.currency})`);
        },
        onError: (e) => setErro(e instanceof Error ? e.message : "Falha ao conectar"),
      },
    );
  }

  function handleApagar() {
    if (!paraApagar) return;
    apagar.mutate(paraApagar.id, {
      onSuccess: () => {
        toast.success("Conta removida");
        setParaApagar(null);
      },
      onError: (e) => toast.error(e instanceof Error ? e.message : "Falha ao remover"),
    });
  }

  return (
    <div className="space-y-6 border-t border-border/30 pt-8">
      <div>
        <h2 className="flex items-center gap-2 text-lg font-bold">
          <MessageCircle className="h-5 w-5 text-green-600" />
          WhatsApp / Disparos de X1
        </h2>
        <p className="mt-0.5 text-sm text-muted-foreground">
          A conta de WhatsApp de onde saem os disparos. Habilita a aba X1 nas etapas
          do funil da empresa vinculada.
        </p>
      </div>

      <div className="space-y-4 rounded-2xl border border-border/30 bg-card/60 p-5">
        <h3 className="text-sm font-semibold">Conectar conta de WhatsApp</h3>
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor="wppNome" className="text-xs">
              Nome da conta
            </Label>
            <Input
              id="wppNome"
              placeholder="Awsales <> Danilo Gato"
              value={nome}
              onChange={(e) => setNome(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="wppWabaId" className="text-xs">
              WABA ID
            </Label>
            <Input
              id="wppWabaId"
              placeholder="2048137009373688"
              value={wabaId}
              onChange={(e) => setWabaId(e.target.value)}
            />
            {/* A Meta não lista essa conta em /me/assigned_whatsapp_business_accounts:
                o id tem de vir da URL do WhatsApp Manager. */}
            <p className="text-[11px] leading-snug text-muted-foreground">
              Pegue em business.facebook.com → WhatsApp Manager, no{" "}
              <code className="text-[10px]">asset_id=</code> da URL.
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="wppToken" className="text-xs">
              Access Token
            </Label>
            <Input
              id="wppToken"
              type="password"
              placeholder="EAAxxxxxxx..."
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
            <p className="text-[11px] leading-snug text-muted-foreground">
              Token de usuário do sistema com{" "}
              <code className="text-[10px]">whatsapp_business_management</code>.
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
          Conectar conta
        </Button>
      </div>

      {isLoading && <Skeleton className="h-28 rounded-xl" />}

      {!isLoading && (!contas || contas.length === 0) && (
        <div className="rounded-2xl border border-border/30 bg-card/60 p-8 text-center">
          <MessageCircle className="mx-auto mb-3 h-8 w-8 text-muted-foreground" />
          <p className="font-medium">Nenhuma conta de WhatsApp cadastrada</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Sem ela, a aba X1 das etapas fica vazia.
          </p>
        </div>
      )}

      {contas && contas.length > 0 && (
        <div className="space-y-4">
          {contas.map((conta) => {
            const vinculados = new Set(conta.projects.map((p) => p.projectId));
            const disponiveis = (projetos ?? []).filter((p) => !vinculados.has(p.id));

            return (
              <div
                key={conta.id}
                className="space-y-3 rounded-2xl border border-border/30 bg-card/60 p-5"
              >
                <div className="flex items-center justify-between">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold">{conta.accountName}</span>
                      <Badge variant="outline" className="text-[10px]">
                        {conta.wabaId}
                      </Badge>
                      <Badge variant="secondary" className="text-[10px]">
                        {conta.currency}
                      </Badge>
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Criada em {new Date(conta.createdAt).toLocaleDateString("pt-BR")}
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-destructive/70 hover:text-destructive"
                    onClick={() => setParaApagar(conta)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {conta.projects.map((p) => (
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
                            accountId: conta.id,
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
                        vincular.mutate({ accountId: conta.id, projectId })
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
            <AlertDialogTitle>Remover conta de WhatsApp?</AlertDialogTitle>
            <AlertDialogDescription>
              A conta <strong>{paraApagar?.accountName}</strong> será removida
              permanentemente e a aba X1 das etapas vinculadas ficará vazia. Nenhuma
              configuração de funil ou etapa é afetada.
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
