/**
 * Shared UI-only types that outlived the mock data layer.
 * Business data types now live in `lib/api.ts`; these are pure view-model shapes.
 */

export interface Tenant {
  id: string;
  name: string;
  site: string;
  initials: string;
  plan: string;
  currency: string;
  employees: number;
}

export type RiskClass = "R0" | "R1" | "R2" | "R3";
