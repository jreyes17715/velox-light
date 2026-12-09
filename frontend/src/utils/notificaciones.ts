// Sistema de alertas (12-oct-2026): tipos y helpers compartidos entre la
// campanita, el popup y el panel de administracion.

export interface NotifItem {
  id: string;
  tipo: string;
  titulo: string;
  mensaje: string;
  leida: boolean;
  createdAt: string;
}

export interface NotifResponse {
  unread: number;
  items: NotifItem[];
  cumpleanos: { enabled: boolean; titulo: string; mensaje: string };
}

export interface PopupItem { id: string; tipo: string; titulo: string; mensaje: string; createdAt: string; }

// Icono + colores por tipo de alerta
export const TIPO_ESTILO: Record<string, { icon: string; bg: string; color: string; grad: string }> = {
  meta_personal:    { icon: 'fa-solid fa-bullseye',        bg: 'bg-emerald-100', color: 'text-emerald-600', grad: 'from-emerald-500 to-teal-500' },
  meta_unidad:      { icon: 'fa-solid fa-people-group',    bg: 'bg-emerald-100', color: 'text-emerald-600', grad: 'from-emerald-500 to-teal-500' },
  llave_mensual:    { icon: 'fa-solid fa-key',             bg: 'bg-rose-100',    color: 'text-rose-600',    grad: 'from-rose-500 to-pink-500' },
  llave_trimestral: { icon: 'fa-solid fa-key',             bg: 'bg-rose-100',    color: 'text-rose-600',    grad: 'from-rose-500 to-pink-500' },
  dec_calificada:   { icon: 'fa-solid fa-graduation-cap',  bg: 'bg-purple-100',  color: 'text-purple-600',  grad: 'from-purple-500 to-fuchsia-500' },
  estrella:         { icon: 'fa-solid fa-star',            bg: 'bg-amber-100',   color: 'text-amber-600',   grad: 'from-amber-400 to-orange-500' },
  marketing_recordatorio: { icon: 'fa-solid fa-phone-volume', bg: 'bg-sky-100', color: 'text-sky-600', grad: 'from-sky-500 to-cyan-500' },
  aviso:            { icon: 'fa-solid fa-bullhorn',        bg: 'bg-blue-100',    color: 'text-blue-600',    grad: 'from-blue-500 to-indigo-500' },
  cumpleanos:       { icon: 'fa-solid fa-cake-candles',    bg: 'bg-pink-100',    color: 'text-pink-600',    grad: 'from-pink-500 to-rose-400' },
};
export const estiloDe = (tipo: string) => TIPO_ESTILO[tipo] ?? TIPO_ESTILO.aviso;

export function haceCuanto(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const min = Math.floor(diff / 60_000);
  if (min < 1) return 'Ahora';
  if (min < 60) return `Hace ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `Hace ${h} ${h === 1 ? 'hora' : 'horas'}`;
  const d = Math.floor(h / 24);
  return d === 1 ? 'Ayer' : `Hace ${d} días`;
}

export function renderPlantilla(t: string, vars: Record<string, string>): string {
  return t.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
}
