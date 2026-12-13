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
    PostgrestVersion: "14.4"
  }
  public: {
    Tables: {
      abandoned_carts: {
        Row: {
          automation_step: number
          business_id: string
          converted_at: string | null
          created_at: string
          customer_name: string | null
          email: string | null
          id: string
          ignorat_la: string | null
          item_count: number
          items: Json
          last_activity_at: string
          last_recovery_at: string | null
          order_id: string | null
          phone: string | null
          recovery_count: number
          recovery_email_sent_at: string | null
          recovery_sms_sent_at: string | null
          session_id: string
          source: string
          status: string
          subtotal: number
          updated_at: string
        }
        Insert: {
          automation_step?: number
          business_id: string
          converted_at?: string | null
          created_at?: string
          customer_name?: string | null
          email?: string | null
          id?: string
          ignorat_la?: string | null
          item_count?: number
          items?: Json
          last_activity_at?: string
          last_recovery_at?: string | null
          order_id?: string | null
          phone?: string | null
          recovery_count?: number
          recovery_email_sent_at?: string | null
          recovery_sms_sent_at?: string | null
          session_id: string
          source?: string
          status?: string
          subtotal?: number
          updated_at?: string
        }
        Update: {
          automation_step?: number
          business_id?: string
          converted_at?: string | null
          created_at?: string
          customer_name?: string | null
          email?: string | null
          id?: string
          ignorat_la?: string | null
          item_count?: number
          items?: Json
          last_activity_at?: string
          last_recovery_at?: string | null
          order_id?: string | null
          phone?: string | null
          recovery_count?: number
          recovery_email_sent_at?: string | null
          recovery_sms_sent_at?: string | null
          session_id?: string
          source?: string
          status?: string
          subtotal?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "abandoned_carts_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "abandoned_carts_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      abonamente_magazin: {
        Row: {
          business_id: string | null
          cont_in_asteptare: string | null
          created_at: string
          id: string
          nascut_in_asteptare: boolean
          payment_failed_at: string | null
          plan: string
          plan_expires_at: string | null
          plan_interval: string | null
          stripe_customer_id: string | null
          stripe_subscription_id: string | null
          sursa: string
          updated_at: string
        }
        Insert: {
          business_id?: string | null
          cont_in_asteptare?: string | null
          created_at?: string
          id?: string
          nascut_in_asteptare?: boolean
          payment_failed_at?: string | null
          plan?: string
          plan_expires_at?: string | null
          plan_interval?: string | null
          stripe_customer_id?: string | null
          stripe_subscription_id?: string | null
          sursa?: string
          updated_at?: string
        }
        Update: {
          business_id?: string | null
          cont_in_asteptare?: string | null
          created_at?: string
          id?: string
          nascut_in_asteptare?: boolean
          payment_failed_at?: string | null
          plan?: string
          plan_expires_at?: string | null
          plan_interval?: string | null
          stripe_customer_id?: string | null
          stripe_subscription_id?: string | null
          sursa?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "abonamente_magazin_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: true
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      aboutyou_batches: {
        Row: {
          alarma_scrisa_la: string | null
          attempts: number
          batch_request_id: string | null
          business_id: string
          citit_la: string | null
          created_at: string
          generatie: number | null
          id: string
          intent_id: string | null
          kind: string
          next_poll_at: string | null
          poll_errors: number
          polled_at: string | null
          related_ids: Json
          result_summary: Json | null
          status: string
          submitted_at: string
          transe: number | null
          tranzient_de_la: string | null
          trimis_la: string | null
        }
        Insert: {
          alarma_scrisa_la?: string | null
          attempts?: number
          batch_request_id?: string | null
          business_id: string
          citit_la: string | null
          created_at?: string
          generatie?: number | null
          id?: string
          intent_id?: string | null
          kind: string
          next_poll_at?: string | null
          poll_errors?: number
          polled_at?: string | null
          related_ids?: Json
          result_summary?: Json | null
          status?: string
          submitted_at?: string
          transe?: number | null
          tranzient_de_la?: string | null
          trimis_la?: string | null
        }
        Update: {
          alarma_scrisa_la?: string | null
          attempts?: number
          batch_request_id?: string | null
          business_id?: string
          citit_la?: string | null
          created_at?: string
          generatie?: number | null
          id?: string
          intent_id?: string | null
          kind?: string
          next_poll_at?: string | null
          poll_errors?: number
          polled_at?: string | null
          related_ids?: Json
          result_summary?: Json | null
          status?: string
          submitted_at?: string
          transe?: number | null
          tranzient_de_la?: string | null
          trimis_la?: string | null
        }
        Relationships: [
          {
            columns: ["business_id"]
            foreignKeyName: "aboutyou_batches_business_id_fkey"
            isOneToOne: false
            referencedColumns: ["id"]
            referencedRelation: "businesses"
          },
        ]
      }
      aboutyou_bulk_jobs: {
        Row: {
          atins_la: string
          business_id: string
          creat_la: string
          doar_trimise: boolean
          dupa: string | null
          id: string
          last_error: string | null
          op: string
          puse: number
          status: string
          status_filtru: string | null
          terminat_la: string | null
        }
        Insert: {
          atins_la?: string
          business_id: string
          creat_la?: string
          doar_trimise?: boolean
          dupa?: string | null
          id?: string
          last_error?: string | null
          op: string
          puse?: number
          status?: string
          status_filtru?: string | null
          terminat_la?: string | null
        }
        Update: {
          atins_la?: string
          business_id?: string
          creat_la?: string
          doar_trimise?: boolean
          dupa?: string | null
          id?: string
          last_error?: string | null
          op?: string
          puse?: number
          status?: string
          status_filtru?: string | null
          terminat_la?: string | null
        }
        Relationships: []
      }
      aboutyou_ceas_stare: {
        Row: {
          actualizat_la: string
          aprobat_odata: boolean
          business_id: string
          dorit: string | null
          generatie: number
          style_key: string
        }
        Insert: {
          actualizat_la?: string
          aprobat_odata: boolean
          business_id: string
          dorit?: string | null
          generatie?: number
          style_key: string
        }
        Update: {
          actualizat_la?: string
          aprobat_odata?: boolean
          business_id?: string
          dorit?: string | null
          generatie?: number
          style_key?: string
        }
        Relationships: []
      }
      aboutyou_intentii: {
        Row: {
          business_id: string
          creat_la: string
          id: string
          last_error: string | null
          op: string
          product_id: string
          recuperari: number
          status: string
        }
        Insert: {
          business_id: string
          creat_la?: string
          id?: string
          last_error?: string | null
          op?: string
          product_id: string
          recuperari?: number
          status?: string
        }
        Update: {
          business_id?: string
          creat_la?: string
          id?: string
          last_error?: string | null
          op?: string
          product_id?: string
          recuperari?: number
          status?: string
        }
        Relationships: []
      }
      aboutyou_listari_scoase: {
        Row: {
          business_id: string
          id: string
          product_id: string | null
          reasertari: number
          scos_la: string
          status_generatie: number
          style_key: string
        }
        Insert: {
          business_id: string
          id?: string
          product_id?: string | null
          reasertari?: number
          scos_la?: string
          status_generatie?: number
          style_key: string
        }
        Update: {
          business_id?: string
          id?: string
          product_id?: string | null
          reasertari?: number
          scos_la?: string
          status_generatie?: number
          style_key?: string
        }
        Relationships: []
      }
      aboutyou_listings: {
        Row: {
          aprobat_odata: boolean
          attributes: Json
          ay_master_id: string | null
          brand_id: number | null
          business_id: string
          catalog_confirmat_la: string | null
          category_id: number | null
          color_id: number | null
          country_of_origin: string | null
          created_at: string
          error: string | null
          generatie: number
          hs_code: string | null
          id: string
          issues: Json
          last_status_at: string | null
          last_synced_at: string | null
          material_composition: Json
          pret_confirmat_la: string | null
          product_id: string | null
          rejection_reasons: Json
          size_option_name: string | null
          stare_dinainte: string | null
          remote_poate_exista: boolean
          status: string
          status_dorit: string | null
          status_generatie: number
          stoc_confirmat_la: string | null
          style_key: string
          updated_at: string
        }
        Insert: {
          aprobat_odata?: boolean
          attributes?: Json
          ay_master_id?: string | null
          brand_id?: number | null
          business_id: string
          catalog_confirmat_la: string | null
          category_id?: number | null
          color_id?: number | null
          country_of_origin?: string | null
          created_at?: string
          error?: string | null
          generatie?: number
          hs_code?: string | null
          id?: string
          issues?: Json
          last_status_at?: string | null
          last_synced_at?: string | null
          material_composition?: Json
          pret_confirmat_la?: string | null
          product_id?: string | null
          rejection_reasons?: Json
          size_option_name?: string | null
          stare_dinainte?: string | null
          remote_poate_exista?: boolean
          status?: string
          status_dorit?: string | null
          status_generatie?: number
          stoc_confirmat_la: string | null
          style_key: string
          updated_at?: string
        }
        Update: {
          aprobat_odata?: boolean
          attributes?: Json
          ay_master_id?: string | null
          brand_id?: number | null
          business_id?: string
          catalog_confirmat_la?: string | null
          category_id?: number | null
          color_id?: number | null
          country_of_origin?: string | null
          created_at?: string
          error?: string | null
          generatie?: number
          hs_code?: string | null
          id?: string
          issues?: Json
          last_status_at?: string | null
          last_synced_at?: string | null
          material_composition?: Json
          pret_confirmat_la?: string | null
          product_id?: string | null
          rejection_reasons?: Json
          size_option_name?: string | null
          stare_dinainte?: string | null
          remote_poate_exista?: boolean
          status?: string
          status_dorit?: string | null
          status_generatie?: number
          stoc_confirmat_la?: string | null
          style_key?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "aboutyou_listings_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "aboutyou_listings_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      aboutyou_orders: {
        Row: {
          aboutyou_order_number: string
          anulate_eliberate: Json
          business_id: string
          created_at: string
          fulfillment_type: string | null
          id: string
          items: Json
          last_synced_at: string | null
          order_id: string | null
          raw: Json | null
          reintrebat_la: string | null
          shop_country: string | null
          status: string
          updated_at: string
        }
        Insert: {
          aboutyou_order_number: string
          anulate_eliberate: Json
          business_id: string
          created_at?: string
          fulfillment_type?: string | null
          id?: string
          items?: Json
          last_synced_at?: string | null
          order_id?: string | null
          raw?: Json | null
          reintrebat_la?: string | null
          shop_country?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          aboutyou_order_number?: string
          anulate_eliberate?: Json
          business_id?: string
          created_at?: string
          fulfillment_type?: string | null
          id?: string
          items?: Json
          last_synced_at?: string | null
          order_id?: string | null
          raw?: Json | null
          reintrebat_la?: string | null
          shop_country?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "aboutyou_orders_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "aboutyou_orders_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      aboutyou_retururi: {
        Row: {
          aboutyou_order_number: string
          business_id: string
          created_at: string
          id: string
          linie_cheie: string
          nume_produs: string | null
          order_id: string | null
          product_id: string | null
          quantity: number
          repus_in_stoc_la: string | null
          sku: string
          updated_at: string
          variant_title: string | null
        }
        Insert: {
          aboutyou_order_number: string
          business_id: string
          created_at?: string
          id?: string
          linie_cheie?: string
          nume_produs?: string | null
          order_id?: string | null
          product_id?: string | null
          quantity?: number
          repus_in_stoc_la?: string | null
          sku: string
          updated_at?: string
          variant_title?: string | null
        }
        Update: {
          aboutyou_order_number?: string
          business_id?: string
          created_at?: string
          id?: string
          linie_cheie?: string
          nume_produs?: string | null
          order_id?: string | null
          product_id?: string | null
          quantity?: number
          repus_in_stoc_la?: string | null
          sku?: string
          updated_at?: string
          variant_title?: string | null
        }
        Relationships: []
      }
      aboutyou_sku_istoric: {
        Row: {
          business_id: string
          id: string
          product_id: string | null
          scos_la: string
          sku: string
          variant_title: string | null
        }
        Insert: {
          business_id: string
          id?: string
          product_id?: string | null
          scos_la?: string
          sku: string
          variant_title?: string | null
        }
        Update: {
          business_id?: string
          id?: string
          product_id?: string | null
          scos_la?: string
          sku?: string
          variant_title?: string | null
        }
        Relationships: []
      }
      aboutyou_sync_queue: {
        Row: {
          abandonat_la: string | null
          attempts: number
          business_id: string
          created_at: string
          generation: number
          id: string
          last_error: string | null
          next_retry_at: string | null
          offer_id: string
          op: string
          prioritate: number
          product_id: string | null
          revendicat_pana: string | null
        }
        Insert: {
          abandonat_la?: string | null
          attempts?: number
          business_id: string
          created_at?: string
          generation?: number
          id?: string
          last_error?: string | null
          next_retry_at?: string | null
          offer_id: string
          op?: string
          prioritate?: number
          product_id?: string | null
          revendicat_pana?: string | null
        }
        Update: {
          abandonat_la?: string | null
          attempts?: number
          business_id?: string
          created_at?: string
          generation?: number
          id?: string
          last_error?: string | null
          next_retry_at?: string | null
          offer_id?: string
          op?: string
          prioritate?: number
          product_id?: string | null
          revendicat_pana?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "aboutyou_sync_queue_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "aboutyou_sync_queue_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      aboutyou_webhook_inbox: {
        Row: {
          business_id: string
          event_id: string
          event_name: string | null
          id: string
          incercari: number
          last_error: string | null
          payload: Json
          prelucrat_la: string | null
          urmatoarea_incercare: string | null
          primit_la: string
        }
        Insert: {
          business_id: string
          event_id: string
          event_name?: string | null
          id?: string
          incercari?: number
          last_error?: string | null
          payload: Json
          prelucrat_la?: string | null
          urmatoarea_incercare?: string | null
          primit_la?: string
        }
        Update: {
          business_id?: string
          event_id?: string
          event_name?: string | null
          id?: string
          incercari?: number
          last_error?: string | null
          payload?: Json
          prelucrat_la?: string | null
          urmatoarea_incercare?: string | null
          primit_la?: string
        }
        Relationships: []
      }
      aboutyou_variants: {
        Row: {
          ay_status: string | null
          business_id: string
          color_id: number | null
          created_at: string
          ean: string | null
          enabled: boolean
          id: string
          listing_id: string
          product_id: string | null
          quantity: number | null
          retail_price_eur: number | null
          sale_price_eur: number | null
          second_size_id: number | null
          size_id: number | null
          sku: string
          updated_at: string
          variant_title: string | null
        }
        Insert: {
          ay_status?: string | null
          business_id: string
          color_id?: number | null
          created_at?: string
          ean?: string | null
          enabled?: boolean
          id?: string
          listing_id: string
          product_id?: string | null
          quantity?: number | null
          retail_price_eur?: number | null
          sale_price_eur?: number | null
          second_size_id?: number | null
          size_id?: number | null
          sku: string
          updated_at?: string
          variant_title?: string | null
        }
        Update: {
          ay_status?: string | null
          business_id?: string
          color_id?: number | null
          created_at?: string
          ean?: string | null
          enabled?: boolean
          id?: string
          listing_id?: string
          product_id?: string | null
          quantity?: number | null
          retail_price_eur?: number | null
          sale_price_eur?: number | null
          second_size_id?: number | null
          size_id?: number | null
          sku?: string
          updated_at?: string
          variant_title?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "aboutyou_variants_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "aboutyou_variants_listing_id_fkey"
            columns: ["listing_id"]
            isOneToOne: false
            referencedRelation: "aboutyou_listings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "aboutyou_variants_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      aboutyou_veghe: {
        Row: {
          alarma_scrisa_la: string | null
          business_id: string
          creat_la: string
          curate_la_rand: number
          id: string
          incident: string | null
          motiv: string
          necesita_om: boolean
          pana_la: string
          pornita_la: string
          product_id: string | null
          reasertari: number
          straine: Json
          style_key: string
          ultima_deriva_la: string | null
          updated_at: string
          urmatoarea_verificare: string
          verificari: number
        }
        Insert: {
          alarma_scrisa_la?: string | null
          business_id: string
          creat_la?: string
          curate_la_rand?: number
          id?: string
          incident?: string | null
          motiv: string
          necesita_om?: boolean
          pana_la: string
          pornita_la?: string
          product_id?: string | null
          reasertari?: number
          straine?: Json
          style_key: string
          ultima_deriva_la?: string | null
          updated_at?: string
          urmatoarea_verificare?: string
          verificari?: number
        }
        Update: {
          alarma_scrisa_la?: string | null
          business_id?: string
          creat_la?: string
          curate_la_rand?: number
          id?: string
          incident?: string | null
          motiv?: string
          necesita_om?: boolean
          pana_la?: string
          pornita_la?: string
          product_id?: string | null
          reasertari?: number
          straine?: Json
          style_key?: string
          ultima_deriva_la?: string | null
          updated_at?: string
          urmatoarea_verificare?: string
          verificari?: number
        }
        Relationships: []
      }
      admin_audit_log: {
        Row: {
          action: string
          admin_id: string | null
          created_at: string
          details: Json | null
          id: string
          target_id: string | null
          target_type: string
        }
        Insert: {
          action: string
          admin_id?: string | null
          created_at?: string
          details?: Json | null
          id?: string
          target_id?: string | null
          target_type: string
        }
        Update: {
          action?: string
          admin_id?: string | null
          created_at?: string
          details?: Json | null
          id?: string
          target_id?: string | null
          target_type?: string
        }
        Relationships: []
      }
      altex_comenzi: {
        Row: {
          actualizat_la: string
          altex_order_id: number
          awb_eroare: string | null
          awb_generat_prin_altex: boolean
          awb_incercari: number
          awb_numar: string | null
          awb_urcat_la: string | null
          awburi: Json | null
          business_id: string
          cod_comanda: string | null
          creat_la: string
          data_comenzii: string | null
          factura_eroare: string | null
          factura_incercari: number
          factura_numar: string | null
          factura_urcata_la: string | null
          facturi: Json | null
          id: string
          ingest_eroare: string | null
          linii: Json
          mod_livrare: number | null
          mod_plata: number | null
          motiv: string | null
          order_id: string | null
          raw: Json | null
          stare: string
          status_la_ei: number | null
          ultima_citire: string | null
        }
        Insert: {
          actualizat_la?: string
          altex_order_id: number
          awb_eroare?: string | null
          awb_generat_prin_altex?: boolean
          awb_incercari?: number
          awb_numar?: string | null
          awb_urcat_la?: string | null
          awburi?: Json | null
          business_id: string
          cod_comanda?: string | null
          creat_la?: string
          data_comenzii?: string | null
          factura_eroare?: string | null
          factura_incercari?: number
          factura_numar?: string | null
          factura_urcata_la?: string | null
          facturi?: Json | null
          id?: string
          ingest_eroare?: string | null
          linii?: Json
          mod_livrare?: number | null
          mod_plata?: number | null
          motiv?: string | null
          order_id?: string | null
          raw?: Json | null
          stare?: string
          status_la_ei?: number | null
          ultima_citire?: string | null
        }
        Update: {
          actualizat_la?: string
          altex_order_id?: number
          awb_eroare?: string | null
          awb_generat_prin_altex?: boolean
          awb_incercari?: number
          awb_numar?: string | null
          awb_urcat_la?: string | null
          awburi?: Json | null
          business_id?: string
          cod_comanda?: string | null
          creat_la?: string
          data_comenzii?: string | null
          factura_eroare?: string | null
          factura_incercari?: number
          factura_numar?: string | null
          factura_urcata_la?: string | null
          facturi?: Json | null
          id?: string
          ingest_eroare?: string | null
          linii?: Json
          mod_livrare?: number | null
          mod_plata?: number | null
          motiv?: string | null
          order_id?: string | null
          raw?: Json | null
          stare?: string
          status_la_ei?: number | null
          ultima_citire?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "altex_comenzi_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "altex_comenzi_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      altex_nomenclator: {
        Row: {
          business_id: string
          cheie: string
          citit_la: string
          date: Json
          fel: string
          id: string
        }
        Insert: {
          business_id: string
          cheie?: string
          citit_la?: string
          date?: Json
          fel: string
          id?: string
        }
        Update: {
          business_id?: string
          cheie?: string
          citit_la?: string
          date?: Json
          fel?: string
          id?: string
        }
        Relationships: [
          {
            foreignKeyName: "altex_nomenclator_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      altex_oferte: {
        Row: {
          actualizat_la: string
          altex_offer_id: number | null
          altex_product_id: string | null
          amprenta_continut: string | null
          amprenta_oferta: string | null
          aprobare: number | null
          business_id: string
          cod_vanzator: string
          combinatie: string
          creat_la: string
          de_retras: boolean
          ean: string | null
          eroare: string | null
          id: string
          motive_respingere: Json
          pret_trimis: number | null
          product_id: string | null
          stare: string
          status_oferta: number | null
          stoc_trimis: number | null
          ultima_citire: string | null
          ultima_trimitere: string | null
        }
        Insert: {
          actualizat_la?: string
          altex_offer_id?: number | null
          altex_product_id?: string | null
          amprenta_continut?: string | null
          amprenta_oferta?: string | null
          aprobare?: number | null
          business_id: string
          cod_vanzator: string
          combinatie?: string
          creat_la?: string
          de_retras?: boolean
          ean?: string | null
          eroare?: string | null
          id?: string
          motive_respingere?: Json
          pret_trimis?: number | null
          product_id?: string | null
          stare?: string
          status_oferta?: number | null
          stoc_trimis?: number | null
          ultima_citire?: string | null
          ultima_trimitere?: string | null
        }
        Update: {
          actualizat_la?: string
          altex_offer_id?: number | null
          altex_product_id?: string | null
          amprenta_continut?: string | null
          amprenta_oferta?: string | null
          aprobare?: number | null
          business_id?: string
          cod_vanzator?: string
          combinatie?: string
          creat_la?: string
          de_retras?: boolean
          ean?: string | null
          eroare?: string | null
          id?: string
          motive_respingere?: Json
          pret_trimis?: number | null
          product_id?: string | null
          stare?: string
          status_oferta?: number | null
          stoc_trimis?: number | null
          ultima_citire?: string | null
          ultima_trimitere?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "altex_oferte_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "altex_oferte_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      altex_produse: {
        Row: {
          actualizat_la: string
          atribute: Json
          business_id: string
          categorie_id: number | null
          creat_la: string
          id: string
          inclus: boolean
          product_id: string
          set_atribute_id: number | null
        }
        Insert: {
          actualizat_la?: string
          atribute?: Json
          business_id: string
          categorie_id?: number | null
          creat_la?: string
          id?: string
          inclus?: boolean
          product_id: string
          set_atribute_id?: number | null
        }
        Update: {
          actualizat_la?: string
          atribute?: Json
          business_id?: string
          categorie_id?: number | null
          creat_la?: string
          id?: string
          inclus?: boolean
          product_id?: string
          set_atribute_id?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "altex_produse_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "altex_produse_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      altex_retururi: {
        Row: {
          actualizat_la: string
          altex_order_id: number | null
          altex_rma_id: number
          awb_numar: string | null
          business_id: string
          client: Json
          creat_la: string
          creat_la_ei: string | null
          factura_urcata_la: string | null
          id: string
          linii: Json
          order_id: string | null
          status_la_ei: number | null
        }
        Insert: {
          actualizat_la?: string
          altex_order_id?: number | null
          altex_rma_id: number
          awb_numar?: string | null
          business_id: string
          client?: Json
          creat_la?: string
          creat_la_ei?: string | null
          factura_urcata_la?: string | null
          id?: string
          linii?: Json
          order_id?: string | null
          status_la_ei?: number | null
        }
        Update: {
          actualizat_la?: string
          altex_order_id?: number | null
          altex_rma_id?: number
          awb_numar?: string | null
          business_id?: string
          client?: Json
          creat_la?: string
          creat_la_ei?: string | null
          factura_urcata_la?: string | null
          id?: string
          linii?: Json
          order_id?: string | null
          status_la_ei?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "altex_retururi_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "altex_retururi_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      altex_sync_queue: {
        Row: {
          abandonat_la: string | null
          attempts: number
          business_id: string
          created_at: string
          generation: number
          id: string
          last_error: string | null
          next_retry_at: string | null
          offer_id: string
          op: string
          pauze: number
          prioritate: number
          product_id: string | null
          revendicat_pana: string | null
        }
        Insert: {
          abandonat_la?: string | null
          attempts?: number
          business_id: string
          created_at?: string
          generation?: number
          id?: string
          last_error?: string | null
          next_retry_at?: string | null
          offer_id: string
          op?: string
          pauze?: number
          prioritate?: number
          product_id?: string | null
          revendicat_pana?: string | null
        }
        Update: {
          abandonat_la?: string | null
          attempts?: number
          business_id?: string
          created_at?: string
          generation?: number
          id?: string
          last_error?: string | null
          next_retry_at?: string | null
          offer_id?: string
          op?: string
          pauze?: number
          prioritate?: number
          product_id?: string | null
          revendicat_pana?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "altex_sync_queue_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "altex_sync_queue_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      analitice_sare: {
        Row: {
          creat_la: string
          sare: string
          zi: string
        }
        Insert: {
          creat_la?: string
          sare?: string
          zi: string
        }
        Update: {
          creat_la?: string
          sare?: string
          zi?: string
        }
        Relationships: []
      }
      analitice_zilnic: {
        Row: {
          afisari: number
          business_id: string
          sesiuni: number
          sesiuni_cu_checkout: number
          sesiuni_cu_comanda: number
          sesiuni_cu_cos: number
          sesiuni_cu_produs: number
          vizitatori: number
          zi: string
        }
        Insert: {
          afisari?: number
          business_id: string
          sesiuni?: number
          sesiuni_cu_checkout?: number
          sesiuni_cu_comanda?: number
          sesiuni_cu_cos?: number
          sesiuni_cu_produs?: number
          vizitatori?: number
          zi: string
        }
        Update: {
          afisari?: number
          business_id?: string
          sesiuni?: number
          sesiuni_cu_checkout?: number
          sesiuni_cu_comanda?: number
          sesiuni_cu_cos?: number
          sesiuni_cu_produs?: number
          vizitatori?: number
          zi?: string
        }
        Relationships: [
          {
            foreignKeyName: "analitice_zilnic_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      analitice_zilnic_sursa: {
        Row: {
          business_id: string
          device: string
          sesiuni: number
          sesiuni_cu_comanda: number
          source: string
          vanzari: number
          zi: string
        }
        Insert: {
          business_id: string
          device?: string
          sesiuni?: number
          sesiuni_cu_comanda?: number
          source?: string
          vanzari?: number
          zi: string
        }
        Update: {
          business_id?: string
          device?: string
          sesiuni?: number
          sesiuni_cu_comanda?: number
          source?: string
          vanzari?: number
          zi?: string
        }
        Relationships: [
          {
            foreignKeyName: "analitice_zilnic_sursa_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      announcements: {
        Row: {
          blocks: Json
          cover_url: string | null
          created_at: string
          created_by: string | null
          excerpt: string | null
          id: string
          is_pinned: boolean
          is_published: boolean
          published_at: string | null
          title: string
          updated_at: string
        }
        Insert: {
          blocks?: Json
          cover_url?: string | null
          created_at?: string
          created_by?: string | null
          excerpt?: string | null
          id?: string
          is_pinned?: boolean
          is_published?: boolean
          published_at?: string | null
          title: string
          updated_at?: string
        }
        Update: {
          blocks?: Json
          cover_url?: string | null
          created_at?: string
          created_by?: string | null
          excerpt?: string | null
          id?: string
          is_pinned?: boolean
          is_published?: boolean
          published_at?: string | null
          title?: string
          updated_at?: string
        }
        Relationships: []
      }
      baselinker_comenzi: {
        Row: {
          actualizat_la: string
          awb: string | null
          bl_order_id: number | null
          business_id: string
          cautari: number
          creat_la: string
          curier: string | null
          eroare: string | null
          factura_id: number | null
          factura_nr: string | null
          id: string
          in_curs_la: string | null
          incercari: number
          order_id: string | null
          stare: string
          status_bl: number | null
          tracking_url: string | null
          trimisa_la: string | null
          ultima_citire: string | null
        }
        Insert: {
          actualizat_la?: string
          awb?: string | null
          bl_order_id?: number | null
          business_id: string
          cautari?: number
          creat_la?: string
          curier?: string | null
          eroare?: string | null
          factura_id?: number | null
          factura_nr?: string | null
          id?: string
          in_curs_la?: string | null
          incercari?: number
          order_id?: string | null
          stare?: string
          status_bl?: number | null
          tracking_url?: string | null
          trimisa_la?: string | null
          ultima_citire?: string | null
        }
        Update: {
          actualizat_la?: string
          awb?: string | null
          bl_order_id?: number | null
          business_id?: string
          cautari?: number
          creat_la?: string
          curier?: string | null
          eroare?: string | null
          factura_id?: number | null
          factura_nr?: string | null
          id?: string
          in_curs_la?: string | null
          incercari?: number
          order_id?: string | null
          stare?: string
          status_bl?: number | null
          tracking_url?: string | null
          trimisa_la?: string | null
          ultima_citire?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "baselinker_comenzi_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "baselinker_comenzi_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      baselinker_legaturi: {
        Row: {
          actualizat_la: string
          bl_product_id: number
          bl_variant_id: number
          business_id: string
          citit_la: string | null
          combinatie: string
          creat_la: string
          ean: string | null
          id: string
          identitate: string
          legat_prin: string
          product_id: string
          sku: string | null
          stoc_aplicat: number | null
          stoc_bl: number | null
        }
        Insert: {
          actualizat_la?: string
          bl_product_id: number
          bl_variant_id?: number
          business_id: string
          citit_la?: string | null
          combinatie?: string
          creat_la?: string
          ean?: string | null
          id?: string
          identitate?: string
          legat_prin?: string
          product_id: string
          sku?: string | null
          stoc_aplicat?: number | null
          stoc_bl?: number | null
        }
        Update: {
          actualizat_la?: string
          bl_product_id?: number
          bl_variant_id?: number
          business_id?: string
          citit_la?: string | null
          combinatie?: string
          creat_la?: string
          ean?: string | null
          id?: string
          identitate?: string
          legat_prin?: string
          product_id?: string
          sku?: string | null
          stoc_aplicat?: number | null
          stoc_bl?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "baselinker_legaturi_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "baselinker_legaturi_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      blog_authors: {
        Row: {
          avatar_url: string | null
          bio: string | null
          content_updated_at: string
          created_at: string
          id: string
          name: string
          role_title: string | null
          sameas: string[]
          slug: string
          updated_at: string
          user_id: string | null
        }
        Insert: {
          avatar_url?: string | null
          bio?: string | null
          content_updated_at?: string
          created_at?: string
          id?: string
          name: string
          role_title?: string | null
          sameas?: string[]
          slug: string
          updated_at?: string
          user_id?: string | null
        }
        Update: {
          avatar_url?: string | null
          bio?: string | null
          content_updated_at?: string
          created_at?: string
          id?: string
          name?: string
          role_title?: string | null
          sameas?: string[]
          slug?: string
          updated_at?: string
          user_id?: string | null
        }
        Relationships: []
      }
      blog_categories: {
        Row: {
          content_updated_at: string
          created_at: string
          description: string | null
          id: string
          name: string
          seo_description: string | null
          seo_title: string | null
          slug: string
          sort_order: number
          updated_at: string
        }
        Insert: {
          content_updated_at?: string
          created_at?: string
          description?: string | null
          id?: string
          name: string
          seo_description?: string | null
          seo_title?: string | null
          slug: string
          sort_order?: number
          updated_at?: string
        }
        Update: {
          content_updated_at?: string
          created_at?: string
          description?: string | null
          id?: string
          name?: string
          seo_description?: string | null
          seo_title?: string | null
          slug?: string
          sort_order?: number
          updated_at?: string
        }
        Relationships: []
      }
      blog_post_revisions: {
        Row: {
          content_html: string | null
          created_at: string
          id: string
          post_id: string
          saved_by: string | null
          title: string | null
        }
        Insert: {
          content_html?: string | null
          created_at?: string
          id?: string
          post_id: string
          saved_by?: string | null
          title?: string | null
        }
        Update: {
          content_html?: string | null
          created_at?: string
          id?: string
          post_id?: string
          saved_by?: string | null
          title?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "blog_post_revisions_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "blog_posts"
            referencedColumns: ["id"]
          },
        ]
      }
      blog_post_stats: {
        Row: {
          post_id: string
          updated_at: string
          views: number
        }
        Insert: {
          post_id: string
          updated_at?: string
          views?: number
        }
        Update: {
          post_id?: string
          updated_at?: string
          views?: number
        }
        Relationships: [
          {
            foreignKeyName: "blog_post_stats_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: true
            referencedRelation: "blog_posts"
            referencedColumns: ["id"]
          },
        ]
      }
      blog_post_tags: {
        Row: {
          post_id: string
          tag_id: string
        }
        Insert: {
          post_id: string
          tag_id: string
        }
        Update: {
          post_id?: string
          tag_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "blog_post_tags_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "blog_posts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "blog_post_tags_tag_id_fkey"
            columns: ["tag_id"]
            isOneToOne: false
            referencedRelation: "blog_tags"
            referencedColumns: ["id"]
          },
        ]
      }
      blog_posts: {
        Row: {
          answer_summary: string | null
          author_id: string | null
          canonical_url: string | null
          category_id: string | null
          cauta: string | null
          content_html: string
          content_updated_at: string
          cover_alt: string | null
          cover_url: string | null
          created_at: string
          cta: Json | null
          edit_version: number
          excerpt: string | null
          faq: Json
          id: string
          is_featured: boolean
          is_pinned: boolean
          noindex: boolean
          og_image_url: string | null
          published_at: string | null
          reading_minutes: number | null
          seo_description: string | null
          seo_title: string | null
          slug: string
          status: string
          title: string
          updated_at: string
        }
        Insert: {
          answer_summary?: string | null
          author_id?: string | null
          canonical_url?: string | null
          category_id?: string | null
          content_html?: string
          content_updated_at?: string
          cover_alt?: string | null
          cover_url?: string | null
          created_at?: string
          cta?: Json | null
          edit_version?: number
          excerpt?: string | null
          faq?: Json
          id?: string
          is_featured?: boolean
          is_pinned?: boolean
          noindex?: boolean
          og_image_url?: string | null
          published_at?: string | null
          reading_minutes?: number | null
          seo_description?: string | null
          seo_title?: string | null
          slug: string
          status?: string
          title: string
          updated_at?: string
        }
        Update: {
          answer_summary?: string | null
          author_id?: string | null
          canonical_url?: string | null
          category_id?: string | null
          content_html?: string
          content_updated_at?: string
          cover_alt?: string | null
          cover_url?: string | null
          created_at?: string
          cta?: Json | null
          edit_version?: number
          excerpt?: string | null
          faq?: Json
          id?: string
          is_featured?: boolean
          is_pinned?: boolean
          noindex?: boolean
          og_image_url?: string | null
          published_at?: string | null
          reading_minutes?: number | null
          seo_description?: string | null
          seo_title?: string | null
          slug?: string
          status?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "blog_posts_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "blog_authors"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "blog_posts_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "blog_categories"
            referencedColumns: ["id"]
          },
        ]
      }
      blog_redirects: {
        Row: {
          created_at: string
          fel: string
          from_slug: string
          id: string
          to_slug: string
        }
        Insert: {
          created_at?: string
          fel?: string
          from_slug: string
          id?: string
          to_slug: string
        }
        Update: {
          created_at?: string
          fel?: string
          from_slug?: string
          id?: string
          to_slug?: string
        }
        Relationships: []
      }
      blog_subscribers: {
        Row: {
          confirmed_at: string | null
          confirmed_ip: string | null
          created_at: string
          email: string
          id: string
          source: string | null
          token_expires_at: string | null
          token_hash: string | null
          unsub_token: string | null
          unsubscribed_at: string | null
        }
        Insert: {
          confirmed_at?: string | null
          confirmed_ip?: string | null
          created_at?: string
          email: string
          id?: string
          source?: string | null
          token_expires_at?: string | null
          token_hash?: string | null
          unsub_token?: string | null
          unsubscribed_at?: string | null
        }
        Update: {
          confirmed_at?: string | null
          confirmed_ip?: string | null
          created_at?: string
          email?: string
          id?: string
          source?: string | null
          token_expires_at?: string | null
          token_hash?: string | null
          unsub_token?: string | null
          unsubscribed_at?: string | null
        }
        Relationships: []
      }
      blog_tags: {
        Row: {
          created_at: string
          id: string
          name: string
          slug: string
        }
        Insert: {
          created_at?: string
          id?: string
          name: string
          slug: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          slug?: string
        }
        Relationships: []
      }
      brands: {
        Row: {
          business_id: string
          created_at: string
          description: string | null
          id: string
          logo_url: string | null
          name: string
        }
        Insert: {
          business_id: string
          created_at?: string
          description?: string | null
          id?: string
          logo_url?: string | null
          name: string
        }
        Update: {
          business_id?: string
          created_at?: string
          description?: string | null
          id?: string
          logo_url?: string | null
          name?: string
        }
        Relationships: [
          {
            foreignKeyName: "brands_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      brevo_suppressions: {
        Row: {
          business_id: string
          created_at: string
          email: string
          id: string
          reason: string | null
        }
        Insert: {
          business_id: string
          created_at?: string
          email: string
          id?: string
          reason?: string | null
        }
        Update: {
          business_id?: string
          created_at?: string
          email?: string
          id?: string
          reason?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "brevo_suppressions_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      business_daily_stats: {
        Row: {
          business_id: string
          device: string
          event_type: string
          nr: number
          source: string
          zi: string
        }
        Insert: {
          business_id: string
          device?: string
          event_type: string
          nr: number
          source?: string
          zi: string
        }
        Update: {
          business_id?: string
          device?: string
          event_type?: string
          nr?: number
          source?: string
          zi?: string
        }
        Relationships: []
      }
      businesses: {
        Row: {
          address: string | null
          business_name: string
          city: string | null
          county: string | null
          cover_url: string | null
          created_at: string
          cui: string | null
          custom_domain: string | null
          custom_domain_checked_at: string | null
          custom_domain_healthy: boolean | null
          description: string | null
          email: string | null
          features: Json
          gallery: Json
          id: string
          is_published: boolean
          lat: number | null
          lng: number | null
          logo_url: string | null
          niche_id: string | null
          phone: string | null
          primary_color: string
          reg_com: string | null
          slug: string
          social: Json
          store_address: string | null
          store_city: string | null
          store_county: string | null
          store_name: string | null
          suspended_until: string | null
          tagline: string | null
          type: string
          updated_at: string
          user_id: string
          website: string | null
          whatsapp: string | null
        }
        Insert: {
          address?: string | null
          business_name: string
          city?: string | null
          county?: string | null
          cover_url?: string | null
          created_at?: string
          cui?: string | null
          custom_domain?: string | null
          custom_domain_checked_at?: string | null
          custom_domain_healthy?: boolean | null
          description?: string | null
          email?: string | null
          features?: Json
          gallery?: Json
          id?: string
          is_published?: boolean
          lat?: number | null
          lng?: number | null
          logo_url?: string | null
          niche_id?: string | null
          phone?: string | null
          primary_color?: string
          reg_com?: string | null
          slug: string
          social?: Json
          store_address?: string | null
          store_city?: string | null
          store_county?: string | null
          store_name?: string | null
          suspended_until?: string | null
          tagline?: string | null
          type?: string
          updated_at?: string
          user_id: string
          website?: string | null
          whatsapp?: string | null
        }
        Update: {
          address?: string | null
          business_name?: string
          city?: string | null
          county?: string | null
          cover_url?: string | null
          created_at?: string
          cui?: string | null
          custom_domain?: string | null
          custom_domain_checked_at?: string | null
          custom_domain_healthy?: boolean | null
          description?: string | null
          email?: string | null
          features?: Json
          gallery?: Json
          id?: string
          is_published?: boolean
          lat?: number | null
          lng?: number | null
          logo_url?: string | null
          niche_id?: string | null
          phone?: string | null
          primary_color?: string
          reg_com?: string | null
          slug?: string
          social?: Json
          store_address?: string | null
          store_city?: string | null
          store_county?: string | null
          store_name?: string | null
          suspended_until?: string | null
          tagline?: string | null
          type?: string
          updated_at?: string
          user_id?: string
          website?: string | null
          whatsapp?: string | null
        }
        Relationships: []
      }
      catalog_cuvant: {
        Row: {
          business_id: string
          cate: number
          cuvant: string
          semnatura: string | null
        }
        Insert: {
          business_id: string
          cate?: number
          cuvant: string
        }
        Update: {
          business_id?: string
          cate?: number
          cuvant?: string
        }
        Relationships: []
      }
      catalog_cuvinte_murdar: {
        Row: {
          business_id: string
          marcat_la: string
        }
        Insert: {
          business_id: string
          marcat_la?: string
        }
        Update: {
          business_id?: string
          marcat_la?: string
        }
        Relationships: []
      }
      catalog_index_cuvant: {
        Row: {
          business_id: string
          cuvant: string
          product_id: string
        }
        Insert: {
          business_id: string
          cuvant: string
          product_id: string
        }
        Update: {
          business_id?: string
          cuvant?: string
          product_id?: string
        }
        Relationships: []
      }
      catalog_murdar: {
        Row: {
          business_id: string
          marcat_la: string
          product_id: string
        }
        Insert: {
          business_id: string
          marcat_la?: string
          product_id: string
        }
        Update: {
          business_id?: string
          marcat_la?: string
          product_id?: string
        }
        Relationships: []
      }
      catalog_produs: {
        Row: {
          are_imagine: boolean
          business_id: string
          category: string | null
          cauta_norm: string
          coduri: string[]
          compare_at_price: number | null
          creat: string
          descriere_scurta: string
          fara_oferta: boolean
          fara_stoc: boolean
          fatete: string[]
          has_range: boolean
          is_bundle: boolean
          is_featured: boolean
          name: string
          optiuni: Json | null
          price: number
          price_max: number
          price_min: number
          prima_imagine: string | null
          product_id: string
          proiectat_la: string | null
          slug: string | null
          sort_order: number
          stock_quantity: number | null
          track_inventory: boolean
        }
        Insert: {
          are_imagine?: boolean
          business_id: string
          category?: string | null
          cauta_norm?: string
          coduri?: string[]
          compare_at_price?: number | null
          creat: string
          descriere_scurta?: string
          fara_oferta?: boolean
          fara_stoc?: boolean
          fatete?: string[]
          has_range?: boolean
          is_bundle?: boolean
          is_featured?: boolean
          name: string
          optiuni?: Json | null
          price: number
          price_max: number
          price_min: number
          prima_imagine?: string | null
          product_id: string
          proiectat_la?: string | null
          slug?: string | null
          sort_order?: number
          stock_quantity?: number | null
          track_inventory?: boolean
        }
        Update: {
          are_imagine?: boolean
          business_id?: string
          category?: string | null
          cauta_norm?: string
          coduri?: string[]
          compare_at_price?: number | null
          creat?: string
          descriere_scurta?: string
          fara_oferta?: boolean
          fara_stoc?: boolean
          fatete?: string[]
          has_range?: boolean
          is_bundle?: boolean
          is_featured?: boolean
          name?: string
          optiuni?: Json | null
          price?: number
          price_max?: number
          price_min?: number
          prima_imagine?: string | null
          product_id?: string
          proiectat_la?: string | null
          slug?: string | null
          sort_order?: number
          stock_quantity?: number | null
          track_inventory?: boolean
        }
        Relationships: []
      }
      catalog_rezumat: {
        Row: {
          business_id: string
          calculat_la: string
          categorii: string[]
          fara_imagini: boolean
          fara_stoc_ascuns: boolean
          fatete: Json
          price_max: number
          price_min: number
          total: number
        }
        Insert: {
          business_id: string
          calculat_la?: string
          categorii?: string[]
          fara_imagini: boolean
          fara_stoc_ascuns: boolean
          fatete?: Json
          price_max: number
          price_min: number
          total: number
        }
        Update: {
          business_id?: string
          calculat_la?: string
          categorii?: string[]
          fara_imagini?: boolean
          fara_stoc_ascuns?: boolean
          fatete?: Json
          price_max?: number
          price_min?: number
          total?: number
        }
        Relationships: []
      }
      catalog_rezumat_murdar: {
        Row: {
          business_id: string
          marcat_la: string
        }
        Insert: {
          business_id: string
          marcat_la?: string
        }
        Update: {
          business_id?: string
          marcat_la?: string
        }
        Relationships: []
      }
      categories: {
        Row: {
          business_id: string
          created_at: string | null
          id: string
          image_url: string | null
          is_active: boolean
          name: string
          parent_id: string | null
          seo_description: string | null
          sort_order: number
          updated_at: string | null
        }
        Insert: {
          business_id: string
          created_at?: string | null
          id?: string
          image_url?: string | null
          is_active?: boolean
          name: string
          parent_id?: string | null
          seo_description?: string | null
          sort_order?: number
          updated_at?: string | null
        }
        Update: {
          business_id?: string
          created_at?: string | null
          id?: string
          image_url?: string | null
          is_active?: boolean
          name?: string
          parent_id?: string | null
          seo_description?: string | null
          sort_order?: number
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "categories_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "categories_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["id"]
          },
        ]
      }
      courier_settlements: {
        Row: {
          amount_collected: number
          awb_date: string | null
          awb_number: string
          business_id: string
          content: string | null
          courier: string
          creat_la: string
          id: string
          order_id: string | null
          raw: Json | null
          recipient_locality: string | null
          recipient_name: string | null
          reimbursement_awb_number: string | null
          return_awb_number: string | null
          transaction_date: string | null
          transfer_date: string
        }
        Insert: {
          amount_collected: number
          awb_date?: string | null
          awb_number: string
          business_id: string
          content?: string | null
          courier: string
          creat_la?: string
          id?: string
          order_id?: string | null
          raw?: Json | null
          recipient_locality?: string | null
          recipient_name?: string | null
          reimbursement_awb_number?: string | null
          return_awb_number?: string | null
          transaction_date?: string | null
          transfer_date: string
        }
        Update: {
          amount_collected?: number
          awb_date?: string | null
          awb_number?: string
          business_id?: string
          content?: string | null
          courier?: string
          creat_la?: string
          id?: string
          order_id?: string | null
          raw?: Json | null
          recipient_locality?: string | null
          recipient_name?: string | null
          reimbursement_awb_number?: string | null
          return_awb_number?: string | null
          transaction_date?: string | null
          transfer_date?: string
        }
        Relationships: [
          {
            foreignKeyName: "courier_settlements_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "courier_settlements_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      custom_pages: {
        Row: {
          blocks: Json
          business_id: string
          created_at: string
          id: string
          is_published: boolean
          page_css: string | null
          seo: Json
          slug: string
          sort_order: number
          title: string
          updated_at: string
        }
        Insert: {
          blocks?: Json
          business_id: string
          created_at?: string
          id?: string
          is_published?: boolean
          page_css?: string | null
          seo?: Json
          slug: string
          sort_order?: number
          title: string
          updated_at?: string
        }
        Update: {
          blocks?: Json
          business_id?: string
          created_at?: string
          id?: string
          is_published?: boolean
          page_css?: string | null
          seo?: Json
          slug?: string
          sort_order?: number
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "custom_pages_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      customer_imports: {
        Row: {
          adaugati: number
          business_id: string
          completati: number
          creat_de: string | null
          creat_la: string
          fisier: string | null
          id: string
          sarite: number
        }
        Insert: {
          adaugati?: number
          business_id: string
          completati?: number
          creat_de?: string | null
          creat_la?: string
          fisier?: string | null
          id?: string
          sarite?: number
        }
        Update: {
          adaugati?: number
          business_id?: string
          completati?: number
          creat_de?: string | null
          creat_la?: string
          fisier?: string | null
          id?: string
          sarite?: number
        }
        Relationships: [
          {
            foreignKeyName: "customer_imports_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      customer_segment_members: {
        Row: {
          segment_id: string
          cheie: string
        }
        Insert: {
          segment_id: string
          cheie: string
        }
        Update: {
          segment_id?: string
          cheie?: string
        }
        Relationships: [
          {
            foreignKeyName: "customer_segment_members_segment_id_fkey"
            columns: ["segment_id"]
            isOneToOne: false
            referencedRelation: "customer_segments"
            referencedColumns: ["id"]
          },
        ]
      }
      customer_segments: {
        Row: {
          business_id: string
          creat_de: string | null
          creat_la: string
          criterii: Json
          fel: string
          id: string
          nume: string
        }
        Insert: {
          business_id: string
          creat_de?: string | null
          creat_la?: string
          criterii?: Json
          fel?: string
          id?: string
          nume: string
        }
        Update: {
          business_id?: string
          creat_de?: string | null
          creat_la?: string
          criterii?: Json
          fel?: string
          id?: string
          nume?: string
        }
        Relationships: [
          {
            foreignKeyName: "customer_segments_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      customers: {
        Row: {
          address: string | null
          business_id: string
          city: string | null
          county: string | null
          created_at: string
          email: string | null
          external_id: string | null
          id: string
          key: string
          name: string
          phone: string | null
          postcode: string | null
          source: string
          updated_at: string
        }
        Insert: {
          address?: string | null
          business_id: string
          city?: string | null
          county?: string | null
          created_at?: string
          email?: string | null
          external_id?: string | null
          id?: string
          name?: string
          phone?: string | null
          postcode?: string | null
          source?: string
          updated_at?: string
        }
        Update: {
          address?: string | null
          business_id?: string
          city?: string | null
          county?: string | null
          created_at?: string
          email?: string | null
          external_id?: string | null
          id?: string
          name?: string
          phone?: string | null
          postcode?: string | null
          source?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "customers_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      dhl_etichete: {
        Row: {
          awb_number: string
          business_id: string
          continut: string
          creat_la: string
          document_transport: string | null
          factura: string | null
          format: string
          luna_ridicare: string | null
          order_id: string
        }
        Insert: {
          awb_number: string
          business_id: string
          continut: string
          creat_la?: string
          document_transport?: string | null
          factura?: string | null
          format: string
          luna_ridicare?: string | null
          order_id: string
        }
        Update: {
          awb_number?: string
          business_id?: string
          continut?: string
          creat_la?: string
          document_transport?: string | null
          factura?: string | null
          format?: string
          luna_ridicare?: string | null
          order_id?: string
        }
        Relationships: []
      }
      discount_customer_uses: {
        Row: {
          business_id: string
          created_at: string
          customer_key: string | null
          discount_id: string
          id: string
          ordinal: number
        }
        Insert: {
          business_id: string
          created_at?: string
          customer_key?: string | null
          discount_id: string
          id?: string
          ordinal: number
        }
        Update: {
          business_id?: string
          created_at?: string
          customer_key?: string | null
          discount_id?: string
          id?: string
          ordinal?: number
        }
        Relationships: [
          {
            foreignKeyName: "discount_customer_uses_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "discount_customer_uses_discount_id_fkey"
            columns: ["discount_id"]
            isOneToOne: false
            referencedRelation: "discounts"
            referencedColumns: ["id"]
          },
        ]
      }
      discounts: {
        Row: {
          business_id: string
          code: string
          created_at: string
          doar_prima_comanda: boolean
          expires_at: string | null
          generat_de: string | null
          id: string
          is_active: boolean
          max_uses: number | null
          min_order_amount: number | null
          per_customer_limit: number | null
          restrangere: Json
          starts_at: string | null
          type: string
          updated_at: string
          uses_count: number
          value: number
        }
        Insert: {
          business_id: string
          code: string
          created_at?: string
          doar_prima_comanda?: boolean
          expires_at?: string | null
          generat_de?: string | null
          id?: string
          is_active?: boolean
          max_uses?: number | null
          min_order_amount?: number | null
          per_customer_limit?: number | null
          restrangere?: Json
          starts_at?: string | null
          type: string
          updated_at?: string
          uses_count?: number
          value?: number
        }
        Update: {
          business_id?: string
          code?: string
          created_at?: string
          doar_prima_comanda?: boolean
          expires_at?: string | null
          generat_de?: string | null
          id?: string
          is_active?: boolean
          max_uses?: number | null
          min_order_amount?: number | null
          per_customer_limit?: number | null
          restrangere?: Json
          starts_at?: string | null
          type?: string
          updated_at?: string
          uses_count?: number
          value?: number
        }
        Relationships: [
          {
            foreignKeyName: "discounts_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      domain_orders: {
        Row: {
          admin_notes: string | null
          business_id: string
          contact_info: Json
          created_at: string
          domain: string
          id: string
          period: number
          price_per_year: number
          status: string
          stripe_session_id: string | null
          tld: string
          total_price: number
          updated_at: string
          user_id: string
        }
        Insert: {
          admin_notes?: string | null
          business_id: string
          contact_info?: Json
          created_at?: string
          domain: string
          id?: string
          period?: number
          price_per_year?: number
          status?: string
          stripe_session_id?: string | null
          tld: string
          total_price?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          admin_notes?: string | null
          business_id?: string
          contact_info?: Json
          created_at?: string
          domain?: string
          id?: string
          period?: number
          price_per_year?: number
          status?: string
          stripe_session_id?: string | null
          tld?: string
          total_price?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "domain_orders_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      domains: {
        Row: {
          auto_renew: boolean
          business_id: string
          created_at: string
          domain: string
          expiry_date: string | null
          id: string
          source: string
          status: string
          user_id: string
        }
        Insert: {
          auto_renew?: boolean
          business_id: string
          created_at?: string
          domain: string
          expiry_date?: string | null
          id?: string
          source?: string
          status?: string
          user_id: string
        }
        Update: {
          auto_renew?: boolean
          business_id?: string
          created_at?: string
          domain?: string
          expiry_date?: string | null
          id?: string
          source?: string
          status?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "domains_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      easysales_caracteristici: {
        Row: {
          business_id: string
          cheie_normalizata: string
          created_at: string
          es_characteristic_id: string | null
          id: number
          motiv: string | null
          nume: string
          stare: string
          trimis_la: string | null
          updated_at: string
        }
        Insert: {
          business_id: string
          cheie_normalizata: string
          created_at?: string
          es_characteristic_id?: string | null
          id?: number
          motiv?: string | null
          nume: string
          stare?: string
          trimis_la?: string | null
          updated_at?: string
        }
        Update: {
          business_id?: string
          cheie_normalizata?: string
          created_at?: string
          es_characteristic_id?: string | null
          id?: number
          motiv?: string | null
          nume?: string
          stare?: string
          trimis_la?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "easysales_caracteristici_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      easysales_categorii: {
        Row: {
          business_id: string
          category_id: string | null
          cheie: string
          created_at: string
          es_category_id: string | null
          id: number
          motiv: string | null
          nume_edinio: string | null
          nume_trimis: string | null
          stare: string
          trimis_la: string | null
          updated_at: string
        }
        Insert: {
          business_id: string
          category_id?: string | null
          cheie: string
          created_at?: string
          es_category_id?: string | null
          id?: number
          motiv?: string | null
          nume_edinio?: string | null
          nume_trimis?: string | null
          stare?: string
          trimis_la?: string | null
          updated_at?: string
        }
        Update: {
          business_id?: string
          category_id?: string | null
          cheie?: string
          created_at?: string
          es_category_id?: string | null
          id?: number
          motiv?: string | null
          nume_edinio?: string | null
          nume_trimis?: string | null
          stare?: string
          trimis_la?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "easysales_categorii_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "easysales_categorii_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["id"]
          },
        ]
      }
      easysales_comenzi: {
        Row: {
          awb: Json | null
          awb_curier: string | null
          awb_la: string | null
          awb_viu: string | null
          business_id: string
          canal: string | null
          cancel_request: string | null
          citita_la: string | null
          created_at: string
          directie: string
          efect: string | null
          erori: Json | null
          es_anulata_la: string | null
          es_custom_status: Json | null
          es_display_id: string | null
          es_internal_id: string | null
          es_livrare_cod: number | null
          es_order_id: string
          es_status_cod: number | null
          es_status_text: string | null
          es_updated_at: string | null
          facturi: Json | null
          id: string
          incercari: number
          linii: Json | null
          motiv: string | null
          next_retry_at: string | null
          order_id: string | null
          order_uuid: string | null
          raspuns_brut: Json | null
          stapan: string
          stare: string
          trimisa_la: string | null
          ultima_veste_la: string | null
          updated_at: string
        }
        Insert: {
          awb?: Json | null
          awb_curier?: string | null
          awb_la?: string | null
          awb_viu?: string | null
          business_id: string
          canal?: string | null
          cancel_request?: string | null
          citita_la?: string | null
          created_at?: string
          directie?: string
          efect?: string | null
          erori?: Json | null
          es_anulata_la?: string | null
          es_custom_status?: Json | null
          es_display_id?: string | null
          es_internal_id?: string | null
          es_livrare_cod?: number | null
          es_order_id: string
          es_status_cod?: number | null
          es_status_text?: string | null
          es_updated_at?: string | null
          facturi?: Json | null
          id?: string
          incercari?: number
          linii?: Json | null
          motiv?: string | null
          next_retry_at?: string | null
          order_id?: string | null
          order_uuid?: string | null
          raspuns_brut?: Json | null
          stapan?: string
          stare?: string
          trimisa_la?: string | null
          ultima_veste_la?: string | null
          updated_at?: string
        }
        Update: {
          awb?: Json | null
          awb_curier?: string | null
          awb_la?: string | null
          awb_viu?: string | null
          business_id?: string
          canal?: string | null
          cancel_request?: string | null
          citita_la?: string | null
          created_at?: string
          directie?: string
          efect?: string | null
          erori?: Json | null
          es_anulata_la?: string | null
          es_custom_status?: Json | null
          es_display_id?: string | null
          es_internal_id?: string | null
          es_livrare_cod?: number | null
          es_order_id?: string
          es_status_cod?: number | null
          es_status_text?: string | null
          es_updated_at?: string | null
          facturi?: Json | null
          id?: string
          incercari?: number
          linii?: Json | null
          motiv?: string | null
          next_retry_at?: string | null
          order_id?: string | null
          order_uuid?: string | null
          raspuns_brut?: Json | null
          stapan?: string
          stare?: string
          trimisa_la?: string | null
          ultima_veste_la?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "easysales_comenzi_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "easysales_comenzi_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      easysales_joburi: {
        Row: {
          actualizat_la: string
          business_id: string
          contoare: Json
          eroare: string | null
          fel: string
          id: string
          pagina: number
          pornit_la: string
          revendicat_pana: string | null
          stare: string
          terminat_la: string | null
          total: number | null
          ultima_pagina: number | null
        }
        Insert: {
          actualizat_la?: string
          business_id: string
          contoare?: Json
          eroare?: string | null
          fel: string
          id?: string
          pagina?: number
          pornit_la?: string
          revendicat_pana?: string | null
          stare?: string
          terminat_la?: string | null
          total?: number | null
          ultima_pagina?: number | null
        }
        Update: {
          actualizat_la?: string
          business_id?: string
          contoare?: Json
          eroare?: string | null
          fel?: string
          id?: string
          pagina?: number
          pornit_la?: string
          revendicat_pana?: string | null
          stare?: string
          terminat_la?: string | null
          total?: number | null
          ultima_pagina?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "easysales_joburi_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      easysales_produse: {
        Row: {
          amprenta: string | null
          arhivare_blocata_de_la: string | null
          arhivat_la: string | null
          business_id: string
          confirmat_la: string | null
          created_at: string
          deriva_la: string | null
          es_product_id: string | null
          id: number
          identitate: string
          lipsa_la: string | null
          motiv: string | null
          parinte_id: number | null
          pret_trimis: number | null
          pret_vechi_trimis: number | null
          product_id: string | null
          product_uuid: string
          retrimis_la: string | null
          sku_generat: boolean
          sku_trimis: string | null
          stare: string
          stoc_la_ei: number | null
          stoc_la_ei_la: string | null
          stoc_trimis: number | null
          trimis_la: string | null
          updated_at: string
          verificat_la: string | null
        }
        Insert: {
          amprenta?: string | null
          arhivare_blocata_de_la?: string | null
          arhivat_la?: string | null
          business_id: string
          confirmat_la?: string | null
          created_at?: string
          deriva_la?: string | null
          es_product_id?: string | null
          id?: number
          identitate?: string
          lipsa_la?: string | null
          motiv?: string | null
          parinte_id?: number | null
          pret_trimis?: number | null
          pret_vechi_trimis?: number | null
          product_id?: string | null
          product_uuid: string
          retrimis_la?: string | null
          sku_generat?: boolean
          sku_trimis?: string | null
          stare?: string
          stoc_la_ei?: number | null
          stoc_la_ei_la?: string | null
          stoc_trimis?: number | null
          trimis_la?: string | null
          updated_at?: string
          verificat_la?: string | null
        }
        Update: {
          amprenta?: string | null
          arhivare_blocata_de_la?: string | null
          arhivat_la?: string | null
          business_id?: string
          confirmat_la?: string | null
          created_at?: string
          deriva_la?: string | null
          es_product_id?: string | null
          id?: number
          identitate?: string
          lipsa_la?: string | null
          motiv?: string | null
          parinte_id?: number | null
          pret_trimis?: number | null
          pret_vechi_trimis?: number | null
          product_id?: string | null
          product_uuid?: string
          retrimis_la?: string | null
          sku_generat?: boolean
          sku_trimis?: string | null
          stare?: string
          stoc_la_ei?: number | null
          stoc_la_ei_la?: string | null
          stoc_trimis?: number | null
          trimis_la?: string | null
          updated_at?: string
          verificat_la?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "easysales_produse_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "easysales_produse_parinte_id_fkey"
            columns: ["parinte_id"]
            isOneToOne: false
            referencedRelation: "easysales_produse"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "easysales_produse_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      easysales_request_log: {
        Row: {
          business_id: string
          cale: string
          cod: string | null
          corelatie: string | null
          created_at: string
          durata_ms: number | null
          id: string
          mesaj: string | null
          metoda: string
          rata_ramasa: number | null
          status: number
          verdict: string
        }
        Insert: {
          business_id: string
          cale: string
          cod?: string | null
          corelatie?: string | null
          created_at?: string
          durata_ms?: number | null
          id?: string
          mesaj?: string | null
          metoda: string
          rata_ramasa?: number | null
          status?: number
          verdict: string
        }
        Update: {
          business_id?: string
          cale?: string
          cod?: string | null
          corelatie?: string | null
          created_at?: string
          durata_ms?: number | null
          id?: string
          mesaj?: string | null
          metoda?: string
          rata_ramasa?: number | null
          status?: number
          verdict?: string
        }
        Relationships: [
          {
            foreignKeyName: "easysales_request_log_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      easysales_sync_queue: {
        Row: {
          abandonat_la: string | null
          business_id: string
          cheie: string
          created_at: string
          generation: number
          id: string
          incercari: number
          next_retry_at: string | null
          op: string
          pauze: number
          prioritate: number
          revendicat_pana: string | null
          ultima_eroare: string | null
        }
        Insert: {
          abandonat_la?: string | null
          business_id: string
          cheie: string
          created_at?: string
          generation?: number
          id?: string
          incercari?: number
          next_retry_at?: string | null
          op: string
          pauze?: number
          prioritate?: number
          revendicat_pana?: string | null
          ultima_eroare?: string | null
        }
        Update: {
          abandonat_la?: string | null
          business_id?: string
          cheie?: string
          created_at?: string
          generation?: number
          id?: string
          incercari?: number
          next_retry_at?: string | null
          op?: string
          pauze?: number
          prioritate?: number
          revendicat_pana?: string | null
          ultima_eroare?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "easysales_sync_queue_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      easysales_webhook_inbox: {
        Row: {
          amprenta: string
          business_id: string
          corp: Json | null
          eroare: string | null
          id: string
          incercari: number
          motiv: string | null
          prelucrat_la: string | null
          primit_la: string
          semnatura_ok: boolean | null
          semnatura_varianta: string | null
          slug: string | null
          urmatoarea_incercare: string | null
        }
        Insert: {
          amprenta: string
          business_id: string
          corp?: Json | null
          eroare?: string | null
          id?: string
          incercari?: number
          motiv?: string | null
          prelucrat_la?: string | null
          primit_la?: string
          semnatura_ok?: boolean | null
          semnatura_varianta?: string | null
          slug?: string | null
          urmatoarea_incercare?: string | null
        }
        Update: {
          amprenta?: string
          business_id?: string
          corp?: Json | null
          eroare?: string | null
          id?: string
          incercari?: number
          motiv?: string | null
          prelucrat_la?: string | null
          primit_la?: string
          semnatura_ok?: boolean | null
          semnatura_varianta?: string | null
          slug?: string | null
          urmatoarea_incercare?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "easysales_webhook_inbox_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      edinio_consimtamant_retras: {
        Row: {
          retras_la: string
          sursa: string
          vizitator: string
        }
        Insert: {
          retras_la?: string
          sursa?: string
          vizitator: string
        }
        Update: {
          retras_la?: string
          sursa?: string
          vizitator?: string
        }
        Relationships: []
      }
      edinio_conversion_outbox: {
        Row: {
          abandonat_la: string | null
          creat_la: string
          destinatie: string
          event_id: string
          id: string
          incercari: number
          next_retry_at: string
          nume_eveniment: string
          sarcina: Json
          trimis_la: string | null
          ultima_eroare: string | null
          vizitator: string | null
        }
        Insert: {
          abandonat_la?: string | null
          creat_la?: string
          destinatie: string
          event_id: string
          id?: string
          incercari?: number
          next_retry_at?: string
          nume_eveniment: string
          sarcina: Json
          trimis_la?: string | null
          ultima_eroare?: string | null
          vizitator?: string | null
        }
        Update: {
          abandonat_la?: string | null
          creat_la?: string
          destinatie?: string
          event_id?: string
          id?: string
          incercari?: number
          next_retry_at?: string
          nume_eveniment?: string
          sarcina?: Json
          trimis_la?: string | null
          ultima_eroare?: string | null
          vizitator?: string | null
        }
        Relationships: []
      }
      egenius_plati: {
        /* UniCredit eGenius: cate un rand pe INCERCARE; `id` e si `order.id` trimis bancii.
           ⚠ `intors_bani` e `null` cand s-au intors bani si NU stim cat; 0 = nimic intors. `incasat_bani` = cel mai mare
           total luat vazut la banca. `sesiune_id` si `indicator_succes` nu se dau browserului.
           Migratia: migrations/2027-03-03-egenius.sql. */
        Row: {
          autorizat_bani: number | null
          business_id: string
          cod_refuz: string | null
          contestata: boolean
          created_at: string
          id: string
          incasat_bani: number | null
          indicator_succes: string | null
          interogata_la: string | null
          intors_bani: number | null
          istoric: Json
          mediu: string
          merchant_id: string
          moneda: string
          motiv: string | null
          notificata_la: string | null
          operatie: string
          order_id: string | null
          order_number: string
          semnal: string | null
          sesiune_id: string | null
          stare: string
          status_banca: string | null
          succes_pagina_la: string | null
          suma_bani: number
          updated_at: string
          valabila_pana: string | null
        }
        Insert: {
          autorizat_bani?: number | null
          business_id: string
          cod_refuz?: string | null
          contestata?: boolean
          created_at?: string
          id?: string
          incasat_bani?: number | null
          indicator_succes?: string | null
          interogata_la?: string | null
          intors_bani?: number | null
          istoric?: Json
          mediu: string
          merchant_id: string
          moneda?: string
          motiv?: string | null
          notificata_la?: string | null
          operatie: string
          order_id?: string | null
          order_number: string
          semnal?: string | null
          sesiune_id?: string | null
          stare?: string
          status_banca?: string | null
          succes_pagina_la?: string | null
          suma_bani: number
          updated_at?: string
          valabila_pana?: string | null
        }
        Update: {
          autorizat_bani?: number | null
          business_id?: string
          cod_refuz?: string | null
          contestata?: boolean
          created_at?: string
          id?: string
          incasat_bani?: number | null
          indicator_succes?: string | null
          interogata_la?: string | null
          intors_bani?: number | null
          istoric?: Json
          mediu?: string
          merchant_id?: string
          moneda?: string
          motiv?: string | null
          notificata_la?: string | null
          operatie?: string
          order_id?: string | null
          order_number?: string
          semnal?: string | null
          sesiune_id?: string | null
          stare?: string
          status_banca?: string | null
          succes_pagina_la?: string | null
          suma_bani?: number
          updated_at?: string
          valabila_pana?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "egenius_plati_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "egenius_plati_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      emag_awb: {
        Row: {
          awb_number: string | null
          business_id: string
          cash_on_delivery: number | null
          courier_account_id: number | null
          created_at: string
          emag_id: number | null
          id: string
          livrat_la: string | null
          order_id: string | null
          raspuns_urmarire: Json | null
          status: Json | null
          verificat_la: string | null
        }
        Insert: {
          awb_number?: string | null
          business_id: string
          cash_on_delivery?: number | null
          courier_account_id?: number | null
          created_at?: string
          emag_id?: number | null
          id?: string
          livrat_la?: string | null
          order_id?: string | null
          raspuns_urmarire?: Json | null
          status?: Json | null
          verificat_la?: string | null
        }
        Update: {
          awb_number?: string | null
          business_id?: string
          cash_on_delivery?: number | null
          courier_account_id?: number | null
          created_at?: string
          emag_id?: number | null
          id?: string
          livrat_la?: string | null
          order_id?: string | null
          raspuns_urmarire?: Json | null
          status?: Json | null
          verificat_la?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "emag_awb_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "emag_awb_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      emag_nomenclatoare: {
        Row: {
          adus_la: string
          business_id: string
          cate: number
          cheie: string
          cont: string | null
          date: Json
          fel: string
          tara: string
          trunchiat: boolean
        }
        Insert: {
          adus_la?: string
          business_id: string
          cate?: number
          cheie?: string
          cont?: string | null
          date: Json
          fel: string
          tara: string
          trunchiat?: boolean
        }
        Update: {
          adus_la?: string
          business_id?: string
          cate?: number
          cheie?: string
          cont?: string | null
          date?: Json
          fel?: string
          tara?: string
          trunchiat?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "emag_nomenclatoare_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      emag_offers: {
        Row: {
          amprenta_continut: string | null
          auto_sync: boolean
          best_offer_sale_price: number | null
          brand: string | null
          business_id: string
          buy_button_rank: number | null
          category_id: number | null
          creat_de_edinio: boolean
          created_at: string
          deriva: Json | null
          doc_errors: Json
          ean: string | null
          emag_id: number
          error: string | null
          family_id: number | null
          family_type_id: number | null
          id: string
          imagini_la_ei: number | null
          issues: Json
          last_status_at: string | null
          last_synced_at: string | null
          number_of_offers: number | null
          nume_emag: string | null
          offer_validation_status: number | null
          ownership: number | null
          part_number: string | null
          part_number_key: string | null
          product_id: string | null
          raspuns_brut: Json | null
          status: string
          status_la_ei: number | null
          stoc_la_ei: number | null
          translation_validation_status: number | null
          updated_at: string
          validation_status: number | null
          variant_title: string | null
        }
        Insert: {
          amprenta_continut?: string | null
          auto_sync?: boolean
          best_offer_sale_price?: number | null
          brand?: string | null
          business_id: string
          buy_button_rank?: number | null
          category_id?: number | null
          creat_de_edinio?: boolean
          created_at?: string
          deriva?: Json | null
          doc_errors?: Json
          ean?: string | null
          emag_id?: number
          error?: string | null
          family_id?: number | null
          family_type_id?: number | null
          id?: string
          imagini_la_ei?: number | null
          issues?: Json
          last_status_at?: string | null
          last_synced_at?: string | null
          number_of_offers?: number | null
          nume_emag?: string | null
          offer_validation_status?: number | null
          ownership?: number | null
          part_number?: string | null
          part_number_key?: string | null
          product_id?: string | null
          raspuns_brut?: Json | null
          status?: string
          status_la_ei?: number | null
          stoc_la_ei?: number | null
          translation_validation_status?: number | null
          updated_at?: string
          validation_status?: number | null
          variant_title?: string | null
        }
        Update: {
          amprenta_continut?: string | null
          auto_sync?: boolean
          best_offer_sale_price?: number | null
          brand?: string | null
          business_id?: string
          buy_button_rank?: number | null
          category_id?: number | null
          creat_de_edinio?: boolean
          created_at?: string
          deriva?: Json | null
          doc_errors?: Json
          ean?: string | null
          emag_id?: number
          error?: string | null
          family_id?: number | null
          family_type_id?: number | null
          id?: string
          imagini_la_ei?: number | null
          issues?: Json
          last_status_at?: string | null
          last_synced_at?: string | null
          number_of_offers?: number | null
          nume_emag?: string | null
          offer_validation_status?: number | null
          ownership?: number | null
          part_number?: string | null
          part_number_key?: string | null
          product_id?: string | null
          raspuns_brut?: Json | null
          status?: string
          status_la_ei?: number | null
          stoc_la_ei?: number | null
          translation_validation_status?: number | null
          updated_at?: string
          validation_status?: number | null
          variant_title?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "emag_offers_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "emag_offers_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      emag_orders: {
        Row: {
          acknowledged_at: string | null
          business_id: string
          created_at: string
          emag_order_id: number
          id: string
          invoice_number: string | null
          awb_uploaded_at: string | null
          awb_uploaded_number: string | null
          awb_uploaded_numbers: string[]
          ingest_error: string | null
          ingest_failed_at: string | null
          invoice_uploaded_at: string | null
          is_complete: number | null
          last_modified: string | null
          lines: Json
          order_id: string | null
          order_status: number | null
          order_type: number | null
          payment_mode_id: number | null
          raw: Json | null
          updated_at: string
          vouchers: Json
        }
        Insert: {
          acknowledged_at?: string | null
          business_id: string
          created_at?: string
          emag_order_id: number
          id?: string
          invoice_number?: string | null
          awb_uploaded_at?: string | null
          awb_uploaded_number?: string | null
          awb_uploaded_numbers?: string[]
          ingest_error?: string | null
          ingest_failed_at?: string | null
          invoice_uploaded_at?: string | null
          is_complete?: number | null
          last_modified?: string | null
          lines?: Json
          order_id?: string | null
          order_status?: number | null
          order_type?: number | null
          payment_mode_id?: number | null
          raw?: Json | null
          updated_at?: string
          vouchers?: Json
        }
        Update: {
          acknowledged_at?: string | null
          business_id?: string
          created_at?: string
          emag_order_id?: number
          id?: string
          invoice_number?: string | null
          awb_uploaded_at?: string | null
          awb_uploaded_number?: string | null
          awb_uploaded_numbers?: string[]
          ingest_error?: string | null
          ingest_failed_at?: string | null
          invoice_uploaded_at?: string | null
          is_complete?: number | null
          last_modified?: string | null
          lines?: Json
          order_id?: string | null
          order_status?: number | null
          order_type?: number | null
          payment_mode_id?: number | null
          raw?: Json | null
          updated_at?: string
          vouchers?: Json
        }
        Relationships: [
          {
            foreignKeyName: "emag_orders_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "emag_orders_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      emag_request_log: {
        Row: {
          business_id: string
          cale: string
          corelatie: string | null
          created_at: string
          durata_ms: number | null
          emag_ids: number[] | null
          eroare: string | null
          id: string
          mesaje: Json
          metoda: string
          status: number
          verdict: string
        }
        Insert: {
          business_id: string
          cale: string
          corelatie?: string | null
          created_at?: string
          durata_ms?: number | null
          emag_ids?: number[] | null
          eroare?: string | null
          id?: string
          mesaje?: Json
          metoda: string
          status?: number
          verdict: string
        }
        Update: {
          business_id?: string
          cale?: string
          corelatie?: string | null
          created_at?: string
          durata_ms?: number | null
          emag_ids?: number[] | null
          eroare?: string | null
          id?: string
          mesaje?: Json
          metoda?: string
          status?: number
          verdict?: string
        }
        Relationships: [
          {
            foreignKeyName: "emag_request_log_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      emag_rma: {
        Row: {
          awbs: Json
          business_id: string
          created_at: string
          emag_order_id: number | null
          emag_rma_id: number
          id: string
          order_id: string | null
          products: Json
          raw: Json | null
          request_status: number | null
          return_reason: number | null
          return_type: number | null
          updated_at: string
        }
        Insert: {
          awbs?: Json
          business_id: string
          created_at?: string
          emag_order_id?: number | null
          emag_rma_id: number
          id?: string
          order_id?: string | null
          products?: Json
          raw?: Json | null
          request_status?: number | null
          return_reason?: number | null
          return_type?: number | null
          updated_at?: string
        }
        Update: {
          awbs?: Json
          business_id?: string
          created_at?: string
          emag_order_id?: number | null
          emag_rma_id?: number
          id?: string
          order_id?: string | null
          products?: Json
          raw?: Json | null
          request_status?: number | null
          return_reason?: number | null
          return_type?: number | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "emag_rma_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "emag_rma_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      emag_sync_queue: {
        Row: {
          abandonat_la: string | null
          attempts: number
          business_id: string
          created_at: string
          generation: number
          id: string
          last_error: string | null
          next_retry_at: string | null
          offer_id: string
          op: string
          pauze: number
          prioritate: number
          product_id: string | null
          revendicat_pana: string | null
        }
        Insert: {
          abandonat_la?: string | null
          attempts?: number
          business_id: string
          created_at?: string
          generation?: number
          id?: string
          last_error?: string | null
          next_retry_at?: string | null
          offer_id: string
          op?: string
          pauze?: number
          prioritate?: number
          product_id?: string | null
          revendicat_pana?: string | null
        }
        Update: {
          abandonat_la?: string | null
          attempts?: number
          business_id?: string
          created_at?: string
          generation?: number
          id?: string
          last_error?: string | null
          next_retry_at?: string | null
          offer_id?: string
          op?: string
          pauze?: number
          prioritate?: number
          product_id?: string | null
          revendicat_pana?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "emag_sync_queue_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "emag_sync_queue_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      email_automations: {
        Row: {
          business_id: string | null
          email_key: string
          id: string
          sent_at: string
          user_id: string
        }
        Insert: {
          business_id?: string | null
          email_key: string
          id?: string
          sent_at?: string
          user_id: string
        }
        Update: {
          business_id?: string | null
          email_key?: string
          id?: string
          sent_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "email_automations_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      email_marketing_coada: {
        Row: {
          abandonat_la: string | null
          business_id: string
          creat_la: string
          fel: string
          furnizor: string
          id: number
          incercari: number
          next_retry_at: string
          order_id: string
          rezultat: string | null
          trimis_la: string | null
          ultima_eroare: string | null
        }
        Insert: {
          abandonat_la?: string | null
          business_id: string
          creat_la?: string
          fel: string
          furnizor: string
          id?: never
          incercari?: number
          next_retry_at?: string
          order_id: string
          rezultat?: string | null
          trimis_la?: string | null
          ultima_eroare?: string | null
        }
        Update: {
          abandonat_la?: string | null
          business_id?: string
          creat_la?: string
          fel?: string
          furnizor?: string
          id?: never
          incercari?: number
          next_retry_at?: string
          order_id?: string
          rezultat?: string | null
          trimis_la?: string | null
          ultima_eroare?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "email_marketing_coada_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "email_marketing_coada_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      error_logs: {
        Row: {
          action: string
          business_id: string | null
          created_at: string
          details: Json | null
          id: string
          message: string
          severity: string
          user_email: string | null
          user_id: string | null
        }
        Insert: {
          action: string
          business_id?: string | null
          created_at?: string
          details?: Json | null
          id?: string
          message: string
          severity?: string
          user_email?: string | null
          user_id?: string | null
        }
        Update: {
          action?: string
          business_id?: string | null
          created_at?: string
          details?: Json | null
          id?: string
          message?: string
          severity?: string
          user_email?: string | null
          user_id?: string | null
        }
        Relationships: []
      }
      fedex_etichete: {
        Row: {
          awb_number: string
          business_id: string
          continut: string
          creat_la: string
          format: string
          order_id: string
          stoc: string | null
        }
        Insert: {
          awb_number: string
          business_id: string
          continut: string
          creat_la?: string
          format: string
          order_id: string
          stoc?: string | null
        }
        Update: {
          awb_number?: string
          business_id?: string
          continut?: string
          creat_la?: string
          format?: string
          order_id?: string
          stoc?: string | null
        }
        Relationships: []
      }
      forms: {
        Row: {
          brevo_enabled: boolean | null
          business_id: string
          created_at: string
          email_enabled: boolean
          email_to: string | null
          fields: Json
          id: string
          klaviyo_enabled: boolean | null
          themarketer_enabled: boolean
          mailchimp_enabled: boolean
          name: string
          submit_label: string
          success_message: string
          updated_at: string
        }
        Insert: {
          brevo_enabled?: boolean | null
          business_id: string
          created_at?: string
          email_enabled?: boolean
          email_to?: string | null
          fields?: Json
          id?: string
          klaviyo_enabled?: boolean | null
          themarketer_enabled?: boolean
          mailchimp_enabled?: boolean
          name: string
          submit_label?: string
          success_message?: string
          updated_at?: string
        }
        Update: {
          brevo_enabled?: boolean | null
          business_id?: string
          created_at?: string
          email_enabled?: boolean
          email_to?: string | null
          fields?: Json
          id?: string
          klaviyo_enabled?: boolean | null
          themarketer_enabled?: boolean
          mailchimp_enabled?: boolean
          name?: string
          submit_label?: string
          success_message?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "forms_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      ga4_comenzi_raportate: {
        Row: {
          business_id: string
          creat_la: string
          cumparare_la: string | null
          order_id: string
          rambursare_la: string | null
        }
        Insert: {
          business_id: string
          creat_la?: string
          cumparare_la?: string | null
          order_id: string
          rambursare_la?: string | null
        }
        Update: {
          business_id?: string
          creat_la?: string
          cumparare_la?: string | null
          order_id?: string
          rambursare_la?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ga4_comenzi_raportate_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ga4_comenzi_raportate_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: true
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      gmc_products: {
        Row: {
          business_id: string
          created_at: string
          destinations: Json
          error: string | null
          id: string
          issues: Json
          last_status_at: string | null
          last_synced_at: string | null
          offer_id: string
          product_id: string
          status: string
          updated_at: string
        }
        Insert: {
          business_id: string
          created_at?: string
          destinations?: Json
          error?: string | null
          id?: string
          issues?: Json
          last_status_at?: string | null
          last_synced_at?: string | null
          offer_id: string
          product_id: string
          status?: string
          updated_at?: string
        }
        Update: {
          business_id?: string
          created_at?: string
          destinations?: Json
          error?: string | null
          id?: string
          issues?: Json
          last_status_at?: string | null
          last_synced_at?: string | null
          offer_id?: string
          product_id?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "gmc_products_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "gmc_products_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      gmc_sync_queue: {
        Row: {
          abandonat_la: string | null
          attempts: number
          business_id: string
          created_at: string
          generation: number
          id: string
          next_retry_at: string | null
          offer_id: string
          op: string
          prioritate: number
          product_id: string | null
          revendicat_pana: string | null
        }
        Insert: {
          abandonat_la?: string | null
          attempts?: number
          business_id: string
          created_at?: string
          generation?: number
          id?: string
          next_retry_at?: string | null
          offer_id: string
          op?: string
          prioritate?: number
          product_id?: string | null
          revendicat_pana?: string | null
        }
        Update: {
          abandonat_la?: string | null
          attempts?: number
          business_id?: string
          created_at?: string
          generation?: number
          id?: string
          next_retry_at?: string | null
          offer_id?: string
          op?: string
          prioritate?: number
          product_id?: string | null
          revendicat_pana?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "gmc_sync_queue_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "gmc_sync_queue_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      /*
        Adaugate de mana, din `migrations/2027-01-30-conector-hontrio.sql` (vezi nota de la
        `indexnow_trimise` despre de ce nu se regenereaza fisierul intreg).
      */
      gpwebpay_plati: {
        /* BCR GP webpay: cate un rand pe INCERCARE; `id` e si `MD` trimis bancii, `numar` e `ORDERNUMBER`
           (din sirul `gpwebpay_numar_seq`, de la 500000000000001). ⚠ `intors_bani` e `null` cand s-au intors bani si NU
           stim cat; 0 = nimic intors. `numar_contestat` = GPE a spus semnat ca numarul era deja folosit (PRCODE 14).
           Migratia: migrations/2027-03-04-gpwebpay.sql. */
        Row: {
          business_id: string
          cod_refuz: string | null
          created_at: string
          de_intrebat_la: string | null
          id: string
          interogata_la: string | null
          intors_bani: number | null
          istoric: Json
          mediu: string
          merchant_number: string
          moneda: string
          motiv: string | null
          numar: number
          numar_contestat: boolean
          order_id: string | null
          order_number: string
          semnal: string | null
          stare: string
          status_banca: string | null
          succes_semnat_la: string | null
          suma_bani: number
          trimisa_la: string | null
          updated_at: string
          versiune_chei: string | null
        }
        Insert: {
          business_id: string
          cod_refuz?: string | null
          created_at?: string
          de_intrebat_la?: string | null
          id?: string
          interogata_la?: string | null
          intors_bani?: number | null
          istoric?: Json
          mediu: string
          merchant_number: string
          moneda?: string
          motiv?: string | null
          numar?: number
          numar_contestat?: boolean
          order_id?: string | null
          order_number: string
          semnal?: string | null
          stare?: string
          status_banca?: string | null
          succes_semnat_la?: string | null
          suma_bani: number
          trimisa_la?: string | null
          updated_at?: string
          versiune_chei?: string | null
        }
        Update: {
          business_id?: string
          cod_refuz?: string | null
          created_at?: string
          de_intrebat_la?: string | null
          id?: string
          interogata_la?: string | null
          intors_bani?: number | null
          istoric?: Json
          mediu?: string
          merchant_number?: string
          moneda?: string
          motiv?: string | null
          numar?: number
          numar_contestat?: boolean
          order_id?: string | null
          order_number?: string
          semnal?: string | null
          stare?: string
          status_banca?: string | null
          succes_semnat_la?: string | null
          suma_bani?: number
          trimisa_la?: string | null
          updated_at?: string
          versiune_chei?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "gpwebpay_plati_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "gpwebpay_plati_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      hontrio_coduri: {
        Row: {
          amprenta: string
          aprobat_de: string | null
          business_id: string
          code_challenge: string
          conexiune_id: string | null
          creat_la: string
          expira_la: string
          folosit_la: string | null
          redirect_uri: string
        }
        Insert: {
          amprenta: string
          aprobat_de?: string | null
          business_id: string
          code_challenge: string
          conexiune_id?: string | null
          creat_la?: string
          expira_la: string
          folosit_la?: string | null
          redirect_uri: string
        }
        Update: {
          amprenta?: string
          aprobat_de?: string | null
          business_id?: string
          code_challenge?: string
          conexiune_id?: string | null
          creat_la?: string
          expira_la?: string
          folosit_la?: string | null
          redirect_uri?: string
        }
        Relationships: [
          {
            foreignKeyName: "hontrio_coduri_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "hontrio_coduri_conexiune_id_fkey"
            columns: ["conexiune_id"]
            isOneToOne: false
            referencedRelation: "hontrio_conexiuni"
            referencedColumns: ["id"]
          },
        ]
      }
      hontrio_conexiuni: {
        Row: {
          amprenta: string
          aprobat_de: string | null
          business_id: string
          creat_la: string
          id: string
          motiv_revocare: string | null
          revocat_la: string | null
          ultima_folosire: string | null
        }
        Insert: {
          amprenta: string
          aprobat_de?: string | null
          business_id: string
          creat_la?: string
          id?: string
          motiv_revocare?: string | null
          revocat_la?: string | null
          ultima_folosire?: string | null
        }
        Update: {
          amprenta?: string
          aprobat_de?: string | null
          business_id?: string
          creat_la?: string
          id?: string
          motiv_revocare?: string | null
          revocat_la?: string | null
          ultima_folosire?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "hontrio_conexiuni_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      /*
        ⚠ ADAUGATA DE MANA (04.09.2026), nu prin regenerare.

        Regenerarea completa a fisierului rupe ~40 de locuri: `store_settings` e
        o VEDERE, iar tipurile generate ii fac toate coloanele nullable. Se adauga
        deci doar ce lipseste, citit din chiar tabela creata in baza.

        Coloanele, exact ca in `migrations/2026-09-04-indexnow-ce-s-a-anuntat.sql`:
        `url` e cheia primara, `trimis_la` are `default now()`, restul sunt
        nullable — de aceea apar cu `?` in `Insert` si `Update`.
      */
      indexnow_trimise: {
        Row: {
          cod: number | null
          lastmod: string | null
          trimis_la: string
          ultima_eroare: string | null
          url: string
        }
        Insert: {
          cod?: number | null
          lastmod?: string | null
          trimis_la?: string
          ultima_eroare?: string | null
          url: string
        }
        Update: {
          cod?: number | null
          lastmod?: string | null
          trimis_la?: string
          ultima_eroare?: string | null
          url?: string
        }
        Relationships: []
      }
      ingwebpay_plati: {
        /* ⚠ `intors_bani` e `null` cand s-au intors bani si NU stim cat (ori raspunsul ING se contrazice); 0 = nimic
           intors. `null` nu e niciodata „nimic intors”. Migratia: migrations/2027-03-02-ingwebpay.sql. */
        Row: {
          action_code: number | null
          action_code_descriere: string | null
          adresa_plata: string | null
          business_id: string
          created_at: string
          depus_bani: number | null
          id: string
          ing_order_id: string | null
          interogata_la: string | null
          intors_bani: number | null
          istoric: Json
          mediu: string
          moneda: string
          motiv: string | null
          numar_ing: string | null
          numar_trimis: string | null
          order_id: string | null
          order_number: string
          semnal: string | null
          stare: string
          status_ing: number | null
          suma_bani: number
          updated_at: string
          utilizator: string
          valabila_pana: string | null
        }
        Insert: {
          action_code?: number | null
          action_code_descriere?: string | null
          adresa_plata?: string | null
          business_id: string
          created_at?: string
          depus_bani?: number | null
          id?: string
          ing_order_id?: string | null
          interogata_la?: string | null
          intors_bani?: number | null
          istoric?: Json
          mediu: string
          moneda?: string
          motiv?: string | null
          numar_ing?: string | null
          numar_trimis?: string | null
          order_id?: string | null
          order_number: string
          semnal?: string | null
          stare?: string
          status_ing?: number | null
          suma_bani: number
          updated_at?: string
          utilizator: string
          valabila_pana?: string | null
        }
        Update: {
          action_code?: number | null
          action_code_descriere?: string | null
          adresa_plata?: string | null
          business_id?: string
          created_at?: string
          depus_bani?: number | null
          id?: string
          ing_order_id?: string | null
          interogata_la?: string | null
          intors_bani?: number | null
          istoric?: Json
          mediu?: string
          moneda?: string
          motiv?: string | null
          numar_ing?: string | null
          numar_trimis?: string | null
          order_id?: string | null
          order_number?: string
          semnal?: string | null
          stare?: string
          status_ing?: number | null
          suma_bani?: number
          updated_at?: string
          utilizator?: string
          valabila_pana?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ingwebpay_plati_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ingwebpay_plati_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      ingwebpay_refuzuri: {
        /* ING WebPay: cate verificari la rand nu a primit ING pentru un cont (magazin, mediu,
           utilizatorul API cu litere mici). Numai pentru server. Migratia: migrations/2027-03-02-ingwebpay.sql. */
        Row: {
          business_id: string
          mediu: string
          refuzuri: number
          ultimul_la: string
          utilizator: string
        }
        Insert: {
          business_id: string
          mediu: string
          refuzuri?: number
          ultimul_la?: string
          utilizator: string
        }
        Update: {
          business_id?: string
          mediu?: string
          refuzuri?: number
          ultimul_la?: string
          utilizator?: string
        }
        Relationships: [
          {
            foreignKeyName: "ingwebpay_refuzuri_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      intentii_publicare: {
        Row: {
          business_id: string
          cerut_la: string
          id: string
          incercari: number
          marketplace: string
          product_id: string
          rezolvat_la: string | null
          sursa: string
          ultima_eroare: string | null
          updated_at: string
        }
        Insert: {
          business_id: string
          cerut_la?: string
          id?: string
          incercari?: number
          marketplace: string
          product_id: string
          rezolvat_la?: string | null
          sursa?: string
          ultima_eroare?: string | null
          updated_at?: string
        }
        Update: {
          business_id?: string
          cerut_la?: string
          id?: string
          incercari?: number
          marketplace?: string
          product_id?: string
          rezolvat_la?: string | null
          sursa?: string
          ultima_eroare?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      invitatii_magazin: {
        Row: {
          acceptata_de: string | null
          acceptata_la: string | null
          amprenta_jeton: string
          business_id: string
          created_at: string
          email: string
          expira_la: string
          id: string
          invitat_de: string | null
          revocata_la: string | null
          rol_id: string
        }
        Insert: {
          acceptata_de?: string | null
          acceptata_la?: string | null
          amprenta_jeton: string
          business_id: string
          created_at?: string
          email: string
          expira_la: string
          id?: string
          invitat_de?: string | null
          revocata_la?: string | null
          rol_id: string
        }
        Update: {
          acceptata_de?: string | null
          acceptata_la?: string | null
          amprenta_jeton?: string
          business_id?: string
          created_at?: string
          email?: string
          expira_la?: string
          id?: string
          invitat_de?: string | null
          revocata_la?: string | null
          rol_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "invitatii_magazin_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invitatii_magazin_rol_id_fkey"
            columns: ["rol_id"]
            isOneToOne: false
            referencedRelation: "roluri_magazin"
            referencedColumns: ["id"]
          },
        ]
      }
      invoices: {
        Row: {
          amount: number
          business_id: string | null
          created_at: string
          currency: string
          id: string
          plan: string
          smartbill_error: string | null
          smartbill_number: string | null
          smartbill_series: string | null
          status: string
          stripe_invoice_id: string | null
          user_id: string
        }
        Insert: {
          amount: number
          business_id?: string | null
          created_at?: string
          currency?: string
          id?: string
          plan: string
          smartbill_error?: string | null
          smartbill_number?: string | null
          smartbill_series?: string | null
          status?: string
          stripe_invoice_id?: string | null
          user_id: string
        }
        Update: {
          amount?: number
          business_id?: string | null
          created_at?: string
          currency?: string
          id?: string
          plan?: string
          smartbill_error?: string | null
          smartbill_number?: string | null
          smartbill_series?: string | null
          status?: string
          stripe_invoice_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "invoices_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      jurnal_magazin: {
        Row: {
          actiune: string
          adresa_ip: string | null
          business_id: string
          ca_suport: boolean
          created_at: string
          detalii: Json | null
          id: number
          nume_om: string
          tinta_id: string | null
          tinta_tip: string | null
          user_id: string | null
        }
        Insert: {
          actiune: string
          adresa_ip?: string | null
          business_id: string
          ca_suport?: boolean
          created_at?: string
          detalii?: Json | null
          id?: never
          nume_om?: string
          tinta_id?: string | null
          tinta_tip?: string | null
          user_id?: string | null
        }
        Update: {
          actiune?: string
          adresa_ip?: string | null
          business_id?: string
          ca_suport?: boolean
          created_at?: string
          detalii?: Json | null
          id?: never
          nume_om?: string
          tinta_id?: string | null
          tinta_tip?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "jurnal_magazin_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      librapay_plati: {
        Row: {
          action: string | null
          aprobare: string | null
          aprobat_bani: number | null
          autorizata_la: string | null
          backref: string
          business_id: string
          created_at: string
          declarata_anulata_la: string | null
          descriere: string
          formular_la: string | null
          hotarare: string | null
          hotarare_la: string | null
          id: string
          incasat_bani: number | null
          incasata_la: string | null
          int_ref: string | null
          intoarcere_la: string | null
          intors_bani: number | null
          intors_la: string | null
          istoric: Json
          mediu: string
          mesaj: string | null
          moneda: string
          motiv: string | null
          order_id: string | null
          order_number: string
          ordin: string
          rc: string | null
          rrn: string | null
          stare: string
          suma_bani: number
          terminal: string
          timestamp_librapay: string | null
          ultima_notificare_la: string | null
          updated_at: string
        }
        Insert: {
          action?: string | null
          aprobare?: string | null
          aprobat_bani?: number | null
          autorizata_la?: string | null
          backref: string
          business_id: string
          created_at?: string
          declarata_anulata_la?: string | null
          descriere: string
          formular_la?: string | null
          hotarare?: string | null
          hotarare_la?: string | null
          id?: string
          incasat_bani?: number | null
          incasata_la?: string | null
          int_ref?: string | null
          intoarcere_la?: string | null
          intors_bani?: number | null
          intors_la?: string | null
          istoric?: Json
          mediu: string
          mesaj?: string | null
          moneda?: string
          motiv?: string | null
          order_id?: string | null
          order_number: string
          ordin: string
          rc?: string | null
          rrn?: string | null
          stare?: string
          suma_bani: number
          terminal: string
          timestamp_librapay?: string | null
          ultima_notificare_la?: string | null
          updated_at?: string
        }
        Update: {
          action?: string | null
          aprobare?: string | null
          aprobat_bani?: number | null
          autorizata_la?: string | null
          backref?: string
          business_id?: string
          created_at?: string
          declarata_anulata_la?: string | null
          descriere?: string
          formular_la?: string | null
          hotarare?: string | null
          hotarare_la?: string | null
          id?: string
          incasat_bani?: number | null
          incasata_la?: string | null
          int_ref?: string | null
          intoarcere_la?: string | null
          intors_bani?: number | null
          intors_la?: string | null
          istoric?: Json
          mediu?: string
          mesaj?: string | null
          moneda?: string
          motiv?: string | null
          order_id?: string | null
          order_number?: string
          ordin?: string
          rc?: string | null
          rrn?: string | null
          stare?: string
          suma_bani?: number
          terminal?: string
          timestamp_librapay?: string | null
          ultima_notificare_la?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "librapay_plati_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "librapay_plati_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      mailchimp_suppressions: {
        Row: {
          business_id: string
          created_at: string
          email: string
          id: string
          reason: string | null
        }
        Insert: {
          business_id: string
          created_at?: string
          email: string
          id?: string
          reason?: string | null
        }
        Update: {
          business_id?: string
          created_at?: string
          email?: string
          id?: string
          reason?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "mailchimp_suppressions_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      media_library: {
        Row: {
          alt_text: string | null
          business_id: string
          caption: string | null
          created_at: string
          description: string | null
          duration_seconds: number | null
          file_name: string | null
          folder: string | null
          height: number | null
          id: string
          mime_type: string | null
          r2_key: string
          size_bytes: number | null
          tags: string[]
          title: string | null
          type: string
          updated_at: string
          url: string
          user_id: string | null
          width: number | null
        }
        Insert: {
          alt_text?: string | null
          business_id: string
          caption?: string | null
          created_at?: string
          description?: string | null
          duration_seconds?: number | null
          file_name?: string | null
          folder?: string | null
          height?: number | null
          id?: string
          mime_type?: string | null
          r2_key: string
          size_bytes?: number | null
          tags?: string[]
          title?: string | null
          type?: string
          updated_at?: string
          url: string
          user_id?: string | null
          width?: number | null
        }
        Update: {
          alt_text?: string | null
          business_id?: string
          caption?: string | null
          created_at?: string
          description?: string | null
          duration_seconds?: number | null
          file_name?: string | null
          folder?: string | null
          height?: number | null
          id?: string
          mime_type?: string | null
          r2_key?: string
          size_bytes?: number | null
          tags?: string[]
          title?: string | null
          type?: string
          updated_at?: string
          url?: string
          user_id?: string | null
          width?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "media_library_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      membri_magazin: {
        Row: {
          business_id: string
          created_at: string
          invitat_de: string | null
          rol_id: string
          stare: string
          updated_at: string
          user_id: string
        }
        Insert: {
          business_id: string
          created_at?: string
          invitat_de?: string | null
          rol_id: string
          stare?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          business_id?: string
          created_at?: string
          invitat_de?: string | null
          rol_id?: string
          stare?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "membri_magazin_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "membri_magazin_rol_id_fkey"
            columns: ["rol_id"]
            isOneToOne: false
            referencedRelation: "roluri_magazin"
            referencedColumns: ["id"]
          },
        ]
      }
      meta_comenzi_raportate: {
        Row: {
          business_id: string
          order_id: string
          trimisa_la: string
        }
        Insert: {
          business_id: string
          order_id: string
          trimisa_la?: string
        }
        Update: {
          business_id?: string
          order_id?: string
          trimisa_la?: string
        }
        Relationships: [
          {
            foreignKeyName: "meta_comenzi_raportate_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "meta_comenzi_raportate_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: true
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      netopia_stari: {
        Row: {
          cod: string
          ntp_id: string | null
          order_id: string
          schimbata_la: string
        }
        Insert: {
          cod: string
          ntp_id?: string | null
          order_id: string
          schimbata_la?: string
        }
        Update: {
          cod?: string
          ntp_id?: string | null
          order_id?: string
          schimbata_la?: string
        }
        Relationships: [
          {
            foreignKeyName: "netopia_stari_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: true
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      notice_inbox: {
        Row: {
          body: string | null
          business_id: string
          channel: string
          created_at: string
          from_number: string | null
          id: string
          order_id: string | null
          provider_id: string | null
          raw: Json | null
          received_at: string
        }
        Insert: {
          body?: string | null
          business_id: string
          channel?: string
          created_at?: string
          from_number?: string | null
          id?: string
          order_id?: string | null
          provider_id?: string | null
          raw?: Json | null
          received_at?: string
        }
        Update: {
          body?: string | null
          business_id?: string
          channel?: string
          created_at?: string
          from_number?: string | null
          id?: string
          order_id?: string | null
          provider_id?: string | null
          raw?: Json | null
          received_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "notice_inbox_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notice_inbox_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      notice_sms_log: {
        Row: {
          business_id: string
          channel: string
          created_at: string
          delivered_at: string | null
          delivery_status: string | null
          error: string | null
          id: string
          message: string | null
          order_id: string | null
          phone: string | null
          provider: string
          provider_id: string | null
          success: boolean
          template_id: string | null
          trigger_key: string
          campaign_id: string | null
          cost_eurocenti: number | null
          verificat_la: string | null
        }
        Insert: {
          business_id: string
          channel?: string
          created_at?: string
          delivered_at?: string | null
          delivery_status?: string | null
          error?: string | null
          id?: string
          message?: string | null
          order_id?: string | null
          phone?: string | null
          provider?: string
          provider_id?: string | null
          success?: boolean
          template_id?: string | null
          trigger_key: string
          campaign_id?: string | null
          cost_eurocenti?: number | null
          verificat_la?: string | null
        }
        Update: {
          business_id?: string
          channel?: string
          created_at?: string
          delivered_at?: string | null
          delivery_status?: string | null
          error?: string | null
          id?: string
          message?: string | null
          order_id?: string | null
          phone?: string | null
          provider?: string
          provider_id?: string | null
          success?: boolean
          template_id?: string | null
          trigger_key?: string
          campaign_id?: string | null
          cost_eurocenti?: number | null
          verificat_la?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "notice_sms_log_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notice_sms_log_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "sms_campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notice_sms_log_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          business_id: string | null
          created_at: string
          id: string
          is_read: boolean
          message: string
          title: string
          type: string
          user_id: string
        }
        Insert: {
          business_id?: string | null
          created_at?: string
          id?: string
          is_read?: boolean
          message: string
          title: string
          type?: string
          user_id: string
        }
        Update: {
          business_id?: string | null
          created_at?: string
          id?: string
          is_read?: boolean
          message?: string
          title?: string
          type?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notifications_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      offers: {
        Row: {
          business_id: string
          config: Json
          conversions: number
          created_at: string
          display: Json
          ends_at: string | null
          id: string
          impressions: number
          is_active: boolean
          name: string
          priority: number
          fara_stoc_anuntat_la: string | null
          revenue_added: number
          starts_at: string | null
          trigger: Json
          type: string
          updated_at: string
        }
        Insert: {
          business_id: string
          config?: Json
          conversions?: number
          created_at?: string
          display?: Json
          ends_at?: string | null
          id?: string
          impressions?: number
          is_active?: boolean
          name: string
          fara_stoc_anuntat_la?: string | null
          priority?: number
          revenue_added?: number
          starts_at?: string | null
          trigger?: Json
          type: string
          updated_at?: string
        }
        Update: {
          business_id?: string
          config?: Json
          conversions?: number
          created_at?: string
          display?: Json
          ends_at?: string | null
          id?: string
          impressions?: number
          is_active?: boolean
          name?: string
          fara_stoc_anuntat_la?: string | null
          priority?: number
          revenue_added?: number
          starts_at?: string | null
          trigger?: Json
          type?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "offers_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      okazii_comenzi: {
        Row: {
          actualizat_la: string
          actualizat_la_ei: string | null
          awb_curier: string | null
          awb_eroare: string | null
          awb_incercari: number
          awb_trimis: string | null
          awb_trimis_la: string | null
          business_id: string
          creat_la: string
          factura_eroare: string | null
          factura_incercari: number
          factura_trimisa: string | null
          factura_trimisa_la: string | null
          gdl: boolean
          gdl_awb: string | null
          gdl_cod: string | null
          gdl_creat_la: string | null
          id: string
          ingest_eroare: string | null
          motiv: string | null
          okazii_order_id: number
          order_id: string | null
          raw: Json | null
          rezumat: Json
          stare: string
        }
        Insert: {
          actualizat_la?: string
          actualizat_la_ei?: string | null
          awb_curier?: string | null
          awb_eroare?: string | null
          awb_incercari?: number
          awb_trimis?: string | null
          awb_trimis_la?: string | null
          business_id: string
          creat_la?: string
          factura_eroare?: string | null
          factura_incercari?: number
          factura_trimisa?: string | null
          factura_trimisa_la?: string | null
          gdl?: boolean
          gdl_awb?: string | null
          gdl_cod?: string | null
          gdl_creat_la?: string | null
          id?: string
          ingest_eroare?: string | null
          motiv?: string | null
          okazii_order_id: number
          order_id?: string | null
          raw?: Json | null
          rezumat?: Json
          stare?: string
        }
        Update: {
          actualizat_la?: string
          actualizat_la_ei?: string | null
          awb_curier?: string | null
          awb_eroare?: string | null
          awb_incercari?: number
          awb_trimis?: string | null
          awb_trimis_la?: string | null
          business_id?: string
          creat_la?: string
          factura_eroare?: string | null
          factura_incercari?: number
          factura_trimisa?: string | null
          factura_trimisa_la?: string | null
          gdl?: boolean
          gdl_awb?: string | null
          gdl_cod?: string | null
          gdl_creat_la?: string | null
          id?: string
          ingest_eroare?: string | null
          motiv?: string | null
          okazii_order_id?: number
          order_id?: string | null
          raw?: Json | null
          rezumat?: Json
          stare?: string
        }
        Relationships: [
          {
            foreignKeyName: "okazii_comenzi_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "okazii_comenzi_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      okazii_listari: {
        Row: {
          actualizat_la: string
          business_id: string
          creat_la: string
          id: string
          inclus: boolean
          pret_override: number | null
          product_id: string
          safety_stock: number | null
        }
        Insert: {
          actualizat_la?: string
          business_id: string
          creat_la?: string
          id?: string
          inclus?: boolean
          pret_override?: number | null
          product_id: string
          safety_stock?: number | null
        }
        Update: {
          actualizat_la?: string
          business_id?: string
          creat_la?: string
          id?: string
          inclus?: boolean
          pret_override?: number | null
          product_id?: string
          safety_stock?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "okazii_listari_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "okazii_listari_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      olx_adverts: {
        Row: {
          conflict_iduri: Json | null
          conflict_la: string | null
          moderation_cod: string | null
          moderation_la: string | null
          moderation_text: string | null
          stat_la: string | null
          stat_telefon: number | null
          stat_urmaritori: number | null
          stat_vizualizari: number | null
          business_id: string
          created_at: string
          dezactivat_de: string | null
          error: string | null
          id: string
          issues: Json
          last_status_at: string | null
          last_synced_at: string | null
          offer_id: string
          olx_advert_id: number | null
          olx_url: string | null
          product_id: string | null
          sters_de_om_la: string | null
          status: string
          ultima_prelungire_la: string | null
          updated_at: string
          valid_to: string | null
        }
        Insert: {
          conflict_iduri?: Json | null
          conflict_la?: string | null
          moderation_cod?: string | null
          moderation_la?: string | null
          moderation_text?: string | null
          stat_la?: string | null
          stat_telefon?: number | null
          stat_urmaritori?: number | null
          stat_vizualizari?: number | null
          business_id: string
          created_at?: string
          dezactivat_de?: string | null
          error?: string | null
          id?: string
          issues?: Json
          last_status_at?: string | null
          last_synced_at?: string | null
          offer_id: string
          olx_advert_id?: number | null
          olx_url?: string | null
          product_id?: string | null
          sters_de_om_la?: string | null
          status?: string
          ultima_prelungire_la?: string | null
          updated_at?: string
          valid_to?: string | null
        }
        Update: {
          conflict_iduri?: Json | null
          conflict_la?: string | null
          moderation_cod?: string | null
          moderation_la?: string | null
          moderation_text?: string | null
          stat_la?: string | null
          stat_telefon?: number | null
          stat_urmaritori?: number | null
          stat_vizualizari?: number | null
          business_id?: string
          created_at?: string
          dezactivat_de?: string | null
          error?: string | null
          id?: string
          issues?: Json
          last_status_at?: string | null
          last_synced_at?: string | null
          offer_id?: string
          olx_advert_id?: number | null
          olx_url?: string | null
          product_id?: string | null
          sters_de_om_la?: string | null
          status?: string
          ultima_prelungire_la?: string | null
          updated_at?: string
          valid_to?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "olx_adverts_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "olx_adverts_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      olx_statistici_zilnice: {
        Row: {
          actualizat_la: string
          business_id: string
          olx_advert_id: number
          telefon: number | null
          urmaritori: number | null
          vizualizari: number | null
          zi: string
        }
        Insert: {
          actualizat_la?: string
          business_id: string
          olx_advert_id: number
          telefon?: number | null
          urmaritori?: number | null
          vizualizari?: number | null
          zi: string
        }
        Update: {
          actualizat_la?: string
          business_id?: string
          olx_advert_id?: number
          telefon?: number | null
          urmaritori?: number | null
          vizualizari?: number | null
          zi?: string
        }
        Relationships: []
      }
      olx_sync_queue: {
        Row: {
          abandonat_la: string | null
          attempts: number
          business_id: string
          created_at: string
          generation: number
          id: string
          last_error: string | null
          next_retry_at: string | null
          offer_id: string
          op: string
          prioritate: number
          product_id: string | null
          revendicat_pana: string | null
        }
        Insert: {
          abandonat_la?: string | null
          attempts?: number
          business_id: string
          created_at?: string
          generation?: number
          id?: string
          last_error?: string | null
          next_retry_at?: string | null
          offer_id: string
          op?: string
          prioritate?: number
          product_id?: string | null
          revendicat_pana?: string | null
        }
        Update: {
          abandonat_la?: string | null
          attempts?: number
          business_id?: string
          created_at?: string
          generation?: number
          id?: string
          last_error?: string | null
          next_retry_at?: string | null
          offer_id?: string
          op?: string
          prioritate?: number
          product_id?: string | null
          revendicat_pana?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "olx_sync_queue_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "olx_sync_queue_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      operatii_externe: {
        Row: {
          actualizat_la: string
          business_id: string | null
          cheie: string
          creat_la: string
          detalii: Json | null
          fel: string
          furnizor: string
          id: string
          incercari: number
          order_id: string | null
          order_number: string | null
          referinta_externa: string | null
          stare: string
          tinta_idempotenta: string | null
          ultima_eroare: string | null
        }
        Insert: {
          actualizat_la?: string
          business_id?: string | null
          cheie: string
          creat_la?: string
          detalii?: Json | null
          fel: string
          furnizor: string
          id?: string
          incercari?: number
          order_id?: string | null
          order_number?: string | null
          referinta_externa?: string | null
          stare?: string
          tinta_idempotenta?: string | null
          ultima_eroare?: string | null
        }
        Update: {
          actualizat_la?: string
          business_id?: string | null
          cheie?: string
          creat_la?: string
          detalii?: Json | null
          fel?: string
          furnizor?: string
          id?: string
          incercari?: number
          order_id?: string | null
          order_number?: string | null
          referinta_externa?: string | null
          stare?: string
          tinta_idempotenta?: string | null
          ultima_eroare?: string | null
        }
        Relationships: []
      }
      orders: {
        Row: {
          billing_company: Json | null
          business_id: string
          card_discount_amount: number
          cargus_awb_at: string | null
          cargus_awb_number: string | null
          cargus_confirmat_de: string | null
          cargus_confirmat_la: string | null
          cargus_service_name: string | null
          cargus_status: string | null
          cargus_status_at: string | null
          cargus_status_checked_at: string | null
          cod_discount_amount: number
          cod_fee_amount: number
          colete_awb_at: string | null
          colete_awb_number: string | null
          colete_order_id: string | null
          colete_status_at: string | null
          colete_status_checked_at: string | null
          colete_status_code: number | null
          colete_status_label: string | null
          colete_service_name: string | null
          colete_unique_id: string | null
          created_at: string
          curiera_awb_at: string | null
          curiera_awb_number: string | null
          curiera_evenimente_semnalate: Json | null
          curiera_partener: string | null
          curiera_partener_awb: string | null
          curiera_reference: string | null
          curiera_servicii_extra: string[] | null
          curiera_status_at: string | null
          curiera_status_checked_at: string | null
          curiera_status_code: string | null
          curiera_status_label: string | null
          customer_email: string | null
          customer_name: string
          customer_phone: string
          dhl_awb_at: string | null
          dhl_awb_number: string | null
          dhl_cost: number | null
          dhl_currency: string | null
          dhl_dispatch_confirmation: string | null
          dhl_local_product_code: string | null
          dhl_product_code: string | null
          dhl_product_name: string | null
          dhl_reference: string | null
          dhl_status_checked_at: string | null
          dhl_status_code: string | null
          dhl_tracking_url: string | null
          discount_amount: number
          discount_code: string | null
          discount_id: string | null
          discount_released_at: string | null
          discount_base: Json | null
          discount_use_id: string | null
          dpd_awb_at: string | null
          dpd_awb_number: string | null
          dpd_shipment_id: number | null
          dpd_status_checked_at: string | null
          dpd_status_code: number | null
          dpd_status_label: string | null
          ecolet_awb_at: string | null
          ecolet_awb_number: string | null
          ecolet_order_id: number | null
          ecolet_order_to_send_id: number | null
          ecolet_send_error: string | null
          ecolet_send_state: string | null
          ecolet_service_name: string | null
          ecolet_service_slug: string | null
          ecolet_status_checked_at: string | null
          ecolet_status_code: string | null
          epacket_awb_at: string | null
          epacket_awb_number: string | null
          epacket_curier: string | null
          epacket_reference: string | null
          epacket_status_at: string | null
          epacket_status_checked_at: string | null
          epacket_status_code: string | null
          epacket_status_label: string | null
          epacket_test: boolean | null
          epacket_tip_livrare: string | null
          fan_courier_awb_at: string | null
          fan_courier_awb_client_id: number | null
          fan_courier_awb_number: string | null
          fan_courier_cost: number | null
          fan_courier_status_checked_at: string | null
          fan_courier_status_code: string | null
          fan_courier_vat: number | null
          fedex_awb_at: string | null
          fedex_awb_number: string | null
          fedex_cost: number | null
          fedex_currency: string | null
          fedex_reference: string | null
          fedex_service_name: string | null
          fedex_service_type: string | null
          fedex_status_checked_at: string | null
          fedex_status_code: string | null
          fedex_tracking_url: string | null
          fgo_invoice_link: string | null
          fgo_invoice_number: string | null
          gls_awb_at: string | null
          gls_awb_number: string | null
          gls_evenimente_semnalate: Json | null
          gls_status_checked_at: string | null
          gls_status_code: string | null
          fgo_invoice_series: string | null
          fgo_storno_number: string | null
          fgo_storno_series: string | null
          facturis_invoice_key: string | null
          facturis_invoice_number: string | null
          facturis_invoice_series: string | null
          facturis_storno_key: string | null
          facturis_storno_number: string | null
          facturis_storno_series: string | null
          factureaza_invoice_key: string | null
          factureaza_invoice_number: string | null
          factureaza_invoice_series: string | null
          factureaza_storno_key: string | null
          factureaza_storno_number: string | null
          factureaza_storno_series: string | null
          easybill_invoice_key: string | null
          easybill_invoice_number: string | null
          easybill_invoice_series: string | null
          easybill_storno_key: string | null
          easybill_storno_number: string | null
          easybill_storno_series: string | null
          id: string
          innoship_awb_at: string | null
          innoship_awb_number: string | null
          innoship_cod_status_code: string | null
          innoship_courier_id: number | null
          innoship_courier_name: string | null
          innoship_option_id: string | null
          innoship_order_id: number | null
          innoship_service_id: number | null
          innoship_service_name: string | null
          innoship_status_checked_at: string | null
          innoship_status_code: string | null
          innoship_track_url: string | null
          internal_notes: string | null
          ingwebpay_order_id: string | null
          egenius_order_id: string | null
          gpwebpay_order_id: string | null
          ipay_order_id: string | null
          ipay_order_number: string | null
          netopia_ntp_id: string | null
          items: Json
          klarna_order_id: string | null
          klarna_session_id: string | null
          librapay_order: string | null
          notes: string | null
          oblio_invoice_link: string | null
          oblio_invoice_number: string | null
          oblio_invoice_series: string | null
          oblio_proforma_link: string | null
          oblio_proforma_number: string | null
          oblio_proforma_series: string | null
          oblio_storno_link: string | null
          oblio_storno_number: string | null
          oblio_storno_series: string | null
          offer_discount_amount: number
          order_number: string
          order_source: Json | null
          pallex_awb_at: string | null
          pallex_awb_number: string | null
          pallex_bordereau_id: number | null
          pallex_consignment_id: number | null
          pallex_status_checked_at: string | null
          pallex_status_id: string | null
          payment_method: string
          payment_status: string
          payu_order_id: string | null
          prices_include_vat: boolean | null
          posta_awb_at: string | null
          posta_evenimente_semnalate: Json | null
          packeta_address_id: string | null
          packeta_awb_at: string | null
          packeta_barcode: string | null
          packeta_courier_number: string | null
          packeta_external_tracking: string | null
          packeta_packet_id: string | null
          packeta_pickup_point: string | null
          packeta_status_checked_at: string | null
          packeta_status_code: number | null
          posta_awb_number: string | null
          posta_borderou_id: number | null
          posta_oficiu_id: string | null
          posta_status_checked_at: string | null
          posta_status_code: string | null
          revolut_order_id: string | null
          sameday_awb_at: string | null
          sameday_awb_cost: number | null
          sameday_awb_number: string | null
          sameday_locker_charge_code: string | null
          sameday_return_awb_at: string | null
          sameday_return_awb_number: string | null
          sameday_return_incheiat_la: string | null
          sameday_return_status_checked_at: string | null
          sameday_return_status_id: number | null
          sameday_return_status_label: string | null
          sameday_status_checked_at: string | null
          sameday_status_id: number | null
          sameday_status_label: string | null
          shipo_awb_at: string | null
          shipo_awb_number: string | null
          shipo_cost: number | null
          shipo_courier_name: string | null
          shipo_courier_slug: string | null
          shipo_expedition_id: number | null
          shipo_point_id: number | null
          shipo_point_name: string | null
          shipo_rate_id: number | null
          shipo_status_checked_at: string | null
          shipo_status_code: string | null
          shipo_tracking_url: string | null
          shipping_address: Json
          shipping_cost: number
          smartbill_estimate_number: string | null
          smartbill_estimate_series: string | null
          smartbill_estimate_url: string | null
          smartbill_invoice_number: string | null
          smartbill_invoice_series: string | null
          smartbill_invoice_url: string | null
          smartbill_storno_number: string | null
          smartbill_storno_series: string | null
          smartship_awb_at: string | null
          smartship_awb_number: string | null
          smartship_cost: number | null
          smartship_courier_id: number | null
          smartship_courier_name: string | null
          smartship_offer_ref: string | null
          smartship_offer_status: string | null
          smartship_own_contract: boolean | null
          smartship_pickup_code: string | null
          smartship_status_checked_at: string | null
          smartship_status_code: number | null
          smartship_tracking_url: string | null
          status: string
          stoc_eliberat_la: string | null
          stoc_marketplace_la: string | null
          stoc_rezervat: Json | null
          stripe_session_id: string | null
          subtotal: number
          total: number
          tracking_number: string | null
          updated_at: string
          ups_awb_at: string | null
          ups_awb_number: string | null
          ups_cost: number | null
          ups_currency: string | null
          ups_reference: string | null
          ups_service_code: string | null
          ups_service_name: string | null
          ups_status_checked_at: string | null
          ups_status_code: string | null
          ups_status_type: string | null
          ups_tracking_url: string | null
          vat_amount: number
          vat_rate: number
          viva_order_code: string | null
          woot_awb_at: string | null
          woot_awb_number: string | null
          woot_cod_status_id: number | null
          woot_cod_updated_at: string | null
          woot_cod_value: number | null
          woot_order_id: string | null
          woot_service_name: string | null
          woot_status_checked_at: string | null
          woot_status_id: number | null
          woot_status_label: string | null
        }
        Insert: {
          billing_company?: Json | null
          business_id: string
          card_discount_amount?: number
          cargus_awb_at?: string | null
          cargus_awb_number?: string | null
          cargus_confirmat_de?: string | null
          cargus_confirmat_la?: string | null
          cargus_service_name?: string | null
          cargus_status?: string | null
          cargus_status_at?: string | null
          cargus_status_checked_at?: string | null
          cod_discount_amount?: number
          cod_fee_amount?: number
          colete_awb_at?: string | null
          colete_awb_number?: string | null
          colete_order_id?: string | null
          colete_status_at?: string | null
          colete_status_checked_at?: string | null
          colete_status_code?: number | null
          colete_status_label?: string | null
          colete_service_name?: string | null
          colete_unique_id?: string | null
          created_at?: string
          curiera_awb_at?: string | null
          curiera_awb_number?: string | null
          curiera_evenimente_semnalate?: Json | null
          curiera_partener?: string | null
          curiera_partener_awb?: string | null
          curiera_reference?: string | null
          curiera_servicii_extra?: string[] | null
          curiera_status_at?: string | null
          curiera_status_checked_at?: string | null
          curiera_status_code?: string | null
          curiera_status_label?: string | null
          customer_email?: string | null
          customer_name: string
          customer_phone: string
          dhl_awb_at?: string | null
          dhl_awb_number?: string | null
          dhl_cost?: number | null
          dhl_currency?: string | null
          dhl_dispatch_confirmation?: string | null
          dhl_local_product_code?: string | null
          dhl_product_code?: string | null
          dhl_product_name?: string | null
          dhl_reference?: string | null
          dhl_status_checked_at?: string | null
          dhl_status_code?: string | null
          dhl_tracking_url?: string | null
          discount_amount?: number
          discount_code?: string | null
          discount_id?: string | null
          discount_released_at?: string | null
          discount_base?: Json | null
          discount_use_id?: string | null
          dpd_awb_at?: string | null
          dpd_awb_number?: string | null
          dpd_shipment_id?: number | null
          dpd_status_checked_at?: string | null
          dpd_status_code?: number | null
          dpd_status_label?: string | null
          ecolet_awb_at?: string | null
          ecolet_awb_number?: string | null
          ecolet_order_id?: number | null
          ecolet_order_to_send_id?: number | null
          ecolet_send_error?: string | null
          ecolet_send_state?: string | null
          ecolet_service_name?: string | null
          ecolet_service_slug?: string | null
          ecolet_status_checked_at?: string | null
          ecolet_status_code?: string | null
          epacket_awb_at?: string | null
          epacket_awb_number?: string | null
          epacket_curier?: string | null
          epacket_reference?: string | null
          epacket_status_at?: string | null
          epacket_status_checked_at?: string | null
          epacket_status_code?: string | null
          epacket_status_label?: string | null
          epacket_test?: boolean | null
          epacket_tip_livrare?: string | null
          fan_courier_awb_at?: string | null
          fan_courier_awb_client_id?: number | null
          fan_courier_awb_number?: string | null
          fan_courier_cost?: number | null
          fan_courier_status_checked_at?: string | null
          fan_courier_status_code?: string | null
          fan_courier_vat?: number | null
          fedex_awb_at?: string | null
          fedex_awb_number?: string | null
          fedex_cost?: number | null
          fedex_currency?: string | null
          fedex_reference?: string | null
          fedex_service_name?: string | null
          fedex_service_type?: string | null
          fedex_status_checked_at?: string | null
          fedex_status_code?: string | null
          fedex_tracking_url?: string | null
          fgo_invoice_link?: string | null
          fgo_invoice_number?: string | null
          gls_awb_at?: string | null
          gls_awb_number?: string | null
          gls_evenimente_semnalate?: Json | null
          gls_status_checked_at?: string | null
          gls_status_code?: string | null
          fgo_invoice_series?: string | null
          fgo_storno_number?: string | null
          fgo_storno_series?: string | null
          facturis_invoice_key?: string | null
          facturis_invoice_number?: string | null
          facturis_invoice_series?: string | null
          facturis_storno_key?: string | null
          facturis_storno_number?: string | null
          facturis_storno_series?: string | null
          factureaza_invoice_key?: string | null
          factureaza_invoice_number?: string | null
          factureaza_invoice_series?: string | null
          factureaza_storno_key?: string | null
          factureaza_storno_number?: string | null
          factureaza_storno_series?: string | null
          easybill_invoice_key?: string | null
          easybill_invoice_number?: string | null
          easybill_invoice_series?: string | null
          easybill_storno_key?: string | null
          easybill_storno_number?: string | null
          easybill_storno_series?: string | null
          id?: string
          innoship_awb_at?: string | null
          innoship_awb_number?: string | null
          innoship_cod_status_code?: string | null
          innoship_courier_id?: number | null
          innoship_courier_name?: string | null
          innoship_option_id?: string | null
          innoship_order_id?: number | null
          innoship_service_id?: number | null
          innoship_service_name?: string | null
          innoship_status_checked_at?: string | null
          innoship_status_code?: string | null
          innoship_track_url?: string | null
          internal_notes?: string | null
          ingwebpay_order_id?: string | null
          egenius_order_id?: string | null
          gpwebpay_order_id?: string | null
          ipay_order_id?: string | null
          ipay_order_number?: string | null
          netopia_ntp_id?: string | null
          items: Json
          klarna_order_id?: string | null
          klarna_session_id?: string | null
          librapay_order?: string | null
          notes?: string | null
          oblio_invoice_link?: string | null
          oblio_invoice_number?: string | null
          oblio_invoice_series?: string | null
          oblio_proforma_link?: string | null
          oblio_proforma_number?: string | null
          oblio_proforma_series?: string | null
          oblio_storno_link?: string | null
          oblio_storno_number?: string | null
          oblio_storno_series?: string | null
          offer_discount_amount?: number
          order_number: string
          order_source?: Json | null
          pallex_awb_at?: string | null
          pallex_awb_number?: string | null
          pallex_bordereau_id?: number | null
          pallex_consignment_id?: number | null
          pallex_status_checked_at?: string | null
          pallex_status_id?: string | null
          payment_method?: string
          payment_status?: string
          payu_order_id?: string | null
          prices_include_vat?: boolean | null
          posta_awb_at?: string | null
          posta_evenimente_semnalate?: Json | null
          packeta_address_id?: string | null
          packeta_awb_at?: string | null
          packeta_barcode?: string | null
          packeta_courier_number?: string | null
          packeta_external_tracking?: string | null
          packeta_packet_id?: string | null
          packeta_pickup_point?: string | null
          packeta_status_checked_at?: string | null
          packeta_status_code?: number | null
          posta_awb_number?: string | null
          posta_borderou_id?: number | null
          posta_oficiu_id?: string | null
          posta_status_checked_at?: string | null
          posta_status_code?: string | null
          revolut_order_id?: string | null
          sameday_awb_at?: string | null
          sameday_awb_cost?: number | null
          sameday_awb_number?: string | null
          sameday_locker_charge_code?: string | null
          sameday_return_awb_at?: string | null
          sameday_return_awb_number?: string | null
          sameday_return_incheiat_la?: string | null
          sameday_return_status_checked_at?: string | null
          sameday_return_status_id?: number | null
          sameday_return_status_label?: string | null
          sameday_status_checked_at?: string | null
          sameday_status_id?: number | null
          sameday_status_label?: string | null
          shipo_awb_at?: string | null
          shipo_awb_number?: string | null
          shipo_cost?: number | null
          shipo_courier_name?: string | null
          shipo_courier_slug?: string | null
          shipo_expedition_id?: number | null
          shipo_point_id?: number | null
          shipo_point_name?: string | null
          shipo_rate_id?: number | null
          shipo_status_checked_at?: string | null
          shipo_status_code?: string | null
          shipo_tracking_url?: string | null
          shipping_address: Json
          shipping_cost?: number
          smartbill_estimate_number?: string | null
          smartbill_estimate_series?: string | null
          smartbill_estimate_url?: string | null
          smartbill_invoice_number?: string | null
          smartbill_invoice_series?: string | null
          smartbill_invoice_url?: string | null
          smartbill_storno_number?: string | null
          smartbill_storno_series?: string | null
          smartship_awb_at?: string | null
          smartship_awb_number?: string | null
          smartship_cost?: number | null
          smartship_courier_id?: number | null
          smartship_courier_name?: string | null
          smartship_offer_ref?: string | null
          smartship_offer_status?: string | null
          smartship_own_contract?: boolean | null
          smartship_pickup_code?: string | null
          smartship_status_checked_at?: string | null
          smartship_status_code?: number | null
          smartship_tracking_url?: string | null
          status?: string
          stoc_eliberat_la?: string | null
          stoc_marketplace_la?: string | null
          stoc_rezervat?: Json | null
          stripe_session_id?: string | null
          subtotal: number
          total: number
          tracking_number?: string | null
          updated_at?: string
          ups_awb_at?: string | null
          ups_awb_number?: string | null
          ups_cost?: number | null
          ups_currency?: string | null
          ups_reference?: string | null
          ups_service_code?: string | null
          ups_service_name?: string | null
          ups_status_checked_at?: string | null
          ups_status_code?: string | null
          ups_status_type?: string | null
          ups_tracking_url?: string | null
          vat_amount?: number
          vat_rate?: number
          viva_order_code?: string | null
          woot_awb_at?: string | null
          woot_awb_number?: string | null
          woot_cod_status_id?: number | null
          woot_cod_updated_at?: string | null
          woot_cod_value?: number | null
          woot_order_id?: string | null
          woot_service_name?: string | null
          woot_status_checked_at?: string | null
          woot_status_id?: number | null
          woot_status_label?: string | null
        }
        Update: {
          billing_company?: Json | null
          business_id?: string
          card_discount_amount?: number
          cargus_awb_at?: string | null
          cargus_awb_number?: string | null
          cargus_confirmat_de?: string | null
          cargus_confirmat_la?: string | null
          cargus_service_name?: string | null
          cargus_status?: string | null
          cargus_status_at?: string | null
          cargus_status_checked_at?: string | null
          cod_discount_amount?: number
          cod_fee_amount?: number
          colete_awb_at?: string | null
          colete_awb_number?: string | null
          colete_order_id?: string | null
          colete_status_at?: string | null
          colete_status_checked_at?: string | null
          colete_status_code?: number | null
          colete_status_label?: string | null
          colete_service_name?: string | null
          colete_unique_id?: string | null
          created_at?: string
          curiera_awb_at?: string | null
          curiera_awb_number?: string | null
          curiera_evenimente_semnalate?: Json | null
          curiera_partener?: string | null
          curiera_partener_awb?: string | null
          curiera_reference?: string | null
          curiera_servicii_extra?: string[] | null
          curiera_status_at?: string | null
          curiera_status_checked_at?: string | null
          curiera_status_code?: string | null
          curiera_status_label?: string | null
          customer_email?: string | null
          customer_name?: string
          customer_phone?: string
          dhl_awb_at?: string | null
          dhl_awb_number?: string | null
          dhl_cost?: number | null
          dhl_currency?: string | null
          dhl_dispatch_confirmation?: string | null
          dhl_local_product_code?: string | null
          dhl_product_code?: string | null
          dhl_product_name?: string | null
          dhl_reference?: string | null
          dhl_status_checked_at?: string | null
          dhl_status_code?: string | null
          dhl_tracking_url?: string | null
          discount_amount?: number
          discount_code?: string | null
          discount_id?: string | null
          discount_released_at?: string | null
          discount_base?: Json | null
          discount_use_id?: string | null
          dpd_awb_at?: string | null
          dpd_awb_number?: string | null
          dpd_shipment_id?: number | null
          dpd_status_checked_at?: string | null
          dpd_status_code?: number | null
          dpd_status_label?: string | null
          ecolet_awb_at?: string | null
          ecolet_awb_number?: string | null
          ecolet_order_id?: number | null
          ecolet_order_to_send_id?: number | null
          ecolet_send_error?: string | null
          ecolet_send_state?: string | null
          ecolet_service_name?: string | null
          ecolet_service_slug?: string | null
          ecolet_status_checked_at?: string | null
          ecolet_status_code?: string | null
          epacket_awb_at?: string | null
          epacket_awb_number?: string | null
          epacket_curier?: string | null
          epacket_reference?: string | null
          epacket_status_at?: string | null
          epacket_status_checked_at?: string | null
          epacket_status_code?: string | null
          epacket_status_label?: string | null
          epacket_test?: boolean | null
          epacket_tip_livrare?: string | null
          fan_courier_awb_at?: string | null
          fan_courier_awb_client_id?: number | null
          fan_courier_awb_number?: string | null
          fan_courier_cost?: number | null
          fan_courier_status_checked_at?: string | null
          fan_courier_status_code?: string | null
          fan_courier_vat?: number | null
          fedex_awb_at?: string | null
          fedex_awb_number?: string | null
          fedex_cost?: number | null
          fedex_currency?: string | null
          fedex_reference?: string | null
          fedex_service_name?: string | null
          fedex_service_type?: string | null
          fedex_status_checked_at?: string | null
          fedex_status_code?: string | null
          fedex_tracking_url?: string | null
          fgo_invoice_link?: string | null
          fgo_invoice_number?: string | null
          gls_awb_at?: string | null
          gls_awb_number?: string | null
          gls_evenimente_semnalate?: Json | null
          gls_status_checked_at?: string | null
          gls_status_code?: string | null
          fgo_invoice_series?: string | null
          fgo_storno_number?: string | null
          fgo_storno_series?: string | null
          facturis_invoice_key?: string | null
          facturis_invoice_number?: string | null
          facturis_invoice_series?: string | null
          facturis_storno_key?: string | null
          facturis_storno_number?: string | null
          facturis_storno_series?: string | null
          factureaza_invoice_key?: string | null
          factureaza_invoice_number?: string | null
          factureaza_invoice_series?: string | null
          factureaza_storno_key?: string | null
          factureaza_storno_number?: string | null
          factureaza_storno_series?: string | null
          easybill_invoice_key?: string | null
          easybill_invoice_number?: string | null
          easybill_invoice_series?: string | null
          easybill_storno_key?: string | null
          easybill_storno_number?: string | null
          easybill_storno_series?: string | null
          id?: string
          innoship_awb_at?: string | null
          innoship_awb_number?: string | null
          innoship_cod_status_code?: string | null
          innoship_courier_id?: number | null
          innoship_courier_name?: string | null
          innoship_option_id?: string | null
          innoship_order_id?: number | null
          innoship_service_id?: number | null
          innoship_service_name?: string | null
          innoship_status_checked_at?: string | null
          innoship_status_code?: string | null
          innoship_track_url?: string | null
          internal_notes?: string | null
          ingwebpay_order_id?: string | null
          egenius_order_id?: string | null
          gpwebpay_order_id?: string | null
          ipay_order_id?: string | null
          ipay_order_number?: string | null
          netopia_ntp_id?: string | null
          items?: Json
          klarna_order_id?: string | null
          klarna_session_id?: string | null
          librapay_order?: string | null
          notes?: string | null
          oblio_invoice_link?: string | null
          oblio_invoice_number?: string | null
          oblio_invoice_series?: string | null
          oblio_proforma_link?: string | null
          oblio_proforma_number?: string | null
          oblio_proforma_series?: string | null
          oblio_storno_link?: string | null
          oblio_storno_number?: string | null
          oblio_storno_series?: string | null
          offer_discount_amount?: number
          order_number?: string
          order_source?: Json | null
          pallex_awb_at?: string | null
          pallex_awb_number?: string | null
          pallex_bordereau_id?: number | null
          pallex_consignment_id?: number | null
          pallex_status_checked_at?: string | null
          pallex_status_id?: string | null
          payment_method?: string
          payment_status?: string
          payu_order_id?: string | null
          prices_include_vat?: boolean | null
          posta_awb_at?: string | null
          posta_evenimente_semnalate?: Json | null
          packeta_address_id?: string | null
          packeta_awb_at?: string | null
          packeta_barcode?: string | null
          packeta_courier_number?: string | null
          packeta_external_tracking?: string | null
          packeta_packet_id?: string | null
          packeta_pickup_point?: string | null
          packeta_status_checked_at?: string | null
          packeta_status_code?: number | null
          posta_awb_number?: string | null
          posta_borderou_id?: number | null
          posta_oficiu_id?: string | null
          posta_status_checked_at?: string | null
          posta_status_code?: string | null
          revolut_order_id?: string | null
          sameday_awb_at?: string | null
          sameday_awb_cost?: number | null
          sameday_awb_number?: string | null
          sameday_locker_charge_code?: string | null
          sameday_return_awb_at?: string | null
          sameday_return_awb_number?: string | null
          sameday_return_incheiat_la?: string | null
          sameday_return_status_checked_at?: string | null
          sameday_return_status_id?: number | null
          sameday_return_status_label?: string | null
          sameday_status_checked_at?: string | null
          sameday_status_id?: number | null
          sameday_status_label?: string | null
          shipo_awb_at?: string | null
          shipo_awb_number?: string | null
          shipo_cost?: number | null
          shipo_courier_name?: string | null
          shipo_courier_slug?: string | null
          shipo_expedition_id?: number | null
          shipo_point_id?: number | null
          shipo_point_name?: string | null
          shipo_rate_id?: number | null
          shipo_status_checked_at?: string | null
          shipo_status_code?: string | null
          shipo_tracking_url?: string | null
          shipping_address?: Json
          shipping_cost?: number
          smartbill_estimate_number?: string | null
          smartbill_estimate_series?: string | null
          smartbill_estimate_url?: string | null
          smartbill_invoice_number?: string | null
          smartbill_invoice_series?: string | null
          smartbill_invoice_url?: string | null
          smartbill_storno_number?: string | null
          smartbill_storno_series?: string | null
          smartship_awb_at?: string | null
          smartship_awb_number?: string | null
          smartship_cost?: number | null
          smartship_courier_id?: number | null
          smartship_courier_name?: string | null
          smartship_offer_ref?: string | null
          smartship_offer_status?: string | null
          smartship_own_contract?: boolean | null
          smartship_pickup_code?: string | null
          smartship_status_checked_at?: string | null
          smartship_status_code?: number | null
          smartship_tracking_url?: string | null
          status?: string
          stoc_eliberat_la?: string | null
          stoc_marketplace_la?: string | null
          stoc_rezervat?: Json | null
          stripe_session_id?: string | null
          subtotal?: number
          total?: number
          tracking_number?: string | null
          updated_at?: string
          ups_awb_at?: string | null
          ups_awb_number?: string | null
          ups_cost?: number | null
          ups_currency?: string | null
          ups_reference?: string | null
          ups_service_code?: string | null
          ups_service_name?: string | null
          ups_status_checked_at?: string | null
          ups_status_code?: string | null
          ups_status_type?: string | null
          ups_tracking_url?: string | null
          vat_amount?: number
          vat_rate?: number
          viva_order_code?: string | null
          woot_awb_at?: string | null
          woot_awb_number?: string | null
          woot_cod_status_id?: number | null
          woot_cod_updated_at?: string | null
          woot_cod_value?: number | null
          woot_order_id?: string | null
          woot_service_name?: string | null
          woot_status_checked_at?: string | null
          woot_status_id?: number | null
          woot_status_label?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "orders_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_discount_id_fkey"
            columns: ["discount_id"]
            isOneToOne: false
            referencedRelation: "discounts"
            referencedColumns: ["id"]
          },
        ]
      }
      page_form_submissions: {
        Row: {
          block_id: string | null
          business_id: string
          created_at: string
          data: Json
          form_id: string | null
          id: string
          is_read: boolean
          page_id: string | null
        }
        Insert: {
          block_id?: string | null
          business_id: string
          created_at?: string
          data?: Json
          form_id?: string | null
          id?: string
          is_read?: boolean
          page_id?: string | null
        }
        Update: {
          block_id?: string | null
          business_id?: string
          created_at?: string
          data?: Json
          form_id?: string | null
          id?: string
          is_read?: boolean
          page_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "page_form_submissions_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "page_form_submissions_form_id_fkey"
            columns: ["form_id"]
            isOneToOne: false
            referencedRelation: "forms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "page_form_submissions_page_id_fkey"
            columns: ["page_id"]
            isOneToOne: false
            referencedRelation: "custom_pages"
            referencedColumns: ["id"]
          },
        ]
      }
      payu_plati: {
        Row: {
          adresa_plata: string | null
          anulare_ceruta_la: string | null
          business_id: string
          captura_ceruta_la: string | null
          created_at: string
          ext_order_id: string
          id: string
          interogata_la: string | null
          istoric: Json
          mediu: string
          moneda: string
          motiv: string | null
          order_id: string | null
          order_number: string
          payu_order_id: string | null
          pos_id: string
          rambursat_bani: number
          stare: string
          status_payu: string | null
          suma_bani: number
          ultima_notificare_la: string | null
          updated_at: string
          valabila_pana: string | null
        }
        Insert: {
          adresa_plata?: string | null
          anulare_ceruta_la?: string | null
          business_id: string
          captura_ceruta_la?: string | null
          created_at?: string
          ext_order_id: string
          id?: string
          interogata_la?: string | null
          istoric?: Json
          mediu: string
          moneda?: string
          motiv?: string | null
          order_id?: string | null
          order_number: string
          payu_order_id?: string | null
          pos_id: string
          rambursat_bani?: number
          stare?: string
          status_payu?: string | null
          suma_bani: number
          ultima_notificare_la?: string | null
          updated_at?: string
          valabila_pana?: string | null
        }
        Update: {
          adresa_plata?: string | null
          anulare_ceruta_la?: string | null
          business_id?: string
          captura_ceruta_la?: string | null
          created_at?: string
          ext_order_id?: string
          id?: string
          interogata_la?: string | null
          istoric?: Json
          mediu?: string
          moneda?: string
          motiv?: string | null
          order_id?: string | null
          order_number?: string
          payu_order_id?: string | null
          pos_id?: string
          rambursat_bani?: number
          stare?: string
          status_payu?: string | null
          suma_bani?: number
          ultima_notificare_la?: string | null
          updated_at?: string
          valabila_pana?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "payu_plati_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payu_plati_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      pepita_articole: {
        /* ⚠ `product_id` e `null` cand produsul a fost STERS din Edinio: cheia straina e
           `on delete set null`, iar randul ramane fiindca articolul a ramas la Pepita. */
        Row: {
          articol_id: string
          business_id: string
          combinatie: string
          creat_la: string
          id: string
          pret_taiat_trimis: number | null
          pret_vitrina_trimis: number | null
          product_id: string | null
        }
        Insert: {
          articol_id: string
          business_id: string
          combinatie?: string
          creat_la?: string
          id?: string
          pret_taiat_trimis?: number | null
          pret_vitrina_trimis?: number | null
          product_id?: string | null
        }
        Update: {
          articol_id?: string
          business_id?: string
          combinatie?: string
          creat_la?: string
          id?: string
          pret_taiat_trimis?: number | null
          pret_vitrina_trimis?: number | null
          product_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "pepita_articole_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pepita_articole_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      pepita_chei: {
        Row: {
          amprenta: string
          business_id: string
          creat_la: string
          fel: string
          id: string
          revocat_la: string | null
          ultima_folosire: string | null
        }
        Insert: {
          amprenta: string
          business_id: string
          creat_la?: string
          fel: string
          id?: string
          revocat_la?: string | null
          ultima_folosire?: string | null
        }
        Update: {
          amprenta?: string
          business_id?: string
          creat_la?: string
          fel?: string
          id?: string
          revocat_la?: string | null
          ultima_folosire?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "pepita_chei_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      pepita_comenzi: {
        Row: {
          business_id: string
          eticheta_la: string | null
          eticheta_sha256: string | null
          eticheta_stare: string | null
          external_order_id: string
          id: string
          incercari: number
          motiv: string | null
          order_id: string | null
          origine: string | null
          prelucrat_la: string | null
          primit_la: string
          rezumat: Json
          stare: string
          ultima_eroare: string | null
        }
        Insert: {
          business_id: string
          eticheta_la?: string | null
          eticheta_sha256?: string | null
          eticheta_stare?: string | null
          external_order_id: string
          id?: string
          incercari?: number
          motiv?: string | null
          order_id?: string | null
          origine?: string | null
          prelucrat_la?: string | null
          primit_la?: string
          rezumat?: Json
          stare?: string
          ultima_eroare?: string | null
        }
        Update: {
          business_id?: string
          eticheta_la?: string | null
          eticheta_sha256?: string | null
          eticheta_stare?: string | null
          external_order_id?: string
          id?: string
          incercari?: number
          motiv?: string | null
          order_id?: string | null
          origine?: string | null
          prelucrat_la?: string | null
          primit_la?: string
          rezumat?: Json
          stare?: string
          ultima_eroare?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "pepita_comenzi_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pepita_comenzi_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      pepita_listari: {
        Row: {
          actualizat_la: string
          business_id: string
          creat_la: string
          id: string
          inclus: boolean
          pret_override: number | null
          product_id: string
          safety_stock: number | null
        }
        Insert: {
          actualizat_la?: string
          business_id: string
          creat_la?: string
          id?: string
          inclus?: boolean
          pret_override?: number | null
          product_id: string
          safety_stock?: number | null
        }
        Update: {
          actualizat_la?: string
          business_id?: string
          creat_la?: string
          id?: string
          inclus?: boolean
          pret_override?: number | null
          product_id?: string
          safety_stock?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "pepita_listari_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pepita_listari_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_settings: {
        Row: {
          key: string
          updated_at: string
          updated_by: string | null
          value: Json
        }
        Insert: {
          key: string
          updated_at?: string
          updated_by?: string | null
          value?: Json
        }
        Update: {
          key?: string
          updated_at?: string
          updated_by?: string | null
          value?: Json
        }
        Relationships: []
      }
      posta_plaja: {
        Row: {
          business_id: string
          cifre: number
          created_at: string
          de_la: number
          pana_la: number
          prefix: string
          updated_at: string
          urmator: number
        }
        Insert: {
          business_id: string
          cifre?: number
          created_at?: string
          de_la: number
          pana_la: number
          prefix?: string
          updated_at?: string
          urmator: number
        }
        Update: {
          business_id?: string
          cifre?: number
          created_at?: string
          de_la?: number
          pana_la?: number
          prefix?: string
          updated_at?: string
          urmator?: number
        }
        Relationships: [
          {
            foreignKeyName: "posta_plaja_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: true
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      product_import_rows: {
        Row: {
          business_id: string
          error: string | null
          external_id: string | null
          id: string
          images_done: boolean
          import_id: string
          parsed: Json | null
          product_id: string | null
          row_index: number
          status: string
        }
        Insert: {
          business_id: string
          error?: string | null
          external_id?: string | null
          id?: string
          images_done?: boolean
          import_id: string
          parsed?: Json | null
          product_id?: string | null
          row_index: number
          status?: string
        }
        Update: {
          business_id?: string
          error?: string | null
          external_id?: string | null
          id?: string
          images_done?: boolean
          import_id?: string
          parsed?: Json | null
          product_id?: string | null
          row_index?: number
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_import_rows_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_import_rows_import_id_fkey"
            columns: ["import_id"]
            isOneToOne: false
            referencedRelation: "product_imports"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_import_rows_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      product_imports: {
        Row: {
          business_id: string
          created_at: string
          error: string | null
          error_report_url: string | null
          file_name: string | null
          file_url: string | null
          finished_at: string | null
          id: string
          mapping: Json
          options: Json
          source: string
          started_at: string | null
          status: string
          totals: Json
          updated_at: string
          user_id: string | null
        }
        Insert: {
          business_id: string
          created_at?: string
          error?: string | null
          error_report_url?: string | null
          file_name?: string | null
          file_url?: string | null
          finished_at?: string | null
          id?: string
          mapping?: Json
          options?: Json
          source: string
          started_at?: string | null
          status?: string
          totals?: Json
          updated_at?: string
          user_id?: string | null
        }
        Update: {
          business_id?: string
          created_at?: string
          error?: string | null
          error_report_url?: string | null
          file_name?: string | null
          file_url?: string | null
          finished_at?: string | null
          id?: string
          mapping?: Json
          options?: Json
          source?: string
          started_at?: string | null
          status?: string
          totals?: Json
          updated_at?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "product_imports_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      products: {
        Row: {
          business_id: string
          category: string | null
          compare_at_price: number | null
          created_at: string
          description: string | null
          external_id: string | null
          id: string
          images: Json
          is_active: boolean
          import_row_id: string | null
          is_bundle: boolean
          is_featured: boolean
          name: string
          page_sections: Json
          price: number
          shipping_class: string | null
          sku: string | null
          slug: string | null
          sort_order: number
          source: string | null
          stock_quantity: number | null
          tags: Json
          track_inventory: boolean
          updated_at: string
          weight_grams: number | null
        }
        Insert: {
          business_id: string
          category?: string | null
          compare_at_price?: number | null
          created_at?: string
          description?: string | null
          external_id?: string | null
          id?: string
          images?: Json
          is_active?: boolean
          import_row_id?: string | null
          is_bundle?: boolean
          is_featured?: boolean
          name: string
          page_sections?: Json
          price: number
          shipping_class?: string | null
          sku?: string | null
          slug?: string | null
          sort_order?: number
          source?: string | null
          stock_quantity?: number | null
          tags?: Json
          track_inventory?: boolean
          updated_at?: string
          weight_grams?: number | null
        }
        Update: {
          business_id?: string
          category?: string | null
          compare_at_price?: number | null
          created_at?: string
          description?: string | null
          external_id?: string | null
          id?: string
          images?: Json
          is_active?: boolean
          import_row_id?: string | null
          is_bundle?: boolean
          is_featured?: boolean
          name?: string
          page_sections?: Json
          price?: number
          shipping_class?: string | null
          sku?: string | null
          slug?: string | null
          sort_order?: number
          source?: string | null
          stock_quantity?: number | null
          tags?: Json
          track_inventory?: boolean
          updated_at?: string
          weight_grams?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "products_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      rate_limits: {
        Row: {
          actualizat_la: string
          blocat_pana: string | null
          cheie: string
          fereastra_start: string
          lovituri: number
        }
        Insert: {
          actualizat_la?: string
          blocat_pana?: string | null
          cheie: string
          fereastra_start?: string
          lovituri?: number
        }
        Update: {
          actualizat_la?: string
          blocat_pana?: string | null
          cheie?: string
          fereastra_start?: string
          lovituri?: number
        }
        Relationships: []
      }
      recenzii_produse: {
        Row: {
          autor: string
          ascunsa: boolean
          business_id: string
          creat_la: string
          data_recenzie: string | null
          email: string | null
          id: number
          id_extern: string
          media: Json
          nota: number
          product_id: string
          sursa: string
          text: string
        }
        Insert: {
          autor?: string
          ascunsa?: boolean
          business_id: string
          creat_la?: string
          data_recenzie?: string | null
          email?: string | null
          id?: number
          id_extern: string
          media?: Json
          nota: number
          product_id: string
          sursa?: string
          text?: string
        }
        Update: {
          autor?: string
          ascunsa?: boolean
          business_id?: string
          creat_la?: string
          data_recenzie?: string | null
          email?: string | null
          id?: number
          id_extern?: string
          media?: Json
          nota?: number
          product_id?: string
          sursa?: string
          text?: string
        }
        Relationships: [
          {
            foreignKeyName: "recenzii_produse_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recenzii_produse_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      recovery_optout: {
        Row: {
          business_id: string
          created_at: string
          email: string | null
          phone: string | null
          motiv: string
          id: string
        }
        Insert: {
          business_id: string
          created_at?: string
          email?: string | null
          phone?: string | null
          motiv?: string
          id?: string
        }
        Update: {
          business_id?: string
          created_at?: string
          email?: string | null
          phone?: string | null
          motiv?: string
          id?: string
        }
        Relationships: [
          {
            foreignKeyName: "recovery_optout_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      recovery_sends: {
        Row: {
          business_id: string
          canal: string
          cart_id: string
          cheie: string
          comanda_id: string | null
          confirmat: boolean
          deschis_la: string | null
          id: string
          pas: number | null
          sursa: string
          trimis_la: string
        }
        Insert: {
          business_id: string
          canal: string
          cart_id: string
          cheie: string
          comanda_id?: string | null
          confirmat?: boolean
          deschis_la?: string | null
          id?: string
          pas?: number | null
          sursa: string
          trimis_la?: string
        }
        Update: {
          business_id?: string
          canal?: string
          cart_id?: string
          cheie?: string
          comanda_id?: string | null
          confirmat?: boolean
          deschis_la?: string | null
          id?: string
          pas?: number | null
          sursa?: string
          trimis_la?: string
        }
        Relationships: [
          {
            foreignKeyName: "recovery_sends_comanda_id_fkey"
            columns: ["comanda_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recovery_sends_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recovery_sends_cart_id_fkey"
            columns: ["cart_id"]
            isOneToOne: false
            referencedRelation: "abandoned_carts"
            referencedColumns: ["id"]
          },
        ]
      }
      return_requests: {
        Row: {
          business_id: string
          created_at: string
          customer_email: string | null
          customer_name: string | null
          customer_phone: string | null
          id: string
          is_read: boolean
          items: Json
          order_id: string | null
          order_number: string
          reason: string | null
          refund_iban: string | null
          refund_method: string | null
          status: string
          updated_at: string
        }
        Insert: {
          business_id: string
          created_at?: string
          customer_email?: string | null
          customer_name?: string | null
          customer_phone?: string | null
          id?: string
          is_read?: boolean
          items?: Json
          order_id?: string | null
          order_number: string
          reason?: string | null
          refund_iban?: string | null
          refund_method?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          business_id?: string
          created_at?: string
          customer_email?: string | null
          customer_name?: string | null
          customer_phone?: string | null
          id?: string
          is_read?: boolean
          items?: Json
          order_id?: string | null
          order_number?: string
          reason?: string | null
          refund_iban?: string | null
          refund_method?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "return_requests_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "return_requests_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      /* ⚠ `session_id`, `visitor_id`, `path` si `product_id` sunt adaugate de
         `migrations/2026-09-20-analitice-sesiuni.sql` si scrise aici de mana, pana la
         urmatoarea regenerare a tipurilor. Nota sta AFARA din blocul `Row`: inauntru,
         ea rupe cititorul din `coloanele-scrise-exista.test.ts`, care cere randuri de
         coloane fara intrerupere. */
      roluri_magazin: {
        Row: {
          business_id: string | null
          cheie: string | null
          created_at: string
          descriere: string
          id: string
          nume: string
          permisiuni: string[]
          updated_at: string
        }
        Insert: {
          business_id?: string | null
          cheie?: string | null
          created_at?: string
          descriere?: string
          id?: string
          nume: string
          permisiuni?: string[]
          updated_at?: string
        }
        Update: {
          business_id?: string | null
          cheie?: string | null
          created_at?: string
          descriere?: string
          id?: string
          nume?: string
          permisiuni?: string[]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "roluri_magazin_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      saga_exporturi: {
        Row: {
          business_id: string
          casa: string
          cheie: string
          cod_http: number | null
          creat_la: string
          data_document: string | null
          fisier: string | null
          id: string
          import_automat: boolean
          mesaj: string | null
          numar: string
          order_id: string | null
          raport: string | null
          serie: string
          stare: string
          sursa: string
          tip: string
          total: number | null
        }
        Insert: {
          business_id: string
          casa: string
          cheie: string
          cod_http?: number | null
          creat_la?: string
          data_document?: string | null
          fisier?: string | null
          id?: string
          import_automat?: boolean
          mesaj?: string | null
          numar: string
          order_id?: string | null
          raport?: string | null
          serie?: string
          stare: string
          sursa: string
          tip: string
          total?: number | null
        }
        Update: {
          business_id?: string
          casa?: string
          cheie?: string
          cod_http?: number | null
          creat_la?: string
          data_document?: string | null
          fisier?: string | null
          id?: string
          import_automat?: boolean
          mesaj?: string | null
          numar?: string
          order_id?: string | null
          raport?: string | null
          serie?: string
          stare?: string
          sursa?: string
          tip?: string
          total?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "saga_exporturi_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "saga_exporturi_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      site_analytics: {
        Row: {
          business_id: string
          country: string | null
          created_at: string
          device: string | null
          event_type: string
          id: string
          metadata: Json
          referrer: string | null
          source: string | null
          session_id: string | null
          visitor_id: string | null
          path: string | null
          product_id: string | null
          valoare: number | null
        }
        Insert: {
          business_id: string
          country?: string | null
          created_at?: string
          device?: string | null
          event_type: string
          id?: string
          metadata?: Json
          referrer?: string | null
          source?: string | null
          session_id?: string | null
          visitor_id?: string | null
          path?: string | null
          product_id?: string | null
          valoare?: number | null
        }
        Update: {
          business_id?: string
          country?: string | null
          created_at?: string
          device?: string | null
          event_type?: string
          id?: string
          metadata?: Json
          referrer?: string | null
          source?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "site_analytics_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      sms_campaign_destinatari: {
        Row: {
          business_id: string
          campaign_id: string
          eroare: string | null
          id: number
          luat_la: string | null
          prenume: string | null
          stare: string
          telefon: string
          trimis_la: string | null
        }
        Insert: {
          business_id: string
          campaign_id: string
          eroare?: string | null
          id?: never
          luat_la?: string | null
          prenume?: string | null
          stare?: string
          telefon: string
          trimis_la?: string | null
        }
        Update: {
          business_id?: string
          campaign_id?: string
          eroare?: string | null
          id?: never
          luat_la?: string | null
          prenume?: string | null
          stare?: string
          telefon?: string
          trimis_la?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "sms_campaign_destinatari_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sms_campaign_destinatari_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "sms_campaigns"
            referencedColumns: ["id"]
          },
        ]
      }
      sms_campaigns: {
        Row: {
          business_id: string
          created_at: string
          failed_count: number
          filters: Json | null
          id: string
          message: string
          recipient_count: number
          sent_count: number
          status: string
          actualizata_la: string
          cheie: string | null
          cost_estimat_eurocenti: number | null
          finalizata_la: string | null
          motiv_oprire: string | null
          sariti: number
          segmente: number | null
        }
        Insert: {
          business_id: string
          created_at?: string
          failed_count?: number
          filters?: Json | null
          id?: string
          message: string
          recipient_count?: number
          sent_count?: number
          status?: string
          actualizata_la?: string
          cheie?: string | null
          cost_estimat_eurocenti?: number | null
          finalizata_la?: string | null
          motiv_oprire?: string | null
          sariti?: number
          segmente?: number | null
        }
        Update: {
          business_id?: string
          created_at?: string
          failed_count?: number
          filters?: Json | null
          id?: string
          message?: string
          recipient_count?: number
          sent_count?: number
          status?: string
          actualizata_la?: string
          cheie?: string | null
          cost_estimat_eurocenti?: number | null
          finalizata_la?: string | null
          motiv_oprire?: string | null
          sariti?: number
          segmente?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "sms_campaigns_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      sms_optout: {
        Row: {
          business_id: string
          creat_la: string
          id: string
          phone: string
          sursa: string
        }
        Insert: {
          business_id: string
          creat_la?: string
          id?: string
          phone: string
          sursa: string
        }
        Update: {
          business_id?: string
          creat_la?: string
          id?: string
          phone?: string
          sursa?: string
        }
        Relationships: [
          {
            foreignKeyName: "sms_optout_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      sms_templates: {
        Row: {
          business_id: string
          created_at: string
          id: string
          message: string
          name: string
        }
        Insert: {
          business_id: string
          created_at?: string
          id?: string
          message: string
          name: string
        }
        Update: {
          business_id?: string
          created_at?: string
          id?: string
          message?: string
          name?: string
        }
        Relationships: [
          {
            foreignKeyName: "sms_templates_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      stare_membru: {
        Row: {
          business_id: string
          comenzi_vazute_la: string | null
          created_at: string
          folosit_la: string | null
          notificari_vazute_la: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          business_id: string
          comenzi_vazute_la?: string | null
          created_at?: string
          folosit_la?: string | null
          notificari_vazute_la?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          business_id?: string
          comenzi_vazute_la?: string | null
          created_at?: string
          folosit_la?: string | null
          notificari_vazute_la?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "stare_membru_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      stock_feed_sources: {
        Row: {
          business_id: string
          consecutive_failures: number
          created_at: string
          enabled: boolean
          frequency: string
          id: string
          last_error: string | null
          last_import_id: string | null
          last_run_at: string | null
          last_status: string | null
          last_totals: Json | null
          mapping: Json
          name: string
          options: Json
          run_hour: number
          updated_at: string
          url: string
          user_id: string | null
        }
        Insert: {
          business_id: string
          consecutive_failures?: number
          created_at?: string
          enabled?: boolean
          frequency?: string
          id?: string
          last_error?: string | null
          last_import_id?: string | null
          last_run_at?: string | null
          last_status?: string | null
          last_totals?: Json | null
          mapping?: Json
          name?: string
          options?: Json
          run_hour?: number
          updated_at?: string
          url: string
          user_id?: string | null
        }
        Update: {
          business_id?: string
          consecutive_failures?: number
          created_at?: string
          enabled?: boolean
          frequency?: string
          id?: string
          last_error?: string | null
          last_import_id?: string | null
          last_run_at?: string | null
          last_status?: string | null
          last_totals?: Json | null
          mapping?: Json
          name?: string
          options?: Json
          run_hour?: number
          updated_at?: string
          url?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "stock_feed_sources_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_feed_sources_last_import_id_fkey"
            columns: ["last_import_id"]
            isOneToOne: false
            referencedRelation: "product_imports"
            referencedColumns: ["id"]
          },
        ]
      }
      store_settings: {
        Row: {
          abandoned_cart_automation: Json
          abandoned_cart_enabled: boolean
          aboutyou_config: Json
          brevo_config: Json | null
          business_id: string
          card_discount_config: Json
          cargus_config: Json | null
          cod_discount_config: Json
          cod_fee_config: Json | null
          colete_config: Json | null
          cont_client_config: Json | null
          cookie_banner_config: Json | null
          created_at: string
          curiera_config: Json | null
          currency: string
          default_shipping_cost: number
          dhl_config: Json | null
          dpd_config: Json | null
          easysales_config: Json
          ecolet_config: Json | null
          emag_config: Json
          email_config: Json
          epacket_config: Json | null
          fan_courier_config: Json | null
          facebook_feeds: Json | null
          meta_capi_config: Json | null
          tiktok_capi_config: Json | null
          fedex_config: Json | null
          fgo_config: Json | null
          facturis_config: Json | null
          factureaza_config: Json | null
          easybill_config: Json | null
          saga_config: Json | null
          suport_config: Json | null
          themarketer_config: Json | null
          free_shipping_threshold: number | null
          gls_config: Json | null
          ingwebpay_config: Json | null
          egenius_config: Json | null
          gpwebpay_config: Json | null
          optinmonster_config: Json | null
          innoship_config: Json | null
          packeta_config: Json | null
          pepita_config: Json
          okazii_config: Json
          altex_config: Json
          baselinker_config: Json
          gpsr_config: Json
          google_analytics_config: Json
          google_merchant_config: Json
          id: string
          ipay_config: Json | null
          klarna_config: Json | null
          klaviyo_config: Json | null
          librapay_config: Json | null
          mailchimp_config: Json | null
          marketing_config: Json | null
          min_order_amount: number | null
          netopia_config: Json | null
          notice_config: Json | null
          notifications_config: Json
          oblio_config: Json | null
          olx_config: Json
          order_counter: number
          order_number_format: string
          page_content: Json
          pallex_config: Json | null
          payment_methods: Json
          payu_config: Json | null
          posta_config: Json | null
          prices_include_vat: boolean
          returns_config: Json
          revolut_config: Json | null
          sameday_config: Json | null
          shipo_config: Json | null
          shipping_classes: Json
          shipping_enabled: boolean
          shipping_rules: Json
          shipping_zones: Json
          show_vat_breakdown: boolean
          show_vat_label: boolean
          smartbill_config: Json | null
          smartship_config: Json | null
          smso_config: Json | null
          store_policies: Json
          storefront_design: Json
          storefront_design_draft: Json | null
          storefront_design_pub_at: string | null
          stripe_config: Json | null
          tbi_config: Json | null
          trendyol_config: Json
          updated_at: string
          ups_config: Json | null
          vat_enabled: boolean
          vat_rate: number
          viva_config: Json | null
          woot_config: Json | null
        }
        Insert: {
          abandoned_cart_automation?: Json
          abandoned_cart_enabled?: boolean
          aboutyou_config?: Json
          brevo_config?: Json | null
          business_id: string
          card_discount_config?: Json
          cargus_config?: Json | null
          cod_discount_config?: Json
          cod_fee_config?: Json | null
          colete_config?: Json | null
          cont_client_config?: Json | null
          cookie_banner_config?: Json | null
          created_at?: string
          curiera_config?: Json | null
          currency?: string
          default_shipping_cost?: number
          dhl_config?: Json | null
          dpd_config?: Json | null
          easysales_config?: Json
          ecolet_config?: Json | null
          emag_config?: Json
          email_config?: Json
          epacket_config?: Json | null
          fan_courier_config?: Json | null
          facebook_feeds?: Json | null
          meta_capi_config?: Json | null
          tiktok_capi_config?: Json | null
          fedex_config?: Json | null
          fgo_config?: Json | null
          facturis_config?: Json | null
          factureaza_config?: Json | null
          easybill_config?: Json | null
          saga_config?: Json | null
          suport_config?: Json | null
          themarketer_config?: Json | null
          free_shipping_threshold?: number | null
          gls_config?: Json | null
          ingwebpay_config?: Json | null
          egenius_config?: Json | null
          gpwebpay_config?: Json | null
          optinmonster_config?: Json | null
          innoship_config?: Json | null
          packeta_config?: Json | null
          pepita_config?: Json
          okazii_config?: Json
          altex_config?: Json
          baselinker_config?: Json
          gpsr_config?: Json
          google_analytics_config?: Json
          google_merchant_config?: Json
          id?: string
          ipay_config?: Json | null
          klarna_config?: Json | null
          klaviyo_config?: Json | null
          librapay_config?: Json | null
          mailchimp_config?: Json | null
          marketing_config?: Json | null
          min_order_amount?: number | null
          netopia_config?: Json | null
          notice_config?: Json | null
          notifications_config?: Json
          oblio_config?: Json | null
          olx_config?: Json
          order_counter?: number
          order_number_format?: string
          page_content?: Json
          pallex_config?: Json | null
          payment_methods?: Json
          payu_config?: Json | null
          posta_config?: Json | null
          prices_include_vat?: boolean
          returns_config?: Json
          revolut_config?: Json | null
          sameday_config?: Json | null
          shipo_config?: Json | null
          shipping_classes?: Json
          shipping_enabled?: boolean
          shipping_rules?: Json
          shipping_zones?: Json
          show_vat_breakdown?: boolean
          show_vat_label?: boolean
          smartbill_config?: Json | null
          smartship_config?: Json | null
          smso_config?: Json | null
          store_policies?: Json
          storefront_design?: Json
          storefront_design_draft?: Json | null
          storefront_design_pub_at?: string | null
          stripe_config?: Json | null
          tbi_config?: Json | null
          trendyol_config?: Json
          updated_at?: string
          ups_config?: Json | null
          vat_enabled?: boolean
          vat_rate?: number
          viva_config?: Json | null
          woot_config?: Json | null
        }
        Update: {
          abandoned_cart_automation?: Json
          abandoned_cart_enabled?: boolean
          aboutyou_config?: Json
          brevo_config?: Json | null
          business_id?: string
          card_discount_config?: Json
          cargus_config?: Json | null
          cod_discount_config?: Json
          cod_fee_config?: Json | null
          colete_config?: Json | null
          cont_client_config?: Json | null
          cookie_banner_config?: Json | null
          created_at?: string
          curiera_config?: Json | null
          currency?: string
          default_shipping_cost?: number
          dhl_config?: Json | null
          dpd_config?: Json | null
          easysales_config?: Json
          ecolet_config?: Json | null
          emag_config?: Json
          email_config?: Json
          epacket_config?: Json | null
          fan_courier_config?: Json | null
          facebook_feeds?: Json | null
          meta_capi_config?: Json | null
          tiktok_capi_config?: Json | null
          fedex_config?: Json | null
          fgo_config?: Json | null
          facturis_config?: Json | null
          factureaza_config?: Json | null
          easybill_config?: Json | null
          saga_config?: Json | null
          suport_config?: Json | null
          themarketer_config?: Json | null
          free_shipping_threshold?: number | null
          gls_config?: Json | null
          ingwebpay_config?: Json | null
          egenius_config?: Json | null
          gpwebpay_config?: Json | null
          optinmonster_config?: Json | null
          innoship_config?: Json | null
          packeta_config?: Json | null
          pepita_config?: Json
          okazii_config?: Json
          altex_config?: Json
          baselinker_config?: Json
          gpsr_config?: Json
          google_analytics_config?: Json
          google_merchant_config?: Json
          id?: string
          ipay_config?: Json | null
          klarna_config?: Json | null
          klaviyo_config?: Json | null
          librapay_config?: Json | null
          mailchimp_config?: Json | null
          marketing_config?: Json | null
          min_order_amount?: number | null
          netopia_config?: Json | null
          notice_config?: Json | null
          notifications_config?: Json
          oblio_config?: Json | null
          olx_config?: Json
          order_counter?: number
          order_number_format?: string
          page_content?: Json
          pallex_config?: Json | null
          payment_methods?: Json
          payu_config?: Json | null
          posta_config?: Json | null
          prices_include_vat?: boolean
          returns_config?: Json
          revolut_config?: Json | null
          sameday_config?: Json | null
          shipo_config?: Json | null
          shipping_classes?: Json
          shipping_enabled?: boolean
          shipping_rules?: Json
          shipping_zones?: Json
          show_vat_breakdown?: boolean
          show_vat_label?: boolean
          smartbill_config?: Json | null
          smartship_config?: Json | null
          smso_config?: Json | null
          store_policies?: Json
          storefront_design?: Json
          storefront_design_draft?: Json | null
          storefront_design_pub_at?: string | null
          stripe_config?: Json | null
          tbi_config?: Json | null
          trendyol_config?: Json
          updated_at?: string
          ups_config?: Json | null
          vat_enabled?: boolean
          vat_rate?: number
          viva_config?: Json | null
          woot_config?: Json | null
        }
        Relationships: [
          {
            foreignKeyName: "store_settings_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: true
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      storefront_design_versions: {
        Row: {
          business_id: string
          continut: Json
          created_at: string
          design: Json
          id: string
          origine: string
          publicat_de: string | null
        }
        Insert: {
          business_id: string
          continut: Json
          created_at?: string
          design: Json
          id?: string
          origine?: string
          publicat_de?: string | null
        }
        Update: {
          business_id?: string
          continut?: Json
          created_at?: string
          design?: Json
          id?: string
          origine?: string
          publicat_de?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "storefront_design_versions_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      stripe_events: {
        Row: {
          created_at: string
          event_id: string
          type: string | null
        }
        Insert: {
          created_at?: string
          event_id: string
          type?: string | null
        }
        Update: {
          created_at?: string
          event_id?: string
          type?: string | null
        }
        Relationships: []
      }
      support_messages: {
        Row: {
          attachments: Json
          content: string
          created_at: string
          id: string
          sender_type: string
          ticket_id: string
        }
        Insert: {
          attachments?: Json
          content: string
          created_at?: string
          id?: string
          sender_type: string
          ticket_id: string
        }
        Update: {
          attachments?: Json
          content?: string
          created_at?: string
          id?: string
          sender_type?: string
          ticket_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "support_messages_ticket_id_fkey"
            columns: ["ticket_id"]
            isOneToOne: false
            referencedRelation: "support_tickets"
            referencedColumns: ["id"]
          },
        ]
      }
      support_tickets: {
        Row: {
          business_id: string | null
          category: string
          created_at: string
          has_unread_reply: boolean
          id: string
          priority: string
          status: string
          subject: string
          updated_at: string
          user_id: string
        }
        Insert: {
          business_id?: string | null
          category?: string
          created_at?: string
          has_unread_reply?: boolean
          id?: string
          priority?: string
          status?: string
          subject: string
          updated_at?: string
          user_id: string
        }
        Update: {
          business_id?: string | null
          category?: string
          created_at?: string
          has_unread_reply?: boolean
          id?: string
          priority?: string
          status?: string
          subject?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "support_tickets_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      tbi_cereri: {
        Row: {
          adresa_cerere: string | null
          anulare_ceruta_la: string | null
          business_id: string
          contract: string | null
          created_at: string
          id: number
          interogata_la: string | null
          istoric: Json
          jetoane_rambursare: string[]
          jeton_hash: string
          mediu: string
          motiv: string | null
          order_id: string | null
          order_number: string
          stare: string
          suma: number
          tbi_order_id: number | null
          tbi_token: string | null
          ultima_veste_la: string | null
          updated_at: string
        }
        Insert: {
          adresa_cerere?: string | null
          anulare_ceruta_la?: string | null
          business_id: string
          contract?: string | null
          created_at?: string
          id?: never
          interogata_la?: string | null
          istoric?: Json
          jetoane_rambursare?: string[]
          jeton_hash: string
          mediu: string
          motiv?: string | null
          order_id?: string | null
          order_number: string
          stare?: string
          suma: number
          tbi_order_id?: number | null
          tbi_token?: string | null
          ultima_veste_la?: string | null
          updated_at?: string
        }
        Update: {
          adresa_cerere?: string | null
          anulare_ceruta_la?: string | null
          business_id?: string
          contract?: string | null
          created_at?: string
          id?: never
          interogata_la?: string | null
          istoric?: Json
          jetoane_rambursare?: string[]
          jeton_hash?: string
          mediu?: string
          motiv?: string | null
          order_id?: string | null
          order_number?: string
          stare?: string
          suma?: number
          tbi_order_id?: number | null
          tbi_token?: string | null
          ultima_veste_la?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tbi_cereri_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tbi_cereri_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      themarketer_chei: {
        Row: {
          amprenta: string
          business_id: string
          creat_la: string
          revocat_la: string | null
        }
        Insert: {
          amprenta: string
          business_id: string
          creat_la?: string
          revocat_la?: string | null
        }
        Update: {
          amprenta?: string
          business_id?: string
          creat_la?: string
          revocat_la?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "themarketer_chei_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      themarketer_stare: {
        Row: {
          business_id: string
          citit_branduri_la: string | null
          citit_categorii_la: string | null
          citit_comenzi_la: string | null
          citit_produse_la: string | null
          dezabonari_de_la: string | null
          dezabonari_sincronizat_la: string | null
          recenzii_de_la: number | null
          recenzii_sincronizat_la: string | null
          ultim_cod_la: string | null
          ultim_webhook_la: string | null
          ultima_eroare: string | null
          ultima_eroare_la: string | null
        }
        Insert: {
          business_id: string
          citit_branduri_la?: string | null
          citit_categorii_la?: string | null
          citit_comenzi_la?: string | null
          citit_produse_la?: string | null
          dezabonari_de_la?: string | null
          dezabonari_sincronizat_la?: string | null
          recenzii_de_la?: number | null
          recenzii_sincronizat_la?: string | null
          ultim_cod_la?: string | null
          ultim_webhook_la?: string | null
          ultima_eroare?: string | null
          ultima_eroare_la?: string | null
        }
        Update: {
          business_id?: string
          citit_branduri_la?: string | null
          citit_categorii_la?: string | null
          citit_comenzi_la?: string | null
          citit_produse_la?: string | null
          dezabonari_de_la?: string | null
          dezabonari_sincronizat_la?: string | null
          recenzii_de_la?: number | null
          recenzii_sincronizat_la?: string | null
          ultim_cod_la?: string | null
          ultim_webhook_la?: string | null
          ultima_eroare?: string | null
          ultima_eroare_la?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "themarketer_stare_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: true
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      tiktok_comenzi_raportate: {
        Row: {
          business_id: string
          order_id: string
          trimisa_la: string
        }
        Insert: {
          business_id: string
          order_id: string
          trimisa_la?: string
        }
        Update: {
          business_id?: string
          order_id?: string
          trimisa_la?: string
        }
        Relationships: [
          {
            foreignKeyName: "tiktok_comenzi_raportate_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tiktok_comenzi_raportate_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: true
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      trendyol_batches: {
        Row: {
          attempts: number
          batch_request_id: string
          business_id: string
          created_at: string
          id: string
          kind: string
          next_poll_at: string | null
          poll_errors: number
          polled_at: string | null
          related_ids: Json
          result_summary: Json | null
          status: string
          submitted_at: string
        }
        Insert: {
          attempts?: number
          batch_request_id: string
          business_id: string
          created_at?: string
          id?: string
          kind: string
          next_poll_at?: string | null
          poll_errors?: number
          polled_at?: string | null
          related_ids?: Json
          result_summary?: Json | null
          status?: string
          submitted_at?: string
        }
        Update: {
          attempts?: number
          batch_request_id?: string
          business_id?: string
          created_at?: string
          id?: string
          kind?: string
          next_poll_at?: string | null
          poll_errors?: number
          polled_at?: string | null
          related_ids?: Json
          result_summary?: Json | null
          status?: string
          submitted_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "trendyol_batches_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      trendyol_claim_items: {
        Row: {
          barcode: string | null
          business_id: string
          claim_item_id: string
          claim_item_status: string | null
          claim_row_id: string
          created_at: string
          customer_note: string | null
          decis_la: string | null
          decizie: string | null
          hotarare_ceruta_la: string | null
          id: string
          order_line_id: string | null
          product_name: string | null
          quantity: number
          raw: Json | null
          reason: string | null
          repus_in_stoc_la: string | null
          updated_at: string
        }
        Insert: {
          barcode?: string | null
          business_id: string
          claim_item_id: string
          claim_item_status: string | null
          claim_row_id: string
          created_at?: string
          customer_note?: string | null
          decis_la?: string | null
          decizie?: string | null
          hotarare_ceruta_la?: string | null
          id?: string
          order_line_id?: string | null
          product_name?: string | null
          quantity?: number
          raw?: Json | null
          reason?: string | null
          repus_in_stoc_la?: string | null
          updated_at?: string
        }
        Update: {
          barcode?: string | null
          business_id?: string
          claim_item_id?: string
          claim_item_status?: string | null
          claim_row_id?: string
          created_at?: string
          customer_note?: string | null
          decis_la?: string | null
          decizie?: string | null
          hotarare_ceruta_la?: string | null
          id?: string
          order_line_id?: string | null
          product_name?: string | null
          quantity?: number
          raw?: Json | null
          reason?: string | null
          repus_in_stoc_la?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "trendyol_claim_items_claim_row_id_fkey"
            columns: ["claim_row_id"]
            isOneToOne: false
            referencedRelation: "trendyol_claims"
            referencedColumns: ["id"]
          },
        ]
      }
      trendyol_claims: {
        Row: {
          business_id: string
          claim_date: string | null
          claim_id: string
          claim_status: string | null
          created_at: string
          colet_inlocuire: Json | null
          colet_respins: Json | null
          dont_ship_back: boolean | null
          id: string
          last_modified: string | null
          order_id: string | null
          order_number: string | null
          raw: Json | null
          reintrebat_la: string | null
          shipment_package_id: number | null
          storefront: string | null
          updated_at: string
        }
        Insert: {
          business_id: string
          claim_date?: string | null
          claim_id: string
          claim_status?: string | null
          created_at?: string
          colet_inlocuire?: Json | null
          colet_respins?: Json | null
          dont_ship_back?: boolean | null
          id?: string
          last_modified?: string | null
          order_id?: string | null
          order_number?: string | null
          raw?: Json | null
          reintrebat_la?: string | null
          shipment_package_id?: number | null
          storefront?: string | null
          updated_at?: string
        }
        Update: {
          business_id?: string
          claim_date?: string | null
          claim_id?: string
          claim_status?: string | null
          created_at?: string
          colet_inlocuire?: Json | null
          colet_respins?: Json | null
          dont_ship_back?: boolean | null
          id?: string
          last_modified?: string | null
          order_id?: string | null
          order_number?: string | null
          raw?: Json | null
          reintrebat_la?: string | null
          shipment_package_id?: number | null
          storefront?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      trendyol_listings: {
        Row: {
          arhivat_la: string | null
          attributes: Json
          auto_inventory: boolean
          brand_id: number | null
          business_id: string
          cargo_company_id: number | null
          category_id: number | null
          creat_de_edinio: boolean
          country_of_origin: string | null
          created_at: string
          dimensional_weight: number | null
          error: string | null
          id: string
          inventory_retries: number
          issues: Json
          last_status_at: string | null
          last_synced_at: string | null
          product_id: string | null
          product_main_id: string
          rejection_reasons: Json
          sgr_units: number | null
          sters_cerut_la: string | null
          sters_eroare: string | null
          status: string
          ty_content_id: number | null
          updated_at: string
        }
        Insert: {
          arhivat_la?: string | null
          attributes?: Json
          auto_inventory?: boolean
          brand_id?: number | null
          business_id: string
          cargo_company_id?: number | null
          category_id?: number | null
          creat_de_edinio?: boolean
          country_of_origin?: string | null
          created_at?: string
          dimensional_weight?: number | null
          error?: string | null
          id?: string
          inventory_retries?: number
          issues?: Json
          last_status_at?: string | null
          last_synced_at?: string | null
          product_id?: string | null
          product_main_id: string
          rejection_reasons?: Json
          sgr_units?: number | null
          sters_cerut_la?: string | null
          sters_eroare?: string | null
          status?: string
          ty_content_id?: number | null
          updated_at?: string
        }
        Update: {
          arhivat_la?: string | null
          attributes?: Json
          auto_inventory?: boolean
          brand_id?: number | null
          business_id?: string
          cargo_company_id?: number | null
          category_id?: number | null
          creat_de_edinio?: boolean
          country_of_origin?: string | null
          created_at?: string
          dimensional_weight?: number | null
          error?: string | null
          id?: string
          inventory_retries?: number
          issues?: Json
          last_status_at?: string | null
          last_synced_at?: string | null
          product_id?: string | null
          product_main_id?: string
          rejection_reasons?: Json
          sgr_units?: number | null
          sters_cerut_la?: string | null
          sters_eroare?: string | null
          status?: string
          ty_content_id?: number | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "trendyol_listings_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "trendyol_listings_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      trendyol_orders: {
        Row: {
          business_id: string
          cargo_tracking_number: string | null
          created_at: string
          currency: string | null
          id: string
          invoice_error: string | null
          invoice_number: string | null
          invoice_uploaded_at: string | null
          last_modified_date: number | null
          last_synced_at: string | null
          lines: Json
          order_id: string | null
          order_number: string | null
          shipment_package_id: string
          status: string
          updated_at: string
        }
        Insert: {
          business_id: string
          cargo_tracking_number?: string | null
          created_at?: string
          currency?: string | null
          id?: string
          invoice_error?: string | null
          invoice_number?: string | null
          invoice_uploaded_at?: string | null
          last_modified_date?: number | null
          last_synced_at?: string | null
          lines?: Json
          order_id?: string | null
          order_number?: string | null
          shipment_package_id: string
          status?: string
          updated_at?: string
        }
        Update: {
          business_id?: string
          cargo_tracking_number?: string | null
          created_at?: string
          currency?: string | null
          id?: string
          invoice_error?: string | null
          invoice_number?: string | null
          invoice_uploaded_at?: string | null
          last_modified_date?: number | null
          last_synced_at?: string | null
          lines?: Json
          order_id?: string | null
          order_number?: string | null
          shipment_package_id?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "trendyol_orders_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "trendyol_orders_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      trendyol_sync_queue: {
        Row: {
          abandonat_la: string | null
          attempts: number
          business_id: string
          created_at: string
          generation: number
          id: string
          last_error: string | null
          next_retry_at: string | null
          offer_id: string
          op: string
          prioritate: number
          product_id: string | null
          revendicat_pana: string | null
        }
        Insert: {
          abandonat_la?: string | null
          attempts?: number
          business_id: string
          created_at?: string
          generation?: number
          id?: string
          last_error?: string | null
          next_retry_at?: string | null
          offer_id: string
          op?: string
          prioritate?: number
          product_id?: string | null
          revendicat_pana?: string | null
        }
        Update: {
          abandonat_la?: string | null
          attempts?: number
          business_id?: string
          created_at?: string
          generation?: number
          id?: string
          last_error?: string | null
          next_retry_at?: string | null
          offer_id?: string
          op?: string
          prioritate?: number
          product_id?: string | null
          revendicat_pana?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "trendyol_sync_queue_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "trendyol_sync_queue_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      trendyol_variants: {
        Row: {
          attributes: Json
          barcode: string
          business_id: string
          created_at: string
          enabled: boolean
          exista_la_ei: boolean
          id: string
          list_price: number | null
          listing_id: string
          product_id: string | null
          quantity: number | null
          sale_price: number | null
          stock_code: string | null
          ty_status: string | null
          updated_at: string
          variant_title: string | null
          vat_rate: number | null
        }
        Insert: {
          attributes?: Json
          barcode: string
          business_id: string
          created_at?: string
          enabled?: boolean
          exista_la_ei?: boolean
          id?: string
          list_price?: number | null
          listing_id: string
          product_id?: string | null
          quantity?: number | null
          sale_price?: number | null
          stock_code?: string | null
          ty_status?: string | null
          updated_at?: string
          variant_title?: string | null
          vat_rate?: number | null
        }
        Update: {
          attributes?: Json
          barcode?: string
          business_id?: string
          created_at?: string
          enabled?: boolean
          exista_la_ei?: boolean
          id?: string
          list_price?: number | null
          listing_id?: string
          product_id?: string | null
          quantity?: number | null
          sale_price?: number | null
          stock_code?: string | null
          ty_status?: string | null
          updated_at?: string
          variant_title?: string | null
          vat_rate?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "trendyol_variants_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "trendyol_variants_listing_id_fkey"
            columns: ["listing_id"]
            isOneToOne: false
            referencedRelation: "trendyol_listings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "trendyol_variants_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      ups_etichete: {
        Row: {
          awb_number: string
          business_id: string
          continut: string
          creat_la: string
          document_ramburs: string | null
          format: string
          order_id: string
          semnatura: string | null
        }
        Insert: {
          awb_number: string
          business_id: string
          continut: string
          creat_la?: string
          document_ramburs?: string | null
          format: string
          order_id: string
          semnatura?: string | null
        }
        Update: {
          awb_number?: string
          business_id?: string
          continut?: string
          creat_la?: string
          document_ramburs?: string | null
          format?: string
          order_id?: string
          semnatura?: string | null
        }
        Relationships: []
      }
      users_profile: {
        Row: {
          admin_notes: string | null
          announcements_seen_at: string | null
          avatar_url: string | null
          created_at: string
          full_name: string
          id: string
          mfa_confirmat_la: string | null
          mfa_email_enabled: boolean
          mfa_otp: string | null
          mfa_otp_expires_at: string | null
          mfa_sesiuni_confirmate: Json
          onboarding_completed: boolean
          onboarding_step: string
          orders_seen_at: string | null
          payment_failed_at: string | null
          plan: string
          plan_expires_at: string | null
          plan_interval: string | null
          role: string
          stripe_customer_id: string | null
          suspended_until: string | null
          testarea_folosita_la: string | null
          updated_at: string
        }
        Insert: {
          admin_notes?: string | null
          announcements_seen_at?: string | null
          avatar_url?: string | null
          created_at?: string
          full_name?: string
          id: string
          mfa_confirmat_la?: string | null
          mfa_email_enabled?: boolean
          mfa_otp?: string | null
          mfa_otp_expires_at?: string | null
          mfa_sesiuni_confirmate?: Json
          onboarding_completed?: boolean
          onboarding_step?: string
          orders_seen_at?: string | null
          payment_failed_at?: string | null
          plan?: string
          plan_expires_at?: string | null
          plan_interval?: string | null
          role?: string
          stripe_customer_id?: string | null
          suspended_until?: string | null
          testarea_folosita_la?: string | null
          updated_at?: string
        }
        Update: {
          admin_notes?: string | null
          announcements_seen_at?: string | null
          avatar_url?: string | null
          created_at?: string
          full_name?: string
          id?: string
          mfa_confirmat_la?: string | null
          mfa_email_enabled?: boolean
          mfa_otp?: string | null
          mfa_otp_expires_at?: string | null
          mfa_sesiuni_confirmate?: Json
          onboarding_completed?: boolean
          onboarding_step?: string
          orders_seen_at?: string | null
          payment_failed_at?: string | null
          plan?: string
          plan_expires_at?: string | null
          plan_interval?: string | null
          role?: string
          stripe_customer_id?: string | null
          suspended_until?: string | null
          testarea_folosita_la?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      viva_plati: {
        Row: {
          adresa_plata: string | null
          anulare_ceruta_la: string | null
          business_id: string
          cod_sursa: string
          created_at: string
          id: string
          interogata_la: string | null
          istoric: Json
          mediu: string
          merchant_id: string
          moneda: string
          motiv: string | null
          order_code: string | null
          order_id: string | null
          order_number: string
          rambursat_bani: number
          stare: string
          stare_viva: string | null
          suma_bani: number
          transaction_id: string | null
          ultima_notificare_la: string | null
          updated_at: string
          valabila_pana: string | null
        }
        Insert: {
          adresa_plata?: string | null
          anulare_ceruta_la?: string | null
          business_id: string
          cod_sursa: string
          created_at?: string
          id?: string
          interogata_la?: string | null
          istoric?: Json
          mediu: string
          merchant_id: string
          moneda?: string
          motiv?: string | null
          order_code?: string | null
          order_id?: string | null
          order_number: string
          rambursat_bani?: number
          stare?: string
          stare_viva?: string | null
          suma_bani: number
          transaction_id?: string | null
          ultima_notificare_la?: string | null
          updated_at?: string
          valabila_pana?: string | null
        }
        Update: {
          adresa_plata?: string | null
          anulare_ceruta_la?: string | null
          business_id?: string
          cod_sursa?: string
          created_at?: string
          id?: string
          interogata_la?: string | null
          istoric?: Json
          mediu?: string
          merchant_id?: string
          moneda?: string
          motiv?: string | null
          order_code?: string | null
          order_id?: string | null
          order_number?: string
          rambursat_bani?: number
          stare?: string
          stare_viva?: string | null
          suma_bani?: number
          transaction_id?: string | null
          ultima_notificare_la?: string | null
          updated_at?: string
          valabila_pana?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "viva_plati_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "viva_plati_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      zz_backup_preturi_bricosmart_20260804: {
        Row: {
          compare_at_price: number | null
          id: string | null
          luat_la: string | null
          page_sections: Json | null
          price: number | null
        }
        Insert: {
          compare_at_price?: number | null
          id?: string | null
          luat_la?: string | null
          page_sections?: Json | null
          price?: number | null
        }
        Update: {
          compare_at_price?: number | null
          id?: string | null
          luat_la?: string | null
          page_sections?: Json | null
          price?: number | null
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      /*
        ⚠ FUNCTIILE DE BLOG. Numele argumentelor sunt PARTEA CARE CONTEAZA.

        PostgREST alege functia dupa NUMELE argumentelor din corpul JSON, nu dupa
        ordine. Cu clientul netipat, un `p_slug_vechi` scris `p_vechi_slug` trecea
        de `tsc`, trecea de build, si cadea abia cand un om apasa „Salveaza".
        Randurile astea il fac sa cada la compilare.

        Plasa de dedesubt ramane si ea: `npm run verifica:rpc-blog` intreaba
        PostgREST-ul adevarat. Tipurile pot fi vechi; el, nu.
      */
      blog_actualizeaza_taxonomia: { Args: { p_fel: string; p_id: string; p_rand: Json }; Returns: undefined }
      blog_anuleaza_confirmare: { Args: { p_email: string; p_token_hash: string }; Returns: boolean }
      /* ⚠ Intorc UN SINGUR `jsonb`, cu randurile SI totalul alaturi.
         Cu `count(*) over ()`, totalul calatorea pe fiecare rand — deci la o
         pagina de dupa ultimul rand nu mai exista niciun rand din care sa-l
         citesti, iar ecranul spunea „niciun articol" pe o baza plina. */
      blog_articole_admin: {
        Args: { p_de_la: number; p_cate: number; p_cauta?: string | null; p_stare?: string | null }
        Returns: Json
      }
      /* ⚠ Citire proprie, nu `paginaDeArticole`: aceea ordoneaza `is_pinned`
         intai, ceea ce e bun pentru /blog si gresit pentru un feed — un feed e
         un flux cronologic, nu o copie a asezarii de pe pagina. */
      blog_articole_pentru_feed: {
        Args: { p_cate: number }
        Returns: {
          slug: string; title: string; excerpt: string | null
          published_at: string | null; content_updated_at: string | null
          autor: string | null; categorie: string | null
        }[]
      }
      blog_categorii_folosite: {
        Args: Record<string, never>
        Returns: { slug: string; name: string; cate: number }[]
      }
      blog_cere_confirmare: {
        Args: { p_email: string; p_token_hash: string; p_expira_la: string; p_sursa: string }
        Returns: boolean
      }
      blog_confirma: { Args: { p_token_hash: string; p_ip: string }; Returns: string }
      blog_creeaza_articol: {
        Args: { p_rand: Json; p_etichete: Json }
        Returns: { id: string; edit_version: number }[]
      }
      blog_curata_abonari_neconfirmate: { Args: { p_zile?: number }; Returns: number }
      blog_creste_citirile: { Args: { p_slug: string }; Returns: undefined }
      blog_dezaboneaza: { Args: { p_unsub_token: string }; Returns: boolean }
      blog_etichete_admin: {
        Args: { p_de_la?: number; p_cate?: number; p_cauta?: string | null }
        Returns: Json
      }
      blog_etichete_folosite: {
        Args: Record<string, never>
        Returns: { slug: string; name: string; cate: number; ultima: string | null }[]
      }
      /* ⚠ Nu mai e chemata de nimeni: `blog_actualizeaza_taxonomia` face si
         redenumirea, si redirectarea, in aceeasi tranzactie. Se pastreaza pentru
         reparatii facute de mana din consola. */
      blog_muta_taxonomia: { Args: { p_fel: string; p_slug_vechi: string | null; p_slug_nou: string | null }; Returns: undefined }
      /* ⚠ Intoarce ce a SCRIS, nu doar un semnal de izbanda: editorul isi pune
         starea din raspuns. `router.refresh()` aduce datele noi de la server dar
         nu atinge `useState` din client, deci formularul ramanea cu textul vechi. */
      blog_restaureaza_versiune: {
        Args: {
          p_articol: string; p_versiune: string; p_versiune_asteptata: number | null
          p_salvat_de: string | null; p_minute: number; p_versiuni: number
        }
        Returns: {
          title: string; content_html: string
          reading_minutes: number | null; edit_version: number
        }[]
      }
      blog_salveaza_articol: {
        Args: {
          p_id: string; p_rand: Json; p_etichete: Json; p_salvat_de: string | null
          p_versiuni: number; p_versiune_asteptata?: number | null; p_creeaza_versiune?: boolean
        }
        /* Versiunea NOUA a articolului. Editorul o tine si o trimite inapoi la
           urmatoarea salvare; asa se vede daca a mai scris cineva intre timp. */
        Returns: number
      }
      blog_sterge_articol: { Args: { p_id: string }; Returns: boolean }
      blog_sterge_eticheta: { Args: { p_id: string }; Returns: boolean }
      blog_sterge_taxonomia: { Args: { p_fel: string; p_id: string }; Returns: boolean }
      blog_subiectele_autorului: { Args: { p_autor: string }; Returns: { name: string }[] }
      /* Cele doua functii `security definer` de langa blog: `users_profile` NU tine
         adresa de email — ea sta in `auth.users`, la care PostgREST nu ajunge. */
      cont_dupa_email: { Args: { p_email: string }; Returns: { id: string; rol: string }[] }
      /* ⚠ NU MAI E `setof edinio_conversion_outbox`, si de aceea nu mai are `SetofOptions`.
         Semnatura isi scrie coloanele fiindca un tip de TABELA in semnatura facea ca baza sa nu
         se mai poata reface din baseline: functiile se emit inaintea tabelelor. Coloanele si
         ordinea lor sunt identice cu ale tabelei, deci raspunsul e acelasi.
         Vezi `migrations/2026-12-30-conversiile-isi-scriu-coloanele.sql`. */
      edinio_revendica_conversii: {
        Args: { limita: number }
        Returns: {
          abandonat_la: string | null
          creat_la: string
          destinatie: string
          event_id: string
          id: string
          incercari: number
          next_retry_at: string
          nume_eveniment: string
          sarcina: Json
          trimis_la: string | null
          ultima_eroare: string | null
          vizitator: string | null
        }[]
      }
      email_marketing_revendica: {
        Args: { limita: number }
        Returns: {
          business_id: string
          fel: string
          furnizor: string
          id: number
          incercari: number
          order_id: string
        }[]
      }
      redactorii_blogului: {
        Args: Record<string, never>
        Returns: { id: string; full_name: string | null; email: string | null; role: string }[]
      }
      agregeaza_analitice: { Args: { p_zile?: number }; Returns: number }
      aplica_tranzitia_comenzii: { Args: { p_order_id: string; p_status: string; p_payment_status?: string | null; p_business_id?: string; p_elibereaza_stoc?: boolean | null }; Returns: Json }
      catalog_aplica_proiectii: { Args: { p_randuri: Json }; Returns: number }
      /* ⚠ `now()` al bazei. Cine compara cu o coloana scrisa de Postgres (`created_at`) ia
         clipa de aici, nu din Node: altfel paza se bizuie pe potrivirea a doua ceasuri. */
      ceasul_bazei: { Args: Record<string, never>; Returns: string }
      catalog_cauta: { Args: { p_business: string; p_cuvinte: string[]; p_filtre: Json; p_plafon?: number }; Returns: Json }
      // Cate produse din contextul paginii poarta fiecare jeton din vocabular: `{ jeton: cate }`. Numai `service_role`.
      catalog_fatete: { Args: { p_business: string; p_filtre: Json }; Returns: Json }
      catalog_pagina: { Args: { p_business: string; p_filtre: Json; p_limit: number; p_offset: number }; Returns: Json }
      catalog_randuri: { Args: { p_business: string; p_spec: Json }; Returns: Json }
      catalog_reface_cuvinte: { Args: { p_business: string }; Returns: number }
      catalog_scrie_rezumat: { Args: { p_randuri: Json }; Returns: number }
      catalog_verifica: { Args: { p_esantion?: number }; Returns: number }
      // Un id de familie nou, pentru un produs cu variante care se publica pe eMAG.
      emag_familie_noua: { Args: Record<string, never>; Returns: number }
      // Impinge AMANDOUA sirurile eMAG deasupra id-urilor PRELUATE la import.
      // ⚠ In `public` fiindca PostgREST nu cheama decat de acolo, dar cu `execute`
      // retras de la `anon` si `authenticated`: numai cheia de serviciu le poate chema.
      emag_ridica_sirurile: { Args: { p_oferta: number | null; p_familie: number | null }; Returns: Json }
      // Numele de categorie stinse ale unui magazin, subarborii inclusi. Perechea
      // din TypeScript e `numeCategoriiAscunse` (lib/categories/vizibilitate.ts);
      // cele doua trebuie sa dea acelasi raspuns.
      categorii_ascunse: { Args: { p_business: string }; Returns: string[] }
      consuma_stoc_comanda_marketplace: { Args: { p_order_id: string; p_business_id: string; p_produse: Json; p_variante: Json }; Returns: Json }
      curata_analitice_brute: { Args: { p_pastreaza_zile?: number; p_max?: number }; Returns: number }
      // `p_produse_minus` / `p_variante_minus`: ce se DA INAPOI la stoc pentru
      // liniile scoase sau scazute. Se cleameaza in baza la ce scrie in
      // `orders.stoc_rezervat`, deci nu se poate elibera mai mult decat s-a luat.
      // `p_*_necesar`: cat mai datoreaza comanda DUPA editare. Eliberarea nu scade
      // rezervarea sub el, altfel scoaterea unei linii ar manca rezervarea alteia.
      editeaza_comanda_atomic: { Args: { p_order_id: string; p_business_id: string; p_patch: Json; p_produse: Json; p_variante: Json; p_status_asteptat?: string | null; p_produse_minus?: Json; p_variante_minus?: Json; p_produse_necesar?: Json; p_variante_necesar?: Json }; Returns: Json }
      scade_din_rezervat: { Args: { p_rez: Json; p_produse_minus: Json; p_variante_minus: Json; p_produse_necesar?: Json; p_variante_necesar?: Json }; Returns: Json }
      elibereaza_stoc_comanda: { Args: { p_order_id: string }; Returns: string }
      elibereaza_stoc_complet: { Args: { p_produse: Json; p_variante: Json }; Returns: undefined }
      /* ⚠ Scrie peticul de token DOAR daca nimeni n-a rotit de cand a citit apelantul.
         `false` = altcineva a rotit; se reciteste, nu se scrie peste. */
      olx_roteste_tokenul: {
        Args: { p_business_id: string; p_vazut: string | null; p_patch: Json }
        Returns: boolean
      }
      olx_seteaza_categoria: {
        Args: { p_business_id: string; p_categorie: string; p_intrare: Json }
        Returns: undefined
      }
      jsonb_merge_config: { Args: { p_business_id: string; p_column: string; p_patch: Json }; Returns: undefined }
      /* ING WebPay (migrations/2027-03-02-ingwebpay.sql): datele de acces. `ingwebpay_noteaza_refuz`
         intoarce `{ refuzuri, oprit_acum }` (socoteala contului si daca chemarea asta a pus intrerupatorul);
         `ingwebpay_noteaza_primire` intoarce `true` cand a bifat legatura verificata. */
      ingwebpay_noteaza_refuz: {
        Args: { p_business_id: string; p_mediu: string; p_utilizator: string; p_versiune: string; p_opreste: boolean; p_mesaj: string }
        Returns: Json
      }
      ingwebpay_noteaza_primire: { Args: { p_business_id: string; p_mediu: string; p_utilizator: string; p_versiune: string }; Returns: boolean }
      /* UniCredit eGenius (migrations/2027-03-03-egenius.sql): intrerupatorul datelor de acces.
         `egenius_noteaza_refuz` intoarce `true` cand chemarea asta a pus intrerupatorul; `egenius_noteaza_primire`
         intoarce `true` cand a bifat legatura verificata. */
      egenius_noteaza_refuz: { Args: { p_business_id: string; p_merchant_id: string; p_versiune: string; p_mesaj: string }; Returns: boolean }
      egenius_noteaza_primire: { Args: { p_business_id: string; p_merchant_id: string; p_versiune: string }; Returns: boolean }
      /* BCR GP webpay (migrations/2027-03-04-gpwebpay.sql): numarul unei plati noi (pentru verificarea
         legaturii, din acelasi sir ca platile) si intrerupatorul cheilor. `gpwebpay_noteaza_refuz` intoarce `true` cand
         chemarea asta a pus intrerupatorul; `gpwebpay_noteaza_primire` intoarce `true` cand a schimbat configurarea
         (`p_serviciu_web`: '' = nu atinge, 'da', 'nu'; `p_verificata` = GPE a primit semnatura noastra). */
      gpwebpay_numar_nou: { Args: Record<PropertyKey, never>; Returns: number }
      gpwebpay_noteaza_refuz: { Args: { p_business_id: string; p_merchant_number: string; p_versiune: string; p_mesaj: string }; Returns: boolean }
      gpwebpay_noteaza_primire: {
        Args: { p_business_id: string; p_merchant_number: string; p_versiune: string; p_serviciu_web: string; p_verificata: boolean }
        Returns: boolean
      }
      /* easySales (migrations/2026-10-13-easysales-fundatia.sql): coada comasata si zavorul emiterii tokenului.
         `easysales_ia_emiterea` intoarce id-ul zavorului sau NULL cand altcineva emite. */
      easysales_pune_in_coada: { Args: { p_business: string; p_op: string; p_cheie: string; p_prioritate?: number }; Returns: undefined }
      easysales_ia_emiterea: { Args: { p_business: string; p_versiune_vazuta: number; p_lease_sec?: number }; Returns: string | null }
      easysales_scrie_tokenul: { Args: { p_business: string; p_zavor: string; p_patch: Json }; Returns: boolean }
      easysales_elibereaza_emiterea: { Args: { p_business: string; p_zavor: string }; Returns: undefined }
      /* „Preia in Edinio" si intoarcerea: `false` cand comanda nu e stampilata sau e a altui magazin. */
      easysales_schimba_stapanul: { Args: { p_business: string; p_order: string; p_stapan: string }; Returns: boolean }
      /* Plasa cronului: comenzile stampilate fara rand de legatura. Intoarce cate a reparat. */
      easysales_plasa_legaturilor: { Args: { p_business: string; p_limita?: number }; Returns: number }
      /* Regula stampilei (declansatorul si comenzile existente o impart). */
      easysales_se_stampileaza: { Args: { p_business: string; p_order_source: Json; p_shipping: Json; p_items: Json }; Returns: boolean }
      /* Comenzile deschise dinaintea activarii: `stampilata` | `deja` | `neeligibila` | `stare` | `negasita`. */
      easysales_stampileaza_existenta: { Args: { p_business: string; p_order: string }; Returns: string }
      /* BaseLinker (`2027-02-24-baselinker.sql`): „Preia in Edinio” din starile date (`preluata` | `stare` | `negasita`)
         si „Trimite in BaseLinker” o comanda existenta (`stampilata` | `deja` | `refuzata` | `inchisa` | `negasita`). */
      baselinker_preia_in_edinio: { Args: { p_business: string; p_order: string; p_stari: string[] }; Returns: string }
      baselinker_stampileaza_existenta: { Args: { p_business: string; p_order: string }; Returns: string }
      baselinker_se_stampileaza: { Args: { p_business: string; p_order_source: Json; p_items: Json }; Returns: boolean }
      /* Catalogul (E3): `migrations/2026-10-13-easysales-catalog.sql`, pe productie din 15.10.2026.
         Ce din `page_sections` e continut si ce e pret sau stoc; tot catalogul in coada; revendicarea pe magazin. */
      easysales_fara_stoc: { Args: { p: Json }; Returns: Json }
      easysales_variante_pe: { Args: { p: Json; p_chei: string[] }; Returns: Json }
      easysales_pune_catalogul_in_coada: { Args: { p_business: string; p_ops: string[] }; Returns: number }
      easysales_revendica_catalogul: { Args: { p_business: string; p_ops: string[]; p_limita?: number; p_lease?: unknown }; Returns: Json[] }
      numar_produse_si_comenzi: { Args: Record<PropertyKey, never>; Returns: Json }
      numar_produse_sub_prag: { Args: { p_business: string; p_prag?: number }; Returns: { sub_prag: number; epuizate: number }[] }
      produse_sub_prag: { Args: { p_business: string; p_prag?: number }; Returns: { id: string; nume: string; imagine: string | null; stoc: number; variante: Json }[] }
      /* Graficul de vanzari. `vanzari_panou` intoarce un singur JSON cu ambele
         serii, totalurile si intervalele; forma lui e citita de
         `citesteDateVanzari` din `@/lib/vanzari`. */
      fereastra_vanzari: {
        Args: { p_fel?: string; p_de_la?: string | null; p_pana_la?: string | null }
        Returns: { de_la: string; pana_la: string; de_la_ant: string; pana_la_ant: string; granulatie: string }[]
      }
      canale_vanzare: { Args: { p_business: string }; Returns: { canal: string; comenzi: number }[] }
      /* Cele patru carduri din capul panoului, intr-un singur JSON; forma lui e
         citita de `citesteDateCarduri` din `@/lib/panou-carduri`. */
      panou_carduri: { Args: { p_business: string }; Returns: Json }
      trafic_panou: {
        Args: { p_business: string; p_fel?: string; p_de_la?: string | null; p_pana_la?: string | null }
        Returns: Json
      }
      trafic_pe_sursa: {
        Args: { p_business: string; p_fel?: string; p_de_la?: string | null; p_pana_la?: string | null }
        Returns: { sursa: string; dispozitiv: string; sesiuni: number; sesiuni_cu_comanda: number; vanzari: number }[]
      }
      palnia_panou: {
        Args: { p_business: string; p_fel?: string; p_de_la?: string | null; p_pana_la?: string | null }
        Returns: { sesiuni: number; cu_produs: number; cu_cos: number; cu_checkout: number; cu_comanda: number }[]
      }
      comenzi_pe_judet: {
        Args: { p_business: string; p_fel?: string; p_de_la?: string | null; p_pana_la?: string | null; p_canal?: string | null }
        Returns: { judet: string; comenzi: number; vanzari: number; medie: number }[]
      }
      vanzari_panou: {
        Args: { p_business: string; p_fel?: string; p_de_la?: string | null; p_pana_la?: string | null; p_canal?: string | null }
        Returns: Json
      }
      vanzari_detaliu: {
        Args: { p_business: string; p_fel?: string; p_de_la?: string | null; p_pana_la?: string | null; p_canal?: string | null }
        Returns: Json
      }
      carduri_secundare: {
        Args: { p_business: string; p_fel?: string; p_de_la?: string | null; p_pana_la?: string | null; p_canal?: string | null }
        Returns: Json
      }
      aplica_praguri_oferta: {
        Args: {
          p_business: string; p_oferta: string; p_scope: string;
          p_produse?: string[]; p_categorii?: string[]; p_praguri?: Json; p_activa?: boolean
        }
        Returns: Json
      }
      /* Echipa (etapa E8, `migrations/2027-02-18-echipa-in-interfata.sql`): doar pentru cheia de serviciu. */
      accepta_invitatia_in_echipa: { Args: { p_amprenta: string; p_cont: string; p_email: string }; Returns: Json }
      muta_proprietatea_magazinului: { Args: { p_magazin: string; p_de_la: string; p_catre: string }; Returns: Json }
      aduce_planul_contului_la_zi: { Args: { p_cont: string }; Returns: undefined }
      /* Testarea gratuita (migrations/2027-03-06-testarea-gratuita.sql): doar pentru cheia de
         serviciu. Intoarce data de sfarsit a testarii care asteapta magazinul contului, sau `null` cand nu i se cuvine. */
      porneste_testarea: { Args: { p_cont: string; p_zile: number }; Returns: string | null }
      stoc_combinatie: { Args: { p_combinatie: Json }; Returns: number }
      combinatie_aprinsa: { Args: { p_combinatie: Json }; Returns: boolean }
      orders_venit_zilnic: { Args: { bid: string; p_zile: number; p_deplasare?: number }; Returns: unknown }
      proba_stoc: { Args: Record<PropertyKey, never>; Returns: Json }
      ajusteaza_stoc_comanda_marketplace: { Args: { p_order_id: string; p_business_id: string | null; p_produse: Json; p_variante: Json }; Returns: Json }
      numara_ofertele_emag: { Args: { p_business_id: string }; Returns: Json }
      ia_jeton_extern: { Args: { p_cheie: string; p_limita: number; p_fereastra_ms?: number }; Returns: Json }
      produse_nesincronizate_emag: { Args: { p_business_id: string; p_rabdare?: unknown; p_limita?: number }; Returns: string[] }
      emag_comenzi_de_verificat_awb: { Args: { p_business_id: string; p_limita?: number; p_de_la?: number }; Returns: { id: string; order_id: string | null; emag_order_id: number | null; order_type: number | null; awb_uploaded_number: string | null; awb_uploaded_numbers: string[] | null }[] }
      emag_awburi_de_urmarit: { Args: { p_business_id: string; p_limita?: number }; Returns: { id: string; emag_id: number | null; order_id: string | null }[] }
      emag_oferte_legate_stramb: { Args: { p_business_id: string; p_limita?: number }; Returns: { id: string; emag_id: number; nume_emag: string | null; nume_produs: string | null }[] }
      emag_produse_noi_nepublicate: { Args: { p_business_id: string; p_ore?: number; p_limita?: number; p_de_cand?: string | null }; Returns: { id: string; created_at: string }[] }
      emag_stinge_propagarea: { Args: { p_business_id: string; p_ceruta_la: string }; Returns: boolean }
      /* Okazii si Altex (`migrations/2027-02-23-okazii-si-altex.sql`, in productie din 04.12.2026). */
      okazii_comenzi_cu_awb_de_trimis: { Args: { p_business_id: string; p_limita?: number }; Returns: { id: string; order_id: string; okazii_order_id: number; awb_trimis: string | null }[] }
      okazii_comenzi_cu_factura_de_trimis: { Args: { p_business_id: string; p_limita?: number }; Returns: { id: string; order_id: string; okazii_order_id: number; factura_trimisa: string | null }[] }
      altex_comenzi_cu_awb_de_trimis: { Args: { p_business_id: string; p_limita?: number }; Returns: { id: string; order_id: string; altex_order_id: number; awb_numar: string | null }[] }
      altex_comenzi_cu_factura_de_trimis: { Args: { p_business_id: string; p_limita?: number }; Returns: { id: string; order_id: string; altex_order_id: number; factura_numar: string | null }[] }
      vezi_ritm_extern: { Args: { p_cheie: string; p_fereastra_ms?: number }; Returns: Json }
      pune_pauza_ritm_extern: { Args: { p_cheie: string; p_ms: number }; Returns: string }
      curata_ritm_extern: { Args: Record<PropertyKey, never>; Returns: number }
      revendica_din_coada: { Args: { p_coada: string; p_limita?: number; p_lease?: unknown }; Returns: Json[] }
      revendica_stoc_complet: { Args: { p_produse: Json; p_variante: Json }; Returns: Json }
      /* ⚠ `p_tinta` e A DOUA INCUIETOARE: lucrul cumparat, fara id-ul de intentie. Optionala,
         deci ceilalti furnizori raman neatinsi. Vezi migrations/2026-12-26-registru-tinta-idempotenta.sql */
      rezerva_operatie_externa: { Args: { p_business_id: string | null; p_order_id: string | null; p_fel: string; p_furnizor: string; p_cheie: string; p_tinta?: string | null }; Returns: Json }
      incheie_operatie_externa: { Args: { p_id: string; p_business_id: string | null; p_stare: string; p_referinta_externa?: string | null; p_detalii?: Json; p_eroare?: string | null }; Returns: Json }
      marcheaza_operatie_anulata: { Args: { p_business_id: string | null; p_cheie: string }; Returns: Json }
      aboutyou_elibereaza_anulari: { Args: { p_business_id: string; p_order_number: string; p_linii: Json }; Returns: Json }
      aboutyou_generatie_noua: { Args: { p_listing_id: string }; Returns: number }
      /* ⚠ `Returns: number | null` — NULL cand randul de listare nu mai exista (a fost scos
         sau refacut intre timp): atunci NU se mai trimite nimic la ei. */
      aboutyou_ceas_pentru_listare: {
        Args: { p_business_id: string; p_style_key: string; p_listare_id: string; p_dorit: string | null }
        Returns: number | null
      }
      /* ⚠ `Returns: number | null` — NULL cand ceasul s-a miscat de la scoatere incoace
         (aproape sigur o relistare): reasertarea nu mai are ce sa stinga. */
      aboutyou_ceas_pentru_reasertare: {
        Args: { p_business_id: string; p_style_key: string; p_generatie_asteptata: number | null }
        Returns: number | null
      }
      aboutyou_ceas_urmator: { Args: { p_business_id: string; p_style_key: string; p_dorit: string | null }; Returns: number }
      aboutyou_incheie_scoaterea: { Args: { p_business_id: string; p_style_key: string; p_generatie: number | null }; Returns: string }
      /* ⚠ Randul de listare SI variantele, intr-o singura tranzactie: ori se schimba tot, ori
         nimic. `p_campuri` se aplica peste coloanele tabelei fara ca ele sa fie numite in SQL. */
      aboutyou_salveaza_listarea: {
        Args: {
          p_business_id: string; p_style_key: string; p_product_id: string
          p_campuri: Json; p_randuri: Json
          /* ⚠ Incarnarea de la care a pornit salvarea. `null` = „am inceput fara listare", si numai
             atunci se poate crea una. Vezi migratia 2026-12-12. */
          p_listare_asteptata?: string | null
        }
        Returns: Json
      }
      aboutyou_salveaza_variante: { Args: { p_business_id: string; p_listing_id: string; p_randuri: Json }; Returns: Json }
      aboutyou_repune_stoc_retur: { Args: { p_business_id: string; p_retur_id: string }; Returns: Json }
      /* Dezabonatii (si adresele respinse sau marcate spam) din theMarketer, in `recovery_optout`.
         Intoarce cate randuri noi a scris. Vezi `migrations/2027-02-07-themarketer.sql`. */
      themarketer_dezaboneaza: { Args: { p_business: string; p_emailuri: string[]; p_motiv: string }; Returns: number }
      /* Adresele clientilor de anonimizat (fara marketplace), citite INAINTE de `customer_anonymize`. */
      themarketer_emailurile_clientilor: { Args: { bid: string; p_keys: string[] }; Returns: string[] }
      trendyol_comenzi_de_facturat: { Args: { p_business_id: string; p_limita?: number; p_de_la?: number }; Returns: { order_id: string; shipment_package_id: string }[] }
      trendyol_magazine_cu_loturi_deschise: { Args: Record<string, never>; Returns: { business_id: string; cate: number }[] }
      trendyol_magazine_de_reconciliat: { Args: Record<string, never>; Returns: { business_id: string; cate: number }[] }
      trendyol_repune_stoc_retur: { Args: { p_business_id: string; p_claim_item_id: string }; Returns: Json }
      scrie_variante_daca_neschimbat: { Args: { p_business: string; p_product: string; p_asteptat: Json; p_nou: Json }; Returns: string }
      site_analytics_breakdown_zile: { Args: { bid: string; p_zile: number }; Returns: unknown }
      sterge_comanda: { Args: { p_order_id: string; p_business_id?: string }; Returns: Json }
      claim_discount_use: {
        Args: { p_discount_id: string; p_customer_phone: string | null; p_customer_email: string | null }
        Returns: string | null
      }
      consuma_limita: {
        Args: {
          p_blocare_sec?: number
          p_cheie: string
          p_cost?: number
          p_fereastra_sec: number
          p_limita: number
        }
        Returns: {
          blocat_pana: string
          permis: boolean
        }[]
      }
      curata_limite: { Args: never; Returns: number }
      customer_anonymize: {
        Args: { bid: string; p_keys: string[] }
        Returns: {
          comenzi: number
          contacte: number
          cosuri: number
          retururi: number
          mesaje: number
        }[]
      }
      customer_add_manual: {
        Args: {
          bid: string
          p_name: string
          p_email?: string
          p_phone?: string
          p_address?: string
          p_city?: string
          p_county?: string
          p_postcode?: string
        }
        Returns: {
          stare: string
          cheie: string
        }[]
      }
      customer_delete_contact: {
        Args: { bid: string; p_key: string }
        Returns: number
      }
      customer_filter_options: {
        Args: { bid: string }
        Returns: {
          fel: string
          valoare: string
          cati: number
        }[]
      }
      customer_in_segment: {
        Args: {
          seg: string
          order_count: number
          valid_order_count: number
          cancelled_count: number
          refunded_count: number
          orders_value: number
          first_order_at: string | null
          last_order_at: string | null
          vip_lei?: number
        }
        Returns: boolean
      }
      customer_segment_sizes: {
        Args: { bid: string }
        Returns: {
          segment_id: string
          cati: number
        }[]
      }
      customer_segment_counts: {
        Args: { bid: string; p_vip_lei?: number }
        Returns: {
          segment: string
          cati: number
        }[]
      }
      discount_stats: {
        Args: { bid: string }
        Returns: {
          discount_id: string
          comenzi_total: number
          comenzi_valide: number
          comenzi_cazute: number
          bani_dati: number
          vanzari: number
          comenzi_cu_transport_oferit: number
        }[]
      }
      offer_stoc: {
        Args: { bid: string }
        Returns: { offer_id: string; cerute: number; ramase: number }[]
      }
      oferte_de_anuntat_fara_stoc: {
        Args: { plafon?: number }
        Returns: {
          offer_id: string
          business_id: string
          user_id: string
          nume: string
          cerute: number
          ramase: number
        }[]
      }
      brand_salveaza_detalii: {
        Args: {
          p_business: string
          p_descriere: string | null
          p_logo: string | null
          p_nume: string
        }
        Returns: undefined
      }
      catalog_branduri: {
        Args: {
          p_business: string
          p_fara_imagini: boolean
          p_fara_stoc_ascuns: boolean
        }
        Returns: {
          brand: string
          descriere: string | null
          logo_url: string | null
          produse: number
        }[]
      }
      domeniu_pentru_proxy: {
        Args: { p_domenii: string[] }
        Returns: {
          culoare: string | null
          custom_domain: string
          is_published: boolean
          logo_url: string | null
          nume: string
          slug: string
        }[]
      }
      produse_branduri: {
        Args: { p_business: string }
        Returns: {
          brand: string
          produse: number
        }[]
      }
      produse_redenumeste_brandul: {
        Args: { p_business: string; p_nou: string | null; p_vechi: string }
        Returns: string[]
      }
      produse_seteaza_brandul: {
        Args: { p_brand: string | null; p_business: string; p_ids: string[] }
        Returns: string[]
      }
      produse_vandute: {
        Args: {
          bid: string
          categorii: string[]
          exclude_ids?: string[]
          p_limit?: number
          zile?: number
        }
        Returns: { product_id: string; bucati: number }[]
      }
      offer_state: {
        Args: {
          p_is_active: boolean
          p_starts_at: string | null
          p_ends_at: string | null
        }
        Returns: string
      }
      offers_page: {
        Args: {
          bid: string
          search?: string | null
          p_stare?: string
          sort_key?: string
          page_limit?: number
          page_offset?: number
        }
        Returns: {
          id: string
          type: string
          name: string
          is_active: boolean
          priority: number
          trigger: Json
          config: Json
          display: Json
          starts_at: string | null
          ends_at: string | null
          impressions: number
          conversions: number
          revenue_added: number
          created_at: string
          updated_at: string
          stare: string
          produse_cerute: number
          produse_ramase: number
          total_count: number
        }[]
      }
      offer_state_counts: {
        Args: { bid: string; search?: string | null }
        Returns: { stare: string; cate: number }[]
      }
      offer_totaluri: {
        Args: { bid: string }
        Returns: {
          oferte: number
          oferte_active: number
          afisari: number
          acceptari: number
          venit: number
          comenzi_cazute: number
          bani_dati_cazuti: number
          oferte_ciuntite: number
          oferte_moarte: number
        }[]
      }
      discount_orders_fara_legatura: {
        Args: { bid: string }
        Returns: number
      }
      discount_state: {
        Args: {
          p_is_active: boolean
          p_starts_at: string | null
          p_expires_at: string | null
          p_max_uses: number | null
          p_uses_count: number
        }
        Returns: string
      }
      discounts_page: {
        Args: {
          bid: string
          search?: string | null
          p_stare?: string
          sort_key?: string
          page_limit?: number
          page_offset?: number
        }
        Returns: {
          id: string
          code: string
          type: string
          value: number
          min_order_amount: number | null
          max_uses: number | null
          uses_count: number
          is_active: boolean
          starts_at: string | null
          expires_at: string | null
          per_customer_limit: number | null
          doar_prima_comanda: boolean
          restrangere: Json
          created_at: string
          updated_at: string
          stare: string
          comenzi_total: number
          comenzi_valide: number
          comenzi_cazute: number
          bani_dati: number
          vanzari: number
          comenzi_cu_transport_oferit: number
          total_count: number
        }[]
      }
      discount_state_counts: {
        Args: { bid: string; search?: string | null }
        Returns: { stare: string; cate: number }[]
      }
      discount_totaluri: {
        Args: { bid: string }
        Returns: {
          coduri: number
          coduri_folosibile: number
          comenzi: number
          bani_dati: number
          vanzari: number
        }[]
      }
      customer_activity: {
        Args: { bid: string; cust_key: string; page_limit?: number }
        Returns: {
          cand: string
          detaliu: string
          fel: string
          legatura_id: string
          suma: number
          titlu: string
        }[]
      }
      customer_orders: {
        Args: {
          bid: string
          cust_key: string
          page_limit?: number
          page_offset?: number
        }
        Returns: {
          created_at: string
          id: string
          item_count: number
          order_number: string
          payment_method: string
          payment_status: string
          status: string
          total: number
          total_count: number
        }[]
      }
      comanda_incasata: {
        Args: {
          p_payment_method: string
          p_payment_status: string
          p_status: string
        }
        Returns: boolean
      }
      cont_anuleaza_comanda: {
        Args: { p_business: string; p_cont: string; p_order: string }
        Returns: { motiv: string; ok: boolean }[]
      }
      cont_contactele_mele: {
        Args: { p_business: string; p_cont: string }
        Returns: {
          creat_la: string
          fel: string
          valoare: string
          valoare_bruta: string
          verificat: boolean
        }[]
      }
      cont_curatenie: {
        Args: Record<PropertyKey, never>
        Returns: {
          blocate: number
          coduri: number
          dispozitive: number
          instiintari: number
          jurnal: number
          sesiuni: number
        }[]
      }
      cont_dispozitiv_adauga: {
        Args: { p_business: string; p_cont: string; p_jeton_hash: string; p_zile?: number }
        Returns: boolean
      }
      cont_dispozitiv_cunoscut: {
        Args: { p_business: string; p_cont: string; p_jeton_hash: string }
        Returns: boolean
      }
      cont_intrare_cu_parola: {
        Args: { p_business: string; p_cont: string; p_ip?: string | null }
        Returns: boolean
      }
      cont_incercare_parola: {
        Args: { p_business: string; p_cont: string; p_ip?: string | null }
        Returns: { blocat: boolean; id: number | null }[]
      }
      cont_incercare_reusita: {
        Args: { p_business: string; p_id: number }
        Returns: undefined
      }
      cont_intrare_esuata: {
        Args: { p_business: string; p_cont?: string | null; p_ip?: string | null }
        Returns: undefined
      }
      cont_panou_chei: {
        Args: { p_business: string; p_chei?: string[] | null }
        Returns: { cheie: string; cont_id: string }[]
      }
      cont_panou_comanda_de_legat: {
        Args: { p_business: string; p_cont: string; p_numar: string }
        Returns: {
          creata_la: string
          email_client: string | null
          legata_de: string | null
          marketplace: boolean
          numar: string
          nume_client: string | null
          order_id: string
          se_potriveste: boolean
          stare: string
          telefon_client: string | null
          total: number
        }[]
      }
      cont_panou_conturile_comenzilor: {
        Args: { p_business: string; p_orders: string[] }
        Returns: {
          cont_id: string
          email: string | null
          nume: string | null
          order_id: string
          temei: string
        }[]
      }
      cont_panou_dezleaga_comanda: {
        Args: { p_business: string; p_cont: string; p_order: string }
        Returns: string
      }
      cont_panou_fisa: {
        Args: { p_business: string; p_cont: string }
        Returns: Json
      }
      cont_panou_iesire: {
        Args: { p_business: string; p_cont: string }
        Returns: { ok: boolean; sesiuni: number }[]
      }
      cont_panou_leaga_comanda: {
        Args: { p_business: string; p_cont: string; p_order: string }
        Returns: string
      }
      cont_panou_lista: {
        Args: {
          p_business: string
          p_cautare?: string | null
          p_decalaj?: number
          p_limita?: number
          p_ordine?: string
          p_stare?: string
        }
        Returns: {
          are_parola: boolean
          comenzi: number
          cont_id: string
          creat_la: string
          email: string | null
          email_confirmat: boolean
          nume: string | null
          primeste_email: boolean
          suspendat_la: string | null
          telefon: string | null
          total_randuri: number
          ultima_intrare: string | null
        }[]
      }
      cont_panou_reactiveaza: {
        Args: { p_business: string; p_cont: string }
        Returns: string
      }
      cont_panou_sterge: {
        Args: { p_business: string; p_cont: string }
        Returns: { comenzi_ramase: number; ok: boolean }[]
      }
      cont_panou_sumar: {
        Args: { p_business: string }
        Returns: {
          activi_30_zile: number
          conturi: number
          cu_comenzi: number
          suspendate: number
        }[]
      }
      cont_panou_suspenda: {
        Args: { p_business: string; p_cont: string; p_motiv?: string | null }
        Returns: string
      }
      cont_parola_contului: {
        Args: { p_business: string; p_cont: string }
        Returns: { are_parola: boolean; email: string | null; parola_hash: string | null }[]
      }
      cont_parola_pentru_intrare: {
        Args: { p_business: string; p_email: string; p_ip?: string | null }
        Returns: { blocat_cont: boolean; blocat_ip: boolean; cont_id: string | null; parola_hash: string | null }[]
      }
      cont_raportul_comenzilor: {
        Args: {
          p_business: string
          p_cautare?: string
          p_cont: string
          p_de_la?: string
          p_limita?: number
          p_pana_la?: string
          p_stare?: string
        }
        Returns: {
          adresa_livrare: Json
          awburi: string
          bucati: number
          creata_la: string
          destinatar: string
          incasata: boolean
          numar: string
          produse: string
          stare: string
          telefon: string
          total: number
          total_randuri: number
          vedere: string
        }[]
      }
      cont_retrimite_cod: {
        Args: { p_business: string; p_cod_hash: string; p_ip?: string | null; p_minute?: number; p_provocare_hash: string }
        Returns: { destinatie: string | null; motiv: string; ok: boolean; scop: string | null }[]
      }
      cont_rupe_legaturile: {
        Args: { bid: string; p_keys: string[] }
        Returns: number
      }
      cont_schimba_parola: {
        Args: { p_business: string; p_cont: string; p_ip?: string | null; p_parola_hash: string }
        Returns: boolean
      }
      cont_verifica_suspendarea: {
        Args: { p_business: string; p_cont: string; p_ip?: string | null }
        Returns: boolean
      }
      cont_verifica_provocare: {
        Args: { p_business: string; p_cod_hash: string; p_ip?: string | null; p_parola_hash?: string | null; p_provocare_hash: string }
        Returns: { cont_id: string | null; cont_nou: boolean; motiv: string; ok: boolean; scop: string | null }[]
      }
      cont_export: {
        Args: { p_business: string; p_cont: string }
        Returns: Json
      }
      cont_retururile_mele: {
        Args: { p_business: string; p_cont: string }
        Returns: {
          bucati: number
          creat_la: string
          fel_restituire: string | null
          iban_mascat: string | null
          motiv: string | null
          numar_comanda: string
          order_id: string | null
          produse: Json
          retur_id: string
          stare: string
        }[]
      }
      cont_sterge: {
        Args: { p_business: string; p_cont: string }
        Returns: { comenzi_ramase: number; ok: boolean }[]
      }
      cont_sterge_contact: {
        Args: { p_business: string; p_cont: string; p_fel: string; p_valoare: string }
        Returns: { motiv: string; ok: boolean }[]
      }
      cont_cate_conturi: {
        Args: { p_business: string }
        Returns: number
      }
      cont_cere_cod: {
        Args: {
          p_business: string
          p_cod_hash: string
          p_cont?: string | null
          p_destinatie_bruta: string
          p_fel: string
          p_ip?: string | null
          p_minute?: number
          p_parola_hash?: string | null
          p_provocare_hash?: string | null
          p_scop: string
        }
        Returns: { destinatie: string | null; motiv: string; ok: boolean }[]
      }
      cont_comanda_mea: {
        Args: { p_business: string; p_cont: string; p_order: string }
        Returns: {
          awb: string | null
          awb_emis_la: string | null
          cod_reducere: string | null
          cota_tva: number | null
          creata_la: string
          curier: string | null
          curier_real: string | null
          detalii: string | null
          economie_oferte: number | null
          factura: Json | null
          firma: Json | null
          incasata: boolean
          linii: Json
          livrare: Json | null
          metoda_plata: string | null
          numar: string
          order_id: string
          reducere: number | null
          reducere_card: number | null
          reducere_ramburs: number | null
          regim_tva: boolean | null
          stare: string
          stare_plata: string | null
          subtotal: number | null
          taxa_ramburs: number | null
          total: number
          transport: number | null
          tva: number | null
          urmarire: string | null
          vedere: string
        }[]
      }
      cont_comenzile_mele: {
        Args: {
          p_business: string
          p_cautare?: string
          p_cont: string
          p_de_la?: string
          p_decalaj?: number
          p_limita?: number
          p_pana_la?: string
          p_stare?: string
        }
        Returns: {
          are_factura: boolean
          bucati: number
          creata_la: string
          incasata: boolean
          miniaturi: Json
          numar: string
          order_id: string
          produse: number
          stare: string
          total: number
          total_randuri: number
          vedere: string
        }[]
      }
      cont_facturile_mele: {
        Args: {
          p_business: string
          p_cont: string
          p_decalaj?: number
          p_limita?: number
        }
        Returns: {
          comanda_la: string
          document: Json
          firma_cui: string | null
          firma_denumire: string | null
          numar_comanda: string
          order_id: string
          stare_comanda: string
          total_comanda: number
          total_randuri: number
        }[]
      }
      cont_rezumat: {
        Args: { p_business: string; p_cont: string }
        Returns: {
          comenzi: number
          facturi: number
          in_curs: number
          poza_la: string | null
          retururi: number
        }[]
      }
      cont_iesi_de_peste_tot: {
        Args: { p_business: string; p_cont: string }
        Returns: undefined
      }
      cont_buget_email_epuizat: {
        Args: { p_business: string }
        Returns: boolean
      }
      cont_intrari_recente: {
        Args: { p_business: string }
        Returns: number
      }
      cont_leaga_comanda_plasata: {
        Args: { p_business: string; p_cont: string; p_order: string }
        Returns: boolean
      }
      cont_maturare: {
        Args: { p_business: string; p_cont: string }
        Returns: number
      }
      cont_preferinte: {
        Args: { p_business: string; p_cont: string }
        Returns: {
          are_email: boolean
          are_telefon: boolean
          primeste_email: boolean
          primeste_sms: boolean
        }[]
      }
      cont_profil: {
        Args: { p_business: string; p_cont: string }
        Returns: {
          adresa: Json | null
          nume: string
          poza_la: string | null
          telefon: string | null
        }[]
      }
      cont_profil_salveaza: {
        Args: {
          p_adresa: string | null
          p_business: string
          p_cod_postal: string | null
          p_cont: string
          p_judet: string | null
          p_localitate: string | null
          p_nume: string
          p_telefon: string | null
        }
        Returns: string
      }
      cont_poza: {
        Args: { p_business: string; p_cont: string }
        Returns: {
          imagine_b64: string
          schimbata_la: string
        }[]
      }
      cont_poza_salveaza: {
        Args: { p_business: string; p_cont: string; p_imagine_b64: string }
        Returns: string
      }
      cont_poza_sterge: {
        Args: { p_business: string; p_cont: string }
        Returns: boolean
      }
      cont_preferinte_schimba: {
        Args: {
          p_business: string
          p_canal: string
          p_cont: string
          p_vrea: boolean
        }
        Returns: undefined
      }
      cont_sesiune_creeaza: {
        Args: {
          p_business: string
          p_cont: string
          p_ip?: string | null
          p_jeton_hash: string
        }
        Returns: { expira_la: string; sesiune_id: string }[]
      }
      cont_sesiune_incheie: {
        Args: { p_business: string; p_jeton_hash: string }
        Returns: undefined
      }
      cont_sesiune_roteste: {
        Args: { p_business: string; p_jeton_nou: string; p_jeton_vechi: string }
        Returns: { expira_la: string; sesiune_id: string }[]
      }
      cont_sesiune_verifica: {
        Args: { p_business: string; p_jeton_hash: string }
        Returns: { cont_id: string; nume: string; trebuie_rotit: boolean }[]
      }
      cont_verifica_cod: {
        Args: {
          p_business: string
          p_cod_hash: string
          p_cont?: string | null
          p_destinatie_bruta: string
          p_fel: string
          p_scop: string
        }
        Returns: { cont_id: string | null; motiv: string; ok: boolean }[]
      }
      customers_aggregate: {
        Args: {
          bid: string
          p_segment?: string
          p_valoare_max?: number
          p_valoare_min?: number
          p_vip_lei?: number
          p_judet?: string
          p_canal?: string
          p_chei?: string[]
          page_limit?: number
          page_offset?: number
          search?: string
          sort_key?: string
        }
        Returns: {
          address: string
          aov: number
          cancelled_count: number
          city: string
          collected_total: number
          county: string
          email: string
          first_order_at: string
          key: string
          last_order_at: string
          last_status: string
          source: string
          canal: string
          name: string
          order_count: number
          orders_value: number
          phone: string
          refunded_count: number
          total_count: number
          valid_order_count: number
        }[]
      }
      customers_summary: {
        Args: { bid: string; p_de_la?: string; p_pana?: string }
        Returns: {
          buyers: number
          collected_total: number
          imported_contacts: number
          orders_value: number
          return_rate: number
          returning_customers: number
          total_contacts: number
          value_per_customer: number
        }[]
      }
      decrement_stock: {
        Args: { p_product_id: string; p_quantity: number }
        Returns: undefined
      }
      decrement_stock_batch: { Args: { p_items: Json }; Returns: undefined }
      decrement_variant_stock_batch: {
        Args: { p_items: Json }
        Returns: undefined
      }
      increment_offer_stats: {
        Args: {
          p_conversions?: number
          p_impressions?: number
          p_offer_id: string
          p_revenue?: number
        }
        Returns: undefined
      }
      increment_referral_balance: {
        Args: { p_amount: number; p_user_id: string }
        Returns: undefined
      }
      increment_tool_views: { Args: { tool_id: string }; Returns: undefined }
      is_admin: { Args: never; Returns: boolean }
      mark_payout_complete: {
        Args: { p_amount: number; p_user_id: string }
        Returns: undefined
      }
      next_order_number: { Args: { p_business_id: string }; Returns: number }
      normalize_phone: { Args: { raw: string }; Returns: string }
      discount_customer_key: {
        Args: { customer_phone: string | null; customer_email: string | null }
        Returns: string | null
      }
      order_customer_key: {
        Args: {
          customer_email: string
          customer_phone: string
          order_id: string
        }
        Returns: string
      }
      orders_county_counts: {
        Args: { bid: string }
        Returns: {
          cnt: number
          county: string
        }[]
      }
      orders_daily_revenue: {
        Args: { bid: string; t_from: string; t_to?: string }
        Returns: {
          day: string
          order_count: number
          revenue: number
        }[]
      }
      orders_revenue_sum: {
        Args: { bid: string; t_from: string; t_to?: string }
        Returns: number
      }
      orders_status_counts: {
        Args: { bid: string }
        Returns: {
          cnt: number
          status: string
        }[]
      }
      reclaim_order_discount: { Args: { p_order_id: string }; Returns: string }
      /* ⚠ `Returns: string | null` — NULL cand magazinul n-are plaja sau cand
         s-a epuizat. Apelantul TREBUIE sa trateze cazul: vezi comentariul din
         migrations/2026-09-02-posta-curier.sql. */
      posta_aloca_cod: {
        Args: { p_business_id: string }
        Returns: string | null
      }
      release_discount_claim: { Args: { p_use_id: string }; Returns: boolean }
      reserve_discount_for_customer: {
        Args: { p_discount_id: string; p_customer_key: string | null }
        Returns: string | null
      }
      release_order_discount: { Args: { p_order_id: string }; Returns: boolean }
      repretuieste_pachetele_cu: {
        Args: { p_component_id: string }
        Returns: undefined
      }
      reserve_payout_balance: {
        Args: { p_amount: number; p_user_id: string }
        Returns: undefined
      }
      reseteaza_limita: { Args: { p_cheie: string }; Returns: undefined }
      saga_elibereaza_apelul: {
        Args: { p_business_id: string; p_detinator: string }
        Returns: undefined
      }
      saga_ocupa_apelul: {
        Args: { p_business_id: string; p_detinator: string; p_secunde?: number }
        Returns: boolean
      }
      saga_roteste_cheia: {
        Args: { p_business_id: string; p_cheie_noua: string; p_cheie_veche: string }
        Returns: boolean
      }
      cosuri_abandonate_grafic: {
        Args: {
          p_business: string
          p_de_la: string
          p_pana: string
          p_minute?: number
          p_zile?: number
        }
        Returns: {
          ziua: string
          abandonate: number
          valoare_abandonata: number
          recuperate: number
          valoare_recuperata: number
        }[]
      }
      cosuri_abandonate_palnie: {
        Args: {
          p_business: string
          p_de_la: string
          p_pana: string
          p_minute?: number
          p_zile?: number
        }
        Returns: {
          salvate: number
          neterminate: number
          contactate: number
          deschise: number
          recuperate: number
        }[]
      }
      cosuri_abandonate_produse: {
        Args: {
          p_business: string
          p_de_la: string
          p_pana: string
          p_minute?: number
          p_zile?: number
          p_limita?: number
        }
        Returns: {
          produs_id: string
          nume: string
          poza: string | null
          cosuri: number
          cosuri_abandonate: number
          bucati_abandonate: number
          valoare_abandonata: number
          recuperate: number
        }[]
      }
      cosuri_abandonate_sumar: {
        Args: {
          p_business: string
          p_de_la: string
          p_pana: string
          p_minute?: number
          p_zile?: number
        }
        Returns: {
          abandonate: number
          valoare_abandonata: number
          valoare_medie: number
          convertite: number
          rata_abandon: number
          atribuite: number
          valoare_atribuita: number
          asistate: number
          valoare_asistata: number
          organice: number
          valoare_organica: number
        }[]
      }
      site_analytics_breakdown: {
        Args: { bid: string; t_from: string }
        Returns: {
          cnt: number
          device: string
          event_type: string
          source: string
        }[]
      }
    }
    Enums: {
      difficulty_level: "incepator" | "intermediar" | "avansat"
      pricing_type: "gratuit" | "freemium" | "platit"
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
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
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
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
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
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
      difficulty_level: ["incepator", "intermediar", "avansat"],
      pricing_type: ["gratuit", "freemium", "platit"],
    },
  },
} as const
