import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../../utils/api';
import { useAuthStore } from '../../store/authStore';
import { CumpleResponse, ROLE_LABEL, puedeVerCumpleanos } from '../../utils/cumpleanos';
import { NotifResponse, estiloDe, haceCuanto, renderPlantilla } from '../../utils/notificaciones';

// Campanita de notificaciones (todos los roles). Muestra:
//   - Notificaciones guardadas (metas, Llave Rosa, DEC calificada, Estrella y
//     avisos del Super Admin): GET /api/notificaciones.
//   - Cumpleaños de HOY de la gente del usuario (solo roles con acceso al
//     modulo Cumpleaños): GET /api/cumpleanos?rango=hoy. No se guardan en BD;
//     su "leido" se guarda por dia en localStorage.
// Se refresca cada 5 min y cada vez que se abre el panel.
//
// Interruptor global: oculta la campana en toda la app sin borrar el trabajo.
// Layout.tsx lo usa para ocultar tambien la barra superior de escritorio que
// existe solo para mostrarla.
export const NOTIFICATIONS_ENABLED = true;

interface NotificationBellProps {
  variant?: 'light' | 'dark';
}

interface Fila {
  key: string;
  tipo: string;
  titulo: string;
  mensaje: string;
  hace: string;
  leida: boolean;
  onRead: () => void;
}

const keyLeidas = (hoy: string) => `cumple_leidas_${hoy}`;
const POLL_MS = 5 * 60 * 1000;

