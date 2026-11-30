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
      app_settings: {
        Row: {
          brand_color: string
          company_name: string
          id: boolean
          logo_path: string | null
          timezone: string
          updated_at: string
        }
        Insert: {
          brand_color?: string
          company_name?: string
          id?: boolean
          logo_path?: string | null
          timezone?: string
          updated_at?: string
        }
        Update: {
          brand_color?: string
          company_name?: string
          id?: boolean
          logo_path?: string | null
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
          settings: Json
          updated_at: string
          webhook_secret_encrypted: string | null
        }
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
          settings?: Json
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
          settings?: Json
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
          name: string
          phone: string | null
          updated_at: string
        }
        Insert: {
          company?: string | null
          created_at?: string
          email?: string | null
          id?: string
          name: string
          phone?: string | null
          updated_at?: string
        }
        Update: {
          company?: string | null
          created_at?: string
          email?: string | null
          id?: string
          name?: string
          phone?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      products: {
        Row: {
          created_at: string
          id: string
          name: string
          sku: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          id?: string
          name: string
          sku: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          sku?: string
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
            referencedRelation: "shipments"
            referencedColumns: ["id"]
          },
        ]
      }
      shipments: {
        Row: {
          attempt_count: number
          awb: string | null
          cod_amount: number | null
          courier_id: string | null
          created_at: string
          created_by: string | null
          currency: string
          current_status: Database["public"]["Enums"]["shipment_status"]
          current_status_at: string
          customer_id: string | null
          declared_value: number | null
          delivered_at: string | null
          dispatched_at: string | null
          edd: string | null
          height_cm: number | null
          id: string
          invoice_no: string | null
          is_delayed: boolean
          last_event_at: string | null
          last_location: string | null
          length_cm: number | null
          next_poll_at: string | null
          order_no: string
          payment_type: Database["public"]["Enums"]["payment_type"]
          poll_error_count: number
          public_token: string
          ship_to_address1: string | null
          ship_to_address2: string | null
          ship_to_city: string | null
          ship_to_country: string
          ship_to_email: string | null
          ship_to_name: string | null
          ship_to_phone: string | null
          ship_to_postal_code: string | null
          ship_to_state: string | null
          updated_at: string
          weight_kg: number | null
          width_cm: number | null
        }
        Insert: {
          attempt_count?: number
          awb?: string | null
          cod_amount?: number | null
          courier_id?: string | null
          created_at?: string
          created_by?: string | null
          currency?: string
          current_status?: Database["public"]["Enums"]["shipment_status"]
          current_status_at?: string
          customer_id?: string | null
          declared_value?: number | null
          delivered_at?: string | null
          dispatched_at?: string | null
          edd?: string | null
          height_cm?: number | null
          id?: string
          invoice_no?: string | null
          is_delayed?: boolean
          last_event_at?: string | null
          last_location?: string | null
          length_cm?: number | null
          next_poll_at?: string | null
          order_no: string
          payment_type?: Database["public"]["Enums"]["payment_type"]
          poll_error_count?: number
          public_token?: string
          ship_to_address1?: string | null
          ship_to_address2?: string | null
          ship_to_city?: string | null
          ship_to_country: string
          ship_to_email?: string | null
          ship_to_name?: string | null
          ship_to_phone?: string | null
          ship_to_postal_code?: string | null
          ship_to_state?: string | null
          updated_at?: string
          weight_kg?: number | null
          width_cm?: number | null
        }
        Update: {
          attempt_count?: number
          awb?: string | null
          cod_amount?: number | null
          courier_id?: string | null
          created_at?: string
          created_by?: string | null
          currency?: string
          current_status?: Database["public"]["Enums"]["shipment_status"]
          current_status_at?: string
          customer_id?: string | null
          declared_value?: number | null
          delivered_at?: string | null
          dispatched_at?: string | null
          edd?: string | null
          height_cm?: number | null
          id?: string
          invoice_no?: string | null
          is_delayed?: boolean
          last_event_at?: string | null
          last_location?: string | null
          length_cm?: number | null
          next_poll_at?: string | null
          order_no?: string
          payment_type?: Database["public"]["Enums"]["payment_type"]
          poll_error_count?: number
          public_token?: string
          ship_to_address1?: string | null
          ship_to_address2?: string | null
          ship_to_city?: string | null
          ship_to_country?: string
          ship_to_email?: string | null
          ship_to_name?: string | null
          ship_to_phone?: string | null
          ship_to_postal_code?: string | null
          ship_to_state?: string | null
          updated_at?: string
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
          headers: Json
          id: string
          payload: Json | null
          processed_at: string | null
          raw_body: string
          received_at: string
          signature_valid: boolean
          updates_applied: number | null
        }
        Insert: {
          courier_code: string
          courier_id?: string | null
          dedupe_key: string
          error?: string | null
          headers?: Json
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
          headers?: Json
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
      [_ in never]: never
    }
    Functions: {
      current_user_role: {
        Args: never
        Returns: Database["public"]["Enums"]["user_role"]
      }
      has_role: {
        Args: { roles: Database["public"]["Enums"]["user_role"][] }
        Returns: boolean
      }
      invoke_cron_route: { Args: { job: string }; Returns: number }
      is_staff: { Args: never; Returns: boolean }
      shipment_status_summary: {
        Args: { since?: string }
        Returns: {
          delayed: number
          status: Database["public"]["Enums"]["shipment_status"]
          total: number
        }[]
      }
    }
    Enums: {
      event_source: "WEBHOOK" | "POLL" | "MANUAL" | "IMPORT" | "SEED"
      payment_type: "PREPAID" | "COD"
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
      event_source: ["WEBHOOK", "POLL", "MANUAL", "IMPORT", "SEED"],
      payment_type: ["PREPAID", "COD"],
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
