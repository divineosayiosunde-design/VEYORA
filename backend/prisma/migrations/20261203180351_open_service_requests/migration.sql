-- DropForeignKey
ALTER TABLE "ServiceRequest" DROP CONSTRAINT "ServiceRequest_providerId_fkey";

-- AlterTable
ALTER TABLE "ServiceRequest" ADD COLUMN     "category" TEXT NOT NULL DEFAULT 'Other Services',
ADD COLUMN     "location" TEXT,
ALTER COLUMN "providerId" DROP NOT NULL;

-- AddForeignKey
ALTER TABLE "ServiceRequest" ADD CONSTRAINT "ServiceRequest_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
