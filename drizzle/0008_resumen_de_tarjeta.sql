ALTER TABLE "recurrings" ADD COLUMN "card_statement" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Los resúmenes que ya existen: los "solo recordatorio" y los que se llaman "Resumen…" y se pagan con crédito.
UPDATE "recurrings" SET "card_statement" = true
WHERE "creates_expense" = false
   OR ("name" ILIKE 'resumen%' AND "payment_method_id" IN (SELECT "id" FROM "payment_methods" WHERE "type" = 'credito'));
