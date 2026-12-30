export type ContentLine = { name: string; qty: string; price: string };
export type ShippingContent = {
  kind: "invoice" | "declaration";
  lines: ContentLine[];
  insurance: string | null;
};

export class ContentError extends Error {}

function cents(raw: string, label: string) {
  if (typeof raw !== "string" || !/^\d{1,10}([.,]\d{1,2})?$/.test(raw.trim()))
    throw new ContentError("Confira " + label + ". Use até duas casas decimais.");
  const [whole, fraction = ""] = raw.trim().split(/[.,]/);
  const n = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (n <= 0) throw new ContentError("Informe " + label + " acima de zero.");
  return n;
}

export function summarize(draft: ShippingContent) {
  if (!draft || !["invoice","declaration"].includes(draft.kind))
    throw new ContentError("Escolha o documento do envio.");
  if (!Array.isArray(draft.lines) || !draft.lines.length || draft.lines.length > 100)
    throw new ContentError("Informe de 1 a 100 itens no envio.");
  let total = 0;
  const products = draft.lines.map((line,i) => {
    const name = typeof line?.name === "string" ? line.name.trim() : "";
    if (!name) throw new ContentError("Informe o nome do item " + (i+1) + ".");
    if (typeof line.qty !== "string" || !/^[1-9]\d{0,2}$/.test(line.qty))
      throw new ContentError("Confira a quantidade do item " + (i+1) + ". Use de 1 a 999.");
    const amount = cents(line.price, "o valor unitário do item " + (i+1));
    total += Number(line.qty) * amount;
    if (!Number.isSafeInteger(total)) throw new ContentError("Confira o valor total do envio.");
    return {name, quantity:Number(line.qty), unitary_value:amount/100};
  });
  const insured = draft.insurance === null ? total : cents(draft.insurance, "o valor segurado");
  const declaration = draft.kind === "declaration";
  if (declaration && insured !== total)
    throw new ContentError("Na declaração, o seguro deve ser igual ao total dos itens.");
  return {products, value:total/100, insurance:insured/100, declaration};
}

export function cartDocument(declaration:boolean, fields:Record<string,unknown>, legacy=false) {
  const key = String(fields.invoice ?? "").replace(/\s/g,"");
  const dce = String(fields.dce ?? "").replace(/\s/g,"");
  const registration = String(fields.registration ?? "").trim().toUpperCase();
  if (declaration) {
    if (fields.eligible !== true || key || registration)
      throw new ContentError("Confirme que a remessa não comercial pode usar a declaração de conteúdo.");
    if (dce && !/^\d{44}$/.test(dce)) throw new ContentError("A chave da DC-e deve ter 44 dígitos.");
    return {sender:{state_register:"ISENTO"}, options:{non_commercial:true,...(dce?{dce:{key:dce}}:{})}};
  }
  if (!/^\d{44}$/.test(key) || dce) throw new ContentError("Informe os 44 dígitos da chave da NF-e.");
  if ((!legacy || registration) && !/^(?:ISENTO|[A-Z0-9][A-Z0-9./ -]{1,24})$/.test(registration))
    throw new ContentError("Confira a inscrição estadual do remetente.");
  return {sender:registration?{state_register:registration}:{},options:{non_commercial:false,invoice:{key}}};
}
