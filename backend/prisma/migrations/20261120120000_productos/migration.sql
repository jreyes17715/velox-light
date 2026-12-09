-- CreateTable
CREATE TABLE "productos" (
    "codigo" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "precio" DECIMAL(18,2),
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "productos_pkey" PRIMARY KEY ("codigo")
);

-- CreateIndex
CREATE INDEX "productos_nombre_idx" ON "productos"("nombre");
