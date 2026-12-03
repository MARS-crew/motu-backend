-- CreateEnum
CREATE TYPE "push_delivery_status" AS ENUM ('PENDING', 'SENDING', 'RECEIPT', 'CHECKING', 'ACCEPTED', 'SKIPPED', 'FAILED', 'UNKNOWN');

-- CreateTable
CREATE TABLE "push_installations" (
    "id" UUID NOT NULL,
    "user_id" INTEGER NOT NULL,
    "refresh_token_id" INTEGER NOT NULL,
    "project_id" UUID NOT NULL,
    "expo_push_token" VARCHAR(255),
    "platform" VARCHAR(10) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "create_date" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "modified_date" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "push_installations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "push_deliveries" (
    "id" UUID NOT NULL,
    "notification_id" INTEGER NOT NULL,
    "installation_id" UUID NOT NULL,
    "installation_version" INTEGER NOT NULL,
    "user_id" INTEGER NOT NULL,
    "status" "push_delivery_status" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "receipt_id" VARCHAR(255),
    "receipt_deadline" TIMESTAMPTZ(3),
    "lease_id" UUID,
    "locked_until" TIMESTAMPTZ(3),
    "reason" VARCHAR(80),
    "create_date" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "modified_date" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "push_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "push_delivery_results" (
    "id" UUID NOT NULL,
    "delivery_id" UUID NOT NULL,
    "phase" VARCHAR(10) NOT NULL,
    "outcome" VARCHAR(30) NOT NULL,
    "error_code" VARCHAR(80),
    "receipt_id" VARCHAR(255),
    "create_date" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(3),

    CONSTRAINT "push_delivery_results_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "push_installations_expo_push_token_key" ON "push_installations"("expo_push_token");

-- CreateIndex
CREATE INDEX "push_installations_user_id_is_active_idx" ON "push_installations"("user_id", "is_active");

-- CreateIndex
CREATE INDEX "push_deliveries_status_next_attempt_at_idx" ON "push_deliveries"("status", "next_attempt_at");

-- CreateIndex
CREATE UNIQUE INDEX "push_deliveries_notification_id_installation_id_key" ON "push_deliveries"("notification_id", "installation_id");

-- CreateIndex
CREATE INDEX "push_delivery_results_delivery_id_create_date_idx" ON "push_delivery_results"("delivery_id", "create_date");

-- AddForeignKey
ALTER TABLE "push_installations" ADD CONSTRAINT "push_installations_refresh_token_id_fkey" FOREIGN KEY ("refresh_token_id") REFERENCES "refresh_tokens"("refresh_token_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "push_deliveries" ADD CONSTRAINT "push_deliveries_notification_id_fkey" FOREIGN KEY ("notification_id") REFERENCES "notifications"("notification_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "push_deliveries" ADD CONSTRAINT "push_deliveries_installation_id_fkey" FOREIGN KEY ("installation_id") REFERENCES "push_installations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "push_delivery_results" ADD CONSTRAINT "push_delivery_results_delivery_id_fkey" FOREIGN KEY ("delivery_id") REFERENCES "push_deliveries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE push_installations ADD CONSTRAINT push_installation_platform CHECK (platform IN ('android','ios'));
ALTER TABLE push_installations ADD CONSTRAINT push_installation_version CHECK (version > 0);
ALTER TABLE push_installations ADD CONSTRAINT push_installation_active_token CHECK (NOT is_active OR expo_push_token IS NOT NULL);
ALTER TABLE push_deliveries ADD CONSTRAINT push_delivery_attempts CHECK (attempts >= 0 AND attempts <= 5);
