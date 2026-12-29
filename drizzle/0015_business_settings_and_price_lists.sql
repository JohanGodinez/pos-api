CREATE TABLE "business_settings" (
	"id" text PRIMARY KEY DEFAULT 'default' NOT NULL,
	"business_name" text DEFAULT 'Mi Negocio' NOT NULL,
	"tax_id" text,
	"phone" text,
	"address" text,
	"currency_code" text DEFAULT 'USD' NOT NULL,
	"currency_symbol" text DEFAULT '$' NOT NULL,
	"time_zone" text DEFAULT 'America/Managua' NOT NULL,
	"receipt_footer" text DEFAULT '¡Gracias por su compra!' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "price_list" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "price_list_item" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"price_list_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"price" numeric(12, 2) NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "price_list_item_price_non_negative" CHECK (price >= 0)
);
--> statement-breakpoint
ALTER TABLE "customer" ADD COLUMN "price_list_id" uuid;--> statement-breakpoint
ALTER TABLE "price_list_item" ADD CONSTRAINT "price_list_item_price_list_id_price_list_id_fk" FOREIGN KEY ("price_list_id") REFERENCES "public"."price_list"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_list_item" ADD CONSTRAINT "price_list_item_variant_id_product_variant_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."product_variant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "price_list_code_unique" ON "price_list" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "price_list_item_list_variant_unique" ON "price_list_item" USING btree ("price_list_id","variant_id");--> statement-breakpoint
CREATE INDEX "price_list_item_variant_idx" ON "price_list_item" USING btree ("variant_id");--> statement-breakpoint
ALTER TABLE "customer" ADD CONSTRAINT "customer_price_list_id_price_list_id_fk" FOREIGN KEY ("price_list_id") REFERENCES "public"."price_list"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "customer_price_list_idx" ON "customer" USING btree ("price_list_id");