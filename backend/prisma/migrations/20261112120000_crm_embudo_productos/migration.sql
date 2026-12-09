-- Etapas del embudo en el CRM (reemplazan prospecta / compradora / inactiva)
UPDATE "marketing_contacts" SET "estado" = CASE "estado"
  WHEN 'prospecta'  THEN 'atraccion'
  WHEN 'compradora' THEN 'compra'
  WHEN 'inactiva'   THEN 'fidelizacion'
  ELSE "estado" END;

ALTER TABLE "marketing_contacts" ALTER COLUMN "estado" SET DEFAULT 'atraccion';

-- Productos de SAP elegidos en cada compra registrada
ALTER TABLE "marketing_entries" ADD COLUMN "items" JSONB;
