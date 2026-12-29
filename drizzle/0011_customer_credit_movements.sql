CREATE TABLE "customer_credit_movement" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid NOT NULL,
	"type" text NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"balance_after" numeric(12, 2) NOT NULL,
	"payment_method" text,
	"sale_id" uuid,
	"cash_session_id" uuid,
	"reference" text,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customer_credit_movement_amount_positive" CHECK (amount > 0),
	CONSTRAINT "customer_credit_movement_balance_non_negative" CHECK (balance_after >= 0),
	CONSTRAINT "customer_credit_movement_type_valid" CHECK (type IN ('charge', 'payment', 'void_refund'))
);
--> statement-breakpoint
ALTER TABLE "customer_credit_movement" ADD CONSTRAINT "customer_credit_movement_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_credit_movement" ADD CONSTRAINT "customer_credit_movement_sale_id_sale_id_fk" FOREIGN KEY ("sale_id") REFERENCES "public"."sale"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_credit_movement" ADD CONSTRAINT "customer_credit_movement_cash_session_id_cash_session_id_fk" FOREIGN KEY ("cash_session_id") REFERENCES "public"."cash_session"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "customer_credit_movement_customer_idx" ON "customer_credit_movement" USING btree ("customer_id","created_at");--> statement-breakpoint
CREATE INDEX "customer_credit_movement_sale_idx" ON "customer_credit_movement" USING btree ("sale_id");