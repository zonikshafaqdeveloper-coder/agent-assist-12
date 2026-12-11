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
      agent_logs: {
        Row: {
          created_at: string
          id: string
          level: string
          message: string
          task_id: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          level?: string
          message: string
          task_id?: string | null
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          level?: string
          message?: string
          task_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_logs_task_id_fkey"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_settings: {
        Row: {
          allow_clipboard: boolean
          auto_approve: boolean
          autopilot_mode: boolean
          daily_email_limit: number
          daily_post_limit: number
          domain_whitelist: string[]
          image_provider: string
          kill_switch: boolean
          max_steps: number
          model: string
          timezone: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          allow_clipboard?: boolean
          auto_approve?: boolean
          autopilot_mode?: boolean
          daily_email_limit?: number
          daily_post_limit?: number
          domain_whitelist?: string[]
          image_provider?: string
          kill_switch?: boolean
          max_steps?: number
          model?: string
          timezone?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          allow_clipboard?: boolean
          auto_approve?: boolean
          autopilot_mode?: boolean
          daily_email_limit?: number
          daily_post_limit?: number
          domain_whitelist?: string[]
          image_provider?: string
          kill_switch?: boolean
          max_steps?: number
          model?: string
          timezone?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      ai_keys: {
        Row: {
          api_key: string
          created_at: string
          id: string
          label: string | null
          last_error: string | null
          last4: string
          provider: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          api_key: string
          created_at?: string
          id?: string
          label?: string | null
          last_error?: string | null
          last4: string
          provider?: string
          user_id: string
        }
        Update: {
          api_key?: string
          created_at?: string
          id?: string
          label?: string | null
          last_error?: string | null
          last4?: string
          provider?: string
          user_id?: string
        }
        Relationships: []
      }
      brand_profiles: {
        Row: {
          business_name: string | null
          default_hashtags: string | null
          language: string
          niche: string | null
          tone: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          business_name?: string | null
          default_hashtags?: string | null
          language?: string
          niche?: string | null
          tone?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          business_name?: string | null
          default_hashtags?: string | null
          language?: string
          niche?: string | null
          tone?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      browser_commands: {
        Row: {
          action: string
          created_at: string
          device_id: string
          error: string | null
          finished_at: string | null
          id: string
          params: NonNullable<Json>
          result: Json | null
          status: string
          step_id: string | null
          task_id: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          action: string
          created_at?: string
          device_id: string
          error?: string | null
          finished_at?: string | null
          id?: string
          params?: NonNullable<Json>
          result?: Json | null
          status?: string
          step_id?: string | null
          task_id?: string | null
          user_id: string
        }
        Update: {
          action?: string
          created_at?: string
          device_id?: string
          error?: string | null
          finished_at?: string | null
          id?: string
          params?: NonNullable<Json>
          result?: Json | null
          status?: string
          step_id?: string | null
          task_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "browser_commands_device_id_fkey"
            columns: ["device_id"]
            isOneToOne: false
            referencedRelation: "extension_devices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "browser_commands_step_id_fkey"
            columns: ["step_id"]
            isOneToOne: false
            referencedRelation: "task_steps"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "browser_commands_task_id_fkey"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      extension_devices: {
        Row: {
          created_at: string
          device_name: string
          id: string
          last_seen: string
          status: string
          token_hash: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          device_name?: string
          id?: string
          last_seen?: string
          status?: string
          token_hash: string
          user_id: string
        }
        Update: {
          created_at?: string
          device_name?: string
          id?: string
          last_seen?: string
          status?: string
          token_hash?: string
          user_id?: string
        }
        Relationships: []
      }
      extension_pairings: {
        Row: {
          code: string
          created_at: string
          expires_at: string
          id: string
          used_at: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          code: string
          created_at?: string
          expires_at: string
          id?: string
          used_at?: string | null
          user_id: string
        }
        Update: {
          code?: string
          created_at?: string
          expires_at?: string
          id?: string
          used_at?: string | null
          user_id?: string
        }
        Relationships: []
      }
      instagram_accounts: {
        Row: {
          account_type: string | null
          connected_at: string
          ig_user_id: string
          needs_reconnect: boolean
          profile_picture_url: string | null
          token_expires_at: string | null
          updated_at: string
          user_id: string
          username: string | null
        }
        ComputedFields: never
        Insert: {
          account_type?: string | null
          connected_at?: string
          ig_user_id: string
          needs_reconnect?: boolean
          profile_picture_url?: string | null
          token_expires_at?: string | null
          updated_at?: string
          user_id: string
          username?: string | null
        }
        Update: {
          account_type?: string | null
          connected_at?: string
          ig_user_id?: string
          needs_reconnect?: boolean
          profile_picture_url?: string | null
          token_expires_at?: string | null
          updated_at?: string
          user_id?: string
          username?: string | null
        }
        Relationships: []
      }
      instagram_oauth_states: {
        Row: {
          created_at: string
          state: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          state: string
          user_id: string
        }
        Update: {
          created_at?: string
          state?: string
          user_id?: string
        }
        Relationships: []
      }
      instagram_tokens: {
        Row: {
          access_token: string
          expires_at: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          access_token: string
          expires_at?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          access_token?: string
          expires_at?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      media_assets: {
        Row: {
          alt_text: string | null
          created_at: string
          height: number | null
          id: string
          kind: string
          mime: string | null
          prompt: string | null
          source: string | null
          storage_path: string
          tags: string[]
          task_id: string | null
          user_id: string
          width: number | null
        }
        ComputedFields: never
        Insert: {
          alt_text?: string | null
          created_at?: string
          height?: number | null
          id?: string
          kind?: string
          mime?: string | null
          prompt?: string | null
          source?: string | null
          storage_path: string
          tags?: string[]
          task_id?: string | null
          user_id: string
          width?: number | null
        }
        Update: {
          alt_text?: string | null
          created_at?: string
          height?: number | null
          id?: string
          kind?: string
          mime?: string | null
          prompt?: string | null
          source?: string | null
          storage_path?: string
          tags?: string[]
          task_id?: string | null
          user_id?: string
          width?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "media_assets_task_id_fkey"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      post_insights: {
        Row: {
          caption: string | null
          comments: number | null
          fetched_at: string
          id: string
          impressions: number | null
          instagram_media_id: string
          likes: number | null
          media_type: string | null
          permalink: string | null
          posted_at: string | null
          reach: number | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          caption?: string | null
          comments?: number | null
          fetched_at?: string
          id?: string
          impressions?: number | null
          instagram_media_id: string
          likes?: number | null
          media_type?: string | null
          permalink?: string | null
          posted_at?: string | null
          reach?: number | null
          user_id: string
        }
        Update: {
          caption?: string | null
          comments?: number | null
          fetched_at?: string
          id?: string
          impressions?: number | null
          instagram_media_id?: string
          likes?: number | null
          media_type?: string | null
          permalink?: string | null
          posted_at?: string | null
          reach?: number | null
          user_id?: string
        }
        Relationships: []
      }
      profiles: {
        Row: {
          created_at: string
          email: string | null
          full_name: string | null
          id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email?: string | null
          full_name?: string | null
          id: string
        }
        Update: {
          created_at?: string
          email?: string | null
          full_name?: string | null
          id?: string
        }
        Relationships: []
      }
      scheduled_posts: {
        Row: {
          alt_text: string | null
          approved_at: string | null
          approved_by: string | null
          attempts: number
          caption: string | null
          created_at: string
          error: string | null
          hashtags: string | null
          id: string
          instagram_media_id: string | null
          media_ids: string[]
          permalink: string | null
          published_at: string | null
          scheduled_for: string | null
          status: string
          task_id: string | null
          timezone: string
          type: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          alt_text?: string | null
          approved_at?: string | null
          approved_by?: string | null
          attempts?: number
          caption?: string | null
          created_at?: string
          error?: string | null
          hashtags?: string | null
          id?: string
          instagram_media_id?: string | null
          media_ids?: string[]
          permalink?: string | null
          published_at?: string | null
          scheduled_for?: string | null
          status?: string
          task_id?: string | null
          timezone?: string
          type?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          alt_text?: string | null
          approved_at?: string | null
          approved_by?: string | null
          attempts?: number
          caption?: string | null
          created_at?: string
          error?: string | null
          hashtags?: string | null
          id?: string
          instagram_media_id?: string | null
          media_ids?: string[]
          permalink?: string | null
          published_at?: string | null
          scheduled_for?: string | null
          status?: string
          task_id?: string | null
          timezone?: string
          type?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "scheduled_posts_task_id_fkey"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      task_steps: {
        Row: {
          created_at: string
          detail: string | null
          id: string
          logs: string | null
          needs_approval: boolean
          preview: string | null
          result: string | null
          screenshot_url: string | null
          status: string
          step_index: number
          task_id: string
          title: string
          tool: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          detail?: string | null
          id?: string
          logs?: string | null
          needs_approval?: boolean
          preview?: string | null
          result?: string | null
          screenshot_url?: string | null
          status?: string
          step_index: number
          task_id: string
          title: string
          tool?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          detail?: string | null
          id?: string
          logs?: string | null
          needs_approval?: boolean
          preview?: string | null
          result?: string | null
          screenshot_url?: string | null
          status?: string
          step_index?: number
          task_id?: string
          title?: string
          tool?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "task_steps_task_id_fkey"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      tasks: {
        Row: {
          created_at: string
          id: string
          prompt: string
          status: string
          summary: string | null
          title: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          prompt: string
          status?: string
          summary?: string | null
          title: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          prompt?: string
          status?: string
          summary?: string | null
          title?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      websites: {
        Row: {
          created_at: string
          error: string | null
          html: string | null
          id: string
          prd: string | null
          status: string
          title: string | null
          topic: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          error?: string | null
          html?: string | null
          id?: string
          prd?: string | null
          status?: string
          title?: string | null
          topic: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          error?: string | null
          html?: string | null
          id?: string
          prd?: string | null
          status?: string
          title?: string | null
          topic?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      [_ in never]: never
    }
    Enums: {
      [_ in never]: never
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
    Enums: {},
  },
} as const
