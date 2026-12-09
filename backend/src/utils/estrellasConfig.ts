import fs from 'fs';
import path from 'path';

// ============================================================================
// Configuracion administrable del modulo "Consultoras Estrella" (premios por
// nivel, editable por Super Admin). Mismo patron que llaveRosaConfig.ts --
// JSON en disco en vez de tabla en Postgres, para no requerir una migracion
// solo para textos/montos/imagenes. Ver esa nota completa en llaveRosaConfig.ts
// (incluye el aviso de que el filesystem de Railway no es persistente entre
// deploys -- las imagenes se pueden volver a subir despues de cada deploy).
// ============================================================================

export type NivelEstrella = 'zafiro' | 'rubi' | 'diamante' | 'esmeralda' | 'perla' | 'perlaPlus';

export interface PremioNivel {
  monto: number;         // valor referencial en RD$ del bono/regalo (informativo para Admin)
  descripcion: string;   // que incluye el regalo
  imagen: string | null; // URL o data-URL (base64)
}

export interface EstrellasConfig {
  niveles: Record<NivelEstrella, PremioNivel>;
  // Bono de unidad para la directora cuando 5+ de sus consultoras (incluida
  // ella misma) alcanzan cualquier nivel Estrella en el mismo trimestre.
  directoraEstrellas: {
    montoBase: number;       // bono al llegar a 5 estrellas en la unidad
    montoAdicional: number;  // bono extra por CADA estrella adicional sobre 5
    descripcion: string;
    imagen: string | null;
  };
  // 5to bono por mantener nivel Estrella (cualquiera) los 4 trimestres del año Mary Kay.
  estrellasConstantes: {
    monto: number;
    descripcion: string;
    imagen: string | null;
  };
}

const DEFAULT_PREMIO: PremioNivel = { monto: 0, descripcion: '', imagen: null };

// Bonos de regalo por nivel -- tomados de la grafica oficial "Consultoras
// Estrellas" que paso Padrino el 05-oct-2026 (Zafiro 2,000 ... Perla Plus
// 7,000 pesos). Van en el codigo (y no solo en el JSON de data/) porque el
// filesystem de Railway se reinicia en cada deploy: asi los valores base
// sobreviven aunque el archivo no exista. Lo que el Super Admin edite desde
// el panel sigue pisando estos valores mientras el archivo exista.
const bonoRegalo = (monto: number): PremioNivel => ({ monto, descripcion: 'Bono de regalo', imagen: null });

const DEFAULT_CONFIG: EstrellasConfig = {
  niveles: {
    zafiro:    bonoRegalo(2000),
    rubi:      bonoRegalo(3000),
    diamante:  bonoRegalo(4000),
    esmeralda: bonoRegalo(5000),
    perla:     bonoRegalo(6000),
    perlaPlus: bonoRegalo(7000),
  },
  directoraEstrellas: { montoBase: 15000, montoAdicional: 2500, descripcion: 'Bono canjeable en tiendas del grupo CCN', imagen: null },
  estrellasConstantes: { monto: 0, descripcion: '', imagen: null },
};

const CONFIG_DIR  = path.join(__dirname, '..', '..', 'data');
const CONFIG_PATH = path.join(CONFIG_DIR, 'estrellasConfig.json');

export function getEstrellasConfig(): EstrellasConfig {
  try {
    if (!fs.existsSync(CONFIG_PATH)) return structuredClone(DEFAULT_CONFIG);
    const raw = fs.readFileSync(CONFIG_PATH, 'utf-8');
    const parsed = JSON.parse(raw);
    return {
      niveles: { ...DEFAULT_CONFIG.niveles, ...parsed.niveles },
      directoraEstrellas: { ...DEFAULT_CONFIG.directoraEstrellas, ...parsed.directoraEstrellas },
      estrellasConstantes: { ...DEFAULT_CONFIG.estrellasConstantes, ...parsed.estrellasConstantes },
    };
  } catch {
    return structuredClone(DEFAULT_CONFIG);
  }
}

export function saveEstrellasConfig(partial: {
  niveles?: Partial<Record<NivelEstrella, Partial<PremioNivel>>>;
  directoraEstrellas?: Partial<EstrellasConfig['directoraEstrellas']>;
  estrellasConstantes?: Partial<EstrellasConfig['estrellasConstantes']>;
}): EstrellasConfig {
  const current = getEstrellasConfig();
  const updated: EstrellasConfig = {
    niveles: { ...current.niveles },
    directoraEstrellas: { ...current.directoraEstrellas, ...partial.directoraEstrellas },
    estrellasConstantes: { ...current.estrellasConstantes, ...partial.estrellasConstantes },
  };
  if (partial.niveles) {
    for (const [k, v] of Object.entries(partial.niveles)) {
      const key = k as NivelEstrella;
      updated.niveles[key] = { ...updated.niveles[key], ...v };
    }
  }
  if (!fs.existsSync(CONFIG_DIR)) fs.mkdirSync(CONFIG_DIR, { recursive: true });
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(updated, null, 2), 'utf-8');
  return updated;
}
