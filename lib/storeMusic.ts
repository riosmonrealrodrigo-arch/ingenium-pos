import { supabase } from '@/lib/supabase';

export interface StoreMusicTrack {
  id: string;
  title: string;
  artist?: string;
  source_type: 'upload' | 'url';
  audio_src: string; // data:audio/...;base64,... o URL pública directa
  mime_type?: string;
  size_bytes?: number;
  duration_sec?: number;
  active: boolean;
  created_at: string;
}

export type StoreMusicPlayMode = 'single_loop' | 'playlist_loop';

export interface StoreMusicConfig {
  enabled: boolean;
  autoplay: boolean;
  play_mode: StoreMusicPlayMode;
  active_track_id: string | null;
  volume: number; // 0.05 - 1.0
  updated_at: string;
  tracks: StoreMusicTrack[];
}

export const STORE_MUSIC_START = '<<<STORE_MUSIC_CONFIG_START>>>';
export const STORE_MUSIC_END = '<<<STORE_MUSIC_CONFIG_END>>>';
export const MAX_UPLOAD_TOTAL_BYTES = 7.5 * 1024 * 1024; // ~7.5 MB total base64 para sincronizar seguro en Supabase

const IDB_NAME = 'ingenium_store_music_db';
const IDB_STORE = 'music_config';
const IDB_KEY = 'current_config';
const META_LS_KEY = 'ingenium_store_music_meta';

export const DEFAULT_MUSIC_CONFIG: StoreMusicConfig = {
  enabled: false,
  autoplay: true,
  play_mode: 'single_loop',
  active_track_id: null,
  volume: 0.35,
  updated_at: new Date(0).toISOString(),
  tracks: [],
};

