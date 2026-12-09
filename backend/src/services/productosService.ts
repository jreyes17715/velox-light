import { prisma } from '../utils/prisma';
import { fetchItemCatalog, PRODUCT_PRICE_LIST } from './sapService';
import { logger } from '../utils/logger';

let corriendo = false;

// Copia el catalogo de SAP (codigo, nombre, precio lista 1, congelado) a la tabla
// local `productos`. Lo que ya no viene de SAP se marca inactivo (no se borra).
export async function syncProductos(): Promise<{ total: number; conPrecio: number }> {
  if (corriendo) return { total: 0, conPrecio: 0 };
  corriendo = true;
  try {
    const items = (await fetchItemCatalog()).filter(i => i.ItemCode);
    const ahora = new Date();
    let conPrecio = 0;
    const filas = items.map(i => {
      const p = (i.ItemPrices ?? []).find(x => x.PriceList === PRODUCT_PRICE_LIST);
      const precio = p && p.Price !== null && p.Price !== undefined ? Number(p.Price) : null;
      if (precio !== null && precio > 0) conPrecio++;
      return {
        codigo: i.ItemCode,
        nombre: (i.ItemName ?? i.ItemCode).slice(0, 300),
        precio: precio !== null && precio > 0 ? precio : null,
        activo: i.Frozen !== 'tYES',
      };
    });

    for (let k = 0; k < filas.length; k += 200) {
      const lote = filas.slice(k, k + 200);
      await prisma.$transaction(lote.map(f => prisma.producto.upsert({
        where: { codigo: f.codigo },
        create: { ...f, syncedAt: ahora },
        update: { nombre: f.nombre, precio: f.precio, activo: f.activo, syncedAt: ahora },
      })));
    }
    // Ya no existen en SAP -> inactivos
    await prisma.producto.updateMany({ where: { syncedAt: { lt: ahora } }, data: { activo: false } });

    logger.info(`Productos: ${filas.length} sincronizados (${conPrecio} con precio lista ${PRODUCT_PRICE_LIST})`);
    return { total: filas.length, conPrecio };
  } finally {
    corriendo = false;
  }
}
