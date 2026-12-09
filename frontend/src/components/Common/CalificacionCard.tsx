import { useEffect, useState } from 'react';
import api from '../../utils/api';

// Tarjeta "Persona calificada": personas nuevas que en sus primeros 90 dias
// desde el registro compran RD$40,000 brutos de Seccion 1 (menos notas de credito).
// Se oculta sola cuando la persona ya no esta en esa etapa.

export interface CalificacionData {
  visible: boolean;
  estado?: 'en_proceso' | 'calificada' | 'no_calificada';
  inicio?: string;
  fin?: string;
  diasRestantes?: number;
  produccion?: number;
  meta?: number;
  falta?: number;
  pct?: number;
}

const fmt = (n: number) => new Intl.NumberFormat('es-DO', { style: 'currency', currency: 'DOP', maximumFractionDigits: 0 }).format(n);
// SAP guarda fechas a medianoche UTC: se muestran en UTC para no correrlas un dia.
export const fmtFechaCal = (iso: string) => new Date(iso).toLocaleDateString('es-DO', { timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric' });

export const ESTADO_CAL: Record<string, { label: string; chip: string; bar: string }> = {
  en_proceso:    { label: 'En proceso',    chip: 'bg-amber-100 text-amber-700', bar: 'bg-amber-500' },
  calificada:    { label: 'Calificada',    chip: 'bg-green-100 text-green-700', bar: 'bg-green-500' },
  no_calificada: { label: 'No calificada', chip: 'bg-red-100 text-red-700',     bar: 'bg-red-400'   },
};

export function CalificacionCard({ userId }: { userId?: string }) {
  const [d, setD] = useState<CalificacionData | null>(null);

  useEffect(() => {
    api.get<CalificacionData>('/calificacion/me', { params: userId ? { userId } : undefined })
      .then(r => setD(r.data))
      .catch(() => setD(null)); // es un extra: no debe tumbar la pagina
  }, [userId]);

  if (!d || !d.visible || !d.estado) return null;
  const e = ESTADO_CAL[d.estado];

  const mensaje =
    d.estado === 'calificada' ? 'Llegaste a la compra mínima. ¡Calificada!'
    : d.estado === 'en_proceso' ? `Te faltan ${fmt(d.falta ?? 0)} en Sección 1 para calificar. Quedan ${d.diasRestantes} día${d.diasRestantes === 1 ? '' : 's'}.`
    : `El plazo terminó con ${fmt(d.produccion ?? 0)}; faltaron ${fmt(d.falta ?? 0)}.`;

  return (
    <div className="bg-white rounded-xl border border-gray-200 p-5">
      <div className="flex items-center justify-between mb-3">
        <h2 className="font-semibold text-gray-800 text-sm flex items-center gap-2">
          <i className="fa-solid fa-medal text-pink-500" aria-hidden="true" />
          Persona calificada
        </h2>
        <span className={`text-xs font-semibold px-2.5 py-1 rounded-full ${e.chip}`}>{e.label}</span>
      </div>

      <div className="flex items-center justify-between text-xs text-gray-500 mb-1">
        <span>Compra bruta de Sección 1 en tus primeros 90 días</span>
        <span className="font-semibold text-gray-700">{fmt(d.produccion ?? 0)} / {fmt(d.meta ?? 40000)}</span>
      </div>
      <div className="h-2.5 bg-gray-100 rounded-full overflow-hidden">
        <div className={`h-full rounded-full ${e.bar}`} style={{ width: `${d.pct ?? 0}%` }} />
      </div>

      <p className="text-sm text-gray-700 mt-3">{mensaje}</p>
      {d.inicio && d.fin && (
        <p className="text-[11px] text-gray-400 mt-1">
          Período: {fmtFechaCal(d.inicio)} al {fmtFechaCal(d.fin)}
        </p>
      )}
    </div>
  );
}
