export interface ServerUser {
  id: number;
  account: string;
  name: string;
  isAdmin?: number;
  roles?: string[];
  menuPermissions?: string[];
}

export interface AppSession {
  serverUrl: string;
  token: string;
  user: ServerUser;
  // Issued only at password login. Never persist this or pass it to the vault.
  biometricEnrollment?: string;
}

export type ItemKind = 0 | 1 | 99 | 100;

export interface ItemDraft {
  id?: number;
  item: string;
  itemType: string;
  money: number;
  type: ItemKind;
  itemDate: string;
  remark: string;
  payType: string;
  address: string;
  imageUrl: string;
}

export interface LifeItem extends ItemDraft {
  id: number;
  createId?: number;
  createUser?: string;
  createTime?: string;
  updateTime?: string;
}

export interface DictionaryOption {
  key: string;
  value: string;
}

export interface ItemFilters {
  page: number;
  limit: number;
  createId?: number;
  item?: string;
  type?: ItemKind | '';
  itemType?: string;
  payType?: string;
  itemDateStart?: string;
  itemDateEnd?: string;
  remark?: string;
}

export interface ItemList {
  items: LifeItem[];
  count: number;
  expense: number;
  income: number;
  transferOut: number;
  transferIn: number;
}

export interface TotalReport {
  total: number;
  yearTotal: number;
  monthTotal: number;
  dayTotal: number;
  yearIncomeTotal: number;
}

export interface MonthlyReport {
  months: string[];
  expense: number[];
  income: number[];
}

export interface CategoryReport {
  name: string;
  amount: number;
}

export type CoffeePeriod = 'week' | 'month' | 'year';

export interface CoffeeRank {
  name: string;
  count: number;
  rated: number;
  average: number | null;
}

export interface CoffeeReport {
  start: string;
  dates: { start: string; label: string; current: boolean }[];
  total: number;
  days: number;
  primary: number;
  rated: number;
  average: number | null;
  byCount: CoffeeRank[];
  byRating: CoffeeRank[];
  frequent: CoffeeRank | null;
  best: CoffeeRank | null;
  bars: { label: string; tick: string; primary: number; secondary: number; total: number }[];
  tags: { word: string; ids: number[] }[];
  notes: { id: number; name: string; at: string; rating: number; summary: string }[];
}

export interface CoffeeStats {
  account: { username: string; displayName: string; active: boolean } | null;
  report: CoffeeReport | null;
}

export interface CoffeeDetail {
  id: number;
  name: string;
  at: string;
  rating: number;
  review: string;
  kind: 'home' | 'shop';
  shop: string;
  beans: string;
  method: string;
  grind: string;
  dose: number | null;
  water: number | null;
  yieldGrams: number | null;
  temperature: number | null;
  seconds: number | null;
}
