-- Opcion B (30-sep-2026): permite excluir manualmente una nota de credito del
-- calculo de produccion sin depender de que SAC la cancele en SAP. El sync
-- nunca toca estos campos.
ALTER TABLE "credit_notes" ADD COLUMN "excluidoManual" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "credit_notes" ADD COLUMN "excluidoManualNota" TEXT;
ALTER TABLE "credit_notes" ADD COLUMN "excluidoManualAt" TIMESTAMP(3);
