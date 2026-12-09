import { useEffect, useState } from 'react';
import api from '../../utils/api';
import { PopupItem, estiloDe } from '../../utils/notificaciones';

// Ventana de celebracion para alertas marcadas como "popup" (nivel Estrella,
// meta alcanzada, DEC calificada, avisos del Super Admin). Se piden al montar
// el Layout; se muestran en cola, una a la vez, y se marcan como vistas al
// cerrar (POST /notificaciones/:id/popup-visto), asi no se repiten.
export function NotificationPopup() {
  const [cola, setCola] = useState<PopupItem[]>([]);

  useEffect(() => {
    let cancelled = false;
    api.get<{ items: PopupItem[] }>('/notificaciones/popups')
      .then(r => { if (!cancelled) setCola(r.data.items); })
      .catch(() => { /* sin popups si falla */ });
    return () => { cancelled = true; };
  }, []);

  const actual = cola[0];

  const cerrar = async () => {
    if (!actual) return;
    const id = actual.id;
    setCola(c => c.slice(1));
    try { await api.post(`/notificaciones/${id}/popup-visto`); } catch { /* se mostraria de nuevo la proxima vez */ }
  };

  useEffect(() => {
    if (!actual) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') cerrar(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actual?.id]);

  if (!actual) return null;
  const est = estiloDe(actual.tipo);

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={actual.titulo}>
      <div className="absolute inset-0 bg-black/60" onClick={cerrar} />
      <div className="relative bg-white rounded-3xl shadow-2xl w-full max-w-sm overflow-hidden text-center">
        <div className={`bg-gradient-to-br ${est.grad} px-6 pt-8 pb-10`}>
          <div className="w-20 h-20 rounded-full bg-white/25 mx-auto flex items-center justify-center ring-4 ring-white/30">
            <i className={`${est.icon} text-white text-3xl`} aria-hidden="true" />
          </div>
        </div>
        <div className="px-6 pb-6 -mt-4">
          <div className="bg-white rounded-2xl shadow-md px-5 py-5">
            <h2 className="text-xl font-extrabold text-gray-900 leading-tight">{actual.titulo}</h2>
            <p className="text-sm text-gray-600 mt-2 leading-snug">{actual.mensaje}</p>
          </div>
          <button
            type="button" onClick={cerrar} autoFocus
            className={`mt-4 w-full rounded-xl bg-gradient-to-r ${est.grad} text-white text-sm font-bold py-3 hover:opacity-90 transition-opacity`}
          >
            {cola.length > 1 ? `Continuar (${cola.length - 1} más)` : '¡Genial!'}
          </button>
        </div>
      </div>
    </div>
  );
}
