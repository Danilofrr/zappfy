export type TeamPermission =
  | "dashboard"
  | "me_orders"
  | "me_settings"
  | "me_pay"
  | "orders"
  | "tracking"
  | "inventory"
  | "returns"
  | "couriers"
  | "reports"
  | "finance"
  | "ads"
  | "checkout"
  | "integrations"
  | "settings";

export const TEAM_PERMISSION_OPTIONS: Array<{
  key: TeamPermission;
  label: string;
  description: string;
  path: string;
  sensitive?: boolean;
}> = [
  { key: "orders", label: "Pedidos", description: "Ver e gerenciar pedidos, clientes e status.", path: "/pedidos" },
  { key: "me_orders", label: "Melhor Envio · Pedidos", description: "Inclui Pedidos. Permite cotar, adicionar ao carrinho, gerar e imprimir etiquetas pagas e rastrear.", path: "/pedidos" },
  { key: "me_settings", label: "Melhor Envio · Integrações", description: "Consultar fretes e editar remetente (incluindo CPF ou CNPJ), CEP e medidas da loja. Não libera o Meta Ads.", path: "/integracoes", sensitive: true },
  { key: "me_pay", label: "Melhor Envio · Pagar etiquetas", description: "Inclui Pedidos e Melhor Envio em Pedidos. Permite gastar o saldo real da loja após confirmar o valor.", path: "/pedidos", sensitive: true },
  { key: "couriers", label: "Motoboys", description: "Central de motoboys, carga, rotas, entregas e agendamentos.", path: "/motoboys" },
  { key: "tracking", label: "Rastreamento", description: "Acompanhar o rastreamento das entregas.", path: "/rastreamento" },
  { key: "checkout", label: "Checkout", description: "Acessar a personalização e o link público do checkout.", path: "/personalizar-checkout" },
  { key: "inventory", label: "Estoque", description: "Consultar quantidades disponíveis, sem preços e sem edição.", path: "/produtos" },
  { key: "returns", label: "Trocas e devoluções", description: "Acompanhar trocas e devoluções.", path: "/trocas" },
  { key: "ads", label: "Meta Ads", description: "Acompanhar investimento, CPA e ROAS.", path: "/ads", sensitive: true },
  { key: "reports", label: "Relatórios", description: "Acessar relatórios e indicadores.", path: "/relatorios", sensitive: true },
  { key: "finance", label: "Financeiro e lucro", description: "Acessar custos, despesas, lucro, DRE, taxas e precificação.", path: "/financeiro", sensitive: true },
  { key: "dashboard", label: "Dashboard", description: "Ver a Dashboard principal. Exige acesso financeiro para mostrar lucro.", path: "/", sensitive: true },
  { key: "integrations", label: "Integrações · Meta Ads", description: "Acessar a integração do Meta Ads. O Melhor Envio tem permissões próprias.", path: "/integracoes" },
  { key: "settings", label: "Configurações", description: "Alterar configurações gerais da loja.", path: "/configuracoes", sensitive: true },
];

export function permissionForPath(pathname: string): TeamPermission | "owner" | null {
  if (pathname === "/operacao" || pathname.startsWith("/operacao/")) return "owner";
  if (pathname === "/pessoal" || pathname.startsWith("/pessoal/")) return "owner";
  if (pathname === "/") return "dashboard";
  if (pathname.startsWith("/pedidos")) return "orders";
  if (pathname.startsWith("/personalizar-rastreamento")) return "owner";
  if (pathname.startsWith("/rastreamento")) return "tracking";
  if (pathname.startsWith("/produtos") || pathname.startsWith("/compras")) return "inventory";
  if (pathname.startsWith("/trocas")) return "returns";
  if (pathname.startsWith("/motoboys") || pathname.startsWith("/rotas")) return "couriers";
  if (
    pathname.startsWith("/por-produto") ||
    pathname.startsWith("/indicadores") ||
    pathname.startsWith("/metas") ||
    pathname.startsWith("/relatorios")
  ) return "reports";
  if (
    pathname.startsWith("/financeiro") ||
    pathname.startsWith("/dre") ||
    pathname.startsWith("/precificacao") ||
    pathname.startsWith("/taxas")
  ) return "finance";
  if (pathname.startsWith("/ads")) return "ads";
  if (pathname.startsWith("/personalizar-checkout")) return "checkout";
  if (pathname.startsWith("/integracoes")) return "integrations";
  if (pathname.startsWith("/configuracoes")) return "settings";
  if (pathname.startsWith("/equipe") || pathname.startsWith("/minha-assinatura") || pathname.startsWith("/planos")) return "owner";
  if (pathname.startsWith("/sem-acesso") || pathname.startsWith("/assinatura-bloqueada")) return null;
  return null;
}

export function firstAllowedPath(permissions: string[]) {
  const preferred: TeamPermission[] = [
    "orders",
    "couriers",
    "tracking",
    "checkout",
    "inventory",
    "returns",
    "ads",
    "reports",
    "finance",
    "dashboard",
    "me_settings",
    "integrations",
    "settings",
  ];
  const key = preferred.find((permission) => permissions.includes(permission));
  return TEAM_PERMISSION_OPTIONS.find((item) => item.key === key)?.path ?? "/sem-acesso";
}
