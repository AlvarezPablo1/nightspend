CREATE TABLE "captured_expenses" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"status" text DEFAULT 'pendiente' NOT NULL,
	"raw_text" text NOT NULL,
	"amount" bigint,
	"currency" text DEFAULT 'ARS' NOT NULL,
	"date" date,
	"description" text,
	"place" text,
	"expense_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "capture_token_hash" text;--> statement-breakpoint
ALTER TABLE "captured_expenses" ADD CONSTRAINT "captured_expenses_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "captured_expenses" ADD CONSTRAINT "captured_expenses_expense_id_expenses_id_fk" FOREIGN KEY ("expense_id") REFERENCES "public"."expenses"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "captured_expenses_user_status_idx" ON "captured_expenses" USING btree ("user_id","status");--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_capture_token_hash_unique" UNIQUE("capture_token_hash");