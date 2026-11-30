-- AlterTable
ALTER TABLE "stocks" ADD COLUMN     "main_image_collection_id" UUID;

-- AddForeignKey
ALTER TABLE "stocks" ADD CONSTRAINT "stocks_main_image_collection_id_fkey" FOREIGN KEY ("main_image_collection_id") REFERENCES "attachment_collections"("id") ON DELETE SET NULL ON UPDATE CASCADE;

