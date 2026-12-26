import type { CostType } from './lib/carCare.ts'
import type { FillUpLike, FuelType } from './lib/fuel.ts'

/** The currencies offered first in every currency menu; any ISO 4217 code works (Stage 4). */
export const CURRENCIES = ['EGP', 'SAR', 'USD', 'EUR'] as const
/** A three-letter ISO 4217 code ("EGP"). */
export type Currency = string

export type TxType = 'income' | 'expense'
export type TxStatus = 'planned' | 'pending' | 'completed' | 'cancelled'
export const TX_STATUSES: TxStatus[] = ['completed', 'pending', 'planned', 'cancelled']

export type Frequency = 'daily' | 'weekly' | 'monthly' | 'yearly'
/** Home: what the household shares (Netflix, Shahid), for bills only. */
export type RecurringKind = 'personal' | 'work' | 'home'
export type RecurringStatus = 'active' | 'paused' | 'cancelled' | 'expired'
export const RECURRING_STATUSES: RecurringStatus[] = ['active', 'paused', 'cancelled', 'expired']
/** Why a job (a salary) ended, when it's kept under Past jobs instead of deleted. */
export type EndReason = 'resigned' | 'laid_off' | 'contract_ended' | 'company_closed' | 'other'
export const END_REASONS: EndReason[] = ['resigned', 'laid_off', 'contract_ended', 'company_closed', 'other']

export type CategoryType = 'expense' | 'income' | 'task' | 'shopping' | 'pharmacy' | 'work'

export type Settings = {
  user_id: string
  base_currency: Currency
  starting_balance: number
  starting_balance_date: string
  /** Live daily rates on (Stage 4); off, only the rates typed in Settings are used. */
  auto_rates: boolean
}

export type ExchangeRate = { id: string; currency: Currency; rate: number }

export type Category = {
  id: string
  /** The name shown: the one you gave it, else the app's own. */
  name: string
  /** The app's own name, which it files by ("Fees", "Installments"); it never changes. */
  app_name?: string
  type: CategoryType
  sort_order: number
}

export type Transaction = {
  id: string
  type: TxType
  amount: number
  currency: Currency
  category_id: string | null
  date: string
  description: string | null
  payment_method: string | null
  source_type: string
  source_id: string | null
  status: TxStatus
  notes: string | null
  wallet_id: string | null
  person_id: string | null
  /** The part of `amount` that was a fee (an expense's fee is inside its amount); 0 when none. */
  fee: number
  /** For a line in another currency: what it really took from (or put into) its wallet, in the base currency. Without it the
   *  wallet converts at today's rate, which moves every day. */
  wallet_amount?: number | null
  /** On a home bill's line (source 'home_bill'): which bill, the month it's filed under ('YYYY-MM-01'), the meter reading. */
  bill_kind?: HomeBillKind | null
  bill_month?: string | null
  meter_reading?: number | null
  /** On an installment's payment (source 'installment_payment'): its number, and the share of borrowed money it pays back
   *  (only the rest of the payment is spending). */
  plan_seq?: number | null
  loan_part?: number | null
  /** A bill paid outside the wallets ("No wallet (paid another way)", or with money borrowed: `loan_id`). It's spending,
   *  but no wallet moves and it isn't "Not in a wallet": the money left the wallets when the loan was paid back. */
  off_wallet?: boolean
  loan_id?: string | null
  /** While planned: what a service taken off a bill still owes on it. Paid with that bill, on its date. */
  on_bill?: string | null
}

export type HomeBillKind = 'electricity' | 'water' | 'gas' | 'internet'
export const HOME_BILL_KINDS: HomeBillKind[] = ['electricity', 'water', 'gas', 'internet']

export type InstallmentKind = 'shop' | 'card' | 'bank' | 'person'
export const INSTALLMENT_KINDS: InstallmentKind[] = ['shop', 'card', 'bank', 'person']

