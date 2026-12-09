import cron from 'node-cron';
import { syncSales, syncUsers, syncCreditNotes } from '../services/syncService';
import { syncProductos } from '../services/productosService';
import { prisma } from '../utils/prisma';
import { runAutoAlerts } from '../services/notificationService';
import { logger } from '../utils/logger';

export function startSyncScheduler(): void {
  // Ventas: cada 15 minutos
  cron.schedule('*/15 * * * *', async () => {
    logger.info('CRON: sync de ventas (cada 15 min)');
    try {
      await syncSales(false);
    } catch (error) {
      logger.error('CRON: error en sync de ventas:', error);
    }
  });

  // Notas de credito: cada 15 minutos. Bug reportado 30-sep-2026 (caso Maria
  // Jimenez y confirmado despues por mas usuarias): este sync NUNCA estuvo en
  // el cron -- solo corria con "Sync Completo"/"Notas de Credito" manual en
  // Admin, o dentro de fullSync(). Por eso los datos "a veces cargan bien
  // solo despues de un sync manual": nada los refrescaba solo.
  cron.schedule('*/15 * * * *', async () => {
    logger.info('CRON: sync de notas de credito (cada 15 min)');
    try {
      await syncCreditNotes(false);
    } catch (error) {
      logger.error('CRON: error en sync de notas de credito:', error);
    }
  });

  // Alertas automaticas (metas, Llave Rosa, DEC calificada, Estrella): cada 15
  // minutos, desplazadas 3 min despues del sync de ventas para ver datos nuevos.
  // Idempotente (dedupeKey unico) -- ver services/notificationService.ts.
  cron.schedule('3,18,33,48 * * * *', async () => {
    try {
      await runAutoAlerts();
    } catch (error) {
      logger.error('CRON: error generando alertas:', error);
    }
  });

  // Usuarios: cada hora
  cron.schedule('0 * * * *', async () => {
    logger.info('CRON: sync de usuarios (cada hora)');
    try {
      await syncUsers();
    } catch (error) {
      logger.error('CRON: error en sync de usuarios:', error);
    }
  });

  // Catalogo de productos (CRM): una vez al dia de madrugada y, si la tabla esta
  // vacia (primer despliegue), al arrancar.
  cron.schedule('30 7 * * *', async () => {
    try { await syncProductos(); } catch (error) { logger.error('CRON: error en sync de productos:', error); }
  });
  prisma.producto.count().then(n => {
    if (n === 0) syncProductos().catch(e => logger.error('Productos: sync inicial fallo:', e));
  }).catch(() => undefined);

  logger.info('CRON: schedulers iniciados (ventas c/15min, usuarios c/1h)');
}