export function NotificationBell({ variant = 'light' }: NotificationBellProps) {
  const { user } = useAuthStore();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [notif, setNotif] = useState<NotifResponse | null>(null);
  const [cumples, setCumples] = useState<CumpleResponse | null>(null);
  const [cumpleLeidas, setCumpleLeidas] = useState<Set<string>>(new Set());
  const verCumples = puedeVerCumpleanos(user);

  const cargar = useCallback(async () => {
    try {
      const r = await api.get<NotifResponse>('/notificaciones');
      setNotif(r.data);
    } catch { /* sin conexion: se mantiene lo ultimo */ }
    if (verCumples) {
      try {
        const r = await api.get<CumpleResponse>('/cumpleanos', { params: { rango: 'hoy' } });
        setCumples(r.data);
        try {
          const raw = localStorage.getItem(keyLeidas(r.data.hoy));
          setCumpleLeidas(new Set(raw ? (JSON.parse(raw) as string[]) : []));
        } catch { setCumpleLeidas(new Set()); }
      } catch { /* idem */ }
    }
  }, [verCumples]);

  useEffect(() => {
    cargar();
    const t = setInterval(cargar, POLL_MS);
    return () => clearInterval(t);
  }, [cargar]);

  const persistirCumples = (s: Set<string>) => {
    setCumpleLeidas(s);
    if (!cumples) return;
    try { localStorage.setItem(keyLeidas(cumples.hoy), JSON.stringify([...s])); } catch { /* solo en memoria */ }
  };

  const marcarNotif = async (id: string) => {
    setNotif(prev => prev && {
      ...prev,
      unread: Math.max(0, prev.unread - (prev.items.find(i => i.id === id && !i.leida) ? 1 : 0)),
      items: prev.items.map(i => (i.id === id ? { ...i, leida: true } : i)),
    });
    try { await api.post(`/notificaciones/${id}/leer`); } catch { /* se reintenta en el proximo refresco */ }
  };

  const mostrarCumples = !!notif?.cumpleanos.enabled && !!cumples;

  const filas: Fila[] = useMemo(() => {
    const out: Fila[] = [];
    if (mostrarCumples && cumples && notif) {
      for (const c of cumples.items) {
        const vars = { nombre: c.name };
        out.push({
          key: `cumple:${c.id}`, tipo: 'cumpleanos',
          titulo: renderPlantilla(notif.cumpleanos.titulo, vars),
          mensaje: `${renderPlantilla(notif.cumpleanos.mensaje, vars)} · ${ROLE_LABEL[c.role] ?? c.role}${c.unidad ? ` · ${c.unidad}` : ''}`,
          hace: 'Hoy', leida: cumpleLeidas.has(c.id),
          onRead: () => { const s = new Set(cumpleLeidas); s.add(c.id); persistirCumples(s); },
        });
      }
    }
    for (const n of notif?.items ?? []) {
      out.push({
        key: n.id, tipo: n.tipo, titulo: n.titulo, mensaje: n.mensaje,
        hace: haceCuanto(n.createdAt), leida: n.leida, onRead: () => marcarNotif(n.id),
      });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notif, cumples, cumpleLeidas, mostrarCumples]);

  const unread = filas.filter(f => !f.leida).length;

  const marcarTodas = async () => {
    if (mostrarCumples && cumples) persistirCumples(new Set(cumples.items.map(i => i.id)));
    setNotif(prev => prev && { ...prev, unread: 0, items: prev.items.map(i => ({ ...i, leida: true })) });
    try { await api.post('/notificaciones/leer-todas'); } catch { /* idem */ }
  };

  const buttonClass = variant === 'dark'
    ? 'text-gray-300 hover:text-white hover:bg-white/10'
    : 'text-gray-500 hover:text-pink-600 hover:bg-gray-50';

  return (
    <>
      <button
        onClick={() => { setOpen(true); cargar(); }}
        aria-label="Notificaciones"
        className={`relative w-9 h-9 rounded-lg flex items-center justify-center transition-colors ${buttonClass}`}
      >
        <i className="fa-regular fa-bell text-base" aria-hidden="true" />
        {unread > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 bg-red-500 text-white text-[10px] font-bold rounded-full flex items-center justify-center ring-2 ring-white">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>

      {open && <div className="fixed inset-0 bg-black/40 z-[60]" onClick={() => setOpen(false)} />}

      <div
        className={`fixed inset-y-0 right-0 w-full max-w-sm bg-white shadow-2xl z-[70] flex flex-col transform transition-transform duration-200 ${
          open ? 'translate-x-0' : 'translate-x-full'
        }`}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-100">
          <div>
            <h3 className="font-semibold text-gray-800">Notificaciones</h3>
            <p className="text-[11px] text-gray-400 mt-0.5">Metas, logros, avisos y cumpleaños</p>
          </div>
          <button
            onClick={() => setOpen(false)}
            className="text-gray-400 hover:text-gray-600 w-8 h-8 flex items-center justify-center flex-shrink-0"
            aria-label="Cerrar"
          >
            <i className="fa-solid fa-xmark text-lg" aria-hidden="true" />
          </button>
        </div>

        {filas.length > 0 && (
          <div className="px-5 py-2 border-b border-gray-100 flex items-center justify-between">
            <span className="text-xs text-gray-400">{unread > 0 ? `${unread} sin leer` : 'Todo al día'}</span>
            <button
              onClick={marcarTodas}
              disabled={unread === 0}
              className="text-xs font-medium text-pink-600 hover:text-pink-800 disabled:text-gray-300 disabled:cursor-default"
            >
              Marcar todas como leídas
            </button>
          </div>
        )}

        <div className="flex-1 overflow-y-auto divide-y divide-gray-50">
          {filas.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full text-gray-300 py-16">
              <i className="fa-regular fa-bell-slash text-4xl mb-3" aria-hidden="true" />
              <p className="text-sm text-gray-400">No hay notificaciones</p>
            </div>
          ) : (
            filas.map(f => {
              const est = estiloDe(f.tipo);
              return (
                <button
                  key={f.key}
                  onClick={f.onRead}
                  className={`w-full text-left px-5 py-3.5 flex items-start gap-3 hover:bg-gray-50 transition-colors ${f.leida ? '' : 'bg-pink-50/40'}`}
                >
                  <div className={`w-9 h-9 ${est.bg} rounded-full flex items-center justify-center flex-shrink-0 mt-0.5`}>
                    <i className={`${est.icon} ${est.color} text-xs`} aria-hidden="true" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      {!f.leida && <span className="w-1.5 h-1.5 rounded-full bg-pink-500 flex-shrink-0" />}
                      <p className={`text-sm truncate ${f.leida ? 'text-gray-600 font-medium' : 'text-gray-900 font-semibold'}`}>
                        {f.titulo}
                      </p>
                    </div>
                    <p className="text-xs text-gray-500 mt-0.5 leading-snug">{f.mensaje}</p>
                    <p className="text-[11px] text-gray-400 mt-1">{f.hace}</p>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {verCumples && (
          <div className="px-5 py-3 border-t border-gray-100">
            <button
              onClick={() => { setOpen(false); navigate('/cumpleanos'); }}
              className="text-xs font-semibold text-pink-700 hover:text-pink-900"
            >
              Ver todos los cumpleaños <i className="fa-solid fa-arrow-right text-[10px]" aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    </>
  );
}
