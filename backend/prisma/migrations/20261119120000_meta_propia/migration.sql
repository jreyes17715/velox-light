-- CreateTable
CREATE TABLE "self_targets" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "month" INTEGER NOT NULL,
    "year" INTEGER NOT NULL,
    "targetAmount" DECIMAL(18,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'DOP',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "self_targets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "self_targets_userId_month_year_key" ON "self_targets"("userId", "month", "year");
CREATE INDEX "self_targets_userId_idx" ON "self_targets"("userId");

-- AddForeignKey
ALTER TABLE "self_targets" ADD CONSTRAINT "self_targets_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("sapUserId") ON DELETE RESTRICT ON UPDATE CASCADE;
