-- Resolve trocas/devolucoes exclusivamente quando o motoboy CONCLUIU o atendimento.
-- Funciona para as diferentes rotas de finalizacao (v2, acao do motoboy ou legado).
CREATE OR REPLACE FUNCTION public.mark_after_sales_resolved_when_delivered()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.return_id IS NULL
    OR NEW.operation_type NOT IN ('return', 'exchange')
    OR NEW.status IS DISTINCT FROM 'entregue' THEN
    RETURN NEW;
  END IF;

  UPDATE public.returns r
  SET status = 'resolvido',
      courier_status = 'completed',
      courier_completed_at = COALESCE(NEW.completed_at, now()),
      updated_at = now()
  WHERE r.id = NEW.return_id
    AND r.store_id = NEW.store_id
    AND r.type = 'cliente'
    AND (
      r.status IS DISTINCT FROM 'resolvido'
      OR r.courier_status IS DISTINCT FROM 'completed'
      OR r.courier_completed_at IS NULL
    );

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.mark_after_sales_resolved_when_delivered() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_mark_after_sales_resolved_when_delivered ON public.delivery_tracking;
CREATE TRIGGER trg_mark_after_sales_resolved_when_delivered
AFTER UPDATE OF status ON public.delivery_tracking
FOR EACH ROW
WHEN (
  NEW.status = 'entregue'
  AND OLD.status IS DISTINCT FROM NEW.status
  AND NEW.return_id IS NOT NULL
)
EXECUTE FUNCTION public.mark_after_sales_resolved_when_delivered();

-- Corrige eventuais atendimentos anteriores ja finalizados sem alterar
-- trocas em rota, canceladas ou devolucoes nao concluídas.
UPDATE public.returns r
SET status = 'resolvido',
    courier_status = 'completed',
    courier_completed_at = COALESCE(t.completed_at, r.courier_completed_at, now()),
    updated_at = now()
FROM public.delivery_tracking t
WHERE r.id = t.return_id
  AND r.store_id = t.store_id
  AND r.type = 'cliente'
  AND t.operation_type IN ('return', 'exchange')
  AND t.status = 'entregue'
  AND (
    r.status IS DISTINCT FROM 'resolvido'
    OR r.courier_status IS DISTINCT FROM 'completed'
    OR r.courier_completed_at IS NULL
  );