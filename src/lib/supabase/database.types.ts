export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "17.1"
  }
  public: {
    Tables: {
      analytics_sync_log: {
        Row: {
          created_at: string
          created_by: string | null
          details: NonNullable<Json>
          id: string
          kind: string
          message: string
          ok: boolean
          range_from: string | null
          range_to: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          details?: NonNullable<Json>
          id?: string
          kind: string
          message: string
          ok: boolean
          range_from?: string | null
          range_to?: string | null
        }
        Update: {
          created_at?: string
          created_by?: string | null
          details?: NonNullable<Json>
          id?: string
          kind?: string
          message?: string
          ok?: boolean
          range_from?: string | null
          range_to?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "analytics_sync_log_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      app_settings: {
        Row: {
          brand_color: string
          charges_gst_percent: number
          cod_remittance_days: number
          company_address: string | null
          company_email: string | null
          company_name: string
          company_phone: string | null
          company_website: string | null
          default_gst_percent: number
          default_sla_days: number
          delivery_cost_alert_percent: number
          gateway_fee_percent: number
          gateway_fixed_fee: number
          gstin: string | null
          id: boolean
          import_backfill_days: number
          logo_path: string | null
          no_scan_hours: number
          polling_interval_minutes: number
          sales_can_see_costs: boolean
          shopify_fee_percent: number
          support_email: string | null
          timezone: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          brand_color?: string
          charges_gst_percent?: number
          cod_remittance_days?: number
          company_address?: string | null
          company_email?: string | null
          company_name?: string
          company_phone?: string | null
          company_website?: string | null
          default_gst_percent?: number
          default_sla_days?: number
          delivery_cost_alert_percent?: number
          gateway_fee_percent?: number
          gateway_fixed_fee?: number
          gstin?: string | null
          id?: boolean
          import_backfill_days?: number
          logo_path?: string | null
          no_scan_hours?: number
          polling_interval_minutes?: number
          sales_can_see_costs?: boolean
          shopify_fee_percent?: number
          support_email?: string | null
          timezone?: string
          updated_at?: string
        }
        Update: {
          brand_color?: string
          charges_gst_percent?: number
          cod_remittance_days?: number
          company_address?: string | null
          company_email?: string | null
          company_name?: string
          company_phone?: string | null
          company_website?: string | null
          default_gst_percent?: number
          default_sla_days?: number
          delivery_cost_alert_percent?: number
          gateway_fee_percent?: number
          gateway_fixed_fee?: number
          gstin?: string | null
          id?: boolean
          import_backfill_days?: number
          logo_path?: string | null
          no_scan_hours?: number
          polling_interval_minutes?: number
          sales_can_see_costs?: boolean
          shopify_fee_percent?: number
          support_email?: string | null
          timezone?: string
          updated_at?: string
        }
        Relationships: []
      }
      audit_log: {
        Row: {
          action: string
          actor_id: string | null
          actor_type: string
          after: Json | null
          before: Json | null
          created_at: string
          entity: string
          entity_id: string | null
          id: number
          meta: Json | null
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id?: string | null
          actor_type: string
          after?: Json | null
          before?: Json | null
          created_at?: string
          entity: string
          entity_id?: string | null
          id?: never
          meta?: Json | null
        }
        Update: {
          action?: string
          actor_id?: string | null
          actor_type?: string
          after?: Json | null
          before?: Json | null
          created_at?: string
          entity?: string
          entity_id?: string | null
          id?: never
          meta?: Json | null
        }
        Relationships: []
      }
      box_presets: {
        Row: {
          created_at: string
          height_cm: number
          id: string
          length_cm: number
          name: string
          sort_order: number
          updated_at: string
          width_cm: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          height_cm: number
          id?: string
          length_cm: number
          name: string
          sort_order?: number
          updated_at?: string
          width_cm: number
        }
        Update: {
          created_at?: string
          height_cm?: number
          id?: string
          length_cm?: number
          name?: string
          sort_order?: number
          updated_at?: string
          width_cm?: number
        }
        Relationships: []
      }
      cod_records: {
        Row: {
          amount: number
          collected_at: string | null
          created_at: string
          currency: string
          expected_remittance_on: string | null
          id: string
          notes: string | null
          remittance_id: string | null
          remittance_ref: string | null
          remitted_amount: number | null
          remitted_at: string | null
          shipment_id: string
          status: Database["public"]["Enums"]["cod_status"]
          updated_at: string
          updated_by: string | null
          utr: string | null
        }
        ComputedFields: never
        Insert: {
          amount: number
          collected_at?: string | null
          created_at?: string
          currency?: string
          expected_remittance_on?: string | null
          id?: string
          notes?: string | null
          remittance_id?: string | null
          remittance_ref?: string | null
          remitted_amount?: number | null
          remitted_at?: string | null
          shipment_id: string
          status?: Database["public"]["Enums"]["cod_status"]
          updated_at?: string
          updated_by?: string | null
          utr?: string | null
        }
        Update: {
          amount?: number
          collected_at?: string | null
          created_at?: string
          currency?: string
          expected_remittance_on?: string | null
          id?: string
          notes?: string | null
          remittance_id?: string | null
          remittance_ref?: string | null
          remitted_amount?: number | null
          remitted_at?: string | null
          shipment_id?: string
          status?: Database["public"]["Enums"]["cod_status"]
          updated_at?: string
          updated_by?: string | null
          utr?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "cod_records_remittance_id_fkey"
            columns: ["remittance_id"]
            isOneToOne: false
            referencedRelation: "remittances"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cod_records_shipment_id_fkey"
            columns: ["shipment_id"]
            isOneToOne: true
            referencedRelation: "analytics_shipment_facts"
            referencedColumns: ["shipment_id"]
          },
          {
            foreignKeyName: "cod_records_shipment_id_fkey"
            columns: ["shipment_id"]
            isOneToOne: true
            referencedRelation: "shipments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cod_records_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      couriers: {
        Row: {
          adapter_key: string
          code: string
          created_at: string
          credentials_encrypted: string | null
          id: string
          is_enabled: boolean
          last_error: string | null
          last_error_at: string | null
          last_success_at: string | null
          last_sync_at: string | null
          name: string
          settings: NonNullable<Json>
          updated_at: string
          webhook_secret_encrypted: string | null
        }
        ComputedFields: never
        Insert: {
          adapter_key: string
          code: string
          created_at?: string
          credentials_encrypted?: string | null
          id?: string
          is_enabled?: boolean
          last_error?: string | null
          last_error_at?: string | null
          last_success_at?: string | null
          last_sync_at?: string | null
          name: string
          settings?: NonNullable<Json>
          updated_at?: string
          webhook_secret_encrypted?: string | null
        }
        Update: {
          adapter_key?: string
          code?: string
          created_at?: string
          credentials_encrypted?: string | null
          id?: string
          is_enabled?: boolean
          last_error?: string | null
          last_error_at?: string | null
          last_success_at?: string | null
          last_sync_at?: string | null
          name?: string
          settings?: NonNullable<Json>
          updated_at?: string
          webhook_secret_encrypted?: string | null
        }
        Relationships: []
      }
      customers: {
        Row: {
          company: string | null
          created_at: string
          email: string | null
          id: string
          is_demo: boolean
          name: string
          phone: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          company?: string | null
          created_at?: string
          email?: string | null
          id?: string
          is_demo?: boolean
          name: string
          phone?: string | null
          updated_at?: string
        }
        Update: {
          company?: string | null
          created_at?: string
          email?: string | null
          id?: string
          is_demo?: boolean
          name?: string
          phone?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      exception_notes: {
        Row: {
          author_id: string | null
          body: string
          created_at: string
          exception_id: string
          id: string
        }
        ComputedFields: never
        Insert: {
          author_id?: string | null
          body: string
          created_at?: string
          exception_id: string
          id?: string
        }
        Update: {
          author_id?: string | null
          body?: string
          created_at?: string
          exception_id?: string
          id?: string
        }
        Relationships: [
          {
            foreignKeyName: "exception_notes_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "exception_notes_exception_id_fkey"
            columns: ["exception_id"]
            isOneToOne: false
            referencedRelation: "exceptions"
            referencedColumns: ["id"]
          },
        ]
      }
      exceptions: {
        Row: {
          assignee_id: string | null
          created_at: string
          details: string | null
          follow_up_at: string | null
          id: string
          is_auto: boolean
          last_detected_at: string
          opened_at: string
          priority: Database["public"]["Enums"]["exception_priority"]
          resolution_note: string | null
          resolution_reason: string | null
          resolved_at: string | null
          resolved_by: string | null
          shipment_id: string
          status: Database["public"]["Enums"]["exception_status"]
          title: string
          type: Database["public"]["Enums"]["exception_type"]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          assignee_id?: string | null
          created_at?: string
          details?: string | null
          follow_up_at?: string | null
          id?: string
          is_auto?: boolean
          last_detected_at?: string
          opened_at?: string
          priority?: Database["public"]["Enums"]["exception_priority"]
          resolution_note?: string | null
          resolution_reason?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          shipment_id: string
          status?: Database["public"]["Enums"]["exception_status"]
          title: string
          type: Database["public"]["Enums"]["exception_type"]
          updated_at?: string
        }
        Update: {
          assignee_id?: string | null
          created_at?: string
          details?: string | null
          follow_up_at?: string | null
          id?: string
          is_auto?: boolean
          last_detected_at?: string
          opened_at?: string
          priority?: Database["public"]["Enums"]["exception_priority"]
          resolution_note?: string | null
          resolution_reason?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          shipment_id?: string
          status?: Database["public"]["Enums"]["exception_status"]
          title?: string
          type?: Database["public"]["Enums"]["exception_type"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "exceptions_assignee_id_fkey"
            columns: ["assignee_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "exceptions_resolved_by_fkey"
            columns: ["resolved_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "exceptions_shipment_id_fkey"
            columns: ["shipment_id"]
            isOneToOne: false
            referencedRelation: "analytics_shipment_facts"
            referencedColumns: ["shipment_id"]
          },
          {
            foreignKeyName: "exceptions_shipment_id_fkey"
            columns: ["shipment_id"]
            isOneToOne: false
            referencedRelation: "shipments"
            referencedColumns: ["id"]
          },
        ]
      }
      external_sales: {
        Row: {
          category: string | null
          city: string | null
          cost: number | null
          created_at: string
          customer: string | null
          gst_percent: number | null
          id: string
          order_no: string
          payment_type: string | null
          postal_code: string | null
          product: string | null
          qty: number
          sale_date: string
          sku: string
          source_file: string | null
          state: string | null
          value: number
          values_include_gst: boolean
        }
        ComputedFields: never
        Insert: {
          category?: string | null
          city?: string | null
          cost?: number | null
          created_at?: string
          customer?: string | null
          gst_percent?: number | null
          id?: string
          order_no: string
          payment_type?: string | null
          postal_code?: string | null
          product?: string | null
          qty?: number
          sale_date: string
          sku?: string
          source_file?: string | null
          state?: string | null
          value: number
          values_include_gst?: boolean
        }
        Update: {
          category?: string | null
          city?: string | null
          cost?: number | null
          created_at?: string
          customer?: string | null
          gst_percent?: number | null
          id?: string
          order_no?: string
          payment_type?: string | null
          postal_code?: string | null
          product?: string | null
          qty?: number
          sale_date?: string
          sku?: string
          source_file?: string | null
          state?: string | null
          value?: number
          values_include_gst?: boolean
        }
        Relationships: []
      }
      notification_outbox: {
        Row: {
          attempts: number
          audience: string
          body: string
          channel: Database["public"]["Enums"]["notification_channel"]
          created_at: string
          dedupe_key: string
          error: string | null
          event: string
          id: string
          provider: string | null
          provider_message_id: string | null
          recipient: string
          sent_at: string | null
          shipment_id: string | null
          status: string
          subject: string | null
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          audience: string
          body: string
          channel: Database["public"]["Enums"]["notification_channel"]
          created_at?: string
          dedupe_key: string
          error?: string | null
          event: string
          id?: string
          provider?: string | null
          provider_message_id?: string | null
          recipient: string
          sent_at?: string | null
          shipment_id?: string | null
          status?: string
          subject?: string | null
        }
        Update: {
          attempts?: number
          audience?: string
          body?: string
          channel?: Database["public"]["Enums"]["notification_channel"]
          created_at?: string
          dedupe_key?: string
          error?: string | null
          event?: string
          id?: string
          provider?: string | null
          provider_message_id?: string | null
          recipient?: string
          sent_at?: string | null
          shipment_id?: string | null
          status?: string
          subject?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "notification_outbox_shipment_id_fkey"
            columns: ["shipment_id"]
            isOneToOne: false
            referencedRelation: "analytics_shipment_facts"
            referencedColumns: ["shipment_id"]
          },
          {
            foreignKeyName: "notification_outbox_shipment_id_fkey"
            columns: ["shipment_id"]
            isOneToOne: false
            referencedRelation: "shipments"
            referencedColumns: ["id"]
          },
        ]
      }
      notification_rules: {
        Row: {
          audience: string
          channel: Database["public"]["Enums"]["notification_channel"]
          event: string
          id: string
          internal_recipients: string[]
          is_enabled: boolean
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          audience: string
          channel: Database["public"]["Enums"]["notification_channel"]
          event: string
          id?: string
          internal_recipients?: string[]
          is_enabled?: boolean
          updated_at?: string
        }
        Update: {
          audience?: string
          channel?: Database["public"]["Enums"]["notification_channel"]
          event?: string
          id?: string
          internal_recipients?: string[]
          is_enabled?: boolean
          updated_at?: string
        }
        Relationships: []
      }
      notification_templates: {
        Row: {
          body: string
          channel: Database["public"]["Enums"]["notification_channel"]
          event: string
          id: string
          is_active: boolean
          subject: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          body: string
          channel: Database["public"]["Enums"]["notification_channel"]
          event: string
          id?: string
          is_active?: boolean
          subject?: string | null
          updated_at?: string
        }
        Update: {
          body?: string
          channel?: Database["public"]["Enums"]["notification_channel"]
          event?: string
          id?: string
          is_active?: boolean
          subject?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      order_links: {
        Row: {
          created_at: string
          decided_at: string | null
          decided_by: string | null
          manual: boolean
          method: string
          note: string | null
          shipment_id: string
          shopify_order_id: string | null
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          manual?: boolean
          method: string
          note?: string | null
          shipment_id: string
          shopify_order_id?: string | null
          status: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          manual?: boolean
          method?: string
          note?: string | null
          shipment_id?: string
          shopify_order_id?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "order_links_decided_by_fkey"
            columns: ["decided_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_links_shipment_id_fkey"
            columns: ["shipment_id"]
            isOneToOne: true
            referencedRelation: "analytics_shipment_facts"
            referencedColumns: ["shipment_id"]
          },
          {
            foreignKeyName: "order_links_shipment_id_fkey"
            columns: ["shipment_id"]
            isOneToOne: true
            referencedRelation: "shipments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_links_shopify_order_id_fkey"
            columns: ["shopify_order_id"]
            isOneToOne: false
            referencedRelation: "shopify_orders"
            referencedColumns: ["id"]
          },
        ]
      }
      other_costs: {
        Row: {
          amount: number
          category: string
          created_at: string
          id: string
          month: string
          note: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          category: string
          created_at?: string
          id?: string
          month: string
          note?: string | null
          updated_at?: string
        }
        Update: {
          amount?: number
          category?: string
          created_at?: string
          id?: string
          month?: string
          note?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      pickup_addresses: {
        Row: {
          address1: string
          address2: string | null
          city: string
          contact_name: string
          country: string
          created_at: string
          email: string | null
          gstin: string | null
          id: string
          is_active: boolean
          is_default: boolean
          name: string
          phone: string
          postal_code: string
          registrations: NonNullable<Json>
          state: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          address1: string
          address2?: string | null
          city: string
          contact_name: string
          country?: string
          created_at?: string
          email?: string | null
          gstin?: string | null
          id?: string
          is_active?: boolean
          is_default?: boolean
          name: string
          phone: string
          postal_code: string
          registrations?: NonNullable<Json>
          state: string
          updated_at?: string
        }
        Update: {
          address1?: string
          address2?: string | null
          city?: string
          contact_name?: string
          country?: string
          created_at?: string
          email?: string | null
          gstin?: string | null
          id?: string
          is_active?: boolean
          is_default?: boolean
          name?: string
          phone?: string
          postal_code?: string
          registrations?: NonNullable<Json>
          state?: string
          updated_at?: string
        }
        Relationships: []
      }
      pincode_directory: {
        Row: {
          city: string | null
          fetched_at: string
          pincode: string
          source: string
          state: string | null
        }
        ComputedFields: never
        Insert: {
          city?: string | null
          fetched_at?: string
          pincode: string
          source: string
          state?: string | null
        }
        Update: {
          city?: string | null
          fetched_at?: string
          pincode?: string
          source?: string
          state?: string | null
        }
        Relationships: []
      }
      product_mappings: {
        Row: {
          created_at: string
          created_by: string | null
          description: string
          description_key: string
          id: string
          product_title: string
          sku: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          description: string
          description_key: string
          id?: string
          product_title: string
          sku?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          description?: string
          description_key?: string
          id?: string
          product_title?: string
          sku?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_mappings_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      products: {
        Row: {
          category: string | null
          cost_price: number | null
          created_at: string
          gst_percent: number | null
          id: string
          is_demo: boolean
          name: string
          selling_price: number | null
          sku: string
          unit_value: number | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          category?: string | null
          cost_price?: number | null
          created_at?: string
          gst_percent?: number | null
          id?: string
          is_demo?: boolean
          name: string
          selling_price?: number | null
          sku: string
          unit_value?: number | null
          updated_at?: string
        }
        Update: {
          category?: string | null
          cost_price?: number | null
          created_at?: string
          gst_percent?: number | null
          id?: string
          is_demo?: boolean
          name?: string
          selling_price?: number | null
          sku?: string
          unit_value?: number | null
          updated_at?: string
        }
        Relationships: []
      }
      profiles: {
        Row: {
          created_at: string
          email: string
          full_name: string
          id: string
          is_active: boolean
          role: Database["public"]["Enums"]["user_role"]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email: string
          full_name?: string
          id: string
          is_active?: boolean
          role?: Database["public"]["Enums"]["user_role"]
          updated_at?: string
        }
        Update: {
          created_at?: string
          email?: string
          full_name?: string
          id?: string
          is_active?: boolean
          role?: Database["public"]["Enums"]["user_role"]
          updated_at?: string
        }
        Relationships: []
      }
      proof_of_delivery: {
        Row: {
          created_at: string
          delivered_at: string | null
          id: string
          otp_verified: boolean | null
          photo_path: string | null
          raw: Json | null
          receiver_name: string | null
          relation: string | null
          shipment_id: string
          signature_path: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          delivered_at?: string | null
          id?: string
          otp_verified?: boolean | null
          photo_path?: string | null
          raw?: Json | null
          receiver_name?: string | null
          relation?: string | null
          shipment_id: string
          signature_path?: string | null
        }
        Update: {
          created_at?: string
          delivered_at?: string | null
          id?: string
          otp_verified?: boolean | null
          photo_path?: string | null
          raw?: Json | null
          receiver_name?: string | null
          relation?: string | null
          shipment_id?: string
          signature_path?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "proof_of_delivery_shipment_id_fkey"
            columns: ["shipment_id"]
            isOneToOne: true
            referencedRelation: "analytics_shipment_facts"
            referencedColumns: ["shipment_id"]
          },
          {
            foreignKeyName: "proof_of_delivery_shipment_id_fkey"
            columns: ["shipment_id"]
            isOneToOne: true
            referencedRelation: "shipments"
            referencedColumns: ["id"]
          },
        ]
      }
      rate_cards: {
        Row: {
          cod_min: number
          cod_percent: number
          courier_id: string
          created_at: string
          fuel_percent: number
          gst_percent: number
          id: string
          slabs: NonNullable<Json>
          updated_at: string
          uploaded_by: string | null
        }
        ComputedFields: never
        Insert: {
          cod_min?: number
          cod_percent?: number
          courier_id: string
          created_at?: string
          fuel_percent?: number
          gst_percent?: number
          id?: string
          slabs: NonNullable<Json>
          updated_at?: string
          uploaded_by?: string | null
        }
        Update: {
          cod_min?: number
          cod_percent?: number
          courier_id?: string
          created_at?: string
          fuel_percent?: number
          gst_percent?: number
          id?: string
          slabs?: NonNullable<Json>
          updated_at?: string
          uploaded_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "rate_cards_courier_id_fkey"
            columns: ["courier_id"]
            isOneToOne: true
            referencedRelation: "couriers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "rate_cards_uploaded_by_fkey"
            columns: ["uploaded_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      rate_quote_cache: {
        Row: {
          created_at: string
          expires_at: string
          key: string
          result: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          expires_at: string
          key: string
          result: NonNullable<Json>
        }
        Update: {
          created_at?: string
          expires_at?: string
          key?: string
          result?: NonNullable<Json>
        }
        Relationships: []
      }
      receivers: {
        Row: {
          address1: string
          address2: string | null
          city: string
          country: string
          created_at: string
          email: string | null
          id: string
          last_used_at: string
          name: string
          phone: string
          postal_code: string
          state: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          address1: string
          address2?: string | null
          city: string
          country?: string
          created_at?: string
          email?: string | null
          id?: string
          last_used_at?: string
          name: string
          phone: string
          postal_code: string
          state?: string | null
          updated_at?: string
        }
        Update: {
          address1?: string
          address2?: string | null
          city?: string
          country?: string
          created_at?: string
          email?: string | null
          id?: string
          last_used_at?: string
          name?: string
          phone?: string
          postal_code?: string
          state?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      remittance_items: {
        Row: {
          awb: string
          cod_amount: number | null
          created_at: string
          delivered_on: string | null
          id: string
          order_no: string | null
          raw: Json | null
          remittance_id: string
          shipment_id: string | null
        }
        ComputedFields: never
        Insert: {
          awb: string
          cod_amount?: number | null
          created_at?: string
          delivered_on?: string | null
          id?: string
          order_no?: string | null
          raw?: Json | null
          remittance_id: string
          shipment_id?: string | null
        }
        Update: {
          awb?: string
          cod_amount?: number | null
          created_at?: string
          delivered_on?: string | null
          id?: string
          order_no?: string | null
          raw?: Json | null
          remittance_id?: string
          shipment_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "remittance_items_remittance_id_fkey"
            columns: ["remittance_id"]
            isOneToOne: false
            referencedRelation: "remittances"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "remittance_items_shipment_id_fkey"
            columns: ["shipment_id"]
            isOneToOne: false
            referencedRelation: "analytics_shipment_facts"
            referencedColumns: ["shipment_id"]
          },
          {
            foreignKeyName: "remittance_items_shipment_id_fkey"
            columns: ["shipment_id"]
            isOneToOne: false
            referencedRelation: "shipments"
            referencedColumns: ["id"]
          },
        ]
      }
      remittances: {
        Row: {
          bank_amount: number | null
          bank_received_on: string | null
          bank_reference: string | null
          cod_charges: number
          courier_id: string
          created_at: string
          currency: string
          freight_deduction: number
          gross_amount: number
          id: string
          imported_at: string
          is_demo: boolean
          net_amount: number
          other_deductions: number
          raw: Json | null
          remittance_ref: string
          remitted_on: string | null
          rto_charges: number
          source: string
          status: Database["public"]["Enums"]["remittance_status"]
          updated_at: string
          utr: string | null
        }
        ComputedFields: never
        Insert: {
          bank_amount?: number | null
          bank_received_on?: string | null
          bank_reference?: string | null
          cod_charges?: number
          courier_id: string
          created_at?: string
          currency?: string
          freight_deduction?: number
          gross_amount?: number
          id?: string
          imported_at?: string
          is_demo?: boolean
          net_amount?: number
          other_deductions?: number
          raw?: Json | null
          remittance_ref: string
          remitted_on?: string | null
          rto_charges?: number
          source?: string
          status?: Database["public"]["Enums"]["remittance_status"]
          updated_at?: string
          utr?: string | null
        }
        Update: {
          bank_amount?: number | null
          bank_received_on?: string | null
          bank_reference?: string | null
          cod_charges?: number
          courier_id?: string
          created_at?: string
          currency?: string
          freight_deduction?: number
          gross_amount?: number
          id?: string
          imported_at?: string
          is_demo?: boolean
          net_amount?: number
          other_deductions?: number
          raw?: Json | null
          remittance_ref?: string
          remitted_on?: string | null
          rto_charges?: number
          source?: string
          status?: Database["public"]["Enums"]["remittance_status"]
          updated_at?: string
          utr?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "remittances_courier_id_fkey"
            columns: ["courier_id"]
            isOneToOne: false
            referencedRelation: "couriers"
            referencedColumns: ["id"]
          },
        ]
      }
      report_schedules: {
        Row: {
          created_at: string
          created_by: string | null
          format: string
          frequency: string
          id: string
          is_enabled: boolean
          last_run_at: string | null
          last_status: string | null
          next_run_at: string
          recipients: string[]
          report_type: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          format: string
          frequency: string
          id?: string
          is_enabled?: boolean
          last_run_at?: string | null
          last_status?: string | null
          next_run_at?: string
          recipients: string[]
          report_type: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          format?: string
          frequency?: string
          id?: string
          is_enabled?: boolean
          last_run_at?: string | null
          last_status?: string | null
          next_run_at?: string
          recipients?: string[]
          report_type?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "report_schedules_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      rto_records: {
        Row: {
          condition: string | null
          created_at: string
          id: string
          initiated_at: string
          notes: string | null
          reason: string | null
          reason_code: string | null
          received_at: string | null
          shipment_id: string
          status: Database["public"]["Enums"]["rto_status"]
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          condition?: string | null
          created_at?: string
          id?: string
          initiated_at?: string
          notes?: string | null
          reason?: string | null
          reason_code?: string | null
          received_at?: string | null
          shipment_id: string
          status?: Database["public"]["Enums"]["rto_status"]
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          condition?: string | null
          created_at?: string
          id?: string
          initiated_at?: string
          notes?: string | null
          reason?: string | null
          reason_code?: string | null
          received_at?: string | null
          shipment_id?: string
          status?: Database["public"]["Enums"]["rto_status"]
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "rto_records_shipment_id_fkey"
            columns: ["shipment_id"]
            isOneToOne: true
            referencedRelation: "analytics_shipment_facts"
            referencedColumns: ["shipment_id"]
          },
          {
            foreignKeyName: "rto_records_shipment_id_fkey"
            columns: ["shipment_id"]
            isOneToOne: true
            referencedRelation: "shipments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "rto_records_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      shipment_charges: {
        Row: {
          amount: number
          basis: Database["public"]["Enums"]["charge_basis"]
          created_at: string
          id: string
          kind: Database["public"]["Enums"]["charge_kind"]
          raw: Json | null
          reference: string | null
          shipment_id: string
          source: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          basis: Database["public"]["Enums"]["charge_basis"]
          created_at?: string
          id?: string
          kind: Database["public"]["Enums"]["charge_kind"]
          raw?: Json | null
          reference?: string | null
          shipment_id: string
          source: string
          updated_at?: string
        }
        Update: {
          amount?: number
          basis?: Database["public"]["Enums"]["charge_basis"]
          created_at?: string
          id?: string
          kind?: Database["public"]["Enums"]["charge_kind"]
          raw?: Json | null
          reference?: string | null
          shipment_id?: string
          source?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "shipment_charges_shipment_id_fkey"
            columns: ["shipment_id"]
            isOneToOne: false
            referencedRelation: "analytics_shipment_facts"
            referencedColumns: ["shipment_id"]
          },
          {
            foreignKeyName: "shipment_charges_shipment_id_fkey"
            columns: ["shipment_id"]
            isOneToOne: false
            referencedRelation: "shipments"
            referencedColumns: ["id"]
          },
        ]
      }
      shipment_items: {
        Row: {
          batch_no: string | null
          created_at: string
          id: string
          name: string
          product_id: string | null
          qty: number
          shipment_id: string
          sku: string
        }
        ComputedFields: never
        Insert: {
          batch_no?: string | null
          created_at?: string
          id?: string
          name: string
          product_id?: string | null
          qty: number
          shipment_id: string
          sku: string
        }
        Update: {
          batch_no?: string | null
          created_at?: string
          id?: string
          name?: string
          product_id?: string | null
          qty?: number
          shipment_id?: string
          sku?: string
        }
        Relationships: [
          {
            foreignKeyName: "shipment_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shipment_items_shipment_id_fkey"
            columns: ["shipment_id"]
            isOneToOne: false
            referencedRelation: "analytics_shipment_facts"
            referencedColumns: ["shipment_id"]
          },
          {
            foreignKeyName: "shipment_items_shipment_id_fkey"
            columns: ["shipment_id"]
            isOneToOne: false
            referencedRelation: "shipments"
            referencedColumns: ["id"]
          },
        ]
      }
      shipment_notes: {
        Row: {
          author_id: string | null
          body: string
          created_at: string
          id: string
          shipment_id: string
        }
        ComputedFields: never
        Insert: {
          author_id?: string | null
          body: string
          created_at?: string
          id?: string
          shipment_id: string
        }
        Update: {
          author_id?: string | null
          body?: string
          created_at?: string
          id?: string
          shipment_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "shipment_notes_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shipment_notes_shipment_id_fkey"
            columns: ["shipment_id"]
            isOneToOne: false
            referencedRelation: "analytics_shipment_facts"
            referencedColumns: ["shipment_id"]
          },
          {
            foreignKeyName: "shipment_notes_shipment_id_fkey"
            columns: ["shipment_id"]
            isOneToOne: false
            referencedRelation: "shipments"
            referencedColumns: ["id"]
          },
        ]
      }
      shipments: {
        Row: {
          aggregator_courier_id: string | null
          aggregator_ref: string | null
          attempt_count: number
          awb: string | null
          booked_at: string | null
          booked_via_api: boolean
          booking_cheapest_price: number | null
          booking_price: number | null
          booking_quote: Json | null
          boxes: number
          cancelled_at: string | null
          carrier_name: string | null
          cod_amount: number | null
          courier_id: string | null
          created_at: string
          created_by: string | null
          currency: string
          current_status: Database["public"]["Enums"]["shipment_status"]
          current_status_at: string
          customer_id: string | null
          customer_shipping_fee: number | null
          declared_value: number | null
          delivered_at: string | null
          dispatched_at: string | null
          edd: string | null
          gst_percent: number | null
          height_cm: number | null
          id: string
          imported_at: string | null
          invoice_no: string | null
          is_delayed: boolean
          is_demo: boolean
          is_fragile: boolean
          label_path: string | null
          last_event_at: string | null
          last_location: string | null
          length_cm: number | null
          manifest_ref: string | null
          next_poll_at: string | null
          order_date: string | null
          order_no: string
          origin_city: string | null
          origin_postal_code: string | null
          payment_type: Database["public"]["Enums"]["payment_type"]
          pickup_address_id: string | null
          pickup_ref: string | null
          pickup_scheduled_at: string | null
          pickup_status: string | null
          poll_error_count: number
          public_token: string
          raw_import: Json | null
          ship_to_address1: string | null
          ship_to_address2: string | null
          ship_to_city: string | null
          ship_to_country: string
          ship_to_email: string | null
          ship_to_name: string | null
          ship_to_phone: string | null
          ship_to_postal_code: string | null
          ship_to_state: string | null
          shipment_date: string | null
          source: string
          updated_at: string
          values_include_gst: boolean
          weight_kg: number | null
          width_cm: number | null
        }
        ComputedFields: never
        Insert: {
          aggregator_courier_id?: string | null
          aggregator_ref?: string | null
          attempt_count?: number
          awb?: string | null
          booked_at?: string | null
          booked_via_api?: boolean
          booking_cheapest_price?: number | null
          booking_price?: number | null
          booking_quote?: Json | null
          boxes?: number
          cancelled_at?: string | null
          carrier_name?: string | null
          cod_amount?: number | null
          courier_id?: string | null
          created_at?: string
          created_by?: string | null
          currency?: string
          current_status?: Database["public"]["Enums"]["shipment_status"]
          current_status_at?: string
          customer_id?: string | null
          customer_shipping_fee?: number | null
          declared_value?: number | null
          delivered_at?: string | null
          dispatched_at?: string | null
          edd?: string | null
          gst_percent?: number | null
          height_cm?: number | null
          id?: string
          imported_at?: string | null
          invoice_no?: string | null
          is_delayed?: boolean
          is_demo?: boolean
          is_fragile?: boolean
          label_path?: string | null
          last_event_at?: string | null
          last_location?: string | null
          length_cm?: number | null
          manifest_ref?: string | null
          next_poll_at?: string | null
          order_date?: string | null
          order_no: string
          origin_city?: string | null
          origin_postal_code?: string | null
          payment_type?: Database["public"]["Enums"]["payment_type"]
          pickup_address_id?: string | null
          pickup_ref?: string | null
          pickup_scheduled_at?: string | null
          pickup_status?: string | null
          poll_error_count?: number
          public_token?: string
          raw_import?: Json | null
          ship_to_address1?: string | null
          ship_to_address2?: string | null
          ship_to_city?: string | null
          ship_to_country: string
          ship_to_email?: string | null
          ship_to_name?: string | null
          ship_to_phone?: string | null
          ship_to_postal_code?: string | null
          ship_to_state?: string | null
          shipment_date?: never
          source?: string
          updated_at?: string
          values_include_gst?: boolean
          weight_kg?: number | null
          width_cm?: number | null
        }
        Update: {
          aggregator_courier_id?: string | null
          aggregator_ref?: string | null
          attempt_count?: number
          awb?: string | null
          booked_at?: string | null
          booked_via_api?: boolean
          booking_cheapest_price?: number | null
          booking_price?: number | null
          booking_quote?: Json | null
          boxes?: number
          cancelled_at?: string | null
          carrier_name?: string | null
          cod_amount?: number | null
          courier_id?: string | null
          created_at?: string
          created_by?: string | null
          currency?: string
          current_status?: Database["public"]["Enums"]["shipment_status"]
          current_status_at?: string
          customer_id?: string | null
          customer_shipping_fee?: number | null
          declared_value?: number | null
          delivered_at?: string | null
          dispatched_at?: string | null
          edd?: string | null
          gst_percent?: number | null
          height_cm?: number | null
          id?: string
          imported_at?: string | null
          invoice_no?: string | null
          is_delayed?: boolean
          is_demo?: boolean
          is_fragile?: boolean
          label_path?: string | null
          last_event_at?: string | null
          last_location?: string | null
          length_cm?: number | null
          manifest_ref?: string | null
          next_poll_at?: string | null
          order_date?: string | null
          order_no?: string
          origin_city?: string | null
          origin_postal_code?: string | null
          payment_type?: Database["public"]["Enums"]["payment_type"]
          pickup_address_id?: string | null
          pickup_ref?: string | null
          pickup_scheduled_at?: string | null
          pickup_status?: string | null
          poll_error_count?: number
          public_token?: string
          raw_import?: Json | null
          ship_to_address1?: string | null
          ship_to_address2?: string | null
          ship_to_city?: string | null
          ship_to_country?: string
          ship_to_email?: string | null
          ship_to_name?: string | null
          ship_to_phone?: string | null
          ship_to_postal_code?: string | null
          ship_to_state?: string | null
          shipment_date?: never
          source?: string
          updated_at?: string
          values_include_gst?: boolean
          weight_kg?: number | null
          width_cm?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "shipments_courier_id_fkey"
            columns: ["courier_id"]
            isOneToOne: false
            referencedRelation: "couriers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shipments_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shipments_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shipments_pickup_address_id_fkey"
            columns: ["pickup_address_id"]
            isOneToOne: false
            referencedRelation: "pickup_addresses"
            referencedColumns: ["id"]
          },
        ]
      }
      shopify_order_items: {
        Row: {
          current_qty: number | null
          fulfilled_qty: number | null
          id: string
          order_id: string
          product_title: string
          quantity: number
          shopify_line_id: number
          sku: string | null
          unit_price: number
          unit_weight_kg: number | null
          variant_title: string | null
        }
        ComputedFields: never
        Insert: {
          current_qty?: number | null
          fulfilled_qty?: number | null
          id?: string
          order_id: string
          product_title: string
          quantity: number
          shopify_line_id: number
          sku?: string | null
          unit_price?: number
          unit_weight_kg?: number | null
          variant_title?: string | null
        }
        Update: {
          current_qty?: number | null
          fulfilled_qty?: number | null
          id?: string
          order_id?: string
          product_title?: string
          quantity?: number
          shopify_line_id?: number
          sku?: string | null
          unit_price?: number
          unit_weight_kg?: number | null
          variant_title?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "shopify_order_items_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "shopify_orders"
            referencedColumns: ["id"]
          },
        ]
      }
      shopify_orders: {
        Row: {
          address1: string | null
          address2: string | null
          cancelled_at: string | null
          city: string | null
          cod_amount: number | null
          country: string | null
          created_at: string
          currency: string
          customer_name: string | null
          discount: number | null
          discounts_ordered: number | null
          email: string | null
          financial_status: string | null
          fulfillment_awbs: string[]
          fulfillment_error: string | null
          fulfillment_pushed_at: string | null
          fulfillment_status: string | null
          fulfillment_tracking: NonNullable<Json>
          gross_sales: number | null
          id: string
          is_test: boolean
          name: string
          note: string | null
          order_number: number | null
          ordered_at: string
          original_total: number | null
          payment_gateways: string[]
          payment_type: string
          phone: string | null
          postal_code: string | null
          raw: Json | null
          refunded_total: number
          shipment_id: string | null
          shipping_charged: number | null
          shipping_ordered: number | null
          shopify_id: number
          shopify_updated_at: string
          state: string | null
          subtotal: number | null
          synced_at: string
          tags: string[]
          tax_total: number | null
          taxes_included: boolean | null
          total: number
          total_weight_kg: number | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          address1?: string | null
          address2?: string | null
          cancelled_at?: string | null
          city?: string | null
          cod_amount?: number | null
          country?: string | null
          created_at?: string
          currency?: string
          customer_name?: string | null
          discount?: number | null
          discounts_ordered?: number | null
          email?: string | null
          financial_status?: string | null
          fulfillment_awbs?: string[]
          fulfillment_error?: string | null
          fulfillment_pushed_at?: string | null
          fulfillment_status?: string | null
          fulfillment_tracking?: NonNullable<Json>
          gross_sales?: number | null
          id?: string
          is_test?: boolean
          name: string
          note?: string | null
          order_number?: number | null
          ordered_at: string
          original_total?: number | null
          payment_gateways?: string[]
          payment_type: string
          phone?: string | null
          postal_code?: string | null
          raw?: Json | null
          refunded_total?: number
          shipment_id?: string | null
          shipping_charged?: number | null
          shipping_ordered?: number | null
          shopify_id: number
          shopify_updated_at: string
          state?: string | null
          subtotal?: number | null
          synced_at?: string
          tags?: string[]
          tax_total?: number | null
          taxes_included?: boolean | null
          total?: number
          total_weight_kg?: number | null
          updated_at?: string
        }
        Update: {
          address1?: string | null
          address2?: string | null
          cancelled_at?: string | null
          city?: string | null
          cod_amount?: number | null
          country?: string | null
          created_at?: string
          currency?: string
          customer_name?: string | null
          discount?: number | null
          discounts_ordered?: number | null
          email?: string | null
          financial_status?: string | null
          fulfillment_awbs?: string[]
          fulfillment_error?: string | null
          fulfillment_pushed_at?: string | null
          fulfillment_status?: string | null
          fulfillment_tracking?: NonNullable<Json>
          gross_sales?: number | null
          id?: string
          is_test?: boolean
          name?: string
          note?: string | null
          order_number?: number | null
          ordered_at?: string
          original_total?: number | null
          payment_gateways?: string[]
          payment_type?: string
          phone?: string | null
          postal_code?: string | null
          raw?: Json | null
          refunded_total?: number
          shipment_id?: string | null
          shipping_charged?: number | null
          shipping_ordered?: number | null
          shopify_id?: number
          shopify_updated_at?: string
          state?: string | null
          subtotal?: number | null
          synced_at?: string
          tags?: string[]
          tax_total?: number | null
          taxes_included?: boolean | null
          total?: number
          total_weight_kg?: number | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "shopify_orders_shipment_id_fkey"
            columns: ["shipment_id"]
            isOneToOne: false
            referencedRelation: "analytics_shipment_facts"
            referencedColumns: ["shipment_id"]
          },
          {
            foreignKeyName: "shopify_orders_shipment_id_fkey"
            columns: ["shipment_id"]
            isOneToOne: false
            referencedRelation: "shipments"
            referencedColumns: ["id"]
          },
        ]
      }
      shopify_refund_items: {
        Row: {
          amount: number
          id: string
          product_title: string | null
          quantity: number
          refund_id: string
          shopify_line_id: number | null
          sku: string | null
        }
        ComputedFields: never
        Insert: {
          amount?: number
          id?: string
          product_title?: string | null
          quantity?: number
          refund_id: string
          shopify_line_id?: number | null
          sku?: string | null
        }
        Update: {
          amount?: number
          id?: string
          product_title?: string | null
          quantity?: number
          refund_id?: string
          shopify_line_id?: number | null
          sku?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "shopify_refund_items_refund_id_fkey"
            columns: ["refund_id"]
            isOneToOne: false
            referencedRelation: "shopify_refunds"
            referencedColumns: ["id"]
          },
        ]
      }
      shopify_refunds: {
        Row: {
          amount: number
          created_at: string
          id: string
          note: string | null
          order_id: string
          refunded_at: string
          shopify_refund_id: number
        }
        ComputedFields: never
        Insert: {
          amount?: number
          created_at?: string
          id?: string
          note?: string | null
          order_id: string
          refunded_at: string
          shopify_refund_id: number
        }
        Update: {
          amount?: number
          created_at?: string
          id?: string
          note?: string | null
          order_id?: string
          refunded_at?: string
          shopify_refund_id?: number
        }
        Relationships: [
          {
            foreignKeyName: "shopify_refunds_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "shopify_orders"
            referencedColumns: ["id"]
          },
        ]
      }
      shopify_state: {
        Row: {
          id: boolean
          import_since: string | null
          initial_import_days: number | null
          initial_import_done_at: string | null
          last_error: string | null
          last_sync_at: string | null
          last_sync_ok: boolean | null
          shop_domain: string | null
          shop_name: string | null
          sync_cursor: string | null
          updated_at: string
          webhooks_registered_at: string | null
        }
        ComputedFields: never
        Insert: {
          id?: boolean
          import_since?: string | null
          initial_import_days?: number | null
          initial_import_done_at?: string | null
          last_error?: string | null
          last_sync_at?: string | null
          last_sync_ok?: boolean | null
          shop_domain?: string | null
          shop_name?: string | null
          sync_cursor?: string | null
          updated_at?: string
          webhooks_registered_at?: string | null
        }
        Update: {
          id?: boolean
          import_since?: string | null
          initial_import_days?: number | null
          initial_import_done_at?: string | null
          last_error?: string | null
          last_sync_at?: string | null
          last_sync_ok?: boolean | null
          shop_domain?: string | null
          shop_name?: string | null
          sync_cursor?: string | null
          updated_at?: string
          webhooks_registered_at?: string | null
        }
        Relationships: []
      }
      shopify_sync_log: {
        Row: {
          created_at: string
          details: Json | null
          id: number
          kind: string
          message: string | null
          ok: boolean
          orders: number
          topic: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          details?: Json | null
          id?: never
          kind: string
          message?: string | null
          ok: boolean
          orders?: number
          topic?: string | null
        }
        Update: {
          created_at?: string
          details?: Json | null
          id?: never
          kind?: string
          message?: string | null
          ok?: boolean
          orders?: number
          topic?: string | null
        }
        Relationships: []
      }
      shopify_webhook_deliveries: {
        Row: {
          error: string | null
          processed_at: string | null
          received_at: string
          shopify_id: number | null
          topic: string
          webhook_id: string
        }
        ComputedFields: never
        Insert: {
          error?: string | null
          processed_at?: string | null
          received_at?: string
          shopify_id?: number | null
          topic: string
          webhook_id: string
        }
        Update: {
          error?: string | null
          processed_at?: string | null
          received_at?: string
          shopify_id?: number | null
          topic?: string
          webhook_id?: string
        }
        Relationships: []
      }
      sla_rules: {
        Row: {
          country: string | null
          courier_id: string | null
          created_at: string
          id: string
          max_transit_days: number
          state: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          country?: string | null
          courier_id?: string | null
          created_at?: string
          id?: string
          max_transit_days: number
          state?: string | null
          updated_at?: string
        }
        Update: {
          country?: string | null
          courier_id?: string | null
          created_at?: string
          id?: string
          max_transit_days?: number
          state?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "sla_rules_courier_id_fkey"
            columns: ["courier_id"]
            isOneToOne: false
            referencedRelation: "couriers"
            referencedColumns: ["id"]
          },
        ]
      }
      sync_runs: {
        Row: {
          courier_id: string | null
          details: Json | null
          error: string | null
          failed: number
          finished_at: string | null
          id: string
          imported: number
          kind: string
          ok: boolean | null
          processed: number
          started_at: string
          updated: number
        }
        ComputedFields: never
        Insert: {
          courier_id?: string | null
          details?: Json | null
          error?: string | null
          failed?: number
          finished_at?: string | null
          id?: string
          imported?: number
          kind: string
          ok?: boolean | null
          processed?: number
          started_at?: string
          updated?: number
        }
        Update: {
          courier_id?: string | null
          details?: Json | null
          error?: string | null
          failed?: number
          finished_at?: string | null
          id?: string
          imported?: number
          kind?: string
          ok?: boolean | null
          processed?: number
          started_at?: string
          updated?: number
        }
        Relationships: [
          {
            foreignKeyName: "sync_runs_courier_id_fkey"
            columns: ["courier_id"]
            isOneToOne: false
            referencedRelation: "couriers"
            referencedColumns: ["id"]
          },
        ]
      }
      tracking_events: {
        Row: {
          created_at: string
          dedupe_hash: string
          description: string | null
          id: string
          lat: number | null
          lng: number | null
          location: string | null
          occurred_at: string
          raw_code: string | null
          raw_payload: Json | null
          raw_status: string
          shipment_id: string
          source: Database["public"]["Enums"]["event_source"]
          status: Database["public"]["Enums"]["shipment_status"] | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          dedupe_hash: string
          description?: string | null
          id?: string
          lat?: number | null
          lng?: number | null
          location?: string | null
          occurred_at: string
          raw_code?: string | null
          raw_payload?: Json | null
          raw_status: string
          shipment_id: string
          source: Database["public"]["Enums"]["event_source"]
          status?: Database["public"]["Enums"]["shipment_status"] | null
        }
        Update: {
          created_at?: string
          dedupe_hash?: string
          description?: string | null
          id?: string
          lat?: number | null
          lng?: number | null
          location?: string | null
          occurred_at?: string
          raw_code?: string | null
          raw_payload?: Json | null
          raw_status?: string
          shipment_id?: string
          source?: Database["public"]["Enums"]["event_source"]
          status?: Database["public"]["Enums"]["shipment_status"] | null
        }
        Relationships: [
          {
            foreignKeyName: "tracking_events_shipment_id_fkey"
            columns: ["shipment_id"]
            isOneToOne: false
            referencedRelation: "analytics_shipment_facts"
            referencedColumns: ["shipment_id"]
          },
          {
            foreignKeyName: "tracking_events_shipment_id_fkey"
            columns: ["shipment_id"]
            isOneToOne: false
            referencedRelation: "shipments"
            referencedColumns: ["id"]
          },
        ]
      }
      webhook_events: {
        Row: {
          courier_code: string
          courier_id: string | null
          dedupe_key: string
          error: string | null
          headers: NonNullable<Json>
          id: string
          payload: Json | null
          processed_at: string | null
          raw_body: string
          received_at: string
          signature_valid: boolean
          updates_applied: number | null
        }
        ComputedFields: never
        Insert: {
          courier_code: string
          courier_id?: string | null
          dedupe_key: string
          error?: string | null
          headers?: NonNullable<Json>
          id?: string
          payload?: Json | null
          processed_at?: string | null
          raw_body: string
          received_at?: string
          signature_valid: boolean
          updates_applied?: number | null
        }
        Update: {
          courier_code?: string
          courier_id?: string | null
          dedupe_key?: string
          error?: string | null
          headers?: NonNullable<Json>
          id?: string
          payload?: Json | null
          processed_at?: string | null
          raw_body?: string
          received_at?: string
          signature_valid?: boolean
          updates_applied?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "webhook_events_courier_id_fkey"
            columns: ["courier_id"]
            isOneToOne: false
            referencedRelation: "couriers"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      analytics_item_facts: {
        Row: {
          category: string | null
          cost_known: boolean | null
          item_id: string | null
          line_cost: number | null
          line_value: number | null
          name: string | null
          qty: number | null
          shipment_id: string | null
          sku: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "shipment_items_shipment_id_fkey"
            columns: ["shipment_id"]
            isOneToOne: false
            referencedRelation: "analytics_shipment_facts"
            referencedColumns: ["shipment_id"]
          },
          {
            foreignKeyName: "shipment_items_shipment_id_fkey"
            columns: ["shipment_id"]
            isOneToOne: false
            referencedRelation: "shipments"
            referencedColumns: ["id"]
          },
        ]
      }
      analytics_shipment_facts: {
        Row: {
          booking_cheapest_price: number | null
          booking_price: number | null
          carrier_name: string | null
          city: string | null
          cod_amount: number | null
          cod_charge: number | null
          cod_status: string | null
          collected_at: string | null
          cost_basis: string | null
          courier_id: string | null
          customer: string | null
          customer_shipping_fee: number | null
          day: string | null
          freight: number | null
          fuel: number | null
          gst_on_charges: number | null
          gst_percent: number | null
          is_demo: boolean | null
          month: string | null
          order_value: number | null
          other_charge: number | null
          payer_id: string | null
          payment_type: string | null
          postal_code: string | null
          product_cost: number | null
          product_cost_known: boolean | null
          remitted_amount: number | null
          remitted_at: string | null
          reverse_charge: number | null
          rto_charge: number | null
          rto_reason: string | null
          shipment_id: string | null
          state: string | null
          status: string | null
          units: number | null
          values_include_gst: boolean | null
          weight_discrepancy: number | null
          weight_kg: number | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "shipments_courier_id_fkey"
            columns: ["courier_id"]
            isOneToOne: false
            referencedRelation: "couriers"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Functions: {
      cod_expected_on: {
        Args: { p_collected: string; p_courier: string }
        Returns: string
      }
      courier_performance: {
        Args: { by_state?: boolean; from_ts: string; to_ts: string }
        Returns: {
          avg_transit_days: number
          courier_id: string
          courier_name: string
          delayed: number
          delivered: number
          delivered_with_edd: number
          ndr: number
          on_time: number
          rto: number
          state: string
          total: number
        }[]
      }
      current_user_role: {
        Args: Record<PropertyKey, never>
        Returns: Database["public"]["Enums"]["user_role"]
      }
      dashboard_kpis: {
        Args: { from_ts: string; to_ts: string }
        Returns: Json
      }
      has_role: {
        Args: { roles: Database["public"]["Enums"]["user_role"][] }
        Returns: boolean
      }
      invoke_cron_route: { Args: { job: string }; Returns: number }
      is_staff: { Args: Record<PropertyKey, never>; Returns: boolean }
      refresh_analytics: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      region_breakdown: {
        Args: { from_ts: string; to_ts: string }
        Returns: {
          cod_amount: number
          country: string
          delayed: number
          delivered: number
          rto: number
          state: string
          total: number
        }[]
      }
      remove_demo_data: { Args: Record<PropertyKey, never>; Returns: Json }
      shipment_status_summary: {
        Args: { since?: string }
        Returns: {
          delayed: number
          status: Database["public"]["Enums"]["shipment_status"]
          total: number
        }[]
      }
      shipments_per_day: {
        Args: { from_ts: string; to_ts: string; tz?: string }
        Returns: {
          day: string
          delivered: number
          total: number
        }[]
      }
    }
    Enums: {
      charge_basis: "ACTUAL" | "QUOTED" | "ESTIMATED"
      charge_kind:
        | "FREIGHT"
        | "COD"
        | "FUEL"
        | "GST"
        | "WEIGHT_DISCREPANCY"
        | "RTO"
        | "REVERSE"
        | "OTHER"
      cod_status: "PENDING" | "COLLECTED" | "REMITTED" | "DISPUTED"
      event_source: "WEBHOOK" | "POLL" | "MANUAL" | "IMPORT" | "SEED"
      exception_priority: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL"
      exception_status: "OPEN" | "IN_PROGRESS" | "RESOLVED"
      exception_type:
        | "SLA_BREACH"
        | "NO_SCAN"
        | "FAILED_DELIVERY"
        | "ADDRESS_ISSUE"
        | "RTO"
        | "LOST"
        | "DAMAGED"
        | "UNKNOWN_STATUS"
        | "COD_MISMATCH"
        | "COD_NOT_REMITTED"
        | "COD_REMITTED_TWICE"
      notification_channel: "EMAIL" | "SMS" | "WHATSAPP"
      payment_type: "PREPAID" | "COD"
      remittance_status: "PENDING" | "PROCESSING" | "REMITTED"
      rto_status: "INITIATED" | "IN_TRANSIT" | "RECEIVED" | "CLOSED"
      shipment_status:
        | "CREATED"
        | "PICKUP_SCHEDULED"
        | "PICKED_UP"
        | "IN_TRANSIT"
        | "AT_HUB"
        | "OUT_FOR_DELIVERY"
        | "DELIVERED"
        | "DELIVERY_FAILED"
        | "ON_HOLD"
        | "DELAYED"
        | "RTO_INITIATED"
        | "RTO_DELIVERED"
        | "LOST"
        | "DAMAGED"
        | "CANCELLED"
      user_role: "admin" | "dispatch" | "sales" | "management"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      charge_basis: ["ACTUAL", "QUOTED", "ESTIMATED"],
      charge_kind: [
        "FREIGHT",
        "COD",
        "FUEL",
        "GST",
        "WEIGHT_DISCREPANCY",
        "RTO",
        "REVERSE",
        "OTHER",
      ],
      cod_status: ["PENDING", "COLLECTED", "REMITTED", "DISPUTED"],
      event_source: ["WEBHOOK", "POLL", "MANUAL", "IMPORT", "SEED"],
      exception_priority: ["LOW", "MEDIUM", "HIGH", "CRITICAL"],
      exception_status: ["OPEN", "IN_PROGRESS", "RESOLVED"],
      exception_type: [
        "SLA_BREACH",
        "NO_SCAN",
        "FAILED_DELIVERY",
        "ADDRESS_ISSUE",
        "RTO",
        "LOST",
        "DAMAGED",
        "UNKNOWN_STATUS",
        "COD_MISMATCH",
        "COD_NOT_REMITTED",
        "COD_REMITTED_TWICE",
      ],
      notification_channel: ["EMAIL", "SMS", "WHATSAPP"],
      payment_type: ["PREPAID", "COD"],
      remittance_status: ["PENDING", "PROCESSING", "REMITTED"],
      rto_status: ["INITIATED", "IN_TRANSIT", "RECEIVED", "CLOSED"],
      shipment_status: [
        "CREATED",
        "PICKUP_SCHEDULED",
        "PICKED_UP",
        "IN_TRANSIT",
        "AT_HUB",
        "OUT_FOR_DELIVERY",
        "DELIVERED",
        "DELIVERY_FAILED",
        "ON_HOLD",
        "DELAYED",
        "RTO_INITIATED",
        "RTO_DELIVERED",
        "LOST",
        "DAMAGED",
        "CANCELLED",
      ],
      user_role: ["admin", "dispatch", "sales", "management"],
    },
  },
} as const
