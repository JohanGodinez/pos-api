CREATE TABLE "sale_return" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sale_id" uuid NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"cash_session_id" uuid,
	"refund_method" text NOT NULL,
	"total" numeric(12, 2) NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sale_return_total_positive" CHECK (total > 0)
);
--> statement-breakpoint
CREATE TABLE "sale_return_line" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"return_id" uuid NOT NULL,
	"sale_line_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"quantity" numeric(12, 3) NOT NULL,
	"refund_amount" numeric(12, 2) NOT NULL,
	CONSTRAINT "sale_return_line_quantity_positive" CHECK (quantity > 0),
	CONSTRAINT "sale_return_line_refund_non_negative" CHECK (refund_amount >= 0)
);
--> statement-breakpoint
ALTER TABLE "sale_return" ADD CONSTRAINT "sale_return_sale_id_sale_id_fk" FOREIGN KEY ("sale_id") REFERENCES "public"."sale"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_return" ADD CONSTRAINT "sale_return_warehouse_id_warehouse_id_fk" FOREIGN KEY ("warehouse_id") REFERENCES "public"."warehouse"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_return" ADD CONSTRAINT "sale_return_cash_session_id_cash_session_id_fk" FOREIGN KEY ("cash_session_id") REFERENCES "public"."cash_session"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_return_line" ADD CONSTRAINT "sale_return_line_return_id_sale_return_id_fk" FOREIGN KEY ("return_id") REFERENCES "public"."sale_return"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_return_line" ADD CONSTRAINT "sale_return_line_sale_line_id_sale_line_id_fk" FOREIGN KEY ("sale_line_id") REFERENCES "public"."sale_line"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_return_line" ADD CONSTRAINT "sale_return_line_variant_id_product_variant_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."product_variant"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sale_return_sale_id_idx" ON "sale_return" USING btree ("sale_id");--> statement-breakpoint
CREATE INDEX "sale_return_line_return_id_idx" ON "sale_return_line" USING btree ("return_id");--> statement-breakpoint
CREATE INDEX "sale_return_line_sale_line_id_idx" ON "sale_return_line" USING btree ("sale_line_id");