'use client';
import { useState, useEffect, useRef } from 'react';
import {
  Music,
  Upload,
  Link2,
  Play,
  Pause,
  Trash2,
  Check,
  X,
  Volume2,
  Sparkles,
  Power,
  Loader2,
  Repeat,
  ListMusic,
  Edit2,
  AlertCircle,
  Radio,
} from 'lucide-react';
import {
  StoreMusicConfig,
  StoreMusicTrack,
  DEFAULT_MUSIC_CONFIG,
  MAX_UPLOAD_TOTAL_BYTES,
  getStoreMusicConfig,
  saveStoreMusicConfig,
  readAudioFileAsDataUrl,
  estimateMusicPayloadBytes,
  formatDuration,
} from '@/lib/storeMusic';

interface StoreMusicManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onMusicUpdated?: () => void;
}

export default function StoreMusicManagerModal({
  isOpen,
  onClose,
  onMusicUpdated,
}: StoreMusicManagerModalProps) {
  const [config, setConfig] = useState<StoreMusicConfig>(DEFAULT_MUSIC_CONFIG);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Añadir por URL
  const [showUrlForm, setShowUrlForm] = useState(false);
  const [urlTitle, setUrlTitle] = useState('');
  const [urlArtist, setUrlArtist] = useState('');
  const [urlLink, setUrlLink] = useState('');

  // Editar título inline
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');

  // Reproductor de vista previa dentro del modal
  const [previewTrackId, setPreviewTrackId] = useState<string | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      setLoading(true);
      setFeedback(null);
      getStoreMusicConfig().then(loaded => {
        setConfig(loaded);
        setLoading(false);
      });
    } else {
      stopPreview();
    }
    return () => {
      stopPreview();
    };
  }, [isOpen]);

  const stopPreview = () => {
    if (previewAudioRef.current) {
      previewAudioRef.current.pause();
      previewAudioRef.current.src = '';
      previewAudioRef.current = null;
    }
    setPreviewTrackId(null);
  };

  if (!isOpen) return null;

  const showMessage = (type: 'success' | 'error', text: string) => {
    setFeedback({ type, text });
    if (type === 'success') {
      setTimeout(() => {
        setFeedback(prev => (prev?.text === text ? null : prev));
      }, 4000);
    }
  };

  const handleTogglePreview = (track: StoreMusicTrack) => {
    if (previewTrackId === track.id) {
      stopPreview();
      return;
    }

    stopPreview();
    try {
      const audio = new Audio(track.audio_src);
      audio.volume = config.volume;
      audio.onended = () => setPreviewTrackId(null);
      audio.onerror = () => {
        setPreviewTrackId(null);
        showMessage('error', `No se pudo reproducir "${track.title}". Verifica que el archivo o enlace de audio sea válido.`);
      };
      previewAudioRef.current = audio;
      setPreviewTrackId(track.id);
      audio.play().catch(() => {
        setPreviewTrackId(null);
        showMessage('error', `El navegador bloqueó la vista previa de "${track.title}". Intenta de nuevo.`);
      });
    } catch {
      showMessage('error', 'Error al cargar la vista previa de audio.');
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    setUploading(true);
    setFeedback(null);
    const addedTracks: StoreMusicTrack[] = [];
    const errors: string[] = [];

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      try {
        const res = await readAudioFileAsDataUrl(file);
        const cleanName = file.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').trim();
        const newTrack: StoreMusicTrack = {
          id: `trk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          title: cleanName || 'Pista sin título',
          artist: 'Subida desde dispositivo',
          source_type: 'upload',
          audio_src: res.dataUrl,
          mime_type: res.mimeType,
          size_bytes: res.sizeBytes,
          duration_sec: res.durationSec,
          active: true,
          created_at: new Date().toISOString(),
        };
        addedTracks.push(newTrack);
      } catch (err: any) {
        errors.push(err?.message || `Error con ${file.name}`);
      }
    }

    if (addedTracks.length > 0) {
      setConfig(prev => {
        const nextTracks = [...prev.tracks, ...addedTracks];
        const nextConfig: StoreMusicConfig = {
          ...prev,
          enabled: true, // Activar automáticamente al cargar la primera música si estaba apagada
          active_track_id: prev.active_track_id || addedTracks[0].id,
          tracks: nextTracks,
        };
        const bytes = estimateMusicPayloadBytes(nextConfig);
        if (bytes > MAX_UPLOAD_TOTAL_BYTES) {
          errors.push(
            `El total superaría el límite de 7.5 MB (${(bytes / (1024 * 1024)).toFixed(2)} MB). Elimina otra canción o agrégala como enlace URL.`
          );
          return prev;
        }
        return nextConfig;
      });
    }

    if (errors.length > 0) {
      showMessage('error', errors.join(' '));
    } else if (addedTracks.length > 0) {
      showMessage(
        'success',
        addedTracks.length === 1
          ? `Canción "${addedTracks[0].title}" cargada. Dale en "Guardar e Implementar" para aplicarla en tu tienda.`
          : `${addedTracks.length} canciones cargadas. Dale en "Guardar e Implementar" para aplicarlas.`
      );
    }

    setUploading(false);
    e.target.value = '';
  };

  const handleAddUrlTrack = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedUrl = urlLink.trim();
    const trimmedTitle = urlTitle.trim();

    if (!trimmedUrl || !trimmedTitle) {
      showMessage('error', 'Ingresa un nombre y la URL directa del audio (MP3, WAV, OGG, etc.).');
      return;
    }

    const newTrack: StoreMusicTrack = {
      id: `trk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: trimmedTitle,
      artist: urlArtist.trim() || 'Enlace web',
      source_type: 'url',
      audio_src: trimmedUrl,
      active: true,
      created_at: new Date().toISOString(),
    };

    setConfig(prev => ({
      ...prev,
      enabled: true,
      active_track_id: prev.active_track_id || newTrack.id,
      tracks: [...prev.tracks, newTrack],
    }));

    setUrlTitle('');
    setUrlArtist('');
    setUrlLink('');
    setShowUrlForm(false);
    showMessage('success', `"${trimmedTitle}" agregada a tu lista. Presiona "Guardar e Implementar" para activarla en la tienda.`);
  };

  const handleSelectActiveTrack = (trackId: string) => {
    setConfig(prev => ({
      ...prev,
      active_track_id: trackId,
      tracks: prev.tracks.map(t => (t.id === trackId ? { ...t, active: true } : t)),
    }));
  };

  const handleToggleTrackInPlaylist = (trackId: string) => {
    setConfig(prev => ({
      ...prev,
      tracks: prev.tracks.map(t => (t.id === trackId ? { ...t, active: !t.active } : t)),
    }));
  };

  const handleDeleteTrack = (trackId: string) => {
    if (!confirm('¿Eliminar esta canción de tu biblioteca?')) return;
    if (previewTrackId === trackId) stopPreview();

    setConfig(prev => {
      const remaining = prev.tracks.filter(t => t.id !== trackId);
      const nextActiveId =
        prev.active_track_id === trackId ? remaining[0]?.id || null : prev.active_track_id;
      return {
        ...prev,
        active_track_id: nextActiveId,
        enabled: remaining.length === 0 ? false : prev.enabled,
        tracks: remaining,
      };
    });
  };

  const handleSaveRename = (trackId: string) => {
    const clean = editingTitle.trim();
    if (clean) {
      setConfig(prev => ({
        ...prev,
        tracks: prev.tracks.map(t => (t.id === trackId ? { ...t, title: clean } : t)),
      }));
    }
    setEditingId(null);
    setEditingTitle('');
  };

  const handleToggleGlobal = async () => {
    const nextEnabled = !config.enabled;
    if (nextEnabled && config.tracks.length === 0) {
      showMessage('error', 'Primero sube o agrega al menos una canción de tu elección.');
      return;
    }

    const nextConfig: StoreMusicConfig = {
      ...config,
      enabled: nextEnabled,
      active_track_id: config.active_track_id || config.tracks[0]?.id || null,
    };

    setConfig(nextConfig);
    setSaving(true);
    const res = await saveStoreMusicConfig(nextConfig);
    setSaving(false);

    if (!res.ok) {
      showMessage('error', res.error || 'Error al guardar estado de música.');
      return;
    }

    if (onMusicUpdated) onMusicUpdated();
    showMessage(
      'success',
      nextEnabled
        ? '¡Música ambiental ACTIVADA e implementada en la tienda web!'
        : 'Música ambiental DESACTIVADA de la tienda web.'
    );
  };

  const handleSaveAll = async () => {
    stopPreview();
    setSaving(true);
    setFeedback(null);

    const toSave: StoreMusicConfig = {
      ...config,
      active_track_id: config.active_track_id || config.tracks[0]?.id || null,
    };

    const res = await saveStoreMusicConfig(toSave);
    setSaving(false);

    if (!res.ok) {
      showMessage('error', res.error || 'Error al guardar la música en la nube.');
      return;
    }

    if (onMusicUpdated) onMusicUpdated();
    showMessage('success', '¡Música implementada y sincronizada en tu Tienda Web!');
  };

  const usedBytes = estimateMusicPayloadBytes(config);
  const usedMb = (usedBytes / (1024 * 1024)).toFixed(2);
  const maxMb = (MAX_UPLOAD_TOTAL_BYTES / (1024 * 1024)).toFixed(1);
  const usagePct = Math.min(100, Math.round((usedBytes / MAX_UPLOAD_TOTAL_BYTES) * 100));

  return (
    <div className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-fade-in">
      <div className="bg-white rounded-3xl max-w-2xl w-full p-4 sm:p-6 shadow-2xl border border-gray-100 max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-gray-100 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-violet-600 to-cyan-500 text-white flex items-center justify-center shadow-md shrink-0">
              <Music size={20} />
            </div>
            <div>
              <h3 className="font-black text-gray-900 text-base leading-tight">
                Música Ambiental de la Tienda Web
              </h3>
              <p className="text-xs text-gray-500">
                Carga las canciones que tú elijas para ambientar tu página web
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              stopPreview();
              onClose();
            }}
            className="p-1.5 text-gray-400 hover:text-gray-700 rounded-xl hover:bg-gray-100 transition cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        {/* Feedback Alert */}
        {feedback && (
          <div
            className={`mt-3 p-3 rounded-xl text-xs font-bold flex items-start gap-2 shrink-0 border ${
              feedback.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}
          >
            {feedback.type === 'success' ? (
              <Check size={16} className="shrink-0 mt-0.5 text-emerald-600" />
            ) : (
              <AlertCircle size={16} className="shrink-0 mt-0.5 text-red-600" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}

        {loading ? (
          <div className="py-16 flex flex-col items-center justify-center text-gray-400 gap-2">
            <Loader2 size={28} className="animate-spin text-violet-600" />
            <p className="text-xs font-semibold">Cargando tu biblioteca de música...</p>
          </div>
        ) : (
          <div className="overflow-y-auto flex-1 mt-3 space-y-4 pr-0.5">
            {/* Interruptor Maestro */}
            <div
              className={`p-3.5 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition ${
                config.enabled
                  ? 'bg-gradient-to-r from-emerald-50 to-teal-50 border-emerald-200'
                  : 'bg-gray-50 border-gray-200'
              }`}
            >
              <div className="flex items-center gap-2.5">
                <div
                  className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                    config.enabled ? 'bg-emerald-600 text-white' : 'bg-gray-300 text-gray-600'
                  }`}
                >
                  <Radio size={18} className={config.enabled ? 'animate-pulse' : ''} />
                </div>
                <div>
                  <p className="text-xs font-black text-gray-900">
                    {config.enabled
                      ? 'Música Ambiental ACTIVADA en Tienda'
                      : 'Música Ambiental DESACTIVADA'}
                  </p>
                  <p className="text-[11px] text-gray-600">
                    {config.enabled
                      ? 'Los clientes escucharán tu música al navegar por la página y tienda.'
                      : 'Actívala cuando quieras que suene la canción que elegiste.'}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={handleToggleGlobal}
                disabled={saving}
                className={`px-3.5 py-2 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 transition cursor-pointer shrink-0 shadow-xs ${
                  config.enabled
                    ? 'bg-red-100 hover:bg-red-200 text-red-700 border border-red-200'
                    : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                }`}
              >
                <Power size={14} />
                {config.enabled ? 'Apagar Música' : 'Activar Música'}
              </button>
            </div>

            {/* Zona de Carga de Música Propia */}
            <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-black text-gray-900 flex items-center gap-1.5">
                    <Sparkles size={13} className="text-violet-600" />
                    Cargar Tu Propia Música desde la Página
                  </h4>
                  <p className="text-[11px] text-gray-500">
                    Sube archivos MP3, M4A, WAV u OGG desde tu equipo o agrega un enlace directo.
                  </p>
                </div>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white border border-gray-200 text-gray-600">
                  Espacio nube: {usedMb} / {maxMb} MB ({usagePct}%)
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="audio/*,.mp3,.wav,.ogg,.m4a,.aac,.webm"
                  multiple
                  onChange={handleFileUpload}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploading}
                  className="flex-1 sm:flex-none px-4 py-2.5 bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-700 hover:to-indigo-700 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-2 shadow-sm transition cursor-pointer disabled:opacity-60"
                >
                  {uploading ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
                  {uploading ? 'Cargando audio...' : 'Subir Canción (MP3 / Audio)'}
                </button>

                <button
                  type="button"
                  onClick={() => setShowUrlForm(v => !v)}
                  className="flex-1 sm:flex-none px-3.5 py-2.5 bg-white hover:bg-gray-100 text-gray-700 border border-gray-300 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer"
                >
                  <Link2 size={14} className="text-blue-600" />
                  {showUrlForm ? 'Cerrar enlace' : 'Agregar por Enlace URL'}
                </button>
              </div>

              {showUrlForm && (
                <form
                  onSubmit={handleAddUrlTrack}
                  className="p-3 bg-white rounded-xl border border-blue-200 space-y-2.5 animate-fade-in"
                >
                  <p className="text-[11px] font-bold text-blue-900">
                    Pegar enlace directo de audio (.mp3, .ogg, .wav — sin límite de peso)
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      placeholder="Nombre de la canción *"
                      value={urlTitle}
                      onChange={e => setUrlTitle(e.target.value)}
                      className="px-3 py-2 border border-gray-200 rounded-lg text-xs outline-none focus:ring-2 focus:ring-violet-500"
                      required
                    />
                    <input
                      type="text"
                      placeholder="Artista o descripción (opcional)"
                      value={urlArtist}
                      onChange={e => setUrlArtist(e.target.value)}
                      className="px-3 py-2 border border-gray-200 rounded-lg text-xs outline-none focus:ring-2 focus:ring-violet-500"
                    />
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="url"
                      placeholder="https://.../mi-cancion.mp3"
                      value={urlLink}
                      onChange={e => setUrlLink(e.target.value)}
                      className="flex-1 px-3 py-2 border border-gray-200 rounded-lg text-xs outline-none focus:ring-2 focus:ring-violet-500"
                      required
                    />
                    <button
                      type="submit"
                      className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-bold cursor-pointer shrink-0"
                    >
                      Añadir
                    </button>
                  </div>
                </form>
              )}
            </div>

            {/* Biblioteca de Canciones Cargadas */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-black text-gray-800 uppercase tracking-wider">
                  Tus Canciones ({config.tracks.length})
                </h4>
                {config.tracks.length > 0 && (
                  <span className="text-[10.5px] text-gray-500">
                    Elige cuál canción implementar en tu tienda
                  </span>
                )}
              </div>

              {config.tracks.length === 0 ? (
                <div className="text-center py-8 border-2 border-dashed border-gray-200 rounded-2xl bg-gray-50/70">
                  <Music size={32} className="mx-auto text-gray-300 mb-2" />
                  <p className="text-xs font-bold text-gray-600">Aún no has cargado ninguna canción</p>
                  <p className="text-[11px] text-gray-400 mt-0.5 max-w-sm mx-auto">
                    Haz clic en <strong>"Subir Canción (MP3 / Audio)"</strong> para elegir música desde tu computadora o celular.
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  {config.tracks.map(track => {
                    const isSelected = config.active_track_id === track.id;
                    const isPreviewing = previewTrackId === track.id;

                    return (
                      <div
                        key={track.id}
                        className={`p-3 rounded-2xl border transition flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                          isSelected
                            ? 'bg-violet-50/80 border-violet-300 shadow-xs'
                            : 'bg-white border-gray-200 hover:border-gray-300'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          {/* Botón Play Preview */}
                          <button
                            type="button"
                            onClick={() => handleTogglePreview(track)}
                            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 transition cursor-pointer ${
                              isPreviewing
                                ? 'bg-violet-600 text-white shadow-sm'
                                : 'bg-gray-100 hover:bg-violet-100 text-gray-700 hover:text-violet-700'
                            }`}
                            title={isPreviewing ? 'Pausar vista previa' : 'Escuchar vista previa'}
                          >
                            {isPreviewing ? <Pause size={15} /> : <Play size={15} className="ml-0.5" />}
                          </button>

                          <div className="min-w-0 flex-1">
                            {editingId === track.id ? (
                              <div className="flex items-center gap-1.5">
                                <input
                                  type="text"
                                  value={editingTitle}
                                  onChange={e => setEditingTitle(e.target.value)}
                                  onKeyDown={e => {
                                    if (e.key === 'Enter') handleSaveRename(track.id);
                                    if (e.key === 'Escape') setEditingId(null);
                                  }}
                                  autoFocus
                                  className="px-2 py-1 text-xs border border-violet-300 rounded-lg outline-none flex-1 min-w-0"
                                />
                                <button
                                  type="button"
                                  onClick={() => handleSaveRename(track.id)}
                                  className="p-1 bg-emerald-600 text-white rounded-lg cursor-pointer"
                                >
                                  <Check size={12} />
                                </button>
                              </div>
                            ) : (
                              <div className="flex items-center gap-1.5">
                                <p className="font-bold text-xs text-gray-900 truncate">
                                  {track.title}
                                </p>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingId(track.id);
                                    setEditingTitle(track.title);
                                  }}
                                  className="text-gray-400 hover:text-violet-600 p-0.5 cursor-pointer"
                                  title="Cambiar nombre"
                                >
                                  <Edit2 size={11} />
                                </button>
                              </div>
                            )}

                            <div className="flex items-center gap-2 text-[10px] text-gray-500 mt-0.5">
                              <span>{track.source_type === 'upload' ? '📁 Archivo cargado' : '🔗 Enlace URL'}</span>
                              {track.duration_sec && <span>· ⏱ {formatDuration(track.duration_sec)}</span>}
                              {track.size_bytes && (
                                <span>· {(track.size_bytes / (1024 * 1024)).toFixed(2)} MB</span>
                              )}
                            </div>
                          </div>
                        </div>

                        {/* Controles de implementación */}
                        <div className="flex items-center gap-1.5 self-end sm:self-center shrink-0">
                          {config.play_mode === 'playlist_loop' && (
                            <button
                              type="button"
                              onClick={() => handleToggleTrackInPlaylist(track.id)}
                              className={`px-2 py-1.5 rounded-lg text-[10px] font-bold border transition cursor-pointer ${
                                track.active
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : 'bg-gray-100 text-gray-500 border-gray-200'
                              }`}
                              title="Incluir o excluir de la lista de reproducción"
                            >
                              {track.active ? 'En lista ✓' : 'Pausada'}
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => handleSelectActiveTrack(track.id)}
                            className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold flex items-center gap-1 transition cursor-pointer border ${
                              isSelected
                                ? 'bg-violet-600 text-white border-violet-600 shadow-xs'
                                : 'bg-white hover:bg-violet-50 text-violet-700 border-violet-200'
                            }`}
                            title="Elegir esta canción para ambientar la página"
                          >
                            <Check size={12} />
                            {isSelected ? 'Elegida' : 'Implementar'}
                          </button>

                          <button
                            type="button"
                            onClick={() => handleDeleteTrack(track.id)}
                            className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-xl transition cursor-pointer"
                            title="Eliminar canción"
                          >
                            <Trash2 size={15} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Ajustes de Reproducción & Volumen */}
            <div className="bg-gray-50 border border-gray-200 rounded-2xl p-3.5 space-y-3">
              <h4 className="text-xs font-black text-gray-800 uppercase tracking-wider">
                Ajustes de Ambientación
              </h4>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {/* Modo de reproducción */}
                <div className="space-y-1.5">
                  <label className="text-[11px] font-bold text-gray-700 block">
                    ¿Cómo quieres que suene?
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setConfig(prev => ({ ...prev, play_mode: 'single_loop' }))}
                      className={`px-2.5 py-2 rounded-xl text-[11px] font-bold border flex items-center justify-center gap-1.5 transition cursor-pointer ${
                        config.play_mode === 'single_loop'
                          ? 'bg-violet-600 text-white border-violet-600 shadow-xs'
                          : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-100'
                      }`}
                    >
                      <Repeat size={13} /> Solo la elegida
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfig(prev => ({ ...prev, play_mode: 'playlist_loop' }))}
                      className={`px-2.5 py-2 rounded-xl text-[11px] font-bold border flex items-center justify-center gap-1.5 transition cursor-pointer ${
                        config.play_mode === 'playlist_loop'
                          ? 'bg-violet-600 text-white border-violet-600 shadow-xs'
                          : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-100'
                      }`}
                    >
                      <ListMusic size={13} /> Toda la lista
                    </button>
                  </div>
                </div>

                {/* Volumen */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] font-bold text-gray-700">
                    <span className="flex items-center gap-1">
                      <Volume2 size={13} className="text-violet-600" /> Volumen Ambiental
                    </span>
                    <span className="text-violet-700 font-black">
                      {Math.round(config.volume * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={5}
                    max={100}
                    step={5}
                    value={Math.round(config.volume * 100)}
                    onChange={e => {
                      const v = Number(e.target.value) / 100;
                      setConfig(prev => ({ ...prev, volume: v }));
                      if (previewAudioRef.current) previewAudioRef.current.volume = v;
                    }}
                    className="w-full accent-violet-600 cursor-pointer"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-gray-700 font-semibold cursor-pointer select-none pt-1">
                <input
                  type="checkbox"
                  checked={config.autoplay}
                  onChange={e => setConfig(prev => ({ ...prev, autoplay: e.target.checked }))}
                  className="w-4 h-4 rounded text-violet-600 focus:ring-violet-500 cursor-pointer"
                />
                <span>Iniciar reproducción automática al entrar el cliente (o en su primer toque)</span>
              </label>
            </div>
          </div>
        )}

        {/* Footer */}
        <div className="mt-3 pt-3 border-t border-gray-100 flex items-center justify-between gap-2 text-[11px] text-gray-500 shrink-0">
          <span className="hidden sm:inline">Se sincroniza automáticamente con la tienda web.</span>
          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={() => {
                stopPreview();
                onClose();
              }}
              className="px-4 py-2 bg-gray-200 text-gray-800 text-xs font-bold rounded-xl hover:bg-gray-300 transition cursor-pointer"
            >
              Cerrar
            </button>
            <button
              type="button"
              onClick={handleSaveAll}
              disabled={saving || loading}
              className="px-4 py-2 bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-700 hover:to-indigo-700 text-white text-xs font-bold rounded-xl transition cursor-pointer flex items-center gap-1.5 shadow-md disabled:opacity-60"
            >
              {saving ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
              Guardar e Implementar
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
