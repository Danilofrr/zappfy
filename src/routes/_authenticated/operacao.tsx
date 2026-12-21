import { createFileRoute, Link } from "@tanstack/react-router";
import { AppShell } from "@/components/AppShell";
import { SegmentOperations } from "@/components/SegmentOperations";
import { useStore } from "@/lib/store";
import { businessSegmentInfo } from "@/lib/business-segments";

export const Route=createFileRoute("/_authenticated/operacao")({component:Operations});
function Operations(){
 const {access,accessStatus,loading,state}=useStore();
 const segment=state.settings.businessSegment;
 const title=segment==="delivery"?"Operação do delivery":segment==="barbershop"?"Agenda da barbearia":segment==="supermarket"?"Operação do supermercado":segment==="clothing"?"Operação da loja de roupas":"Operação";
 return <AppShell title={title} subtitle={segment?businessSegmentInfo(segment).label:undefined}>{accessStatus==="loading"||loading?<p className="text-muted-foreground">Carregando a loja...</p>:access?.isOwner!==true||accessStatus!=="ready"?<p className="text-muted-foreground">Disponível apenas para o proprietário autenticado.</p>:segment&&["delivery","barbershop","supermarket","clothing"].includes(segment)?<SegmentOperations key={access.storeId+":"+segment} storeId={access.storeId} segment={segment} products={state.products}/>:<div className="rounded-xl border p-5">Selecione um dos segmentos com operação especializada em <Link to="/configuracoes" className="text-primary underline">Configurações</Link>.</div>}</AppShell>
}
