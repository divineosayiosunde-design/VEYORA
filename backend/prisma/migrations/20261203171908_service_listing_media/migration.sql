-- AlterTable
ALTER TABLE "Service" ADD COLUMN     "availability" TEXT NOT NULL DEFAULT 'available',
ADD COLUMN     "location" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "videoUrl" TEXT;
