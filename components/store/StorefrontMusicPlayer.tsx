'use client';
import { useState, useEffect, useRef, useCallback } from 'react';
import { usePathname } from 'next/navigation';
import { Play, Pause, SkipForward, Volume2, VolumeX, Music } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useStoreTheme } from '@/context/StoreThemeContext';
import {
  StoreMusicConfig,
  StoreMusicTrack,
  DEFAULT_MUSIC_CONFIG,
  getStoreMusicConfig,
  getEffectiveTracks,
} from '@/lib/storeMusic';

export default function StorefrontMusicPlayer() {
  const pathname = usePathname();
  const { currentTheme } = useStoreTheme();

  const isStorefrontRoute =
    pathname === '/' || pathname.startsWith('/tienda');

  const [config, setConfig] = useState<StoreMusicConfig>(DEFAULT_MUSIC_CONFIG);
  const [tracks, setTracks] = useState<StoreMusicTrack[]>([]);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [awaitingGesture, setAwaitingGesture] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const userPausedRef = useRef(false);
  const lastLoadedSrcRef = useRef<string>('');
  const tracksRef = useRef<StoreMusicTrack[]>([]);
  const configRef = useRef<StoreMusicConfig>(DEFAULT_MUSIC_CONFIG);

  tracksRef.current = tracks;
  configRef.current = config;

  const refreshConfig = useCallback(async () => {
    const loaded = await getStoreMusicConfig();
    setConfig(loaded);
    const effective = getEffectiveTracks(loaded);
    setTracks(effective);

    if (effective.length > 0) {
      const preferredIdx = loaded.active_track_id
        ? effective.findIndex(t => t.id === loaded.active_track_id)
        : 0;
      setCurrentIdx(preferredIdx >= 0 ? preferredIdx : 0);
    } else {
      setCurrentIdx(0);
    }
  }, []);

  // Carga inicial + suscripción Realtime + eventos locales
  useEffect(() => {
    refreshConfig();

    const channel = supabase
      .channel('store_music_realtime')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'ticket_settings' },
        () => {
          refreshConfig();
        }
      )
      .subscribe();

    const onLocalUpdate = () => {
      userPausedRef.current = false;
      refreshConfig();
    };

    window.addEventListener('ingenium_store_music_updated', onLocalUpdate);

    return () => {
      supabase.removeChannel(channel);
      window.removeEventListener('ingenium_store_music_updated', onLocalUpdate);
    };
  }, [refreshConfig]);

  // Pausar si sale de las rutas de la tienda hacia el POS interno
  useEffect(() => {
    if (!isStorefrontRoute && audioRef.current) {
      audioRef.current.pause();
      setIsPlaying(false);
    }
  }, [isStorefrontRoute]);

  const currentTrack = tracks[currentIdx] || null;

  const tryPlay = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio || !isStorefrontRoute || !configRef.current.enabled) return;

    try {
      audio.volume = isMuted ? 0 : configRef.current.volume;
      await audio.play();
      setIsPlaying(true);
      setAwaitingGesture(false);
    } catch {
      // Bloqueado por política de autoplay hasta primer toque del visitante
      setIsPlaying(false);
      setAwaitingGesture(true);
    }
  }, [isMuted, isStorefrontRoute]);

  // Sincronizar fuente de audio cuando cambia la pista o el estado global
  useEffect(() => {
    if (!isStorefrontRoute || !config.enabled || !currentTrack) {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.src = '';
        lastLoadedSrcRef.current = '';
      }
      setIsPlaying(false);
      setAwaitingGesture(false);
      return;
    }

    if (!audioRef.current) {
      audioRef.current = new Audio();
      audioRef.current.preload = 'auto';
    }

    const audio = audioRef.current;
    audio.volume = isMuted ? 0 : config.volume;
    audio.loop = tracks.length === 1;

    const handleEnded = () => {
      const list = tracksRef.current;
      if (list.length > 1) {
        setCurrentIdx(prev => (prev + 1) % list.length);
      } else if (audio) {
        audio.currentTime = 0;
        audio.play().catch(() => {});
      }
    };

    audio.onended = handleEnded;

    if (lastLoadedSrcRef.current !== currentTrack.audio_src) {
      lastLoadedSrcRef.current = currentTrack.audio_src;
      audio.src = currentTrack.audio_src;
      if (config.autoplay && !userPausedRef.current) {
        tryPlay();
      }
    } else if (config.autoplay && !userPausedRef.current && audio.paused) {
      tryPlay();
    }
  }, [config.enabled, config.autoplay, config.volume, currentTrack, tracks.length, isStorefrontRoute, isMuted, tryPlay]);

  // Actualizar volumen o silencio en caliente
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = isMuted ? 0 : config.volume;
    }
  }, [config.volume, isMuted]);

  // Auto-arrancar en el primer toque/clic del usuario si el navegador bloqueó autoplay inicial
  useEffect(() => {
    if (!isStorefrontRoute || !config.enabled || !config.autoplay || !awaitingGesture || userPausedRef.current) {
      return;
    }

    const unlockAndPlay = () => {
      if (!userPausedRef.current) {
        tryPlay();
      }
    };

    document.addEventListener('pointerdown', unlockAndPlay, { once: true, capture: true });
    document.addEventListener('keydown', unlockAndPlay, { once: true, capture: true });

    return () => {
      document.removeEventListener('pointerdown', unlockAndPlay, { capture: true });
      document.removeEventListener('keydown', unlockAndPlay, { capture: true });
    };
  }, [isStorefrontRoute, config.enabled, config.autoplay, awaitingGesture, tryPlay]);

  // Limpiar audio al desmontar completamente
  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.src = '';
        audioRef.current = null;
      }
    };
  }, []);

  if (!isStorefrontRoute || !config.enabled || !currentTrack) {
    return null;
  }

  const handleTogglePlay = () => {
    const audio = audioRef.current;
    if (!audio) return;

    if (isPlaying) {
      userPausedRef.current = true;
      audio.pause();
      setIsPlaying(false);
    } else {
      userPausedRef.current = false;
      tryPlay();
    }
  };

  const handleNextTrack = () => {
    if (tracks.length <= 1) return;
    userPausedRef.current = false;
    setCurrentIdx(prev => (prev + 1) % tracks.length);
  };

  return (
    <div className="fixed bottom-3 left-3 sm:bottom-5 sm:left-5 z-40 max-w-[235px] sm:max-w-[280px] animate-fade-in">
      <div
        style={{
          backgroundColor: currentTheme.headerBg || 'rgba(13, 27, 42, 0.92)',
          borderColor: currentTheme.headerBorder || 'rgba(59, 130, 246, 0.35)',
          boxShadow: `0 8px 24px rgba(0,0,0,0.35), 0 0 14px ${currentTheme.glowShadow}`,
        }}
        className="backdrop-blur-md border rounded-full px-2 py-1.5 sm:px-2.5 sm:py-1.5 flex items-center gap-2 text-white shadow-2xl"
      >
        {/* Play / Pause Button */}
        <button
          type="button"
          data-sound="pop"
          onClick={handleTogglePlay}
          style={{ backgroundColor: currentTheme.accentColor }}
          className="w-8 h-8 rounded-full flex items-center justify-center text-white shrink-0 shadow-sm hover:brightness-110 active:scale-95 transition cursor-pointer relative"
          title={isPlaying ? 'Pausar música ambiental' : 'Reproducir música ambiental'}
        >
          {isPlaying ? (
            <Pause size={13} />
          ) : (
            <Play size={13} className="ml-0.5" />
          )}
          {isPlaying && (
            <span
              style={{ borderColor: currentTheme.accentColor }}
              className="absolute inset-0 rounded-full border-2 animate-ping opacity-40 pointer-events-none"
            />
          )}
        </button>

        {/* Track Title & Status */}
        <div className="min-w-0 flex-1 pr-0.5">
          <div className="flex items-center gap-1">
            <Music size={10} className="text-amber-300 shrink-0" />
            <p className="text-[10.5px] sm:text-[11px] font-bold text-white truncate leading-tight">
              {currentTrack.title}
            </p>
          </div>
          <p className="text-[9px] text-white/70 truncate leading-tight">
            {isPlaying
              ? 'Ambientación en vivo'
              : awaitingGesture
              ? 'Toca ▶ para escuchar'
              : 'Música en pausa'}
          </p>
        </div>

        {/* Next track if playlist has 2+ tracks */}
        {tracks.length > 1 && (
          <button
            type="button"
            data-sound="pop"
            onClick={handleNextTrack}
            className="p-1.5 rounded-full hover:bg-white/15 text-white/80 hover:text-white transition cursor-pointer shrink-0"
            title="Siguiente canción"
          >
            <SkipForward size={13} />
          </button>
        )}

        {/* Mute / Unmute */}
        <button
          type="button"
          data-sound="pop"
          onClick={() => setIsMuted(m => !m)}
          className="p-1.5 rounded-full hover:bg-white/15 text-white/80 hover:text-white transition cursor-pointer shrink-0"
          title={isMuted ? 'Activar volumen' : 'Silenciar música'}
        >
          {isMuted ? <VolumeX size={13} className="text-red-300" /> : <Volume2 size={13} />}
        </button>
      </div>
    </div>
  );
}
