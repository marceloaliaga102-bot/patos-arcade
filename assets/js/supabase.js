/* Cliente Supabase cargado por CDN, sin build step. */

import { CONFIG, hasBackend } from "./config.js";

let clientPromise = null;

async function loadSdk() {
  const sources = [
    "https://esm.sh/@supabase/supabase-js@2.45.4",
    "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm",
  ];
  let lastError;
  for (const src of sources) {
    try {
      return await import(src);
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError;
}

export async function getClient() {
  if (!hasBackend()) return null;
  if (!clientPromise) {
    clientPromise = (async () => {
      const { createClient } = await loadSdk();
      return createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: false,
          storageKey: "patos.auth",
        },
      });
    })().catch((err) => {
      console.error("[patos] no se pudo cargar Supabase:", err);
      clientPromise = null;
      return null;
    });
  }
  return clientPromise;
}

export async function backendLabel() {
  if (!hasBackend()) return "local";
  const client = await getClient();
  return client ? "online" : "local";
}
