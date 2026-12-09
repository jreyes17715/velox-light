import { Router, Response } from 'express';
import { authenticateJWT } from '../middleware/auth';
import { prisma } from '../utils/prisma';
import { sapGet } from '../utils/sapClient';
import { logger } from '../utils/logger';
import { AuthRequest } from '../types';
import { tieneAlgunModulo } from '../utils/permissions';

const router = Router();

// ============================================================================
// FICHA DE CONSULTORA (pedido Padrino 12-oct-2026): al hacer clic en una
// persona en cualquier vista de produccion se abre una ventana con toda su
// informacion: telefonos, correo, direccion, cumpleaños, iniciadora, unidad y
// los demas campos del CardCode en SAP.
//
// Los datos de contacto se piden a SAP EN VIVO (siempre frescos, sin guardar
// copia local de telefonos/direcciones). Si SAP no responde, se devuelve la
// parte local (BD) con sapDisponible:false.
//
// Privacidad: no se expone nada financiero (saldos, limite de credito,
// cuentas bancarias). La cedula/RNC (FederalTaxID) solo la ve el Super Admin.
// Alcance: Super Admin ve a cualquiera; el resto solo a si mismo, a su unidad,
// a su arbol de iniciadoras (hasta 5 niveles) y a las unidades de sus
// directoras hijas.
// ============================================================================

const ROLES_CON_ACCESO = ['directora', 'diq', 'iniciadora'];
const INICIADORAS_MAX_DEPTH = 5; // mismo tope que /dashboard/iniciadoras

type Viewer = NonNullable<AuthRequest['user']>;

export async function puedeVer(viewer: Viewer, target: {
  id: string; role: string; supervisorId: string | null; inciadoraId: string | null;
}): Promise<boolean> {
  if (tieneAlgunModulo(viewer as any) || target.id === viewer.id) return true; // Super Admin o empleado con algun modulo (solo lectura)
  if (!ROLES_CON_ACCESO.includes(viewer.role)) return false;

  // Su unidad
  if (target.supervisorId === viewer.id) return true;

  // Su arbol personal de iniciadoras: subir por inciadoraId hasta 5 niveles
  let cursor: string | null = target.inciadoraId;
  for (let depth = 1; cursor && depth <= INICIADORAS_MAX_DEPTH; depth++) {
    if (cursor === viewer.id) return true;
    const up: { inciadoraId: string | null } | null = await prisma.user.findUnique({ where: { id: cursor }, select: { inciadoraId: true } });
    cursor = up?.inciadoraId ?? null;
  }

  // Unidades de sus directoras hijas (arbol manual reemplaza a SAP, igual que /directoras-hijas)
  const dirId = target.role === 'directora' ? target.id : target.supervisorId;
  if (dirId) {
    const dir = await prisma.user.findUnique({
      where: { id: dirId },
      select: { role: true, supervisorId: true, inciadoraId: true, madreManualId: true },
    });
    if (dir && dir.role === 'directora') {
      const esHija = dir.madreManualId
        ? dir.madreManualId === viewer.id
        : (dir.supervisorId === viewer.id || dir.inciadoraId === viewer.id);
      if (esHija) return true;
    }
  }
  return false;
}

interface SapBpFull {
  CardCode?: string;
  CardName?: string;
  CardForeignName?: string | null;
  Phone1?: string | null;
  Phone2?: string | null;
  Cellular?: string | null;
  EmailAddress?: string | null;
  ContactPerson?: string | null;
  Address?: string | null;
  MailAddress?: string | null;
  GroupCode?: number | null;
  Valid?: string | null;
  Frozen?: string | null;
  CreateDate?: string | null;
  UpdateDate?: string | null;
  FederalTaxID?: string | null;
  BPAddresses?: {
    AddressName?: string | null; AddressType?: string | null; Street?: string | null; Block?: string | null;
    City?: string | null; State?: string | null; Country?: string | null; ZipCode?: string | null;
  }[];
  [k: string]: unknown;
}

const vacio = (v: unknown) => v === null || v === undefined || (typeof v === 'string' && v.trim() === '');