/** Something paid in monthly installments. Its payments are expense lines (source 'installment_payment'). */
export type InstallmentPlan = {
  id: string
  name: string
  kind: InstallmentKind
  paid_to: string | null
  monthly_amount: number
  currency: Currency
  payments: number
  /** The date of payment already_paid + 1 (the first one after those paid before the app); later ones fall on the same day each month. */
  first_date: string
  /** Payments made before it was added to the app: counted as paid, with no expense. */
  already_paid: number
  down_payment: number | null
  /** Shop or app, card or bank plan: the price without installments. */
  cash_price: number | null
  /** Bank loan, or money a person lent: the borrowed amount. */
  loan_amount: number | null
  loan_wallet_id: string | null
  /** The day it was bought or borrowed: the down payment's and the loan money's date. */
  started_on: string
  category_id: string | null
  notes: string | null
  /** "Pay the rest": paid off early on this day. */
  paid_off_on: string | null
}

/** 'piggy' is a savings goal (the Piggy bank page); the wallet dialog offers only the other four. */
export type WalletKind = 'bank' | 'wallet' | 'card' | 'cash' | 'piggy'
export const WALLET_KINDS: WalletKind[] = ['bank', 'wallet', 'card', 'cash']

export type Wallet = {
  id: string
  name: string
  kind: WalletKind
  opening_balance: number
  opening_date: string
  archived: boolean
  sort_order: number
  /** A piggy goal's target; null on other wallets. */
  target_amount: number | null
  target_date: string | null
}

export type LoanDirection = 'lent' | 'borrowed'

export type Loan = {
  id: string
  direction: LoanDirection
  person: string
  amount: number
  date: string
  due_date: string | null
  wallet_id: string | null
  note: string | null
  /** Set by "forgive the rest": closed without moving any wallet. */
  forgiven_on: string | null
  /** A salary advance: the salary (recurring income) it comes off when received, and how much each payday (null: all of it). */
  recurring_item_id?: string | null
  take_off?: number | null
}

export type LoanPayment = {
  id: string
  loan_id: string
  amount: number
  date: string
  wallet_id: string | null
  note: string | null
  /** Rows saved in one insert share it: one payment split over a person's loans. */
  created_at?: string
  /** Taken off a salary when it was received: that salary's income line (deleting it deletes this). */
  transaction_id?: string | null
}

export type Transfer = {
  id: string
  from_wallet_id: string
  to_wallet_id: string
  amount: number
  date: string
  note: string | null
}

export type RecurringItem = {
  id: string
  kind: RecurringKind
  name: string
  provider: string | null
  plan: string | null
  amount: number
  currency: Currency
  category_id: string | null
  frequency: Frequency
  interval: number
  start_date: string
  next_due_date: string
  end_date: string | null
  status: RecurringStatus
  /** Why the job ended: income only, never while active. */
  end_reason: EndReason | null
  /** A salary's first payday when it brings a different amount (a part month): only on start_date. */
  first_amount?: number | null
  account_identifier: string | null
  notes: string | null
  person_id: string | null
  /** The group this bill is an item of (SpaceMail), or null for a bill on its own. */
  group_name: string | null
  /** The bill this one comes on (Netflix on the phone bill): it follows that bill's dates and is paid with it. */
  charged_to?: string | null
  /** A bill you pay, or income you receive (a salary); fixed once saved. */
  type: 'expense' | 'income'
}

export type ProjectType = 'salla' | 'freelance'
export type ProjectStatus = 'lead' | 'in_progress' | 'waiting_payment' | 'paid' | 'cancelled'
export const PROJECT_STATUSES: ProjectStatus[] = ['lead', 'in_progress', 'waiting_payment', 'paid', 'cancelled']
/** Committed and not yet paid: counts as expected income. */
export const OPEN_PROJECT_STATUSES: ProjectStatus[] = ['in_progress', 'waiting_payment']

export type StopReason = 'client_stopped' | 'not_paid' | 'disagreement' | 'i_stopped' | 'other'
export const STOP_REASONS: StopReason[] = ['client_stopped', 'not_paid', 'disagreement', 'i_stopped', 'other']

export type Project = {
  id: string
  type: ProjectType
  client_id: string | null
  store: string | null
  title: string
  description: string | null
  amount: number
  currency: Currency
  start_date: string | null
  due_date: string | null
  actual_payment_date: string | null
  status: ProjectStatus
  /** Why it was lost; only means something while it's 'cancelled' (shown as Lost). */
  stop_reason?: StopReason | null
  notes: string | null
}

