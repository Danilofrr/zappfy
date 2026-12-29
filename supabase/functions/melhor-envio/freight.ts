export function cep(value: unknown) {
  if (typeof value !== "string" || !/^\d{5}-?\d{3}$/.test(value)) throw Error("Informe um CEP com 8 dígitos.");
  return value.replace("-", "");
}
export function parcel(raw: Record<string,number>) {
  const {width,height,length,weight} = raw ?? {};
  if (![width,height,length,weight].every(n => Number.isFinite(n) && n>0 && n<=1000))
    throw Error("Informe medidas em cm e peso em kg maiores que zero.");
  return {width,height,length,weight};
}
export function rates(rows: any[]) {
  if (!Array.isArray(rows)) throw Error("Cotação inválida.");
  return rows.filter(r=>r && !r.error && r.id && r.price != null && Number(r.price)>0 &&
    Number.isFinite(Number(r.price)) && (!r.packages || r.packages.length===1))
    .map(r=>({id:Number(r.id),price:Number(r.price),label:[r.company?.name,r.name].filter(Boolean).join(" "),
      days:r.delivery_time ?? null})).sort((a,b)=>a.price-b.price);
}