// GET /api/ficha/:sapUserId
router.get('/:sapUserId', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    const viewer = req.user!;
    const sapUserId = String(req.params.sapUserId);
    if (!/^[A-Za-z0-9._-]{1,30}$/.test(sapUserId)) {
      res.status(400).json({ error: 'Codigo invalido' });
      return;
    }

    const target = await prisma.user.findUnique({
      where: { sapUserId },
      select: {
        id: true, sapUserId: true, name: true, email: true, role: true, status: true, unitName: true,
        birthDate: true, lastSapSync: true, supervisorId: true, inciadoraId: true,
        supervisor: { select: { sapUserId: true, name: true, unitName: true } },
        iniciadora: { select: { sapUserId: true, name: true } },
      },
    });
    if (!target) {
      res.status(404).json({ error: 'Persona no encontrada' });
      return;
    }
    if (!(await puedeVer(viewer, target))) {
      res.status(403).json({ error: 'No tienes acceso a la ficha de esta persona' });
      return;
    }

    // Datos de SAP en vivo (BusinessPartner completo, filtrado a lo seguro)
    let sap: Record<string, unknown> | null = null;
    let camposSap: { campo: string; valor: string }[] = [];
    let sapDisponible = true;
    let sapBirthRaw: string | null = null;
    try {
      const bp = await sapGet<SapBpFull>(`/BusinessPartners('${sapUserId}')`);
      const dir = (bp.BPAddresses ?? []).filter(a => !vacio(a.Street) || !vacio(a.City) || !vacio(a.State));
      sap = {
        cardForeignName: bp.CardForeignName ?? null,
        telefono1: bp.Phone1 ?? null,
        telefono2: bp.Phone2 ?? null,
        celular: bp.Cellular ?? null,
        email: bp.EmailAddress ?? null,
        contacto: bp.ContactPerson ?? null,
        direccion: bp.Address ?? null,
        direccionPostal: bp.MailAddress ?? null,
        direcciones: dir.map(a => ({
          nombre: a.AddressName ?? null,
          tipo: a.AddressType ?? null,
          calle: [a.Street, a.Block].filter(x => !vacio(x)).join(', ') || null,
          ciudad: a.City ?? null,
          provincia: a.State ?? null,
          pais: a.Country ?? null,
          zip: a.ZipCode ?? null,
        })),
        grupo: bp.GroupCode ?? null,
        activo: bp.Valid !== 'tNO',
        congelado: bp.Frozen === 'tYES',
        creadoEn: bp.CreateDate ?? null,
        actualizadoEn: bp.UpdateDate ?? null,
        // Cedula/RNC: solo Super Admin
        cedula: viewer.isSuperAdmin ? (bp.FederalTaxID ?? null) : undefined,
      };
      // Campos definidos por el usuario (U_*) con valor, tal cual vienen de SAP
      const udfs = Object.entries(bp)
        .filter(([k, v]) => k.startsWith('U_') && !vacio(v))
        .map(([k, v]) => ({ campo: k, valor: String(v) }));
      // El cumpleaños se detecta entre TODOS los UDFs (antes de filtrar)
      const b = udfs.find(c => /cumple|birth|nacim/i.test(c.campo));
      sapBirthRaw = b ? b.valor : null;
      // Pedido Padrino 12-oct-2026: en "Otros campos de SAP" solo se muestran
      // estos dos UDFs.
      const MOSTRAR = ['u_directora', 'u_status'];
      camposSap = udfs
        .filter(c => MOSTRAR.includes(c.campo.toLowerCase()))
        .sort((a, b) => a.campo.localeCompare(b.campo));
    } catch (e: any) {
      sapDisponible = false;
      logger.warn(`FICHA ${sapUserId}: SAP no disponible (${e?.message ?? e})`);
    }

    res.json({
      sapDisponible,
      persona: {
        sapUserId: target.sapUserId,
        name: target.name,
        email: target.email,
        role: target.role,
        status: target.status,
        unitName: target.unitName,
        cumpleanos: target.birthDate ? target.birthDate.toISOString().slice(0, 10) : null,
        cumpleanosSap: sapBirthRaw,
        ultimaSync: target.lastSapSync,
        directora: target.supervisor
          ? { sapUserId: target.supervisor.sapUserId, name: target.supervisor.name, unitName: target.supervisor.unitName }
          : null,
        iniciadora: target.iniciadora
          ? { sapUserId: target.iniciadora.sapUserId, name: target.iniciadora.name }
          : null,
      },
      sap,
      camposSap,
    });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

export default router;
