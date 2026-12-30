// Credentials, webhooks and reauthorization stay under owner control.
export function employeeCan(permissions: unknown, action: unknown): boolean {
  if (!Array.isArray(permissions) || typeof action !== "string") return false;
  const settings = permissions.includes("me_settings");
  const orders = permissions.includes("orders") && permissions.includes("me_orders");
  switch (action) {
    case "status": case "quote": case "saveOrigin": case "save":
    case "senderRead": case "senderSave":
      return settings;
    case "saveOrderPackage":
      return settings && orders;
    case "orderList": case "orderRead": case "orderQuote": case "orderCart":
    case "orderTrack": case "orderGenerate": case "orderPrint":
      return orders;
    case "orderPay":
      return orders && permissions.includes("me_pay");
    default:
      return false;
  }
}
