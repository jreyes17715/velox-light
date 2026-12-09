import { Response } from 'express';
import { AuthRequest } from '../types';

// ============================================================================
// PERMISOS DE USUARIOS DEL SISTEMA (empleados) -- 16-oct-2026.
// Un empleado (role 'empleado') ve SOLO LECTURA los modulos (pestañas del Super
// Admin) que se le asignen. Todo lo que modifica datos sigue siendo exclusivo
// del Super Admin (requireSuperAdmin). 'usuarios' no es asignable: la gestion
// de usuarios es solo del Super Admin.
// ============================================================================

export const MODULOS: { key: string; label: string }[] = [
  { key: 'ranking',     label: 'Ranking Unidades' },
  { key: 'directoras',  label: 'Directoras' },
  { key: 'metas',       label: 'Metas' },
  { key: 'iniciadoras', label: 'Iniciadoras' },
  { key: 'persona',     label: 'Buscar Persona' },
  { key: 'unidad',      label: 'Ver Unidad' },
  { key: 'consultoras', label: 'Consultoras' },
  { key: 'arbol',       label: 'Árbol Directoras' },
  { key: 'historial',   label: 'Historial Directoras' },
  { key: 'alertas',     label: 'Alertas' },
  { key: 'crm',         label: 'CRM' },
];
export const MODULO_KEYS = MODULOS.map(m => m.key);

// Paginas del MENU IZQUIERDO que un empleado puede ver en modo solo lectura (vista
// Super Admin de cada pagina). NO forman parte de MODULO_KEYS a proposito: tener
// uno de estos no da acceso a las pestañas del Panel (overview, etc.).
export const MODULOS_MENU: { key: string; label: string }[] = [
  { key: 'reportes',  label: 'Menú: Reportes' },
  { key: 'llaverosa', label: 'Menú: Llave Rosa' },
  { key: 'estrellas', label: 'Menú: Consultoras Estrella' },
  { key: 'rutarosa',  label: 'Menú: Carrera Marykay' },
  { key: 'compras',   label: 'Menú: Compras y Producción' },
];
export const MODULO_MENU_KEYS = MODULOS_MENU.map(m => m.key);
/** Todas las claves de permiso validas para asignar a un empleado. */
export const TODOS_LOS_PERMISOS = [...MODULO_KEYS, ...MODULO_MENU_KEYS];

/** Modulos que pueden abrir el perfil / compras de una persona (solo lectura). */
export const MODULOS_PERFIL = ['consultoras', 'persona', 'directoras', 'iniciadoras', 'unidad', 'historial', 'arbol'];

interface UserLike {
  isSuperAdmin: boolean;
  role: string;
  isActive?: boolean;
  permissions?: string[];
}

/** ¿Es un empleado activo? */
export function esEmpleadoActivo(u: UserLike | undefined | null): boolean {
  return !!u && u.role === 'empleado' && u.isActive !== false;
}

/** Super Admin, o empleado activo con AL MENOS UNO de los modulos indicados (solo lectura). */
export function tieneModulo(u: UserLike | undefined | null, keys: string[]): boolean {
  if (!u) return false;
  if (u.isSuperAdmin) return true;
  if (!esEmpleadoActivo(u)) return false;
  const p = u.permissions ?? [];
  return keys.some(k => p.includes(k));
}

/** Super Admin o empleado con CUALQUIER modulo asignado. */
export function tieneAlgunModulo(u: UserLike | undefined | null): boolean {
  return tieneModulo(u, MODULO_KEYS);
}

/** Guard para endpoints de LECTURA de un modulo. Responde 403 y devuelve false si no tiene acceso. */
export function requireModulo(req: AuthRequest, res: Response, keys: string[]): boolean {
  if (!tieneModulo(req.user as unknown as UserLike, keys)) {
    res.status(403).json({ error: 'No tienes permiso para ver este módulo' });
    return false;
  }
  return true;
}
