/**
 * Database types. HAND-WRITTEN until a Supabase project is linked; then regenerate with
 * `npm run db:types` (overwrites this file). Keep in sync with supabase/migrations.
 */
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

type ShipmentStatus =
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
  | "CANCELLED";
type UserRole = "admin" | "dispatch" | "sales" | "management";
type PaymentType = "PREPAID" | "COD";
type EventSource = "WEBHOOK" | "POLL" | "MANUAL" | "IMPORT" | "SEED";

/** Builds Insert/Update from Row: `optional` keys have DB defaults or are nullable. */
type Table<Row, Required extends keyof Row, R extends Relationship[] = []> = {
  Row: Row;
  Insert: Pick<Row, Required> & Partial<Omit<Row, Required>>;
  Update: Partial<Row>;
  Relationships: R;
};
type Relationship = {
  foreignKeyName: string;
  columns: string[];
  isOneToOne: boolean;
  referencedRelation: string;
  referencedColumns: string[];
};

export type Database = {
  public: {
    Tables: {
      profiles: Table<
        {
          id: string;
          email: string;
          full_name: string;
          role: UserRole;
          is_active: boolean;
          created_at: string;
          updated_at: string;
        },
        "id" | "email"
      >;
      app_settings: Table<
        {
          id: boolean;
          company_name: string;
          brand_color: string;
          logo_path: string | null;
          timezone: string;
          updated_at: string;
        },
        never
      >;
      couriers: Table<
        {
          id: string;
          code: string;
          name: string;
          adapter_key: string;
          is_enabled: boolean;
          settings: Json;
          credentials_encrypted: string | null;
          webhook_secret_encrypted: string | null;
          last_sync_at: string | null;
          last_success_at: string | null;
          last_error: string | null;
          last_error_at: string | null;
          created_at: string;
          updated_at: string;
        },
        "code" | "name" | "adapter_key"
      >;
      customers: Table<
        {
          id: string;
          name: string;
          company: string | null;
          phone: string | null;
          email: string | null;
          created_at: string;
          updated_at: string;
        },
        "name"
      >;
      products: Table<
        { id: string; sku: string; name: string; created_at: string; updated_at: string },
        "sku" | "name"
      >;
      shipments: Table<
        {
          id: string;
          public_token: string;
          order_no: string;
          invoice_no: string | null;
          customer_id: string | null;
          ship_to_name: string;
          ship_to_phone: string | null;
          ship_to_email: string | null;
          ship_to_address1: string;
          ship_to_address2: string | null;
          ship_to_city: string;
          ship_to_state: string | null;
          ship_to_postal_code: string;
          ship_to_country: string;
          weight_kg: number | null;
          length_cm: number | null;
          width_cm: number | null;
          height_cm: number | null;
          declared_value: number | null;
          currency: string;
          payment_type: PaymentType;
          cod_amount: number | null;
          courier_id: string | null;
          awb: string | null;
          current_status: ShipmentStatus;
          current_status_at: string;
          last_location: string | null;
          last_event_at: string | null;
          dispatched_at: string | null;
          edd: string | null;
          delivered_at: string | null;
          is_delayed: boolean;
          attempt_count: number;
          next_poll_at: string | null;
          poll_error_count: number;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        },
        "order_no" | "ship_to_name" | "ship_to_address1" | "ship_to_city" | "ship_to_postal_code" | "ship_to_country",
        [
          {
            foreignKeyName: "shipments_courier_id_fkey";
            columns: ["courier_id"];
            isOneToOne: false;
            referencedRelation: "couriers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "shipments_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["id"];
          },
        ]
      >;
      shipment_items: Table<
        {
          id: string;
          shipment_id: string;
          product_id: string | null;
          sku: string;
          name: string;
          batch_no: string | null;
          qty: number;
          created_at: string;
        },
        "shipment_id" | "sku" | "name" | "qty",
        [
          {
            foreignKeyName: "shipment_items_shipment_id_fkey";
            columns: ["shipment_id"];
            isOneToOne: false;
            referencedRelation: "shipments";
            referencedColumns: ["id"];
          },
        ]
      >;
      tracking_events: Table<
        {
          id: string;
          shipment_id: string;
          status: ShipmentStatus | null;
          raw_status: string;
          raw_code: string | null;
          description: string | null;
          location: string | null;
          lat: number | null;
          lng: number | null;
          occurred_at: string;
          source: EventSource;
          raw_payload: Json | null;
          dedupe_hash: string;
          created_at: string;
        },
        "shipment_id" | "raw_status" | "occurred_at" | "source" | "dedupe_hash",
        [
          {
            foreignKeyName: "tracking_events_shipment_id_fkey";
            columns: ["shipment_id"];
            isOneToOne: false;
            referencedRelation: "shipments";
            referencedColumns: ["id"];
          },
        ]
      >;
      audit_log: Table<
        {
          id: number;
          actor_id: string | null;
          actor_type: "user" | "api_key" | "system" | "courier";
          action: string;
          entity: string;
          entity_id: string | null;
          before: Json | null;
          after: Json | null;
          meta: Json | null;
          created_at: string;
        },
        "actor_type" | "action" | "entity"
      >;
    };
    Views: Record<string, never>;
    Functions: {
      current_user_role: { Args: Record<string, never>; Returns: UserRole };
      has_role: { Args: { roles: UserRole[] }; Returns: boolean };
      is_staff: { Args: Record<string, never>; Returns: boolean };
      shipment_status_summary: {
        Args: { since?: string | null };
        Returns: { status: ShipmentStatus; total: number; delayed: number }[];
      };
    };
    Enums: {
      user_role: UserRole;
      shipment_status: ShipmentStatus;
      payment_type: PaymentType;
      event_source: EventSource;
    };
    CompositeTypes: Record<string, never>;
  };
};

type PublicSchema = Database["public"];
export type Tables<T extends keyof PublicSchema["Tables"]> = PublicSchema["Tables"][T]["Row"];
export type TablesInsert<T extends keyof PublicSchema["Tables"]> = PublicSchema["Tables"][T]["Insert"];
export type TablesUpdate<T extends keyof PublicSchema["Tables"]> = PublicSchema["Tables"][T]["Update"];
export type Enums<T extends keyof PublicSchema["Enums"]> = PublicSchema["Enums"][T];
