import { SUPABASE_CONFIG } from '../config/supabaseConfig.js';

let clientInstance = null;
let loadPromise = null;

/**
 * Lazily loads the pinned @supabase/supabase-js ESM client.
 * Returns null when offline before the CDN bundle is cached so local-first mode never blocks.
 */
export async function getSupabaseClient() {
  if (clientInstance) return clientInstance;
  if (loadPromise) return loadPromise;

  loadPromise = (async () => {
    try {
      const mod = await import(SUPABASE_CONFIG.ESM_SDK_URL);
      if (typeof mod?.createClient !== 'function') {
        throw new Error('Invalid Supabase SDK module');
      }
      clientInstance = mod.createClient(
        SUPABASE_CONFIG.URL,
        SUPABASE_CONFIG.PUBLISHABLE_KEY,
        {
          auth: {
            persistSession: true,
            autoRefreshToken: true,
            detectSessionInUrl: true,
          },
        }
      );
      return clientInstance;
    } catch {
      loadPromise = null;
      return null;
    }
  })();

  return loadPromise;
}
