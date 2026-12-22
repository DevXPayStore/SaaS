CREATE TYPE "public"."product_change_type" AS ENUM('profit', 'max_quantity');--> statement-breakpoint
CREATE TYPE "public"."quantity_type" AS ENUM('fixed', 'range', 'list');--> statement-breakpoint
CREATE TABLE "activity_log" (
	"id" serial PRIMARY KEY NOT NULL,
	"actor_type" text DEFAULT 'admin' NOT NULL,
	"actor_id" text,
	"actor_name" text,
	"action" text NOT NULL,
	"target" text,
	"meta" jsonb,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "admins" (
	"id" serial PRIMARY KEY NOT NULL,
	"username" text NOT NULL,
	"password" text NOT NULL,
	"full_name" text NOT NULL,
	"email" text,
	"role" text DEFAULT 'admin' NOT NULL,
	"permissions" jsonb,
	"two_factor_secret" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "admins_username_unique" UNIQUE("username")
);
--> statement-breakpoint
CREATE TABLE "api_keys" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"key_value" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "api_keys_key_value_unique" UNIQUE("key_value")
);
--> statement-breakpoint
CREATE TABLE "auto_codes" (
	"id" serial PRIMARY KEY NOT NULL,
	"product_id" integer NOT NULL,
	"code" text NOT NULL,
	"note" text,
	"used" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "banners" (
	"id" serial PRIMARY KEY NOT NULL,
	"image" text NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"link" text,
	"order" integer DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"featured" boolean DEFAULT false NOT NULL,
	"show_discover_btn" boolean DEFAULT false NOT NULL,
	"show_auto_exec_btn" boolean DEFAULT false NOT NULL,
	"show_reliable_btn" boolean DEFAULT false NOT NULL,
	"show_featured_btn" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "categories" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"image" text NOT NULL,
	"order" integer DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"columns_count" integer DEFAULT 2 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "coupons" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"discount_pct" numeric(5, 2) NOT NULL,
	"max_uses" integer DEFAULT 100 NOT NULL,
	"used_count" integer DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "coupons_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "deposits" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"amount_usd" numeric(24, 12) NOT NULL,
	"amount_syp" numeric(14, 2),
	"currency" text NOT NULL,
	"method" text NOT NULL,
	"method_label" text NOT NULL,
	"transaction_id" text NOT NULL,
	"transaction_ref" text,
	"proof_image" text,
	"telegram_message_id" integer,
	"approved_via" text,
	"approved_at" timestamp,
	"status" text DEFAULT 'pending' NOT NULL,
	"expires_at" timestamp,
	"pending_review" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "identity_verifications" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"full_name" text NOT NULL,
	"id_front_image" text NOT NULL,
	"id_back_image" text NOT NULL,
	"selfie_image" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"rejection_reason" text,
	"reviewed_by" integer,
	"reviewed_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "news" (
	"id" serial PRIMARY KEY NOT NULL,
	"content" text NOT NULL,
	"type" text DEFAULT 'general' NOT NULL,
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" serial PRIMARY KEY NOT NULL,
	"target_type" text DEFAULT 'all' NOT NULL,
	"target_user_id" integer,
	"title" text,
	"content" text NOT NULL,
	"status" text DEFAULT 'sent' NOT NULL,
	"is_read" boolean DEFAULT false NOT NULL,
	"read_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "order_messages" (
	"id" serial PRIMARY KEY NOT NULL,
	"event" text NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	CONSTRAINT "order_messages_event_unique" UNIQUE("event")
);
--> statement-breakpoint
CREATE TABLE "orders" (
	"id" serial PRIMARY KEY NOT NULL,
	"order_number" text NOT NULL,
	"user_id" integer NOT NULL,
	"product_id" integer NOT NULL,
	"quantity" numeric(14, 2) NOT NULL,
	"user_identifier" text,
	"provider_order_id" text,
	"provider_order_uuid" text,
	"total_usd" numeric(24, 12) NOT NULL,
	"total_syp" numeric(14, 2) NOT NULL,
	"cost_usd" numeric(24, 12) DEFAULT '0' NOT NULL,
	"status" text DEFAULT 'wait' NOT NULL,
	"meta" jsonb,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "orders_order_number_unique" UNIQUE("order_number")
);
--> statement-breakpoint
CREATE TABLE "payment_methods" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"subtitle" text DEFAULT 'normal' NOT NULL,
	"requires_verification" boolean DEFAULT false NOT NULL,
	"instructions" text,
	"wallet_address" text,
	"logo_image" text,
	"qr_image" text,
	"show_qr_from_address" boolean DEFAULT false NOT NULL,
	"min_amount" numeric(12, 2) DEFAULT '1' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"order" integer DEFAULT 0 NOT NULL,
	"category" text,
	"display_config" jsonb,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now(),
	CONSTRAINT "payment_methods_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "product_changes_log" (
	"id" serial PRIMARY KEY NOT NULL,
	"product_id" integer NOT NULL,
	"change_type" "product_change_type" NOT NULL,
	"old_value" text,
	"new_value" text,
	"provider_snapshot" jsonb,
	"admin_id" integer,
	"changed_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "product_groups" (
	"id" serial PRIMARY KEY NOT NULL,
	"category_id" integer NOT NULL,
	"name" text NOT NULL,
	"image" text NOT NULL,
	"order" integer DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "product_page_config" (
	"id" serial PRIMARY KEY NOT NULL,
	"sections" jsonb DEFAULT '[]' NOT NULL,
	"customization" jsonb DEFAULT '{}' NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "products" (
	"id" serial PRIMARY KEY NOT NULL,
	"category_id" integer NOT NULL,
	"group_id" integer,
	"name" text NOT NULL,
	"image" text NOT NULL,
	"price_usd" numeric(24, 12) NOT NULL,
	"price_syp" numeric(14, 2) NOT NULL,
	"base_price_usd" numeric(24, 12),
	"provider_unit_price" numeric(16, 8),
	"store_profit_per_unit" numeric(16, 8) DEFAULT '0' NOT NULL,
	"final_unit_price" numeric(16, 8),
	"product_type" text DEFAULT 'package' NOT NULL,
	"available" boolean DEFAULT true NOT NULL,
	"order" integer DEFAULT 0 NOT NULL,
	"min_qty" numeric(14, 2),
	"max_qty" numeric(14, 2),
	"min_quantity" integer,
	"max_quantity" integer,
	"quantity_type" "quantity_type" DEFAULT 'fixed' NOT NULL,
	"quantity_values" jsonb,
	"params" jsonb,
	"description" text,
	"featured" boolean DEFAULT false NOT NULL,
	"provider_id" integer,
	"source" text DEFAULT 'manual' NOT NULL,
	"provider_product_id" integer
);
--> statement-breakpoint
CREATE TABLE "providers" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"api_url" text,
	"api_key" text,
	"notes" text,
	"priority" integer DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"provider_type" text DEFAULT 'custom',
	"products_endpoint" text,
	"profile_endpoint" text,
	"order_endpoint" text,
	"check_endpoint" text,
	"token_header" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shamcash_used_transaction_refs" (
	"id" serial PRIMARY KEY NOT NULL,
	"transaction_ref" text NOT NULL,
	"deposit_id" integer,
	"user_id" integer,
	"invoice_id" text,
	"amount_usd" numeric(24, 12),
	"amount_syp" numeric(14, 2),
	"currency" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "social_links" (
	"id" serial PRIMARY KEY NOT NULL,
	"platform" text NOT NULL,
	"url" text NOT NULL,
	"label" text NOT NULL,
	"order" integer DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"icon" text
);
--> statement-breakpoint
CREATE TABLE "ticket_messages" (
	"id" serial PRIMARY KEY NOT NULL,
	"ticket_id" integer NOT NULL,
	"sender_type" text DEFAULT 'user' NOT NULL,
	"sender_name" text DEFAULT 'user' NOT NULL,
	"message" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tickets" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer,
	"user_name" text,
	"user_email" text,
	"subject" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"priority" text DEFAULT 'medium',
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_favorites" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"product_id" integer NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "unique_user_product_favorite" UNIQUE("user_id","product_id")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" serial PRIMARY KEY NOT NULL,
	"display_id" text,
	"telegram_id" text,
	"username" text NOT NULL,
	"email" text,
	"password_hash" text,
	"avatar_url" text,
	"balance_usd" numeric(24, 12) DEFAULT '0' NOT NULL,
	"balance_syp" numeric(14, 2) DEFAULT '0' NOT NULL,
	"total_spent" numeric(24, 12) DEFAULT '0' NOT NULL,
	"role" text DEFAULT 'user' NOT NULL,
	"banned" boolean DEFAULT false NOT NULL,
	"vip_level" integer DEFAULT 1 NOT NULL,
	"referral_code" text,
	"referred_by" integer,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "users_display_id_unique" UNIQUE("display_id"),
	CONSTRAINT "users_telegram_id_unique" UNIQUE("telegram_id"),
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "verify_rate_limits" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer,
	"deposit_id" integer,
	"ip_address" text,
	"attempt_count" integer DEFAULT 1 NOT NULL,
	"window_started_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vip_memberships" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"name_ar" text DEFAULT '' NOT NULL,
	"level_order" integer DEFAULT 1 NOT NULL,
	"required_amount" numeric(12, 2) DEFAULT '0' NOT NULL,
	"discount_percent" numeric(5, 2) DEFAULT '0' NOT NULL,
	"discount_fixed_amount" numeric(16, 8) DEFAULT '0' NOT NULL,
	"profit_pct" numeric(5, 2),
	"badge_color" text DEFAULT '#C8A45C',
	"badge" text,
	"benefits" jsonb DEFAULT '[]'::jsonb,
	"description" text,
	"hidden" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wallet_entries" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"currency" text NOT NULL,
	"amount" numeric(25, 12) NOT NULL,
	"balance_after" numeric(25, 12) NOT NULL,
	"kind" text NOT NULL,
	"source_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wallet_event" UNIQUE("kind","source_id","currency")
);
--> statement-breakpoint
ALTER TABLE "auto_codes" ADD CONSTRAINT "auto_codes_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deposits" ADD CONSTRAINT "deposits_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity_verifications" ADD CONSTRAINT "identity_verifications_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_changes_log" ADD CONSTRAINT "product_changes_log_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_changes_log" ADD CONSTRAINT "product_changes_log_admin_id_admins_id_fk" FOREIGN KEY ("admin_id") REFERENCES "public"."admins"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_groups" ADD CONSTRAINT "product_groups_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_group_id_product_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."product_groups"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shamcash_used_transaction_refs" ADD CONSTRAINT "shamcash_used_transaction_refs_deposit_id_deposits_id_fk" FOREIGN KEY ("deposit_id") REFERENCES "public"."deposits"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shamcash_used_transaction_refs" ADD CONSTRAINT "shamcash_used_transaction_refs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_favorites" ADD CONSTRAINT "user_favorites_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_favorites" ADD CONSTRAINT "user_favorites_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "idx_deposits_approved_tx_ref" ON "deposits" USING btree ("transaction_ref") WHERE status = 'approved' AND transaction_ref IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_deposits_user_created" ON "deposits" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_deposits_tx_id" ON "deposits" USING btree ("transaction_id");--> statement-breakpoint
CREATE INDEX "idx_deposits_status" ON "deposits" USING btree ("status");--> statement-breakpoint
CREATE INDEX "idx_notifications_user_read" ON "notifications" USING btree ("target_user_id","is_read");--> statement-breakpoint
CREATE INDEX "idx_orders_user_created" ON "orders" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_orders_status" ON "orders" USING btree ("status");--> statement-breakpoint
CREATE INDEX "idx_orders_product" ON "orders" USING btree ("product_id");--> statement-breakpoint
CREATE INDEX "idx_products_category" ON "products" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "idx_products_group" ON "products" USING btree ("group_id");--> statement-breakpoint
CREATE UNIQUE INDEX "idx_shamcash_used_refs_ref" ON "shamcash_used_transaction_refs" USING btree ("transaction_ref");--> statement-breakpoint
CREATE UNIQUE INDEX "verify_rate_limits_user_dep_unique" ON "verify_rate_limits" USING btree ("user_id","deposit_id");--> statement-breakpoint
CREATE UNIQUE INDEX "idx_verify_rate_limits_ip_dep" ON "verify_rate_limits" USING btree ("ip_address","deposit_id");--> statement-breakpoint
CREATE INDEX "wallet_user_history" ON "wallet_entries" USING btree ("user_id","currency","id");
CREATE TABLE contact_messages (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        name TEXT NOT NULL,
        email TEXT NOT NULL,
        subject TEXT NOT NULL,
        message TEXT NOT NULL,
        status TEXT DEFAULT 'new',
        created_at TIMESTAMP DEFAULT NOW()
      );
