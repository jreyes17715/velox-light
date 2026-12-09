-- AlterTable
ALTER TABLE "sales" ADD COLUMN "saleDateManual" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "saleDateOriginal" TIMESTAMP(3),
ADD COLUMN "saleDateNote" TEXT;
