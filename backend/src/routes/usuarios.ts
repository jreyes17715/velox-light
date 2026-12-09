import { Router, Response } from 'express';
import bcrypt from 'bcrypt';
import { authenticateJWT } from '../middleware/auth';
import { prisma } from '../utils/prisma';
import { AuthRequest } from '../types';
import { MODULOS, MODULOS_MENU, TODOS_LOS_PERMISOS } from '../utils/permissions';

const router = Router();

// ============================================================================
// USUARIOS DEL SISTEMA (empleados) -- pedido Padrino 16-oct-2026.
//
// Reglas:
//   - SOLO el Super Admin gestiona usuarios.
//   - Un usuario NUNCA se elimina (no existe endpoint DELETE): solo se desactiva
//     (isActive=false), lo que bloquea login y cualquier token ya emitido.
//   - Nadie puede editar ni desactivar SU PROPIO usuario (ni contraseña, ni permisos).
//   - Los Super Admin existentes se listan pero son de solo lectura aqui.
//   - Un empleado (role 'empleado') ve SOLO LECTURA los modulos que se le marquen.
// ============================================================================

const USERNAME_RE = /^[a-z0-9._-]{3,30}$/;
const MIN_PASSWORD = 8;

function requireSuperAdmin(req: AuthRequest, res: Response): boolean {
  if (!req.user?.isSuperAdmin) {
    res.status(403).json({ error: 'Acceso restringido a Super Admin' });
    return false;
  }
  return true;
}

function soloPropio(req: AuthRequest, res: Response, id: string): boolean {
  if (req.user!.id === id) {
    res.status(403).json({ error: 'No puedes editar ni desactivar tu propio usuario' });
    return true;
  }
  return false;
}

function limpiarPermisos(v: unknown): string[] | null {
  if (!Array.isArray(v)) return null;
  const out = Array.from(new Set(v.filter((x): x is string => typeof x === 'string')));
  if (out.some(k => !TODOS_LOS_PERMISOS.includes(k))) return null;
  return out;
}

const SELECT = {
  id: true, sapUserId: true, name: true, email: true, role: true,
  isSuperAdmin: true, isActive: true, permissions: true, createdAt: true, updatedAt: true,
} as const;

function fila(u: {
  id: string; sapUserId: string; name: string; email: string | null; role: string;
  isSuperAdmin: boolean; isActive: boolean; permissions: string[]; createdAt: Date; updatedAt: Date;
}, meId: string) {
  return {
    id: u.id, usuario: u.sapUserId, name: u.name, email: u.email,
    tipo: u.isSuperAdmin ? 'superadmin' : 'empleado',
    isActive: u.isActive, permissions: u.isSuperAdmin ? TODOS_LOS_PERMISOS : u.permissions,
    esPropio: u.id === meId, editable: u.id !== meId,
    createdAt: u.createdAt, updatedAt: u.updatedAt,
  };
}

// GET /api/usuarios -- empleados + super admins con contraseña propia
router.get('/', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdmin(req, res)) return;
    const users = await prisma.user.findMany({
      where: { localPassword: { not: null }, OR: [{ role: 'empleado' }, { isSuperAdmin: true }] },
      select: SELECT,
      orderBy: [{ isSuperAdmin: 'desc' }, { name: 'asc' }],
    });
    res.json({ modulos: [...MODULOS, ...MODULOS_MENU], items: users.map(u => fila(u, req.user!.id)) });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// POST /api/usuarios -- crear empleado { name, usuario, email?, password, permissions[] }
