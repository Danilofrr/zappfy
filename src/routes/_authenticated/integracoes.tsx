import { useStore } from "@/lib/store";
import { MelhorEnvio } from "@/components/MelhorEnvio";
import { Truck } from "lucide-react";
import { createFileRoute } from "@tanstack/react-router";
import { AppShell } from "@/components/AppShell";
import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import {
  saveFacebookIntegration,
  disconnectFacebookIntegration,
  getFacebookIntegrationStatus,
  syncFacebookAds,
} from "@/lib/integrations.functions";
import { getPublicTutorials } from "@/lib/admin.functions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { toast } from "sonner";
import { CheckCircle2, AlertCircle, Plug, RefreshCw, ExternalLink, Facebook, Eye, EyeOff, Youtube, PlayCircle } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { useFbShowSpend } from "@/hooks/use-fb-show-spend";

function getYoutubeEmbedUrl(url?: string | null): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    let id: string | null = null;
    if (u.hostname.includes("youtu.be")) id = u.pathname.slice(1);
    else if (u.pathname.startsWith("/embed/")) id = u.pathname.split("/")[2];
    else if (u.pathname.startsWith("/shorts/")) id = u.pathname.split("/")[2];
    else id = u.searchParams.get("v");
    if (!id) return null;
    return `https://www.youtube.com/embed/${id}?autoplay=1&rel=0`;
  } catch { return null; }
}

export const Route = createFileRoute("/_authenticated/integracoes")({
  head: () => ({ meta: [{ title: "Integrações — Zappfy" }] }),
  component: Page,
});

function Page() {
  const { access, hasPermission } = useStore();
  if (!access) return <AppShell title="Integrações"><p>Consultando acessos…</p></AppShell>;
  const shipping = hasPermission("me_settings");
  if (!hasPermission("integrations")) {
    return <AppShell title="Integrações">{shipping ? <MelhorEnvio /> : <p>Sem acesso às integrações desta loja.</p>}</AppShell>;
  }
  return <IntegrationsPage key={access.storeId+String(shipping)} canShip={shipping} />;
}

