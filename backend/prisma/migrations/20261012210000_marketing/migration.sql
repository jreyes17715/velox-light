-- Mi Marketing: bitacora personal de compradoras

CREATE TABLE "marketing_contacts" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "linkedUserId" TEXT,
    "nombre" TEXT NOT NULL,
    "telefono" TEXT,
    "email" TEXT,
    "notas" TEXT,
    "estado" TEXT NOT NULL DEFAULT 'prospecta',
    "proximoSeguimiento" TIMESTAMP(3),
    "seguimientoMotivo" TEXT,
    "ultimaCompra" TIMESTAMP(3),
    "ultimoContacto" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "marketing_contacts_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "marketing_contacts_ownerId_linkedUserId_key" ON "marketing_contacts"("ownerId", "linkedUserId");
CREATE INDEX "marketing_contacts_ownerId_idx" ON "marketing_contacts"("ownerId");
CREATE INDEX "marketing_contacts_proximoSeguimiento_idx" ON "marketing_contacts"("proximoSeguimiento");

ALTER TABLE "marketing_contacts" ADD CONSTRAINT "marketing_contacts_ownerId_fkey"
  FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "marketing_contacts" ADD CONSTRAINT "marketing_contacts_linkedUserId_fkey"
  FOREIGN KEY ("linkedUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "marketing_entries" (
    "id" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "nota" TEXT,
    "producto" TEXT,
    "cantidad" INTEGER,
    "monto" DECIMAL(18,2),
    "fecha" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "marketing_entries_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "marketing_entries_contactId_fecha_idx" ON "marketing_entries"("contactId", "fecha");
CREATE INDEX "marketing_entries_ownerId_idx" ON "marketing_entries"("ownerId");

ALTER TABLE "marketing_entries" ADD CONSTRAINT "marketing_entries_contactId_fkey"
  FOREIGN KEY ("contactId") REFERENCES "marketing_contacts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
