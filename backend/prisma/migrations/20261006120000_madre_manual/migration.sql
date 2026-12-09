-- Arbol manual de directoras (Super Admin)
ALTER TABLE "users" ADD COLUMN "madreManualId" TEXT;

CREATE INDEX "users_madreManualId_idx" ON "users"("madreManualId");

ALTER TABLE "users" ADD CONSTRAINT "users_madreManualId_fkey"
  FOREIGN KEY ("madreManualId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
