-- AlterEnum
ALTER TYPE "MemberStatus" ADD VALUE 'LEFT';

-- AlterTable
ALTER TABLE "Member" ADD COLUMN     "leftAt" TIMESTAMP(3);
