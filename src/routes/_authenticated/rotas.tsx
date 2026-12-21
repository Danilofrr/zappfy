import { createFileRoute, redirect } from "@tanstack/react-router";

// Keep old bookmarked links working while the planner lives in the Motoboys section.
export const Route = createFileRoute("/_authenticated/rotas")({
  beforeLoad: () => {
    throw redirect({ to: "/motoboys", search: { tab: "rotas" }, replace: true });
  },
});
