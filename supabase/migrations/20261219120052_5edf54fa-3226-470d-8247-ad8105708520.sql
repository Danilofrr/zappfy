DROP POLICY "Authenticated can read settings" ON public.admin_settings;

CREATE POLICY "Authenticated can read system settings"
  ON public.admin_settings
  FOR SELECT
  TO authenticated
  USING (key = 'system');