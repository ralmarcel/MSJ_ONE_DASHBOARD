-- AlterTable
ALTER TABLE "customers" ADD COLUMN     "tax_identifier" TEXT;

-- CreateTable
CREATE TABLE "h2_service_visits" (
    "id" TEXT NOT NULL,
    "source_fingerprint" TEXT NOT NULL,
    "import_row_id" TEXT,
    "customer_id" TEXT,
    "vehicle_id" TEXT,
    "service_date" DATE NOT NULL,
    "plate_number" TEXT,
    "engine_number" TEXT,
    "frame_number" TEXT,
    "customer_name" TEXT,
    "phone" TEXT,
    "alternate_phone" TEXT,
    "address" TEXT,
    "village" TEXT,
    "district" TEXT,
    "city" TEXT,
    "service_type" TEXT,
    "quantity" INTEGER,
    "visit_reason" TEXT,
    "person_bringing" TEXT,
    "relationship_to_owner" TEXT,
    "seller_dealer_name" TEXT,
    "email" TEXT,

    CONSTRAINT "h2_service_visits_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "h2_service_visits_source_fingerprint_key" ON "h2_service_visits"("source_fingerprint");

-- CreateIndex
CREATE UNIQUE INDEX "h2_service_visits_import_row_id_key" ON "h2_service_visits"("import_row_id");

-- CreateIndex
CREATE INDEX "h2_service_visits_service_date_idx" ON "h2_service_visits"("service_date");

-- CreateIndex
CREATE INDEX "h2_service_visits_customer_id_service_date_idx" ON "h2_service_visits"("customer_id", "service_date");

-- CreateIndex
CREATE INDEX "h2_service_visits_vehicle_id_service_date_idx" ON "h2_service_visits"("vehicle_id", "service_date");

-- AddForeignKey
ALTER TABLE "h2_service_visits" ADD CONSTRAINT "h2_service_visits_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "h2_service_visits" ADD CONSTRAINT "h2_service_visits_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "h2_service_visits" ADD CONSTRAINT "h2_service_visits_import_row_id_fkey" FOREIGN KEY ("import_row_id") REFERENCES "import_rows"("id") ON DELETE SET NULL ON UPDATE CASCADE;
