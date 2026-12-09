// Modulo Cumpleaños (12-oct-2026): tipos compartidos y regla de acceso. Debe
// coincidir con ROLES_CON_ACCESO de backend/src/routes/cumpleanos.ts.

export interface CumpleItem {
  id: string;
  sapUserId: string;
  name: string;
  role: string;
  unidad: string | null;
  mes: number;
  dia: number;
  fechaLabel: string; // "15 de octubre"
  diff: number;       // dias desde hoy (negativo = ya paso este mes)
  esHoy: boolean;
}

export interface CumpleResponse {
  rango: 'hoy' | 'semana' | 'mes';
  hoy: string; // YYYY-MM-DD en hora de Republica Dominicana
  total: number;
  items: CumpleItem[];
  sinFechaCount: number;
  conFechaCount: number;
  puedeEditar: boolean;
}

// Modulo oculto a pedido de Padrino (19-oct-2026). Poner en true para reactivarlo
// (menu, tarjeta del dashboard, campanita y acceso desde Mi Perfil).
export const CUMPLEANOS_ACTIVO = false;

export function puedeVerCumpleanos(user: { role: string; isSuperAdmin?: boolean } | null | undefined): boolean {
  if (!CUMPLEANOS_ACTIVO || !user) return false;
  return !!user.isSuperAdmin || ['directora', 'diq', 'iniciadora'].includes(user.role);
}

export const ROLE_LABEL: Record<string, string> = {
  directora: 'Directora', diq: 'En proceso DEC', iniciadora: 'Iniciadora', consultora: 'Consultora',
};
