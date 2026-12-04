-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "availability" TEXT NOT NULL DEFAULT 'available',
ADD COLUMN     "condition" TEXT NOT NULL DEFAULT 'new',
ADD COLUMN     "location" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "quantity" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "videoUrl" TEXT;