function IntegrationsPage({canShip}:{canShip:boolean}) {
  const [shipping, setShipping] = useState(false);
  const getStatus = useServerFn(getFacebookIntegrationStatus);
  const save = useServerFn(saveFacebookIntegration);
  const disconnect = useServerFn(disconnectFacebookIntegration);
  const sync = useServerFn(syncFacebookAds);

  const [status, setStatus] = useState<Awaited<ReturnType<typeof getFacebookIntegrationStatus>> | null>(null);
  const [token, setToken] = useState("");
  const [account, setAccount] = useState("");
  const [busy, setBusy] = useState(false);
  const [showSpend, setShowSpend] = useFbShowSpend();
  const [tutorialOpen, setTutorialOpen] = useState(false);
  const tutorialsFn = useServerFn(getPublicTutorials);
  const tutorials = useQuery({
    queryKey: ["public-tutorials"],
    queryFn: () => tutorialsFn(),
    staleTime: 5 * 60_000,
  });
  const fbTutorialUrl = tutorials.data?.facebookAdsYoutubeUrl ?? null;
  const fbEmbed = getYoutubeEmbedUrl(fbTutorialUrl);

  async function refresh() {
    try {
      const s = await getStatus();
      setStatus(s);
      if (s.ad_account_id) setAccount(s.ad_account_id);
    } catch (e: any) {
      toast.error(e?.message ?? "Erro ao carregar status");
    }
  }
  useEffect(() => { refresh(); }, []);

  async function handleSave() {
    if (!account || (!token && !connected)) { toast.error("Preencha o token e o ID da conta"); return; }
    setBusy(true);
    try {
      await save({ data: { access_token: token, ad_account_id: account } });
      toast.success("Conta conectada com sucesso");
      setToken("");
      await refresh();
    } catch (e: any) { toast.error(e?.message ?? "Falha ao salvar"); }
    finally { setBusy(false); }
  }

  async function handleSync(range: "today" | "this_month" = "today") {
    setBusy(true);
    try {
      const r = await sync({ data: { range } });
      toast.success(`Sincronizado: ${r.imported} dia(s) importados`);
      await refresh();
    } catch (e: any) { toast.error(e?.message ?? "Falha ao sincronizar"); }
    finally { setBusy(false); }
  }

  async function handleDisconnect() {
    if (!confirm("Desconectar a conta do Meta Ads?")) return;
    setBusy(true);
    try {
      await disconnect({});
      toast.success("Conta desconectada");
      setToken(""); setAccount("");
      await refresh();
    } catch (e: any) { toast.error(e?.message ?? "Falha ao desconectar"); }
    finally { setBusy(false); }
  }

  const connected = status?.connected;

  return (
    <AppShell title="Integrações" subtitle="Conecte ferramentas externas ao Zappfy">
      {canShip && <div className="grid grid-cols-2 gap-2 mb-5 max-w-lg">
        <Button variant={shipping ? "outline" : "default"} aria-pressed={!shipping} onClick={() => setShipping(false)}>
          <Facebook className="size-4" /> Meta Ads {connected && <CheckCircle2 className="size-4" />}
        </Button>
        <Button variant={shipping ? "default" : "outline"} aria-pressed={shipping} onClick={() => setShipping(true)}>
          <Truck className="size-4" /> Melhor Envio
        </Button>
      </div>}
      {canShip && shipping ? <MelhorEnvio /> : <div className="grid gap-6 lg:grid-cols-3">
        {/* Card principal */}
        <div className="lg:col-span-2 rounded-2xl border border-border bg-card p-6 shadow-elegant">
          <div className="flex items-start gap-4">
            <div className="rounded-xl bg-[#1877F2]/10 p-3">
              <Facebook className="h-6 w-6 text-[#1877F2]" />
            </div>
            <div className="flex-1">
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-semibold">Meta Ads</h2>
                {connected ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs font-medium text-emerald-500">
                    <CheckCircle2 className="h-3 w-3" /> Conectado
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-xs font-medium text-amber-500">
                    <AlertCircle className="h-3 w-3" /> Não conectado
                  </span>
                )}
              </div>
              <p className="mt-1 text-sm text-muted-foreground">
                Sincronize o mês atual no primeiro acesso e, depois, apenas os gastos de hoje automaticamente.
              </p>
            </div>
            {fbTutorialUrl && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="shrink-0 border-red-500/40 bg-red-500/5 text-red-500 hover:bg-red-500/10 hover:text-red-500"
                onClick={() => setTutorialOpen(true)}
              >
                <Youtube className="mr-1.5 h-4 w-4" /> Ver tutorial
              </Button>
            )}
          </div>

          <div className="mt-6 grid gap-4">
            <div className="grid gap-1.5">
              <Label className="text-xs">Access Token (System User Token)</Label>
              <Input
                type="password"
                placeholder={connected ? "Token já cadastrado" : "EAA..."}
                value={token}
                onChange={(e) => setToken(e.target.value)}
                autoComplete="off"
              />
              <span className="text-[11px] text-muted-foreground">
                Gere em business.facebook.com → Configurações → Usuários do sistema → Gerar token (permissões: ads_read).
              </span>
            </div>

            <div className="grid gap-1.5">
              <Label className="text-xs">ID da Conta de Anúncio</Label>
              <Input
                placeholder="act_1234567890 ou 1234567890"
                value={account}
                onChange={(e) => setAccount(e.target.value)}
              />
              <span className="text-[11px] text-muted-foreground">
                Você encontra em Gerenciador de Anúncios → topo da página (formato <code>act_XXXXXXXX</code>).
              </span>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button onClick={handleSave} disabled={busy}>
                <Plug className="mr-2 h-4 w-4" /> {connected ? "Atualizar credenciais" : "Conectar"}
              </Button>
              {connected && (
                <>
                  <Button variant="secondary" onClick={() => handleSync("today")} disabled={busy}>
                    <RefreshCw className={`mr-2 h-4 w-4 ${busy ? "animate-spin" : ""}`} /> Gastos de hoje
                  </Button>
                  <Button variant="outline" onClick={() => handleSync("this_month")} disabled={busy}>
                    <RefreshCw className={`mr-2 h-4 w-4 ${busy ? "animate-spin" : ""}`} /> Mês atual
                  </Button>
                  <Button variant="ghost" onClick={handleDisconnect} disabled={busy}>
                    Desconectar
                  </Button>
                </>
              )}
            </div>

            {status && connected && (
              <>
                <div className="mt-2 flex items-center justify-between gap-3 rounded-xl border border-border bg-gradient-to-br from-primary/5 to-transparent p-4">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="grid h-10 w-10 place-items-center rounded-lg bg-[#1877F2]/15 ring-1 ring-[#1877F2]/30 shrink-0">
                      <Facebook className="h-5 w-5 text-[#1877F2]" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-[11px] uppercase tracking-wider text-muted-foreground">Conta de anúncio conectada</div>
                      <div className="text-sm font-semibold text-foreground truncate">
                        {status.ad_account_name || status.ad_account_id}
                      </div>
                      <div className="mt-0.5 text-[11px] text-muted-foreground truncate">
                        {[status.currency, status.timezone_name].filter(Boolean).join(" • ") || status.ad_account_id}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {showSpend ? (
                      <Eye className="h-4 w-4 text-emerald-500" />
                    ) : (
                      <EyeOff className="h-4 w-4 text-muted-foreground" />
                    )}
                    <Switch checked={showSpend} onCheckedChange={setShowSpend} />
                  </div>
                </div>

                <div className="mt-2 rounded-lg border border-border bg-secondary/30 p-3 text-xs">
                  <div>
                    Última sincronização:{" "}
                    <span className="font-medium text-foreground">
                      {status.last_sync_at ? new Date(status.last_sync_at).toLocaleString("pt-BR") : "—"}
                    </span>
                    {status.last_sync_status === "ok" && <span className="ml-2 text-emerald-500">OK</span>}
                    {status.last_sync_status === "error" && <span className="ml-2 text-red-500">Erro</span>}
                  </div>
                  {status.last_sync_error && (
                    <div className="mt-1 text-red-400">{status.last_sync_error}</div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>

        {/* Card de ajuda */}
        <div className="rounded-2xl border border-border bg-card p-6 shadow-elegant">
          <h3 className="font-semibold">Como obter o token?</h3>
          <ol className="mt-3 space-y-2 text-sm text-muted-foreground list-decimal pl-4">
            <li>Acesse o Meta Business Manager</li>
            <li>Configurações do Negócio → Usuários do sistema</li>
            <li>Crie um usuário admin e atribua sua conta de anúncio</li>
            <li>Clique em “Gerar novo token” com a permissão <code>ads_read</code></li>
            <li>Cole aqui o token (recomendado: longa duração)</li>
          </ol>
          <a
            href="https://business.facebook.com/settings/system-users"
            target="_blank" rel="noreferrer"
            className="mt-4 inline-flex items-center gap-1 text-sm text-primary hover:underline"
          >
            Abrir Business Manager <ExternalLink className="h-3 w-3" />
          </a>
          <div className="mt-6 rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">
            🔒 O token é armazenado com segurança no banco da sua loja e usado apenas para ler métricas das suas campanhas.
          </div>
          {fbTutorialUrl && (
            <Button
              type="button"
              variant="outline"
              className="mt-4 w-full border-red-500/40 bg-red-500/5 text-red-500 hover:bg-red-500/10 hover:text-red-500"
              onClick={() => setTutorialOpen(true)}
            >
              <PlayCircle className="mr-2 h-4 w-4" /> Assistir tutorial em vídeo
            </Button>
          )}
        </div>
      </div>}

      <Dialog open={tutorialOpen} onOpenChange={setTutorialOpen}>
        <DialogContent className="max-w-3xl p-0 overflow-hidden bg-black border-border">
          <DialogHeader className="px-5 pt-4 pb-2 bg-card">
            <DialogTitle className="flex items-center gap-2">
              <Youtube className="h-5 w-5 text-red-500" /> Tutorial — Integração Meta Ads
            </DialogTitle>
            <DialogDescription>Aprenda em vídeo como gerar o token e conectar sua conta de anúncio.</DialogDescription>
          </DialogHeader>
          <div className="aspect-video w-full bg-black">
            {fbEmbed ? (
              <iframe
                src={fbEmbed}
                title="Tutorial Meta Ads"
                className="h-full w-full"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
              />
            ) : (
              <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                URL do tutorial inválida.
              </div>
            )}
          </div>
          {fbTutorialUrl && (
            <div className="bg-card px-5 py-3 text-xs">
              <a href={fbTutorialUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
                Abrir no YouTube <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
