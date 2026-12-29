CREATE TABLE "stock_count" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"type" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"notes" text,
	"cancel_reason" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_count_type_valid" CHECK (type IN ('full', 'cycle')),
	CONSTRAINT "stock_count_status_valid" CHECK (status IN ('open', 'closed', 'cancelled'))
);
--> statement-breakpoint
CREATE TABLE "stock_count_line" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"count_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"expected_quantity" numeric(12, 3) DEFAULT '0.000' NOT NULL,
	"counted_quantity" numeric(12, 3),
	"difference" numeric(12, 3),
	CONSTRAINT "stock_count_line_counted_non_negative" CHECK (counted_quantity IS NULL OR counted_quantity >= 0)
);
--> statement-breakpoint
ALTER TABLE "stock_count" ADD CONSTRAINT "stock_count_warehouse_id_warehouse_id_fk" FOREIGN KEY ("warehouse_id") REFERENCES "public"."warehouse"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_count_line" ADD CONSTRAINT "stock_count_line_count_id_stock_count_id_fk" FOREIGN KEY ("count_id") REFERENCES "public"."stock_count"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_count_line" ADD CONSTRAINT "stock_count_line_variant_id_product_variant_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."product_variant"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stock_count_warehouse_idx" ON "stock_count" USING btree ("warehouse_id");--> statement-breakpoint
CREATE INDEX "stock_count_status_idx" ON "stock_count" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "stock_count_line_count_variant_unique" ON "stock_count_line" USING btree ("count_id","variant_id");