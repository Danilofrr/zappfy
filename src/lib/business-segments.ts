export const BUSINESS_SEGMENTS = [
  { value:"delivery", label:"Delivery e alimentação", emoji:"🍔", detail:"Hamburguerias, pizzarias, açaí, restaurantes e marmitas" },
  { value:"supermarket", label:"Supermercado e mercearia", emoji:"🛒", detail:"Mercados, conveniências, hortifrúti" },
  { value:"clothing", label:"Roupas e acessórios", emoji:"👕", detail:"Moda, calçados, boutiques" },
  { value:"barbershop", label:"Barbearia e beleza", emoji:"💈", detail:"Barbearias, salões, estética" },
  { value:"electronics", label:"Eletrônicos e tecnologia", emoji:"📱", detail:"Celulares, importados e assistência" },
  { value:"general", label:"Outro tipo de negócio", emoji:"🏪", detail:"Comércio e serviços em geral" },
] as const;
export type BusinessSegment = typeof BUSINESS_SEGMENTS[number]["value"];
export function isBusinessSegment(value:unknown):value is BusinessSegment {
  return typeof value==="string" && BUSINESS_SEGMENTS.some(s=>s.value===value);
}
/** null marks a new store that has yet to choose; undefined marks older payloads. */
export function readBusinessSegment(value:unknown):BusinessSegment|null {
  return value===null?null:isBusinessSegment(value)?value:"general";
}
export function businessSegmentInfo(value:unknown) {
  return BUSINESS_SEGMENTS.find(s=>s.value===value)??BUSINESS_SEGMENTS[5];
}
const labels:Partial<Record<BusinessSegment,Record<string,string>>> = {
  delivery:{"/pedidos":"Pedidos do delivery","/produtos":"Cardápio e estoque","/personalizar-checkout":"Link do cardápio","/por-produto":"Vendas por item","/motoboys":"Entregadores"},
  supermarket:{"/pedidos":"Vendas e pedidos","/produtos":"Produtos e estoque","/personalizar-checkout":"Loja online"},
  clothing:{"/pedidos":"Vendas e pedidos","/produtos":"Catálogo e estoque","/personalizar-checkout":"Vitrine online"},
  barbershop:{"/pedidos":"Atendimentos e vendas","/produtos":"Produtos e estoque","/por-produto":"Vendas por item"},
};
export function segmentNavLabel(segment:unknown,path:string,fallback:string):string {
  return isBusinessSegment(segment)?labels[segment]?.[path]??fallback:fallback;
}
export function catalogCategory(category?:string|null):string {
  return category?.trim() || "Outros";
}
export function catalogMatches(product:{name:string;category?:string|null;description?:string|null},category:string,query:string):boolean {
  const normal=(s:string)=>s.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLocaleLowerCase("pt-BR").trim();
  return (!category || catalogCategory(product.category)===category)
    && (!query.trim() || normal([product.name,product.description??"",catalogCategory(product.category)].join(" ")).includes(normal(query)));
}
export type CatalogLine={productId:string;qty:number};
/** A menu click adds/removes the requested item only, never auto-selects another dish. */
export function changeCatalogQuantity(lines:readonly CatalogLine[],product:{id:string;stock:number},delta:1|-1):CatalogLine[] {
  const old=lines.find(l=>l.productId===product.id)?.qty??0;
  const stock=Number.isFinite(product.stock)?Math.max(0,Math.floor(product.stock)):0;
  const qty=delta===1?Math.min(stock,old+1):Math.max(0,old-1);
  if(qty===old)return [...lines];
  if(!qty)return lines.filter(l=>l.productId!==product.id);
  return old?lines.map(l=>l.productId===product.id?{...l,qty}:l):[...lines,{productId:product.id,qty}];
}
