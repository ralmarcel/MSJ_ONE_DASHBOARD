ALTER TABLE "niguri_h1_snapshots"
ADD COLUMN "total_hot_prospect" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "total_low_prospect" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "total_not_deal" INTEGER NOT NULL DEFAULT 0;