export type PaymentTerms = 'upfront' | 'deposit' | 'delivery'
export const PAYMENT_TERMS: PaymentTerms[] = ['deposit', 'upfront', 'delivery']

export type Client = {
  id: string
  name: string
  phone: string | null
  email: string | null
  store_url: string | null
  currency: Currency
  payment_terms: PaymentTerms
  deposit_percent: number
  notes: string | null
  archived: boolean
}

/** One row of a project's payment schedule before it is saved. */
export type InstallmentDraft = { label: string; amount: number; due_date: string }

export type PersonColor = 'rose' | 'lavender' | 'peach' | 'mint' | 'sky'
export type Person = {
  id: string
  name: string
  emoji: string
  color: PersonColor
  birthday: string | null
  clothes_size: string | null
  shoe_size: string | null
  notes: string | null
  sort_order: number
  /** The account's one "Home": someone an expense can be for, but not a family member. */
  is_home?: boolean
}

export type Priority = 'low' | 'medium' | 'high'
export const PRIORITIES: Priority[] = ['high', 'medium', 'low']
export type TaskFrequency = 'once' | Frequency
export const TASK_FREQUENCIES: TaskFrequency[] = ['once', 'daily', 'weekly', 'monthly', 'yearly']

export type Task = {
  id: string
  title: string
  description: string | null
  category: string | null
  priority: Priority
  frequency: TaskFrequency
  interval: number
  due_date: string | null
  completed: boolean
  completed_at: string | null
  notes: string | null
  client_id: string | null
  project_id: string | null
}

export type ShoppingItem = {
  id: string
  name: string
  category: string | null
  quantity: number
  estimated_price: number | null
  actual_price: number | null
  currency: Currency
  priority: Priority
  due_date: string | null
  purchased: boolean
  purchased_at: string | null
  notes: string | null
  person_id: string | null
}

export type PharmacyItem = {
  id: string
  name: string
  quantity: number
  estimated_price: number | null
  actual_price: number | null
  currency: Currency
  purchase_date: string | null
  repeat_interval_days: number | null
  next_reminder: string | null
  purchased: boolean
  notes: string | null
}

export type Note = {
  id: string
  title: string
  content: string | null
  category: string | null
  reminder_date: string | null
  updated_at: string
}

/** A photo or PDF kept with an expense or income (file in the private `receipts` bucket at `path`). */
export type Attachment = {
  id: string
  transaction_id: string
  path: string
  name: string
  mime: string
  size: number
  created_at: string
}

export type Gam3yaStatus = 'active' | 'completed' | 'cancelled'

export type Gam3ya = {
  id: string
  name: string
  monthly_amount: number
  currency: Currency
  start_date: string
  number_of_months: number
  receiving_month: number
  pays_in_turn: boolean
  expected_payout: number
  status: Gam3yaStatus
  notes: string | null
}

/** A car (car stage 1). Its km is the highest reading among its fill-ups. */
export type Car = {
  id: string
  name: string
  make: string | null
  model: string | null
  year: number | null
  plate: string | null
  color: string | null
  fuel_type: FuelType
  tank_liters: number | null
  /** Who drives it: one of the family people. */
  person_id: string | null
  photo_path: string | null
  sort_order: number
  /** Papers (car stage 2): when the car license (رخصة) and the insurance end. */
  license_ends: string | null
  insurance_ends: string | null
  /** Service every this many km and/or months, counted from the last service. */
  service_every_km: number | null
  service_every_months: number | null
  last_service_date: string | null
  last_service_km: number | null
}

/** Another car cost (car stage 2): oil change, wash, parking…; its money is one "Car" line in Expenses (source 'car'). */
export type CarCost = {
  id: string
  car_id: string
  type: CostType
  amount: number
  day: string
  odometer: number | null
  wallet_id: string | null
  notes: string | null
}

/** A fill-up; its fuel and tips are expense lines in Expenses (source 'fuel' / 'fuel_tips'). */
export type FillUp = FillUpLike & { fuel_wallet_id: string | null; tips_wallet_id: string | null; notes: string | null }
