
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "graphql_public": {
          Tables: {
            [_ in never]: never
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "graphql":
{ Args: { "extensions"?: Json,"operationName"?: string,"query"?: string,"variables"?: Json }; Returns: Json
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        },"public": {
          Tables: {
            "ai_usage": {
                  Row: {
                    "cache_creation_input_tokens": number,"cache_read_input_tokens": number,"cost_usd": number,"created_at": string,"id": string,"input_tokens": number,"model": string,"output_tokens": number,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "cache_creation_input_tokens"?: number,"cache_read_input_tokens"?: number,"cost_usd": number,"created_at"?: string,"id"?: string,"input_tokens"?: number,"model": string,"output_tokens"?: number,"user_id"?: string
                  }
                  Update: {
                    "cache_creation_input_tokens"?: number,"cache_read_input_tokens"?: number,"cost_usd"?: number,"created_at"?: string,"id"?: string,"input_tokens"?: number,"model"?: string,"output_tokens"?: number,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"assistant_drafts": {
                  Row: {
                    "action": string,"created_at": string,"decided_at": string | null,"error": string | null,"id": string,"payload": NonNullable<Json>,"result_message": string | null,"status": Database["public"]['Enums']["assistant_draft_status"],"summary": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"created_at"?: string,"decided_at"?: string | null,"error"?: string | null,"id"?: string,"payload": NonNullable<Json>,"result_message"?: string | null,"status"?: Database["public"]['Enums']["assistant_draft_status"],"summary": string,"updated_at"?: string,"user_id"?: string
                  }
                  Update: {
                    "action"?: string,"created_at"?: string,"decided_at"?: string | null,"error"?: string | null,"id"?: string,"payload"?: NonNullable<Json>,"result_message"?: string | null,"status"?: Database["public"]['Enums']["assistant_draft_status"],"summary"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"daily_targets": {
                  Row: {
                    "created_at": string,"effective_from": string,"id": string,"kcal_target": number,"meals_per_day": number,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"effective_from": string,"id"?: string,"kcal_target": number,"meals_per_day": number,"updated_at"?: string,"user_id"?: string
                  }
                  Update: {
                    "created_at"?: string,"effective_from"?: string,"id"?: string,"kcal_target"?: number,"meals_per_day"?: number,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"ingredients": {
                  Row: {
                    "carbs_per_100g": number | null,"created_at": string,"created_by": string | null,"fat_per_100g": number | null,"id": string,"kcal_per_100g": number | null,"name": string,"protein_per_100g": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "carbs_per_100g"?: number | null,"created_at"?: string,"created_by"?: string | null,"fat_per_100g"?: number | null,"id"?: string,"kcal_per_100g"?: number | null,"name": string,"protein_per_100g"?: number | null
                  }
                  Update: {
                    "carbs_per_100g"?: number | null,"created_at"?: string,"created_by"?: string | null,"fat_per_100g"?: number | null,"id"?: string,"kcal_per_100g"?: number | null,"name"?: string,"protein_per_100g"?: number | null
                  }
                  Relationships: [
                    
                  ]
                },"meal_plan_entries": {
                  Row: {
                    "created_at": string,"id": string,"plan_date": string,"recipe_id": string | null,"recipe_name": string | null,"servings": number,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"plan_date": string,"recipe_id"?: string | null,"recipe_name"?: string | null,"servings"?: number,"user_id"?: string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"plan_date"?: string,"recipe_id"?: string | null,"recipe_name"?: string | null,"servings"?: number,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "meal_plan_entries_recipe_id_fkey"
      columns: ["recipe_id"]
isOneToOne: false
      referencedRelation: "recipes"
      referencedColumns: ["id"]
    }
                  ]
                },"recipe_ingredients": {
                  Row: {
                    "id": string,"ingredient_id": string,"position": number,"quantity": number,"recipe_id": string,"unit": Database["public"]['Enums']["measure_unit"]
                  }
                  ComputedFields: never
                  Insert: {
                    "id"?: string,"ingredient_id": string,"position": number,"quantity": number,"recipe_id": string,"unit": Database["public"]['Enums']["measure_unit"]
                  }
                  Update: {
                    "id"?: string,"ingredient_id"?: string,"position"?: number,"quantity"?: number,"recipe_id"?: string,"unit"?: Database["public"]['Enums']["measure_unit"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "recipe_ingredients_ingredient_id_fkey"
      columns: ["ingredient_id"]
isOneToOne: false
      referencedRelation: "ingredients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "recipe_ingredients_recipe_id_fkey"
      columns: ["recipe_id"]
isOneToOne: false
      referencedRelation: "recipes"
      referencedColumns: ["id"]
    }
                  ]
                },"recipes": {
                  Row: {
                    "created_at": string,"id": string,"name": string,"photo_path": string | null,"servings": number,"steps": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"name": string,"photo_path"?: string | null,"servings"?: number,"steps"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"name"?: string,"photo_path"?: string | null,"servings"?: number,"steps"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"shopping_list_items": {
                  Row: {
                    "amounts": NonNullable<Json>,"checked": boolean,"id": string,"ingredient_id": string | null,"ingredient_name": string,"list_id": string,"position": number
                  }
                  ComputedFields: never
                  Insert: {
                    "amounts": NonNullable<Json>,"checked"?: boolean,"id"?: string,"ingredient_id"?: string | null,"ingredient_name": string,"list_id": string,"position": number
                  }
                  Update: {
                    "amounts"?: NonNullable<Json>,"checked"?: boolean,"id"?: string,"ingredient_id"?: string | null,"ingredient_name"?: string,"list_id"?: string,"position"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "shopping_list_items_ingredient_id_fkey"
      columns: ["ingredient_id"]
isOneToOne: false
      referencedRelation: "ingredients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "shopping_list_items_list_id_fkey"
      columns: ["list_id"]
isOneToOne: false
      referencedRelation: "shopping_lists"
      referencedColumns: ["id"]
    }
                  ]
                },"shopping_lists": {
                  Row: {
                    "created_at": string,"gaps": NonNullable<Json>,"id": string,"plan_dates": (string)[],"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"gaps"?: NonNullable<Json>,"id"?: string,"plan_dates": (string)[],"user_id"?: string
                  }
                  Update: {
                    "created_at"?: string,"gaps"?: NonNullable<Json>,"id"?: string,"plan_dates"?: (string)[],"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"unit_conversions": {
                  Row: {
                    "grams_per_unit": number,"id": string,"ingredient_id": string | null,"unit": Database["public"]['Enums']["measure_unit"]
                  }
                  ComputedFields: never
                  Insert: {
                    "grams_per_unit": number,"id"?: string,"ingredient_id"?: string | null,"unit": Database["public"]['Enums']["measure_unit"]
                  }
                  Update: {
                    "grams_per_unit"?: number,"id"?: string,"ingredient_id"?: string | null,"unit"?: Database["public"]['Enums']["measure_unit"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "unit_conversions_ingredient_id_fkey"
      columns: ["ingredient_id"]
isOneToOne: false
      referencedRelation: "ingredients"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "ai_cost_this_month":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"replace_shopping_list":
{ Args: { "p_dates": (string)[],"p_gaps": Json,"p_items": Json }; Returns: string
                           },
"save_recipe":
{ Args: { "p_lines": Json,"p_name": string,"p_recipe_id": string,"p_servings": number,"p_steps": string }; Returns: string
                           }
          }
          Enums: {
            "assistant_draft_status": "pending"|"applying"|"applied"|"rejected"|"failed","measure_unit": "g"|"kg"|"ml"|"l"|"piece"|"tbsp"|"tsp"|"cup"
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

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
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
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
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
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
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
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
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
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
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "graphql_public": {
          Enums: {
            
          }
        },"public": {
          Enums: {
            "assistant_draft_status": ["pending", "applying", "applied", "rejected", "failed"],"measure_unit": ["g", "kg", "ml", "l", "piece", "tbsp", "tsp", "cup"]
          }
        }
} as const