// --- IndexedDB helpers para guardar audio grande offline/caché sin llenar localStorage ---
function openMusicDB(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) return Promise.resolve(null);
  return new Promise(resolve => {
    try {
      const req = window.indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function readCachedMusicConfig(): Promise<StoreMusicConfig | null> {
  try {
    const db = await openMusicDB();
    if (!db) return null;
    return await new Promise(resolve => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(IDB_KEY);
      req.onsuccess = () => {
        resolve(req.result ? normalizeMusicConfig(req.result) : null);
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

async function writeCachedMusicConfig(config: StoreMusicConfig): Promise<void> {
  if (typeof window !== 'undefined') {
    try {
      // Guardar metadatos livianos en localStorage
      localStorage.setItem(
        META_LS_KEY,
        JSON.stringify({
          enabled: config.enabled,
          autoplay: config.autoplay,
          play_mode: config.play_mode,
          active_track_id: config.active_track_id,
          volume: config.volume,
          updated_at: config.updated_at,
          track_count: config.tracks.length,
        })
      );
    } catch {
      // ignore
    }
  }

  try {
    const db = await openMusicDB();
    if (!db) return;
    await new Promise<void>(resolve => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.put(config, IDB_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore
  }
}

function normalizeMusicConfig(raw: any): StoreMusicConfig {
  if (!raw || typeof raw !== 'object') return DEFAULT_MUSIC_CONFIG;
  const tracks: StoreMusicTrack[] = Array.isArray(raw.tracks)
    ? raw.tracks.filter((t: any) => t && typeof t.id === 'string' && typeof t.audio_src === 'string')
    : [];

  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : false,
    autoplay: typeof raw.autoplay === 'boolean' ? raw.autoplay : true,
    play_mode: raw.play_mode === 'playlist_loop' ? 'playlist_loop' : 'single_loop',
    active_track_id: typeof raw.active_track_id === 'string' ? raw.active_track_id : null,
    volume:
      typeof raw.volume === 'number' && !isNaN(raw.volume)
        ? Math.min(1, Math.max(0.05, raw.volume))
        : 0.35,
    updated_at: typeof raw.updated_at === 'string' ? raw.updated_at : new Date().toISOString(),
    tracks,
  };
}

/**
 * Lee la configuración de música desde Supabase (ticket_settings.logo_url),
 * sincroniza caché local y retorna el resultado normalizado.
 */
export async function getStoreMusicConfig(): Promise<StoreMusicConfig> {
  try {
    const { data, error } = await supabase
      .from('ticket_settings')
      .select('logo_url')
      .limit(1);

    if (!error && data && data.length > 0 && data[0].logo_url) {
      const text = data[0].logo_url;
      const startIdx = text.indexOf(STORE_MUSIC_START);
      const endIdx = text.indexOf(STORE_MUSIC_END);

      if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
        const jsonStr = text.substring(startIdx + STORE_MUSIC_START.length, endIdx).trim();
        try {
          const parsed = JSON.parse(jsonStr);
          const config = normalizeMusicConfig(parsed);
          await writeCachedMusicConfig(config);
          return config;
        } catch (parseErr) {
          console.warn('Error al parsear música desde Supabase:', parseErr);
        }
      }
    }
  } catch (err) {
    console.warn('Error de conexión a Supabase para música:', err);
  }

  const cached = await readCachedMusicConfig();
  return cached || DEFAULT_MUSIC_CONFIG;
}

/**
 * Calcula el peso en bytes aproximado del JSON de música que se enviará a Supabase.
 */
export function estimateMusicPayloadBytes(config: StoreMusicConfig): number {
  try {
    return new Blob([JSON.stringify(config)]).size;
  } catch {
    return JSON.stringify(config).length;
  }
}

/**
 * Guarda la configuración y pistas de música en Supabase y caché local,
 * preservando cualquier URL previa ajena al bloque de música.
 */
export async function saveStoreMusicConfig(
  config: StoreMusicConfig
): Promise<{ ok: boolean; error?: string }> {
  const updatedConfig: StoreMusicConfig = {
    ...normalizeMusicConfig(config),
    updated_at: new Date().toISOString(),
  };

  const payloadBytes = estimateMusicPayloadBytes(updatedConfig);
  if (payloadBytes > MAX_UPLOAD_TOTAL_BYTES) {
    const mb = (payloadBytes / (1024 * 1024)).toFixed(2);
    return {
      ok: false,
      error: `El peso total de las pistas subidas (${mb} MB) supera el máximo permitido de 7.5 MB para archivos directos. Elimina alguna pista pesada o agrégala como enlace URL.`,
    };
  }

  // 1. Guardar en caché local primero y notificar al navegador
  await writeCachedMusicConfig(updatedConfig);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('ingenium_store_music_updated', { detail: updatedConfig }));
  }

  // 2. Sincronizar con Supabase
  try {
    const { data: existing, error: fetchErr } = await supabase
      .from('ticket_settings')
      .select('id, logo_url')
      .limit(1);

    if (fetchErr) {
      return { ok: false, error: `No se pudo leer configuración remota: ${fetchErr.message}` };
    }

    const payload = `${STORE_MUSIC_START}\n${JSON.stringify(updatedConfig)}\n${STORE_MUSIC_END}`;

    if (existing && existing.length > 0) {
      const current = existing[0].logo_url || '';
      const cleanRegex = new RegExp(`${STORE_MUSIC_START}[\\s\\S]*?${STORE_MUSIC_END}\\s*`, 'g');
      const cleaned = current.replace(cleanRegex, '').trim();
      const nextVal = cleaned ? `${cleaned}\n${payload}` : payload;

      const { error: updateErr } = await supabase
        .from('ticket_settings')
        .update({ logo_url: nextVal })
        .eq('id', existing[0].id);

      if (updateErr) {
        return { ok: false, error: `Error al guardar en Supabase: ${updateErr.message}` };
      }
    } else {
      const { error: insertErr } = await supabase.from('ticket_settings').insert({
        business_id: '0cb52988-c60c-4b2b-bdba-8cb103434d0d',
        business_name: 'INGENIUM MOBILE',
        logo_url: payload,
        warranty_note: 'Garantía oficial INGENIUM MOBILE',
        repair_terms: 'Términos de servicio técnico garantizado.',
      });

      if (insertErr) {
        return { ok: false, error: `Error al crear registro en Supabase: ${insertErr.message}` };
      }
    }

    return { ok: true };
  } catch (err: any) {
    return {
      ok: false,
      error: err?.message || 'Error de red al guardar música en la nube.',
    };
  }
}

/**
 * Convierte un archivo de audio local (MP3, WAV, M4A, OGG, etc.) a Data URL y detecta duración.
 */
export function readAudioFileAsDataUrl(file: File): Promise<{
  dataUrl: string;
  durationSec?: number;
  mimeType: string;
  sizeBytes: number;
}> {
  return new Promise((resolve, reject) => {
    if (file.size > 6.5 * 1024 * 1024) {
      reject(
        new Error(
          `El archivo "${file.name}" pesa ${(file.size / (1024 * 1024)).toFixed(1)} MB. Para subirlo directo desde la página debe pesar máximo 6 MB (o usa un enlace URL directo).`
        )
      );
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      if (!dataUrl.startsWith('data:audio') && !dataUrl.startsWith('data:video/webm') && !dataUrl.startsWith('data:application/ogg')) {
        // Algunos móviles devuelven data:application/octet-stream para m4a/mp3; permitimos si la extensión es audio válida
        const extOk = /\.(mp3|wav|ogg|m4a|aac|flac|webm|opus)$/i.test(file.name);
        if (!extOk) {
          reject(new Error('El archivo seleccionado no parece ser un formato de audio válido (MP3, WAV, M4A, OGG).'));
          return;
        }
      }

      // Intentar obtener duración real con Audio en memoria
      let settled = false;
      const finish = (durationSec?: number) => {
        if (settled) return;
        settled = true;
        resolve({
          dataUrl,
          durationSec,
          mimeType: file.type || 'audio/mpeg',
          sizeBytes: dataUrl.length,
        });
      };

      try {
        const audio = new Audio();
        audio.preload = 'metadata';
        audio.onloadedmetadata = () => {
          const d = isFinite(audio.duration) ? Math.round(audio.duration) : undefined;
          finish(d);
        };
        audio.onerror = () => finish(undefined);
        audio.src = dataUrl;
        setTimeout(() => finish(undefined), 2500);
      } catch {
        finish(undefined);
      }
    };
    reader.onerror = () => reject(new Error('No se pudo leer el archivo de audio seleccionado.'));
    reader.readAsDataURL(file);
  });
}

export function formatDuration(seconds?: number): string {
  if (!seconds || !isFinite(seconds) || seconds <= 0) return '--:--';
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

export function getEffectiveTracks(config: StoreMusicConfig): StoreMusicTrack[] {
  if (!config.enabled || config.tracks.length === 0) return [];
  const active = config.tracks.filter(t => t.active);
  if (config.play_mode === 'single_loop') {
    const chosen =
      config.tracks.find(t => t.id === config.active_track_id) ||
      active[0] ||
      config.tracks[0];
    return chosen ? [chosen] : [];
  }
  return active.length > 0 ? active : config.tracks;
}
