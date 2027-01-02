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
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      checkout_attempts: {
        Row: {
          account: string | null
          cents: number
          expires_at: string
          id: string
          kind: string
          reservation_id: string
          restaurant_id: string
          settled: boolean
        }
        ComputedFields: never
        Insert: {
          account?: string | null
          cents: number
          expires_at: string
          id: string
          kind: string
          reservation_id: string
          restaurant_id: string
          settled?: boolean
        }
        Update: {
          account?: string | null
          cents?: number
          expires_at?: string
          id?: string
          kind?: string
          reservation_id?: string
          restaurant_id?: string
          settled?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "checkout_attempts_reservation_id_fkey"
            columns: ["reservation_id"]
            isOneToOne: false
            referencedRelation: "reservations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "checkout_attempts_restaurant_id_fkey"
            columns: ["restaurant_id"]
            isOneToOne: false
            referencedRelation: "restaurants"
            referencedColumns: ["id"]
          },
        ]
      }
      connect_states: {
        Row: {
          expires_at: string
          restaurant_id: string
          state: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          expires_at?: string
          restaurant_id: string
          state?: string
          user_id: string
        }
        Update: {
          expires_at?: string
          restaurant_id?: string
          state?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "connect_states_restaurant_id_fkey"
            columns: ["restaurant_id"]
            isOneToOne: false
            referencedRelation: "restaurants"
            referencedColumns: ["id"]
          },
        ]
      }
      customers: {
        Row: {
          birthday: string | null
          email: string | null
          full_name: string
          id: string
          lifetime_spend: number
          loyalty_points: number
          loyalty_tier: string
          no_show_count: number
          notes: string | null
          phone: string | null
          restaurant_id: string
          tags_array: string[]
          total_visits: number
        }
        ComputedFields: never
        Insert: {
          birthday?: string | null
          email?: string | null
          full_name: string
          id?: string
          lifetime_spend?: number
          loyalty_points?: number
          loyalty_tier?: string
          no_show_count?: number
          notes?: string | null
          phone?: string | null
          restaurant_id: string
          tags_array?: string[]
          total_visits?: number
        }
        Update: {
          birthday?: string | null
          email?: string | null
          full_name?: string
          id?: string
          lifetime_spend?: number
          loyalty_points?: number
          loyalty_tier?: string
          no_show_count?: number
          notes?: string | null
          phone?: string | null
          restaurant_id?: string
          tags_array?: string[]
          total_visits?: number
        }
        Relationships: [
          {
            foreignKeyName: "customers_restaurant_id_fkey"
            columns: ["restaurant_id"]
            isOneToOne: false
            referencedRelation: "restaurants"
            referencedColumns: ["id"]
          },
        ]
      }
      game_rewards: {
        Row: {
          created_at: string
          customer_phone: string | null
          discount_code: string | null
          discount_type: string
          discount_value: number
          expires_at: string | null
          game_type: string
          id: string
          is_redeemed: boolean
          restaurant_id: string
          reward_title: string
          table_number: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          customer_phone?: string | null
          discount_code?: string | null
          discount_type?: string
          discount_value?: number
          expires_at?: string | null
          game_type: string
          id?: string
          is_redeemed?: boolean
          restaurant_id: string
          reward_title: string
          table_number?: string | null
        }
        Update: {
          created_at?: string
          customer_phone?: string | null
          discount_code?: string | null
          discount_type?: string
          discount_value?: number
          expires_at?: string | null
          game_type?: string
          id?: string
          is_redeemed?: boolean
          restaurant_id?: string
          reward_title?: string
          table_number?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "game_rewards_restaurant_id_fkey"
            columns: ["restaurant_id"]
            isOneToOne: false
            referencedRelation: "restaurants"
            referencedColumns: ["id"]
          },
        ]
      }
      menu_categories: {
        Row: {
          id: string
          is_active: boolean
          name: string
          restaurant_id: string
          sort_order: number
        }
        ComputedFields: never
        Insert: {
          id?: string
          is_active?: boolean
          name: string
          restaurant_id: string
          sort_order?: number
        }
        Update: {
          id?: string
          is_active?: boolean
          name?: string
          restaurant_id?: string
          sort_order?: number
        }
        Relationships: [
          {
            foreignKeyName: "menu_categories_restaurant_id_fkey"
            columns: ["restaurant_id"]
            isOneToOne: false
            referencedRelation: "restaurants"
            referencedColumns: ["id"]
          },
        ]
      }
      menu_items: {
        Row: {
          allergens_array: string[]
          category_id: string | null
          description: string | null
          dietary_tags_array: string[]
          id: string
          image_url: string | null
          is_available: boolean
          is_popular: boolean
          modifiers_json: NonNullable<Json>
          name: string
          prep_time_mins: number
          price: number
          restaurant_id: string
          station: Database["public"]["Enums"]["kitchen_station"]
        }
        ComputedFields: never
        Insert: {
          allergens_array?: string[]
          category_id?: string | null
          description?: string | null
          dietary_tags_array?: string[]
          id?: string
          image_url?: string | null
          is_available?: boolean
          is_popular?: boolean
          modifiers_json?: NonNullable<Json>
          name: string
          prep_time_mins?: number
          price?: number
          restaurant_id: string
          station?: Database["public"]["Enums"]["kitchen_station"]
        }
        Update: {
          allergens_array?: string[]
          category_id?: string | null
          description?: string | null
          dietary_tags_array?: string[]
          id?: string
          image_url?: string | null
          is_available?: boolean
          is_popular?: boolean
          modifiers_json?: NonNullable<Json>
          name?: string
          prep_time_mins?: number
          price?: number
          restaurant_id?: string
          station?: Database["public"]["Enums"]["kitchen_station"]
        }
        Relationships: [
          {
            foreignKeyName: "menu_items_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "menu_categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "menu_items_restaurant_id_fkey"
            columns: ["restaurant_id"]
            isOneToOne: false
            referencedRelation: "restaurants"
            referencedColumns: ["id"]
          },
        ]
      }
      order_items: {
        Row: {
          id: string
          item_status: Database["public"]["Enums"]["item_status"]
          menu_item_id: string | null
          modifiers_selected_json: NonNullable<Json>
          name: string
          order_id: string
          quantity: number
          restaurant_id: string
          special_instructions: string | null
          station: Database["public"]["Enums"]["kitchen_station"]
          unit_price: number
        }
        ComputedFields: never
        Insert: {
          id?: string
          item_status?: Database["public"]["Enums"]["item_status"]
          menu_item_id?: string | null
          modifiers_selected_json?: NonNullable<Json>
          name?: string
          order_id: string
          quantity?: number
          restaurant_id: string
          special_instructions?: string | null
          station?: Database["public"]["Enums"]["kitchen_station"]
          unit_price?: number
        }
        Update: {
          id?: string
          item_status?: Database["public"]["Enums"]["item_status"]
          menu_item_id?: string | null
          modifiers_selected_json?: NonNullable<Json>
          name?: string
          order_id?: string
          quantity?: number
          restaurant_id?: string
          special_instructions?: string | null
          station?: Database["public"]["Enums"]["kitchen_station"]
          unit_price?: number
        }
        Relationships: [
          {
            foreignKeyName: "order_items_menu_item_id_fkey"
            columns: ["menu_item_id"]
            isOneToOne: false
            referencedRelation: "menu_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_items_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_items_restaurant_id_fkey"
            columns: ["restaurant_id"]
            isOneToOne: false
            referencedRelation: "restaurants"
            referencedColumns: ["id"]
          },
        ]
      }
      orders: {
        Row: {
          created_at: string
          customer_notes: string | null
          discount_amount: number
          fired_manually: boolean
          id: string
          order_number: number
          order_type: Database["public"]["Enums"]["order_type"]
          payment_status: Database["public"]["Enums"]["payment_status"]
          promo_code: string | null
          reservation_id: string | null
          restaurant_id: string
          scheduled_fire_at: string | null
          service_charge: number
          status: Database["public"]["Enums"]["order_status"]
          subtotal: number
          table_id: string | null
          tax_amount: number
          tip_amount: number
          total_amount: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          customer_notes?: string | null
          discount_amount?: number
          fired_manually?: boolean
          id?: string
          order_number: number
          order_type?: Database["public"]["Enums"]["order_type"]
          payment_status?: Database["public"]["Enums"]["payment_status"]
          promo_code?: string | null
          reservation_id?: string | null
          restaurant_id: string
          scheduled_fire_at?: string | null
          service_charge?: number
          status?: Database["public"]["Enums"]["order_status"]
          subtotal?: number
          table_id?: string | null
          tax_amount?: number
          tip_amount?: number
          total_amount?: number
        }
        Update: {
          created_at?: string
          customer_notes?: string | null
          discount_amount?: number
          fired_manually?: boolean
          id?: string
          order_number?: number
          order_type?: Database["public"]["Enums"]["order_type"]
          payment_status?: Database["public"]["Enums"]["payment_status"]
          promo_code?: string | null
          reservation_id?: string | null
          restaurant_id?: string
          scheduled_fire_at?: string | null
          service_charge?: number
          status?: Database["public"]["Enums"]["order_status"]
          subtotal?: number
          table_id?: string | null
          tax_amount?: number
          tip_amount?: number
          total_amount?: number
        }
        Relationships: [
          {
            foreignKeyName: "orders_reservation_id_fkey"
            columns: ["reservation_id"]
            isOneToOne: false
            referencedRelation: "reservations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_restaurant_id_fkey"
            columns: ["restaurant_id"]
            isOneToOne: false
            referencedRelation: "restaurants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_table_id_fkey"
            columns: ["table_id"]
            isOneToOne: false
            referencedRelation: "tables"
            referencedColumns: ["id"]
          },
        ]
      }
      payment_ledger: {
        Row: {
          amount: number
          created_at: string
          id: string
          method: string
          reservation_id: string | null
          restaurant_id: string
          session_id: string | null
          staff_id: string | null
          table_id: string | null
        }
        ComputedFields: never
        Insert: {
          amount: number
          created_at?: string
          id?: string
          method: string
          reservation_id?: string | null
          restaurant_id: string
          session_id?: string | null
          staff_id?: string | null
          table_id?: string | null
        }
        Update: {
          amount?: number
          created_at?: string
          id?: string
          method?: string
          reservation_id?: string | null
          restaurant_id?: string
          session_id?: string | null
          staff_id?: string | null
          table_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "payment_ledger_reservation_id_fkey"
            columns: ["reservation_id"]
            isOneToOne: false
            referencedRelation: "reservations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_ledger_restaurant_id_fkey"
            columns: ["restaurant_id"]
            isOneToOne: false
            referencedRelation: "restaurants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_ledger_table_id_fkey"
            columns: ["table_id"]
            isOneToOne: false
            referencedRelation: "tables"
            referencedColumns: ["id"]
          },
        ]
      }
      promotions: {
        Row: {
          code: string | null
          discount_value: number
          id: string
          is_active: boolean
          is_qr_exclusive: boolean
          min_order_amount: number
          promo_type: Database["public"]["Enums"]["promo_type"]
          restaurant_id: string
          title: string
          usage_count: number
        }
        ComputedFields: never
        Insert: {
          code?: string | null
          discount_value?: number
          id?: string
          is_active?: boolean
          is_qr_exclusive?: boolean
          min_order_amount?: number
          promo_type?: Database["public"]["Enums"]["promo_type"]
          restaurant_id: string
          title: string
          usage_count?: number
        }
        Update: {
          code?: string | null
          discount_value?: number
          id?: string
          is_active?: boolean
          is_qr_exclusive?: boolean
          min_order_amount?: number
          promo_type?: Database["public"]["Enums"]["promo_type"]
          restaurant_id?: string
          title?: string
          usage_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "promotions_restaurant_id_fkey"
            columns: ["restaurant_id"]
            isOneToOne: false
            referencedRelation: "restaurants"
            referencedColumns: ["id"]
          },
        ]
      }
      reservations: {
        Row: {
          arrival_time: string
          balance_adjustment: number
          balance_due: number
          balance_paid_amount: number
          balance_session_id: string | null
          booking_date: string
          closed_at: string | null
          created_at: string
          customer_email: string | null
          customer_name: string
          customer_phone: string | null
          deposit_paid: boolean
          deposit_session_id: string | null
          dietary_notes: string | null
          eta_change_count: number
          eta_time: string | null
          guest_token: string
          id: string
          is_proximity_verified: boolean
          party_size: number
          pre_order_paid_amount: number
          restaurant_id: string
          seated_at: string | null
          seating_preference: string | null
          special_requests: string | null
          status: Database["public"]["Enums"]["reservation_status"]
          table_id: string | null
        }
        ComputedFields: never
        Insert: {
          arrival_time: string
          balance_adjustment?: number
          balance_due?: number
          balance_paid_amount?: number
          balance_session_id?: string | null
          booking_date: string
          closed_at?: string | null
          created_at?: string
          customer_email?: string | null
          customer_name: string
          customer_phone?: string | null
          deposit_paid?: boolean
          deposit_session_id?: string | null
          dietary_notes?: string | null
          eta_change_count?: number
          eta_time?: string | null
          guest_token?: string
          id?: string
          is_proximity_verified?: boolean
          party_size?: number
          pre_order_paid_amount?: number
          restaurant_id: string
          seated_at?: string | null
          seating_preference?: string | null
          special_requests?: string | null
          status?: Database["public"]["Enums"]["reservation_status"]
          table_id?: string | null
        }
        Update: {
          arrival_time?: string
          balance_adjustment?: number
          balance_due?: number
          balance_paid_amount?: number
          balance_session_id?: string | null
          booking_date?: string
          closed_at?: string | null
          created_at?: string
          customer_email?: string | null
          customer_name?: string
          customer_phone?: string | null
          deposit_paid?: boolean
          deposit_session_id?: string | null
          dietary_notes?: string | null
          eta_change_count?: number
          eta_time?: string | null
          guest_token?: string
          id?: string
          is_proximity_verified?: boolean
          party_size?: number
          pre_order_paid_amount?: number
          restaurant_id?: string
          seated_at?: string | null
          seating_preference?: string | null
          special_requests?: string | null
          status?: Database["public"]["Enums"]["reservation_status"]
          table_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "reservations_restaurant_id_fkey"
            columns: ["restaurant_id"]
            isOneToOne: false
            referencedRelation: "restaurants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reservations_table_id_fkey"
            columns: ["table_id"]
            isOneToOne: false
            referencedRelation: "tables"
            referencedColumns: ["id"]
          },
        ]
      }
      restaurants: {
        Row: {
          address: string | null
          created_at: string
          currency: string
          id: string
          kitchen_delay_minutes: number
          logo_url: string | null
          name: string
          service_charge_pct: number
          settings_json: NonNullable<Json>
          slug: string
          stripe_account_id: string | null
          stripe_customer_id: string | null
          stripe_onboarding_complete: boolean
          stripe_subscription_id: string | null
          subscription_plan: string | null
          subscription_status: string
          subscription_tier: string
          tax_rate: number
          trial_ends_at: string
        }
        ComputedFields: never
        Insert: {
          address?: string | null
          created_at?: string
          currency?: string
          id?: string
          kitchen_delay_minutes?: number
          logo_url?: string | null
          name: string
          service_charge_pct?: number
          settings_json?: NonNullable<Json>
          slug: string
          stripe_account_id?: string | null
          stripe_customer_id?: string | null
          stripe_onboarding_complete?: boolean
          stripe_subscription_id?: string | null
          subscription_plan?: string | null
          subscription_status?: string
          subscription_tier?: string
          tax_rate?: number
          trial_ends_at?: string
        }
        Update: {
          address?: string | null
          created_at?: string
          currency?: string
          id?: string
          kitchen_delay_minutes?: number
          logo_url?: string | null
          name?: string
          service_charge_pct?: number
          settings_json?: NonNullable<Json>
          slug?: string
          stripe_account_id?: string | null
          stripe_customer_id?: string | null
          stripe_onboarding_complete?: boolean
          stripe_subscription_id?: string | null
          subscription_plan?: string | null
          subscription_status?: string
          subscription_tier?: string
          tax_rate?: number
          trial_ends_at?: string
        }
        Relationships: []
      }
      staff_members: {
        Row: {
          created_at: string
          email: string | null
          full_name: string
          id: string
          is_active: boolean
          pin_code: string | null
          restaurant_id: string
          role: Database["public"]["Enums"]["staff_role"]
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email?: string | null
          full_name: string
          id?: string
          is_active?: boolean
          pin_code?: string | null
          restaurant_id: string
          role?: Database["public"]["Enums"]["staff_role"]
          user_id?: string | null
        }
        Update: {
          created_at?: string
          email?: string | null
          full_name?: string
          id?: string
          is_active?: boolean
          pin_code?: string | null
          restaurant_id?: string
          role?: Database["public"]["Enums"]["staff_role"]
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "staff_members_restaurant_id_fkey"
            columns: ["restaurant_id"]
            isOneToOne: false
            referencedRelation: "restaurants"
            referencedColumns: ["id"]
          },
        ]
      }
      tables: {
        Row: {
          capacity: number
          id: string
          merged_into: string | null
          pos_x: number
          pos_y: number
          qr_code_token: string
          restaurant_id: string
          shape: Database["public"]["Enums"]["table_shape"]
          status: Database["public"]["Enums"]["table_status"]
          status_changed_at: string
          table_number: string
          zone: Database["public"]["Enums"]["table_zone"]
        }
        ComputedFields: never
        Insert: {
          capacity?: number
          id?: string
          merged_into?: string | null
          pos_x?: number
          pos_y?: number
          qr_code_token?: string
          restaurant_id: string
          shape?: Database["public"]["Enums"]["table_shape"]
          status?: Database["public"]["Enums"]["table_status"]
          status_changed_at?: string
          table_number: string
          zone?: Database["public"]["Enums"]["table_zone"]
        }
        Update: {
          capacity?: number
          id?: string
          merged_into?: string | null
          pos_x?: number
          pos_y?: number
          qr_code_token?: string
          restaurant_id?: string
          shape?: Database["public"]["Enums"]["table_shape"]
          status?: Database["public"]["Enums"]["table_status"]
          status_changed_at?: string
          table_number?: string
          zone?: Database["public"]["Enums"]["table_zone"]
        }
        Relationships: [
          {
            foreignKeyName: "tables_merged_into_fkey"
            columns: ["merged_into"]
            isOneToOne: false
            referencedRelation: "tables"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tables_restaurant_id_fkey"
            columns: ["restaurant_id"]
            isOneToOne: false
            referencedRelation: "restaurants"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      _autofire_preorder: { Args: { _res: string }; Returns: undefined }
      _check_slot: {
        Args: {
          _date: string
          _exclude?: string
          _party: number
          _r: Omit<
            Database["public"]["Tables"]["restaurants"]["Row"],
            Database["public"]["Tables"]["restaurants"]["ComputedFields"]
          >
          _time: string
        }
        Returns: string
      }
      _close_visit: { Args: { _res: string }; Returns: undefined }
      _free_table: {
        Args: {
          _date: string
          _exclude?: string
          _party: number
          _rid: string
          _time: string
        }
        Returns: string
      }
      _guest_discount: {
        Args: {
          _cheapest: number
          _code: string
          _is_qr: boolean
          _rid: string
          _sub: number
        }
        Returns: Json
      }
      _guest_price: { Args: { _items: Json; _rid: string }; Returns: Json }
      _open_hours: {
        Args: { _date: string; _settings: Json }
        Returns: {
          close_at: string
          open_at: string
        }[]
      }
      _recalc_balance: { Args: { _res: string }; Returns: undefined }
      capture_checkout: { Args: { _id: string }; Returns: undefined }
      claim_demo_restaurant: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      counter_payment: {
        Args: {
          _expected: number
          _method: string
          _table: string
          _visit: string
        }
        Returns: undefined
      }
      create_restaurant: {
        Args: { _full_name: string; _name: string; _slug: string }
        Returns: string
      }
      foh_manual_order: {
        Args: {
          _items: Json
          _notes: string
          _restaurant_id: string
          _table_id: string
        }
        Returns: number
      }
      foh_pay_bill: {
        Args: { _restaurant_id: string; _table_id: string }
        Returns: undefined
      }
      foh_reservation_action: {
        Args: {
          _fire: boolean
          _reservation_id: string
          _restaurant_id: string
          _scheduled_fire_at?: string
          _table_id: string
        }
        Returns: undefined
      }
      get_public_restaurant: {
        Args: { _slug: string }
        Returns: {
          address: string
          currency: string
          id: string
          name: string
          service_charge_pct: number
          settings_json: Json
          slug: string
          tax_rate: number
        }[]
      }
      guest_available_slots: {
        Args: { _date: string; _party: number; _slug: string }
        Returns: {
          available: boolean
          slot: string
        }[]
      }
      guest_bill: {
        Args: { _reservation_id: string; _token: string }
        Returns: Json
      }
      guest_book: {
        Args: {
          _arrival_time: string
          _booking_date: string
          _dietary: string
          _email: string
          _name: string
          _party_size: number
          _phone: string
          _requests: string
          _seating: string
          _slug: string
        }
        Returns: Json
      }
      guest_cancel_booking: {
        Args: { _reservation_id: string; _token: string }
        Returns: undefined
      }
      guest_close_micro_balance: {
        Args: { _reservation_id: string; _token: string }
        Returns: Json
      }
      guest_modify_booking: {
        Args: {
          _arrival_time: string
          _booking_date: string
          _party_size: number
          _reservation_id: string
          _token: string
        }
        Returns: undefined
      }
      guest_play_game: {
        Args: {
          _answer: number
          _game: string
          _question: number
          _slug: string
          _table_number: string
        }
        Returns: Json
      }
      guest_quote: {
        Args: { _code: string; _is_qr: boolean; _items: Json; _slug: string }
        Returns: Json
      }
      guest_seated_order: {
        Args: {
          _items: Json
          _notes: string
          _reservation_id: string
          _token: string
        }
        Returns: Json
      }
      guest_set_initial_eta: {
        Args: { _eta: string; _reservation_id: string; _token: string }
        Returns: undefined
      }
      guest_track: {
        Args: { _reservation_id: string; _token: string }
        Returns: Json
      }
      guest_update_eta: {
        Args: { _new_eta: string; _reservation_id: string; _token: string }
        Returns: string
      }
      guest_verify_proximity: {
        Args: {
          _lat: number
          _lng: number
          _reservation_id: string
          _token: string
        }
        Returns: boolean
      }
      has_staff_role: {
        Args: {
          _rid: string
          _roles: Database["public"]["Enums"]["staff_role"][]
        }
        Returns: boolean
      }
      is_member: { Args: { _rid: string }; Returns: boolean }
      place_guest_order: {
        Args: {
          _items: Json
          _notes: string
          _slug: string
          _table_number: string
        }
        Returns: number
      }
      place_guest_order_v2: {
        Args: {
          _code: string
          _items: Json
          _notes: string
          _slug: string
          _table_number: string
        }
        Returns: Json
      }
      place_guest_preorder: {
        Args: {
          _arrival_time: string
          _booking_date: string
          _email: string
          _items: Json
          _name: string
          _notes: string
          _party_size: number
          _phone: string
          _slug: string
        }
        Returns: Json
      }
      restaurant_report: {
        Args: { _end: string; _rid: string; _start: string }
        Returns: Json
      }
      set_kitchen_delay: {
        Args: { _minutes: number; _restaurant_id: string }
        Returns: undefined
      }
      set_menu_item_availability: {
        Args: { _available: boolean; _item_id: string }
        Returns: undefined
      }
      settle_balance: {
        Args: { _amount: number; _reservation_id: string; _session_id: string }
        Returns: undefined
      }
      settle_deposit: {
        Args: { _amount: number; _reservation_id: string; _session_id: string }
        Returns: undefined
      }
    }
    Enums: {
      item_status: "pending" | "preparing" | "ready" | "served"
      kitchen_station:
        | "Main Kitchen"
        | "Grill"
        | "Starters"
        | "Desserts"
        | "Bar"
      order_status:
        | "incoming"
        | "accepted"
        | "preparing"
        | "ready"
        | "served"
        | "cancelled"
      order_type: "qr_table" | "foh_pos" | "eta_preorder"
      payment_status: "unpaid" | "partial" | "paid"
      promo_type:
        | "secret_qr"
        | "happy_hour"
        | "bogo"
        | "percentage"
        | "fixed"
        | "first_time"
      reservation_status:
        | "pending"
        | "confirmed"
        | "arriving_soon"
        | "checked_in"
        | "seated"
        | "completed"
        | "cancelled"
        | "no_show"
      staff_role: "owner" | "manager" | "foh" | "kitchen"
      table_shape: "square" | "round" | "rectangle"
      table_status:
        | "available"
        | "reserved"
        | "occupied"
        | "waiting_food"
        | "bill_requested"
        | "cleaning"
      table_zone: "Main Dining" | "Patio" | "Bar"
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
      item_status: ["pending", "preparing", "ready", "served"],
      kitchen_station: ["Main Kitchen", "Grill", "Starters", "Desserts", "Bar"],
      order_status: [
        "incoming",
        "accepted",
        "preparing",
        "ready",
        "served",
        "cancelled",
      ],
      order_type: ["qr_table", "foh_pos", "eta_preorder"],
      payment_status: ["unpaid", "partial", "paid"],
      promo_type: [
        "secret_qr",
        "happy_hour",
        "bogo",
        "percentage",
        "fixed",
        "first_time",
      ],
      reservation_status: [
        "pending",
        "confirmed",
        "arriving_soon",
        "checked_in",
        "seated",
        "completed",
        "cancelled",
        "no_show",
      ],
      staff_role: ["owner", "manager", "foh", "kitchen"],
      table_shape: ["square", "round", "rectangle"],
      table_status: [
        "available",
        "reserved",
        "occupied",
        "waiting_food",
        "bill_requested",
        "cleaning",
      ],
      table_zone: ["Main Dining", "Patio", "Bar"],
    },
  },
} as const
