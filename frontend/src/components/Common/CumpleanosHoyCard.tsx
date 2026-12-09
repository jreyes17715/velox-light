import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../utils/api';
import { useAuthStore } from '../../store/authStore';
import { CumpleResponse, puedeVerCumpleanos } from '../../utils/cumpleanos';

// Aviso "Cumpleaños de hoy" para el Dashboard. No renderiza nada si el usuario
// no tiene acceso al modulo, si falla la carga o si hoy no cumple nadie de su
// gente (no ocupa espacio en el dashboard).
export function CumpleanosHoyCard() {
  const { user } = useAuthStore();
  const [data, setData] = useState<CumpleResponse | null>(null);

  useEffect(() => {
    if (!puedeVerCumpleanos(user)) return;
    api.get<CumpleResponse>('/cumpleanos', { params: { rango: 'hoy' } })
      .then(r => setData(r.data))
      .catch(() => setData(null));
  }, [user]);

  if (!data || data.total === 0) return null;

  return (
    <div className="bg-gradient-to-r from-pink-50 to-amber-50 border border-pink-100 rounded-xl p-4 flex flex-wrap items-center gap-4">
      <div className="w-11 h-11 rounded-full bg-white shadow-sm flex items-center justify-center flex-shrink-0">
        <i className="fa-solid fa-cake-candles text-pink-500 text-lg" aria-hidden="true" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-bold text-gray-900">
          {data.total === 1 ? 'Hoy cumple años 1 persona' : `Hoy cumplen años ${data.total} personas`}
        </p>
        <p className="text-xs text-gray-600 mt-0.5 truncate">
          {data.items.slice(0, 4).map(i => i.name).join(' · ')}
          {data.items.length > 4 ? ` · y ${data.items.length - 4} más` : ''}
        </p>
      </div>
      <Link to="/cumpleanos" className="text-xs font-semibold text-pink-700 hover:text-pink-900 whitespace-nowrap">
        Ver cumpleaños <i className="fa-solid fa-arrow-right text-[10px]" aria-hidden="true" />
      </Link>
    </div>
  );
}
