-- CreateTable
CREATE TABLE "ruta_rosa_nombramientos" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "nivel" INTEGER NOT NULL,
    "otorgadoPorId" TEXT NOT NULL,
    "fecha" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "notas" TEXT,
    "revocado" BOOLEAN NOT NULL DEFAULT false,
    "revocadoAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ruta_rosa_nombramientos_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ruta_rosa_nombramientos_userId_idx" ON "ruta_rosa_nombramientos"("userId");

-- AddForeignKey
ALTER TABLE "ruta_rosa_nombramientos" ADD CONSTRAINT "ruta_rosa_nombramientos_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ruta_rosa_nombramientos" ADD CONSTRAINT "ruta_rosa_nombramientos_otorgadoPorId_fkey" FOREIGN KEY ("otorgadoPorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
