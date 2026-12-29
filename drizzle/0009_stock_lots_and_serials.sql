CREATE TABLE "stock_lot" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"variant_id" uuid NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"lot_number" text NOT NULL,
	"expires_at" timestamp with time zone,
	"quantity" numeric(12, 3) DEFAULT '0.000' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_lot_quantity_non_negative" CHECK (quantity >= 0)
);
--> statement-breakpoint
CREATE TABLE "stock_serial" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"variant_id" uuid NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"serial_number" text NOT NULL,
	"status" text DEFAULT 'available' NOT NULL,
	"lot_id" uuid,
	"last_movement_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_serial_status_valid" CHECK (status IN ('available', 'sold', 'adjusted_out'))
);
--> statement-breakpoint
ALTER TABLE "stock_lot" ADD CONSTRAINT "stock_lot_variant_id_product_variant_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."product_variant"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_lot" ADD CONSTRAINT "stock_lot_warehouse_id_warehouse_id_fk" FOREIGN KEY ("warehouse_id") REFERENCES "public"."warehouse"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_serial" ADD CONSTRAINT "stock_serial_variant_id_product_variant_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."product_variant"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_serial" ADD CONSTRAINT "stock_serial_warehouse_id_warehouse_id_fk" FOREIGN KEY ("warehouse_id") REFERENCES "public"."warehouse"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_serial" ADD CONSTRAINT "stock_serial_lot_id_stock_lot_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."stock_lot"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_serial" ADD CONSTRAINT "stock_serial_last_movement_id_stock_movement_id_fk" FOREIGN KEY ("last_movement_id") REFERENCES "public"."stock_movement"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "stock_lot_variant_warehouse_number_unique" ON "stock_lot" USING btree ("variant_id","warehouse_id","lot_number");--> statement-breakpoint
CREATE INDEX "stock_lot_fefo_idx" ON "stock_lot" USING btree ("variant_id","warehouse_id","expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "stock_serial_variant_number_unique" ON "stock_serial" USING btree ("variant_id","serial_number");--> statement-breakpoint
CREATE INDEX "stock_serial_warehouse_status_idx" ON "stock_serial" USING btree ("variant_id","warehouse_id","status");