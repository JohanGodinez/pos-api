CREATE TABLE "tenant_user_lookup" (
	"email" text NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tenant_user_lookup_email_tenant_id_pk" PRIMARY KEY("email","tenant_id")
);
--> statement-breakpoint
ALTER TABLE "tenant_user_lookup" ADD CONSTRAINT "tenant_user_lookup_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tenant_user_lookup_email_idx" ON "tenant_user_lookup" USING btree ("email");