router.post('/', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdmin(req, res)) return;
    const b = (req.body ?? {}) as Record<string, unknown>;
    const name = typeof b.name === 'string' ? b.name.trim() : '';
    const usuario = typeof b.usuario === 'string' ? b.usuario.trim().toLowerCase() : '';
    const email = typeof b.email === 'string' && b.email.trim() ? b.email.trim().toLowerCase() : null;
    const password = typeof b.password === 'string' ? b.password : '';
    const esSuper = b.tipo === 'superadmin';
    const permissions = esSuper ? [] : limpiarPermisos(b.permissions ?? []);

    if (name.length < 2 || name.length > 120) { res.status(400).json({ error: 'Nombre requerido (2-120 caracteres)' }); return; }
    // Los CardCode temporales de SAP (CA-<timestamp>) los barre la limpieza de registros temporales: no permitirlos
    if (/^ca-\d{10,}$/.test(usuario)) { res.status(400).json({ error: 'Ese formato de usuario está reservado' }); return; }
    if (!USERNAME_RE.test(usuario)) { res.status(400).json({ error: 'Usuario inválido: 3-30 caracteres, solo letras, números, punto, guion y guion bajo' }); return; }
    if (password.length < MIN_PASSWORD) { res.status(400).json({ error: `La contraseña debe tener al menos ${MIN_PASSWORD} caracteres` }); return; }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { res.status(400).json({ error: 'Correo inválido' }); return; }
    if (permissions === null) { res.status(400).json({ error: 'Permisos inválidos' }); return; }

    const existe = await prisma.user.findFirst({ where: { sapUserId: { equals: usuario, mode: 'insensitive' } }, select: { id: true } });
    if (existe) { res.status(409).json({ error: 'Ese usuario ya existe' }); return; }
    if (email) {
      const dupEmail = await prisma.user.findUnique({ where: { email }, select: { id: true } });
      if (dupEmail) { res.status(409).json({ error: 'Ese correo ya está en uso' }); return; }
    }

    const created = await prisma.user.create({
      data: {
        sapUserId: usuario, name, email, role: esSuper ? 'superadmin' : 'empleado',
        localPassword: await bcrypt.hash(password, 10),
        isSuperAdmin: esSuper, isActive: true, permissions,
      },
      select: SELECT,
    });
    res.status(201).json(fila(created, req.user!.id));
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// PUT /api/usuarios/:id -- editar empleado { name?, email?, permissions?, password? } (nunca el propio)
router.put('/:id', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdmin(req, res)) return;
    const id = String(req.params.id);
    if (soloPropio(req, res, id)) return;

    const target = await prisma.user.findUnique({ where: { id }, select: { id: true, role: true, isSuperAdmin: true, localPassword: true } });
    if (!target || !target.localPassword || (target.role !== 'empleado' && !target.isSuperAdmin)) {
      res.status(404).json({ error: 'Usuario del sistema no encontrado' });
      return;
    }

    const b = (req.body ?? {}) as Record<string, unknown>;
    const data: Record<string, unknown> = {};

    if (b.name !== undefined) {
      const name = typeof b.name === 'string' ? b.name.trim() : '';
      if (name.length < 2 || name.length > 120) { res.status(400).json({ error: 'Nombre inválido (2-120 caracteres)' }); return; }
      data.name = name;
    }
    if (b.email !== undefined) {
      const email = typeof b.email === 'string' && b.email.trim() ? b.email.trim().toLowerCase() : null;
      if (email) {
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { res.status(400).json({ error: 'Correo inválido' }); return; }
        const dup = await prisma.user.findUnique({ where: { email }, select: { id: true } });
        if (dup && dup.id !== id) { res.status(409).json({ error: 'Ese correo ya está en uso' }); return; }
      }
      data.email = email;
    }
    if (b.permissions !== undefined && !target.isSuperAdmin) {
      const p = limpiarPermisos(b.permissions);
      if (p === null) { res.status(400).json({ error: 'Permisos inválidos' }); return; }
      data.permissions = p;
    }
    if (b.password !== undefined && b.password !== '') {
      if (typeof b.password !== 'string' || b.password.length < MIN_PASSWORD) {
        res.status(400).json({ error: `La contraseña debe tener al menos ${MIN_PASSWORD} caracteres` });
        return;
      }
      data.localPassword = await bcrypt.hash(b.password, 10);
    }
    if (Object.keys(data).length === 0) { res.status(400).json({ error: 'Nada que actualizar' }); return; }

    const updated = await prisma.user.update({ where: { id }, data, select: SELECT });
    res.json(fila(updated, req.user!.id));
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// PATCH /api/usuarios/:id/estado { isActive } -- activar / desactivar (nunca el propio)
router.patch('/:id/estado', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdmin(req, res)) return;
    const id = String(req.params.id);
    if (soloPropio(req, res, id)) return;

    const isActive = (req.body ?? {}).isActive;
    if (typeof isActive !== 'boolean') { res.status(400).json({ error: 'isActive (true/false) requerido' }); return; }

    const target = await prisma.user.findUnique({ where: { id }, select: { id: true, role: true, isSuperAdmin: true, localPassword: true } });
    if (!target || !target.localPassword || (target.role !== 'empleado' && !target.isSuperAdmin)) {
      res.status(404).json({ error: 'Usuario del sistema no encontrado' });
      return;
    }
    const updated = await prisma.user.update({ where: { id }, data: { isActive }, select: SELECT });
    res.json(fila(updated, req.user!.id));
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// Nota: NO existe DELETE. Los usuarios del sistema solo se desactivan.

export default router;
