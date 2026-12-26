import { useState } from "react";
import { confirmedProductKeys, productChecklistSignature, type CourierProductLine, type ProductChecklistRecord } from "@/lib/courier-product-checklist";

const keyFor = (token: string) => "zappfy:courier-checklist:v1:"+token;

/** A check belongs to this courier assignment and exact item list, not to the
 * customer or route. Session storage survives navigation in this browser tab. */
export function useCourierProductChecklist() {
  const [records,setRecords]=useState<Record<string,ProductChecklistRecord|null>>({});
  function getRecord(token: string): ProductChecklistRecord | null {
    if(Object.prototype.hasOwnProperty.call(records,token)) return records[token];
    try {
      const raw=window.sessionStorage.getItem(keyFor(token));
      return raw?JSON.parse(raw):null;
    } catch { return null; }
  }
  function confirmedFor(token: string, lines: readonly CourierProductLine[]): string[] {
    return confirmedProductKeys(getRecord(token),lines);
  }
  function toggle(token: string, lines: readonly CourierProductLine[], lineKey: string) {
    if(!lines.some(line=>line.key===lineKey)) return;
    const confirmed=new Set(confirmedFor(token,lines));
    if(confirmed.has(lineKey)) confirmed.delete(lineKey); else confirmed.add(lineKey);
    const next:ProductChecklistRecord={signature:productChecklistSignature(lines),confirmed:[...confirmed],timestamp:Date.now()};
    setRecords(prev=>({...prev,[token]:next}));
    try {window.sessionStorage.setItem(keyFor(token),JSON.stringify(next));} catch { /* stays available in component memory */ }
  }
  function clear(token: string) {
    setRecords(prev=>({...prev,[token]:null}));
    try {window.sessionStorage.removeItem(keyFor(token));} catch { /* session storage may be unavailable */ }
  }
  return {confirmedFor,toggle,clear};
}
