/* ==========================================================================
   PATOS — configuración
   Rellena SUPABASE_URL y SUPABASE_ANON_KEY para activar la base de datos real.
   Si están vacíos, el sitio funciona en "modo local" (solo este navegador).
   ========================================================================== */

export const CONFIG = {
  SUPABASE_URL: "",
  SUPABASE_ANON_KEY: "",

  SITE_NAME: "PATOS",
  ROUND_SECONDS: 60,
  MAX_AMMO: 3,
  LEADERBOARD_SIZE: 10,

  /* Solo se usan en modo local, para que puedas ver el panel de admin
     antes de conectar la base de datos. En producción no sirven. */
  DEMO_ADMIN: {
    email: "admin@patos.app",
    password: "Pato-Bravo-2026-7Qk9",
  },
};

export const hasBackend = () =>
  Boolean(CONFIG.SUPABASE_URL && CONFIG.SUPABASE_ANON_KEY);
