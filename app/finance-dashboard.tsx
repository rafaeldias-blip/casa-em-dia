"use client";

import type { Session } from "@supabase/supabase-js";
import { ChangeEvent, FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { isSecureBackendUnavailable, isSupabaseConfigured, supabase } from "../lib/supabase-browser";
import { normalizeStatementText, parseBankStatement, type StatementTransaction } from "../lib/bank-statement";
import { PdfPasswordRequiredError, parsePdfBankStatement } from "../lib/pdf-bank-statement";

type Entry = {
  id: number | string;
  kind: "income" | "fixed" | "daily" | "installment" | "investment" | "reserve";
  name: string;
  category: string;
  amount: number;
  month: string;
  due_day: number | null;
  paid: number | boolean;
  recurring: number | boolean;
  installment_current: number | null;
  installment_total: number | null;
};

type IncomeTemplate = {
  id: number | string;
  name: string;
  category: string;
  amount: number;
};

type ImportReviewRow = StatementTransaction & {
  reviewId: string;
  selected: boolean;
  duplicate: boolean;
};

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const monthNames = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
function getCurrentMonth() {
  const parts = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Fortaleza",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(new Date());
  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  return year && month ? `${year}-${month}` : new Date().toISOString().slice(0, 7);
}
function addMonths(month: string, delta: number) {
  const date = new Date(Number(month.slice(0, 4)), Number(month.slice(5)) - 1 + delta, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}
function migrationSignature(entry: Pick<Entry, "kind" | "name" | "category" | "amount" | "month" | "due_day" | "installment_current" | "installment_total">) {
  return [
    entry.kind,
    entry.name.trim().toLocaleLowerCase("pt-BR"),
    entry.category.trim().toLocaleLowerCase("pt-BR"),
    Number(entry.amount).toFixed(2),
    entry.month.slice(0, 7),
    entry.due_day ?? 0,
    entry.installment_current ?? 0,
    entry.installment_total ?? 0,
  ].join("|");
}
const defaultCategories = [
  "Moradia",
  "Casa",
  "Alimentação",
  "Transporte",
  "Saúde",
  "Educação",
  "Lazer",
  "Tecnologia",
  "Assinaturas",
  "Impostos",
  "Renda",
  "Investimentos",
  "Reserva de emergência",
  "Retirada da reserva",
  "Conta Extra",
  "Outros",
];
const reserveWithdrawalCategory = "Retirada da reserva";
const incomeTemplateMonth = "1900-01";
const authorizedFamilyEmails = new Set([
  "rafael.diased@gmail.com",
  "clarafcr@gmail.com",
]);

function isReserveWithdrawal(entry: Entry) {
  return entry.kind === "reserve" && entry.category === reserveWithdrawalCategory;
}

function isSameFixedSeries(entry: Entry, reference: Entry) {
  return entry.kind === "fixed"
    && entry.name.trim().toLocaleLowerCase("pt-BR") === reference.name.trim().toLocaleLowerCase("pt-BR")
    && entry.category.trim().toLocaleLowerCase("pt-BR") === reference.category.trim().toLocaleLowerCase("pt-BR")
    && (entry.due_day ?? 0) === (reference.due_day ?? 0);
}

const fallbackEntries: Entry[] = [
  { id: 1, kind: "income", name: "Salário da casa", category: "Renda", amount: 8200, month: "2026-07", due_day: null, paid: 1, recurring: 1, installment_current: null, installment_total: null },
  { id: 2, kind: "fixed", name: "Financiamento", category: "Moradia", amount: 2100, month: "2026-07", due_day: 10, paid: 1, recurring: 1, installment_current: null, installment_total: null },
  { id: 3, kind: "fixed", name: "Energia elétrica", category: "Casa", amount: 287.4, month: "2026-07", due_day: 18, paid: 0, recurring: 1, installment_current: null, installment_total: null },
  { id: 4, kind: "fixed", name: "Internet", category: "Casa", amount: 119.9, month: "2026-07", due_day: 12, paid: 1, recurring: 1, installment_current: null, installment_total: null },
  { id: 5, kind: "fixed", name: "Água", category: "Casa", amount: 96.3, month: "2026-06", due_day: 15, paid: 0, recurring: 1, installment_current: null, installment_total: null },
  { id: 6, kind: "fixed", name: "Plano de saúde", category: "Saúde", amount: 684, month: "2026-07", due_day: 8, paid: 1, recurring: 1, installment_current: null, installment_total: null },
  { id: 7, kind: "installment", name: "Sofá da sala", category: "Casa", amount: 389.9, month: "2026-07", due_day: 22, paid: 0, recurring: 0, installment_current: 4, installment_total: 10 },
  { id: 8, kind: "installment", name: "Celular", category: "Tecnologia", amount: 249.9, month: "2026-07", due_day: 25, paid: 1, recurring: 0, installment_current: 7, installment_total: 12 },
  { id: 9, kind: "daily", name: "Supermercado", category: "Alimentação", amount: 486.72, month: "2026-07", due_day: null, paid: 1, recurring: 0, installment_current: null, installment_total: null },
  { id: 10, kind: "daily", name: "Combustível", category: "Transporte", amount: 240, month: "2026-07", due_day: null, paid: 1, recurring: 0, installment_current: null, installment_total: null },
  { id: 11, kind: "daily", name: "Farmácia", category: "Saúde", amount: 87.45, month: "2026-07", due_day: null, paid: 1, recurring: 0, installment_current: null, installment_total: null },
  { id: 12, kind: "daily", name: "Restaurante", category: "Lazer", amount: 138.6, month: "2026-07", due_day: null, paid: 1, recurring: 0, installment_current: null, installment_total: null },
  { id: 13, kind: "investment", name: "Tesouro Selic", category: "Investimentos", amount: 700, month: "2026-07", due_day: null, paid: 1, recurring: 1, installment_current: null, installment_total: null },
  { id: 14, kind: "reserve", name: "Reserva de emergência", category: "Reserva", amount: 12400, month: "2026-07", due_day: null, paid: 1, recurring: 0, installment_current: null, installment_total: null },
];

const navigation = [
  ["overview", "⌂", "Visão geral"],
  ["income", "↙", "Entradas"],
  ["fixed", "▤", "Contas da casa"],
  ["extra", "+", "Conta Extra"],
  ["daily", "◌", "Gastos do dia"],
  ["installment", "▦", "Parcelamentos"],
  ["investments", "↗", "Investimentos"],
  ["settings", "⚙", "Configurações"],
] as const;

export default function FinanceDashboard() {
  const [entries, setEntries] = useState<Entry[]>(fallbackEntries);
  const [incomeTemplates, setIncomeTemplates] = useState<IncomeTemplate[]>([]);
  const [month, setMonth] = useState(getCurrentMonth);
  const [section, setSection] = useState("overview");
  const [modal, setModal] = useState(false);
  const [editingEntry, setEditingEntry] = useState<Entry | null>(null);
  const [formKind, setFormKind] = useState<Entry["kind"]>("fixed");
  const [formCategory, setFormCategory] = useState("Casa");
  const [newEntryPreset, setNewEntryPreset] = useState<{ kind: Entry["kind"]; category: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState("");
  const [sidebarTheme, setSidebarTheme] = useState("sage");
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(!isSupabaseConfigured);
  const [familyId, setFamilyId] = useState<string | null>(null);
  const [needsPasswordSetup, setNeedsPasswordSetup] = useState(false);
  const [importModal, setImportModal] = useState(false);
  const [importRows, setImportRows] = useState<ImportReviewRow[]>([]);
  const [importFileName, setImportFileName] = useState("");
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importError, setImportError] = useState("");
  const [importing, setImporting] = useState(false);
  const [readingStatement, setReadingStatement] = useState(false);
  const [pdfNeedsPassword, setPdfNeedsPassword] = useState(false);
  const [pdfPassword, setPdfPassword] = useState("");
  const supabaseSyncRef = useRef<Promise<void> | null>(null);

  async function loadLocalEntries(targetMonth = month) {
    try {
      const response = await fetch(`/api/finance?month=${encodeURIComponent(targetMonth)}`);
      if (response.ok) {
        const data = (await response.json()) as { entries: Entry[]; incomeTemplates?: IncomeTemplate[] };
        setEntries(data.entries);
        setIncomeTemplates(data.incomeTemplates ?? []);
      }
    } finally {
      setLoading(false);
    }
  }

  async function loadSupabaseEntries(targetMonth = month) {
    if (supabaseSyncRef.current) await supabaseSyncRef.current;
    const sync = syncSupabaseEntries(targetMonth);
    supabaseSyncRef.current = sync;
    try {
      await sync;
    } finally {
      if (supabaseSyncRef.current === sync) supabaseSyncRef.current = null;
    }
  }

  async function syncSupabaseEntries(targetMonth: string) {
    if (!supabase) return;
    setLoading(true);
    const { data: activeFamilyId, error: familyError } = await supabase.rpc("couto_dias_bootstrap_family");
    if (familyError || !activeFamilyId) {
      setToast("Não foi possível abrir o espaço protegido da família.");
      setLoading(false);
      return;
    }

    setFamilyId(activeFamilyId);
    const selectEntries = () => supabase
      .from("couto_dias_finance_entries")
      .select("id,kind,name,category,amount,month,due_day,paid,recurring,installment_current,installment_total")
      .eq("family_id", activeFamilyId)
      .order("month", { ascending: true });

    let { data, error } = await selectEntries();
    if (!error) {
      let normalized = (data ?? []).map((entry) => ({
        ...entry,
        amount: Number(entry.amount),
        month: String(entry.month).slice(0, 7),
      })) as Entry[];
      const recovered = await recoverAuxiliaryHistory(activeFamilyId, normalized);
      if (recovered) {
        ({ data, error } = await selectEntries());
        normalized = (data ?? []).map((entry) => ({
          ...entry,
          amount: Number(entry.amount),
          month: String(entry.month).slice(0, 7),
        })) as Entry[];
      }
      const recurringMonths = normalized
        .filter((entry) => entry.kind === "fixed" && Boolean(entry.recurring))
        .map((entry) => entry.month)
        .sort();
      const targetMonths: string[] = [];
      const lastTarget = addMonths(targetMonth, 1);
      let nextTarget = recurringMonths.length ? addMonths(recurringMonths[0], 1) : lastTarget;
      if (addMonths(nextTarget, 119) < lastTarget) nextTarget = addMonths(lastTarget, -119);
      while (nextTarget <= lastTarget && targetMonths.length < 120) {
        targetMonths.push(nextTarget);
        nextTarget = addMonths(nextTarget, 1);
      }
      const generated = await generateRecurringFixedEntries(activeFamilyId, normalized, targetMonths);
      if (generated) ({ data, error } = await selectEntries());
    }

    if (error) {
      setToast("Não foi possível sincronizar os lançamentos.");
    } else {
      const normalized = (data ?? []).map((entry) => ({
        ...entry,
        amount: Number(entry.amount),
        month: String(entry.month).slice(0, 7),
      })) as Entry[];
      setIncomeTemplates(normalized
        .filter((entry) => entry.kind === "income" && Boolean(entry.recurring) && entry.month === incomeTemplateMonth)
        .map(({ id, name, category, amount }) => ({ id, name, category, amount }))
        .sort((a, b) => a.name.localeCompare(b.name)));
      setEntries(normalized.filter((entry) => !(entry.kind === "income" && Boolean(entry.recurring) && entry.month === incomeTemplateMonth)));
    }
    setLoading(false);
  }

  async function recoverAuxiliaryHistory(activeFamilyId: string, currentEntries: Entry[]) {
    if (!supabase || typeof window === "undefined") return 0;
    const migrationKey = `couto-dias-history-recovered-${activeFamilyId}`;
    if (window.localStorage.getItem(migrationKey) === "done") return 0;

    const { data: authData } = await supabase.auth.getSession();
    const accessToken = authData.session?.access_token;
    if (!accessToken) return 0;

    const response = await fetch("/api/finance?migration=history", {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: "no-store",
    }).catch(() => null);
    if (!response?.ok) return 0;

    const history = await response.json() as { entries?: Entry[]; incomeTemplates?: IncomeTemplate[] };
    const auxiliaryEntries = (history.entries ?? []).map((entry) => ({
      ...entry,
      amount: Number(entry.amount),
      month: String(entry.month).slice(0, 7),
    }));
    const auxiliaryTemplates: Entry[] = (history.incomeTemplates ?? []).map((template) => ({
      id: `template-${template.id}`,
      kind: "income",
      name: template.name,
      category: template.category,
      amount: Number(template.amount),
      month: incomeTemplateMonth,
      due_day: null,
      paid: true,
      recurring: true,
      installment_current: null,
      installment_total: null,
    }));

    const available = new Map<string, number>();
    currentEntries.forEach((entry) => {
      const signature = migrationSignature(entry);
      available.set(signature, (available.get(signature) ?? 0) + 1);
    });
    const missing = [...auxiliaryEntries, ...auxiliaryTemplates].filter((entry) => {
      const signature = migrationSignature(entry);
      const existing = available.get(signature) ?? 0;
      if (existing > 0) {
        available.set(signature, existing - 1);
        return false;
      }
      return true;
    });

    if (!missing.length) {
      window.localStorage.setItem(migrationKey, "done");
      return 0;
    }

    const { error } = await supabase.from("couto_dias_finance_entries").insert(missing.map((entry) => ({
      family_id: activeFamilyId,
      kind: entry.kind,
      name: entry.name,
      category: entry.category,
      amount: entry.amount,
      month: `${entry.month}-01`,
      due_day: entry.due_day,
      paid: Boolean(entry.paid),
      recurring: Boolean(entry.recurring),
      installment_current: entry.installment_current,
      installment_total: entry.installment_total,
    })));
    if (error) {
      setToast("O histórico anterior foi localizado, mas ainda não pôde ser recuperado.");
      setTimeout(() => setToast(""), 4200);
      return 0;
    }

    window.localStorage.setItem(migrationKey, "done");
    setToast(`${missing.length} lançamentos anteriores foram recuperados com segurança.`);
    setTimeout(() => setToast(""), 4200);
    return missing.length;
  }

  async function generateRecurringFixedEntries(activeFamilyId: string, sourceEntries: Entry[], targetMonths: string[]) {
    if (!supabase) return 0;
    const working = [...sourceEntries];
    let inserted = 0;
    const orderedTargets = [...new Set(targetMonths)].sort();

    for (const targetMonth of orderedTargets) {
      const recurring = working
        .filter((entry) => entry.kind === "fixed" && Boolean(entry.recurring) && entry.month < targetMonth)
        .sort((a, b) => b.month.localeCompare(a.month));
      const latestByBill = new Map<string, Entry>();
      recurring.forEach((entry) => {
        const key = `${entry.name.trim().toLocaleLowerCase("pt-BR")}|${entry.category}|${entry.due_day ?? 0}`;
        if (!latestByBill.has(key)) latestByBill.set(key, entry);
      });
      const existingKeys = new Set(working
        .filter((entry) => entry.kind === "fixed" && Boolean(entry.recurring) && entry.month === targetMonth)
        .map((entry) => `${entry.name.trim().toLocaleLowerCase("pt-BR")}|${entry.category}|${entry.due_day ?? 0}`));
      const missing = [...latestByBill.entries()]
        .filter(([key]) => !existingKeys.has(key))
        .map(([, entry]) => ({
          family_id: activeFamilyId,
          kind: "fixed",
          name: entry.name,
          category: entry.category,
          amount: entry.amount,
          month: `${targetMonth}-01`,
          due_day: entry.due_day,
          paid: false,
          recurring: true,
          installment_current: null,
          installment_total: null,
        }));
      if (!missing.length) continue;
      const { error } = await supabase.from("couto_dias_finance_entries").insert(missing);
      if (error) continue;
      inserted += missing.length;
      working.push(...missing.map((entry, index) => ({
        id: `generated-${targetMonth}-${index}`,
        kind: "fixed" as const,
        name: entry.name,
        category: entry.category,
        amount: entry.amount,
        month: targetMonth,
        due_day: entry.due_day,
        paid: false,
        recurring: true,
        installment_current: null,
        installment_total: null,
      })));
    }
    return inserted;
  }

  useEffect(() => {
    const initialAuthType = new URLSearchParams(window.location.hash.replace(/^#/, "")).get("type");
    const savedTheme = window.localStorage.getItem("couto-dias-sidebar-theme");
    queueMicrotask(() => {
      if (initialAuthType === "invite" || initialAuthType === "recovery") {
        setNeedsPasswordSetup(true);
      }
      if (savedTheme && ["sage", "sand", "mist"].includes(savedTheme)) {
        setSidebarTheme(savedTheme);
      }
    });

    if (!supabase) {
      void loadLocalEntries();
      return;
    }

    async function applySession(nextSession: Session | null) {
      setSession(nextSession);
      setAuthReady(true);
      if (nextSession) {
        const { data: passwordSetupRequired, error } = await supabase!.rpc("couto_dias_requires_password_setup");
        const mustCreatePassword = error ? true : Boolean(passwordSetupRequired);
        setNeedsPasswordSetup(mustCreatePassword);
        if (!mustCreatePassword) void loadSupabaseEntries();
      } else {
        setEntries([]);
        setIncomeTemplates([]);
        setFamilyId(null);
        setLoading(false);
      }
    }

    void supabase.auth.getSession().then(({ data }) => {
      void applySession(data.session);
    });

    const { data: authListener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      void applySession(nextSession);
    });

    return () => authListener.subscription.unsubscribe();
  }, []);

  function changeSidebarTheme(theme: string) {
    setSidebarTheme(theme);
    window.localStorage.setItem("couto-dias-sidebar-theme", theme);
  }

  const active = useMemo(() => {
    const current = entries.filter((entry) => entry.month === month);
    const overdue = entries.filter((entry) => entry.month < month
      && !Boolean(entry.paid)
      && ["fixed", "installment"].includes(entry.kind));
    return [...current, ...overdue];
  }, [entries, month]);

  const totals = useMemo(() => {
    const registeredIncome = active.filter((entry) => entry.kind === "income").reduce((sum, entry) => sum + entry.amount, 0);
    const launchedFixedSources = new Set(entries
      .filter((entry) => entry.kind === "income" && entry.month === month)
      .map((entry) => `${entry.name.trim().toLocaleLowerCase("pt-BR")}|${entry.category.trim().toLocaleLowerCase("pt-BR")}`));
    const plannedFixedIncome = incomeTemplates
      .filter((template) => !launchedFixedSources.has(`${template.name.trim().toLocaleLowerCase("pt-BR")}|${template.category.trim().toLocaleLowerCase("pt-BR")}`))
      .reduce((sum, template) => sum + template.amount, 0);
    const income = registeredIncome + plannedFixedIncome;
    const fixed = active.filter((entry) => entry.kind === "fixed" || entry.kind === "installment").reduce((sum, entry) => sum + entry.amount, 0);
    const daily = active.filter((entry) => entry.kind === "daily").reduce((sum, entry) => sum + entry.amount, 0);
    const investments = active.filter((entry) => entry.kind === "investment").reduce((sum, entry) => sum + entry.amount, 0);
    const pending = active.filter((entry) => !Boolean(entry.paid) && entry.kind !== "income").reduce((sum, entry) => sum + entry.amount, 0);
    return { income, plannedFixedIncome, fixed, daily, investments, pending, balance: income - fixed - daily - investments };
  }, [active, entries, incomeTemplates, month]);

  const categoryOptions = useMemo(
    () => Array.from(new Set([
      ...defaultCategories,
      ...entries.map((entry) => entry.category).filter(Boolean),
    ])),
    [entries],
  );

  const selectedRows = section === "fixed"
    ? active.filter((entry) => entry.kind === "fixed")
    : section === "income"
      ? active.filter((entry) => entry.kind === "income")
    : section === "extra"
      ? active.filter((entry) => entry.category === "Conta Extra")
    : section === "daily"
      ? active.filter((entry) => entry.kind === "daily")
      : section === "installment"
        ? active.filter((entry) => entry.kind === "installment")
        : active.filter((entry) => ["fixed", "installment"].includes(entry.kind));

  const reserveEntries = entries.filter((entry) => entry.kind === "reserve");
  const reserve = reserveEntries.reduce(
    (sum, entry) => sum + (isReserveWithdrawal(entry) ? -entry.amount : entry.amount),
    0,
  );
  const investmentEntries = entries.filter((entry) => entry.kind === "investment");
  const monthIndex = Number(month.slice(5)) - 1;
  const monthLabel = `${monthNames[monthIndex]} ${month.slice(0, 4)}`;
  const projection = useMemo(() => {
    const variableMonths = [...new Set(entries
      .filter((entry) => ["daily", "investment"].includes(entry.kind) && entry.month <= month)
      .map((entry) => entry.month))]
      .sort()
      .slice(-6);
    const variableAverage = variableMonths.length
      ? variableMonths.reduce((sum, historyMonth) => sum + entries
        .filter((entry) => ["daily", "investment"].includes(entry.kind) && entry.month === historyMonth)
        .reduce((monthSum, entry) => monthSum + entry.amount, 0), 0) / variableMonths.length
      : 0;

    return Array.from({ length: 12 }, (_, index) => {
      const targetMonth = addMonths(month, index);
      const recurringByBill = new Map<string, Entry>();
      entries
        .filter((entry) => entry.kind === "fixed" && Boolean(entry.recurring) && entry.month <= targetMonth)
        .sort((a, b) => a.month.localeCompare(b.month))
        .forEach((entry) => {
          const key = `${entry.name.trim().toLocaleLowerCase("pt-BR")}|${entry.category.trim().toLocaleLowerCase("pt-BR")}|${entry.due_day ?? 0}`;
          recurringByBill.set(key, entry);
        });
      const recurringFixed = [...recurringByBill.values()].reduce((sum, entry) => sum + entry.amount, 0);
      const oneOffFixed = entries
        .filter((entry) => entry.kind === "fixed" && !Boolean(entry.recurring) && entry.month === targetMonth)
        .reduce((sum, entry) => sum + entry.amount, 0);
      const installments = entries
        .filter((entry) => {
          if (entry.kind !== "installment" || !entry.installment_current || !entry.installment_total) return false;
          const start = Number(entry.month.slice(0, 4)) * 12 + Number(entry.month.slice(5));
          const target = Number(targetMonth.slice(0, 4)) * 12 + Number(targetMonth.slice(5));
          const offset = target - start;
          return offset >= 0 && entry.installment_current + offset <= entry.installment_total;
        })
        .reduce((sum, entry) => sum + entry.amount, 0);
      const recordedVariable = entries
        .filter((entry) => ["daily", "investment"].includes(entry.kind) && entry.month === targetMonth)
        .reduce((sum, entry) => sum + entry.amount, 0);
      const variable = index === 0 || recordedVariable > 0 ? recordedVariable : variableAverage;
      const overdue = index === 0
        ? entries
          .filter((entry) => entry.month < month && !Boolean(entry.paid) && ["fixed", "daily", "installment", "investment"].includes(entry.kind))
          .reduce((sum, entry) => sum + entry.amount, 0)
        : 0;
      const dateIndex = Number(targetMonth.slice(5)) - 1;

      return {
        month: targetMonth,
        label: monthNames[dateIndex].slice(0, 3),
        fullLabel: `${monthNames[dateIndex]} ${targetMonth.slice(0, 4)}`,
        value: recurringFixed + oneOffFixed + installments + variable + overdue,
      };
    });
  }, [entries, month]);
  const projectionAverage = projection.reduce((sum, item) => sum + item.value, 0) / projection.length;
  const projectionPeak = projection.reduce((peak, item) => item.value > peak.value ? item : peak, projection[0]);
  const projectionMax = Math.max(...projection.map((item) => item.value), 1);
  const peakDifference = projectionAverage > 0
    ? Math.max(0, Math.round(((projectionPeak.value / projectionAverage) - 1) * 100))
    : 0;

  async function togglePaid(entry: Entry) {
    const nextPaid = !Boolean(entry.paid);
    setEntries((all) => all.map((item) => item.id === entry.id ? { ...item, paid: nextPaid } : item));
    setToast(nextPaid ? "Conta marcada como paga." : "Conta voltou para pendente.");
    setTimeout(() => setToast(""), 2600);
    if (supabase && session) {
      const { error } = await supabase
        .from("couto_dias_finance_entries")
        .update({ paid: nextPaid })
        .eq("id", entry.id);
      if (error) {
        setEntries((all) => all.map((item) => item.id === entry.id ? { ...item, paid: entry.paid } : item));
        setToast("A alteração não pôde ser salva.");
      }
    } else {
      await fetch("/api/finance", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: entry.id, paid: nextPaid }),
      }).catch(() => undefined);
    }
  }

  function openNewEntry() {
    setEditingEntry(null);
    if (section === "income") {
      setFormKind("income");
      setFormCategory("Renda");
      setNewEntryPreset({ kind: "income", category: "Renda" });
    } else if (section === "extra") {
      setFormKind("fixed");
      setFormCategory("Conta Extra");
      setNewEntryPreset({ kind: "fixed", category: "Conta Extra" });
    } else {
      setFormKind("fixed");
      setFormCategory("Casa");
      setNewEntryPreset(null);
    }
    setModal(true);
  }

  function openReserveMovement(category: string) {
    setEditingEntry(null);
    setFormKind("reserve");
    setFormCategory(category);
    setNewEntryPreset({ kind: "reserve", category });
    setModal(true);
  }

  function openEditEntry(entry: Entry) {
    setEditingEntry(entry);
    setFormKind(entry.kind);
    setFormCategory(entry.category);
    setNewEntryPreset(null);
    setModal(true);
  }

  function closeEntryModal() {
    setModal(false);
    setEditingEntry(null);
    setFormKind("fixed");
    setFormCategory("Casa");
    setNewEntryPreset(null);
  }

  async function saveEntry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const payload = {
      kind: String(form.get("kind")), name: String(form.get("name")),
      category: String(form.get("category")),
      amount: Number(String(form.get("amount")).replace(",", ".")),
      month: String(form.get("entryMonth") || month),
      dueDay: Number(form.get("dueDay")) || null,
      recurring: form.get("kind") === "income" ? false : form.get("recurring") === "on",
      paid: ["reserve", "investment"].includes(String(form.get("kind"))) || form.get("paid") === "on",
      installmentCurrent: Number(form.get("installmentCurrent")) || null,
      installmentTotal: Number(form.get("installmentTotal")) || null,
    };
    const currentMonthAmount = Number(String(form.get("currentMonthAmount") || "").replace(",", ".")) || 0;
    const currentMonthPayload = editingEntry?.kind === "fixed" && editingEntry.month < month && currentMonthAmount > 0
      ? {
          kind: "fixed",
          name: payload.name,
          category: payload.category,
          amount: currentMonthAmount,
          month,
          dueDay: payload.dueDay,
          paid: false,
          recurring: payload.recurring,
          installmentCurrent: null,
          installmentTotal: null,
        }
      : null;

    if (payload.kind === "reserve" && payload.category === reserveWithdrawalCategory) {
      const available = editingEntry && isReserveWithdrawal(editingEntry)
        ? reserve + editingEntry.amount
        : reserve;
      if (payload.amount > available) {
        setToast(`A retirada não pode ultrapassar ${money.format(available)}.`);
        setTimeout(() => setToast(""), 3200);
        return;
      }
    }

    if (editingEntry) {
      const previous = editingEntry;
      const stopsFixedSeries = previous.kind === "fixed"
        && Boolean(previous.recurring)
        && payload.kind === "fixed"
        && !payload.recurring;
      const fixedSeriesIds = stopsFixedSeries
        ? entries.filter((item) => isSameFixedSeries(item, previous)).map((item) => item.id)
        : [];
      const updated: Entry = {
        ...editingEntry,
        kind: payload.kind as Entry["kind"],
        name: payload.name,
        category: payload.category,
        amount: payload.amount,
        month: payload.month,
        due_day: payload.dueDay,
        paid: payload.paid,
        recurring: payload.recurring,
        installment_current: payload.installmentCurrent,
        installment_total: payload.installmentTotal,
      };
      setEntries((all) => all.map((item) => {
        if (item.id === editingEntry.id) return updated;
        return stopsFixedSeries && isSameFixedSeries(item, previous) ? { ...item, recurring: false } : item;
      }));
      closeEntryModal();
      setToast(currentMonthPayload ? "Conta anterior e valor do mês atual salvos." : "Lançamento atualizado.");
      setTimeout(() => setToast(""), 2600);

      if (supabase && session && familyId) {
        const { error } = await supabase
          .from("couto_dias_finance_entries")
          .update({
            kind: payload.kind,
            name: payload.name,
            category: payload.category,
            amount: payload.amount,
            month: `${payload.month}-01`,
            due_day: payload.dueDay,
            paid: payload.paid,
            recurring: payload.recurring,
            installment_current: payload.installmentCurrent,
            installment_total: payload.installmentTotal,
          })
          .eq("id", editingEntry.id)
          .eq("family_id", familyId);
        if (error) {
          setEntries(entries);
          setToast("A edição não pôde ser salva.");
          return;
        }
        if (fixedSeriesIds.length) {
          const { error: stopSeriesError } = await supabase
            .from("couto_dias_finance_entries")
            .update({ recurring: false })
            .eq("family_id", familyId)
            .in("id", fixedSeriesIds);
          if (stopSeriesError) {
            setEntries(entries);
            setToast("A conta foi editada, mas não foi possível encerrar a repetição.");
            return;
          }
        }
        if (currentMonthPayload) {
          const { error: currentMonthError } = await supabase.from("couto_dias_finance_entries").insert({
            family_id: familyId,
            kind: currentMonthPayload.kind,
            name: currentMonthPayload.name,
            category: currentMonthPayload.category,
            amount: currentMonthPayload.amount,
            month: `${currentMonthPayload.month}-01`,
            due_day: currentMonthPayload.dueDay,
            paid: currentMonthPayload.paid,
            recurring: currentMonthPayload.recurring,
            installment_current: currentMonthPayload.installmentCurrent,
            installment_total: currentMonthPayload.installmentTotal,
          });
          if (currentMonthError) {
            setToast("A conta anterior foi atualizada, mas o valor do mês atual não pôde ser salvo.");
          } else {
            await loadSupabaseEntries();
          }
        }
      } else {
        const response = await fetch("/api/finance", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: editingEntry.id, ...payload }),
        }).catch(() => null);
        if (!response?.ok) {
          setEntries(entries);
          setToast("A edição não pôde ser salva.");
          return;
        }
        if (fixedSeriesIds.length) {
          const stopSeriesResponse = await fetch("/api/finance", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              resource: "fixed-series-stop",
              id: editingEntry.id,
              name: previous.name,
              category: previous.category,
              dueDay: previous.due_day,
            }),
          }).catch(() => null);
          if (!stopSeriesResponse?.ok) {
            setEntries(entries);
            setToast("A conta foi editada, mas não foi possível encerrar a repetição.");
            return;
          }
        }
        if (currentMonthPayload) {
          const currentMonthResponse = await fetch("/api/finance", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(currentMonthPayload),
          }).catch(() => null);
          if (!currentMonthResponse?.ok) {
            setToast("A conta anterior foi atualizada, mas o valor do mês atual não pôde ser salvo.");
          } else {
            await loadLocalEntries();
          }
        }
      }
      return;
    }

    const tempId = `temp-${Date.now()}`;
    const temp: Entry = {
      id: tempId, kind: payload.kind as Entry["kind"], name: payload.name,
      category: payload.category, amount: payload.amount, month: payload.month, due_day: payload.dueDay,
      paid: payload.paid, recurring: payload.recurring, installment_current: payload.installmentCurrent,
      installment_total: payload.installmentTotal,
    };
    setEntries((all) => [...all, temp]);
    closeEntryModal();
    setToast("Novo lançamento adicionado.");
    setTimeout(() => setToast(""), 2600);
    if (supabase && session && familyId) {
      const { error } = await supabase.from("couto_dias_finance_entries").insert({
        family_id: familyId,
        kind: payload.kind,
        name: payload.name,
        category: payload.category,
        amount: payload.amount,
        month: `${payload.month}-01`,
        due_day: payload.dueDay,
        paid: payload.paid,
        recurring: payload.recurring,
        installment_current: payload.installmentCurrent,
        installment_total: payload.installmentTotal,
      });
      if (error) {
        setEntries((all) => all.filter((item) => item.id !== tempId));
        setToast("O lançamento não pôde ser salvo.");
      } else {
        await loadSupabaseEntries();
      }
    } else {
      const response = await fetch("/api/finance", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }).catch(() => null);
      if (response?.ok) await loadLocalEntries();
    }
  }

  async function stopFixedSeries(entry: Entry) {
    if (entry.kind !== "fixed" || !Boolean(entry.recurring)) return;
    if (!window.confirm(`Tirar "${entry.name}" das contas fixas? Ela continuará registrada, mas não será criada nos próximos meses.`)) return;

    const previousEntries = entries;
    const seriesEntries = entries.filter((item) => isSameFixedSeries(item, entry));
    const seriesIds = seriesEntries.map((item) => item.id);
    setEntries((all) => all.map((item) => isSameFixedSeries(item, entry) ? { ...item, recurring: false } : item));
    setToast("Conta removida das contas fixas. Agora você pode excluí-la normalmente.");
    setTimeout(() => setToast(""), 3200);

    if (supabase && session && familyId) {
      const { data: updated, error } = await supabase
        .from("couto_dias_finance_entries")
        .update({ recurring: false })
        .eq("family_id", familyId)
        .in("id", seriesIds)
        .select("id");
      if (error || (updated?.length ?? 0) !== seriesIds.length) {
        setEntries(previousEntries);
        setToast("Não foi possível remover a repetição desta conta.");
      } else {
        await loadSupabaseEntries(month);
      }
      return;
    }

    const response = await fetch("/api/finance", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        resource: "fixed-series-stop",
        id: entry.id,
        name: entry.name,
        category: entry.category,
        dueDay: entry.due_day,
      }),
    }).catch(() => null);
    if (!response?.ok) {
      setEntries(previousEntries);
      setToast("Não foi possível remover a repetição desta conta.");
    } else {
      await loadLocalEntries(month);
    }
  }

  async function deleteEntry(entry: Entry) {
    if (entry.kind === "fixed" && Boolean(entry.recurring)) {
      setToast("Primeiro use “Tirar de fixa” para impedir que esta conta volte no próximo mês.");
      setTimeout(() => setToast(""), 3400);
      return;
    }
    const confirmation = `Excluir "${entry.name}"? Esta ação não pode ser desfeita.`;
    if (!window.confirm(confirmation)) return;

    const previousEntries = entries;
    const entriesToRemove = [entry];
    const removedIds = new Set([entry.id]);
    setEntries((all) => all.filter((item) => !removedIds.has(item.id)));
    setToast("Lançamento excluído.");
    setTimeout(() => setToast(""), 2600);

    if (supabase && session && familyId) {
      const targetIds = entriesToRemove.map((item) => item.id);
      const { data: deleted, error } = await supabase
        .from("couto_dias_finance_entries")
        .delete()
        .eq("family_id", familyId)
        .in("id", targetIds)
        .select("id");
      const failed = Boolean(error) || (deleted?.length ?? 0) !== targetIds.length;
      if (failed) {
        setEntries(previousEntries);
        setToast("A conta não pôde ser excluída. Tente novamente.");
      } else {
        await loadSupabaseEntries(month);
      }
    } else {
      const response = await fetch("/api/finance", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: entry.id }),
      }).catch(() => null);
      if (!response?.ok) {
        setEntries(previousEntries);
        setToast("A conta não pôde ser excluída. Tente novamente.");
      } else {
        await loadLocalEntries(month);
      }
    }
  }

  async function saveIncomeTemplate(template: Omit<IncomeTemplate, "id">, templateId?: IncomeTemplate["id"]) {
    if (!template.name.trim() || !Number.isFinite(template.amount) || template.amount <= 0) {
      setToast("Informe um nome e um valor maior que zero.");
      setTimeout(() => setToast(""), 3000);
      return false;
    }
    if (supabase && session && familyId) {
      const request = templateId
        ? supabase.from("couto_dias_finance_entries").update({
            name: template.name,
            category: template.category,
            amount: template.amount,
          }).eq("id", templateId).eq("family_id", familyId)
        : supabase.from("couto_dias_finance_entries").insert({
            family_id: familyId,
            kind: "income",
            name: template.name,
            category: template.category,
            amount: template.amount,
            month: `${incomeTemplateMonth}-01`,
            paid: true,
            recurring: true,
          });
      const { error } = await request;
      if (error) {
        setToast("A entrada principal não pôde ser salva.");
        return false;
      }
      await loadSupabaseEntries(month);
    } else {
      const response = await fetch("/api/finance", {
        method: templateId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resource: "income-template", id: templateId, ...template }),
      }).catch(() => null);
      if (!response?.ok) {
        setToast("A entrada principal não pôde ser salva.");
        return false;
      }
      await loadLocalEntries(month);
    }
    setToast(templateId ? "Entrada principal atualizada." : "Entrada principal cadastrada.");
    setTimeout(() => setToast(""), 2600);
    return true;
  }

  async function deleteIncomeTemplate(template: IncomeTemplate) {
    if (!window.confirm(`Excluir a entrada principal "${template.name}"?`)) return;
    if (supabase && session && familyId) {
      const { error } = await supabase
        .from("couto_dias_finance_entries")
        .delete()
        .eq("id", template.id)
        .eq("family_id", familyId);
      if (error) {
        setToast("A entrada principal não pôde ser excluída.");
        return;
      }
      await loadSupabaseEntries(month);
    } else {
      const response = await fetch("/api/finance", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resource: "income-template", id: template.id }),
      }).catch(() => null);
      if (!response?.ok) {
        setToast("A entrada principal não pôde ser excluída.");
        return;
      }
      await loadLocalEntries(month);
    }
    setToast("Entrada principal excluída.");
    setTimeout(() => setToast(""), 2600);
  }

  async function launchIncomeTemplate(template: IncomeTemplate) {
    const alreadyExists = entries.some((entry) => entry.kind === "income"
      && entry.month === month
      && entry.name.trim().toLowerCase() === template.name.trim().toLowerCase());
    if (alreadyExists) {
      setToast(`${template.name} já foi lançado em ${monthLabel}.`);
      setTimeout(() => setToast(""), 3200);
      return;
    }

    const payload = {
      kind: "income" as const,
      name: template.name,
      category: template.category,
      amount: template.amount,
      month,
      dueDay: null,
      paid: true,
      recurring: false,
      installmentCurrent: null,
      installmentTotal: null,
    };
    if (supabase && session && familyId) {
      const { error } = await supabase.from("couto_dias_finance_entries").insert({
        family_id: familyId,
        kind: payload.kind,
        name: payload.name,
        category: payload.category,
        amount: payload.amount,
        month: `${payload.month}-01`,
        paid: true,
        recurring: false,
      });
      if (error) {
        setToast("A entrada não pôde ser lançada neste mês.");
        return;
      }
      await loadSupabaseEntries(month);
    } else {
      const response = await fetch("/api/finance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }).catch(() => null);
      if (!response?.ok) {
        setToast("A entrada não pôde ser lançada neste mês.");
        return;
      }
      await loadLocalEntries(month);
    }
    setToast(`${template.name} lançado em ${monthLabel}.`);
    setTimeout(() => setToast(""), 2600);
  }

  function openStatementImport() {
    setImportRows([]);
    setImportFileName("");
    setImportFile(null);
    setImportError("");
    setPdfNeedsPassword(false);
    setPdfPassword("");
    setImportModal(true);
  }

  function closeStatementImport() {
    if (importing || readingStatement) return;
    setImportModal(false);
    setImportRows([]);
    setImportFileName("");
    setImportFile(null);
    setImportError("");
    setPdfNeedsPassword(false);
    setPdfPassword("");
  }

  async function processStatementFile(file: File, password = "") {
    setImportError("");
    setImportRows([]);
    setReadingStatement(true);

    try {
      const buffer = await file.arrayBuffer();
      const history = entries.map((entry) => ({
        name: entry.name,
        category: entry.category,
        kind: entry.kind,
      }));
      let parsed: StatementTransaction[];
      if (/\.pdf$/i.test(file.name)) {
        parsed = await parsePdfBankStatement(buffer, password, history);
      } else {
        let text = new TextDecoder("utf-8").decode(buffer);
        const replacementCount = (text.match(/�/g) ?? []).length;
        if (replacementCount > Math.max(2, text.length * 0.002)) {
          text = new TextDecoder("windows-1252").decode(buffer);
        }
        parsed = parseBankStatement(file.name, text, history);
      }
      const reviewed = parsed.map((transaction, index) => {
        const duplicate = entries.some((entry) => {
          const sameMonth = entry.month === transaction.date.slice(0, 7);
          const sameAmount = Math.abs(entry.amount - transaction.amount) < 0.005;
          const currentName = normalizeStatementText(entry.name);
          const importedName = normalizeStatementText(transaction.description);
          const similarName = currentName === importedName
            || (Math.min(currentName.length, importedName.length) >= 5
              && (currentName.includes(importedName) || importedName.includes(currentName)));
          return sameMonth && sameAmount && similarName;
        });
        return {
          ...transaction,
          reviewId: `${transaction.sourceId}-${transaction.date}-${index}`,
          selected: !duplicate,
          duplicate,
        };
      });
      setImportRows(reviewed);
      setPdfNeedsPassword(false);
      setPdfPassword("");
    } catch (error) {
      if (error instanceof PdfPasswordRequiredError) {
        setPdfNeedsPassword(true);
        if (password) setImportError(error.message);
      } else {
        setPdfNeedsPassword(false);
        setImportError(error instanceof Error ? error.message : "Não foi possível ler este extrato.");
      }
    } finally {
      setReadingStatement(false);
    }
  }

  async function readStatementFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setImportFile(file);
    setImportFileName(file.name);
    setPdfNeedsPassword(false);
    setPdfPassword("");

    if (!/\.(csv|ofx|pdf)$/i.test(file.name)) {
      setImportError("Escolha um extrato nos formatos PDF, CSV ou OFX.");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setImportError("O arquivo é maior que 10 MB. Exporte um período menor e tente novamente.");
      return;
    }
    await processStatementFile(file);
  }

  async function unlockStatementPdf(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!importFile || !pdfPassword) {
      setImportError("Digite a senha do PDF para continuar.");
      return;
    }
    await processStatementFile(importFile, pdfPassword);
  }

  function updateImportRow(reviewId: string, changes: Partial<ImportReviewRow>) {
    setImportRows((rows) => rows.map((row) => row.reviewId === reviewId
      ? { ...row, ...changes, classificationReason: changes.category || changes.kind ? "Classificação ajustada por você" : row.classificationReason }
      : row));
  }

  async function approveStatementImport() {
    const selected = importRows.filter((row) => row.selected);
    if (!selected.length) {
      setImportError("Selecione pelo menos uma movimentação para importar.");
      return;
    }
    setImporting(true);
    setImportError("");
    const payloads = selected.map((row) => ({
      kind: row.kind,
      name: row.description.trim().slice(0, 120),
      category: row.category,
      amount: row.amount,
      month: row.date.slice(0, 7),
      dueDay: Number(row.date.slice(8, 10)) || null,
      paid: true,
      recurring: false,
      installmentCurrent: null,
      installmentTotal: null,
    }));

    try {
      if (supabase && session && familyId) {
        const { error } = await supabase.from("couto_dias_finance_entries").insert(payloads.map((payload) => ({
          family_id: familyId,
          kind: payload.kind,
          name: payload.name,
          category: payload.category,
          amount: payload.amount,
          month: `${payload.month}-01`,
          due_day: payload.dueDay,
          paid: payload.paid,
          recurring: payload.recurring,
          installment_current: null,
          installment_total: null,
        })));
        if (error) throw error;
        await loadSupabaseEntries();
      } else {
        const response = await fetch("/api/finance", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ entries: payloads }),
        });
        if (!response.ok) {
          const result = await response.json().catch(() => null) as { error?: string } | null;
          throw new Error(result?.error || "A importação não pôde ser salva.");
        }
        await loadLocalEntries();
      }

      const latestMonth = selected.map((row) => row.date.slice(0, 7)).sort().at(-1);
      if (latestMonth) setMonth(latestMonth);
      setImportModal(false);
      setImportRows([]);
      setImportFileName("");
      setToast(`${selected.length} ${selected.length === 1 ? "movimentação importada" : "movimentações importadas"} com sucesso.`);
      setTimeout(() => setToast(""), 3200);
    } catch (error) {
      setImportError(error instanceof Error ? error.message : "A importação não pôde ser concluída.");
    } finally {
      setImporting(false);
    }
  }

  function changeMonth(delta: number) {
    const nextMonth = addMonths(month, delta);
    setMonth(nextMonth);
    if (supabase && session) void loadSupabaseEntries(nextMonth);
    else void loadLocalEntries(nextMonth);
  }

  async function signOut() {
    if (supabase) await supabase.auth.signOut();
  }

  if (isSecureBackendUnavailable) {
    return <div className="auth-loading">Conexão segura indisponível. Tente novamente em alguns instantes.</div>;
  }

  if (isSupabaseConfigured && !authReady) {
    return <div className="auth-loading">Abrindo o ambiente protegido…</div>;
  }

  if (isSupabaseConfigured && !session) {
    return <AuthScreen />;
  }

  if (isSupabaseConfigured && session && needsPasswordSetup) {
    return <PasswordSetup onComplete={() => {
      setNeedsPasswordSetup(false);
      void loadSupabaseEntries();
    }} />;
  }

  return (
    <main className="app-shell" data-sidebar-theme={sidebarTheme}>
      <aside className="sidebar">
        <div className="brand">
          <img src="/brasao-couto-dias.png" alt="Brasão da Família Couto Dias" />
          <span><strong>Casa em Dia</strong><small>Família Couto Dias</small></span>
        </div>
        <nav aria-label="Navegação principal">
          {navigation.map(([id, icon, label]) => (
            <button key={id} className={section === id ? "nav-item active" : "nav-item"} onClick={() => setSection(id)}>
              <span>{icon}</span>{label}
            </button>
          ))}
        </nav>
        <div className="month-health">
          <div className="health-head"><span>Saúde do mês</span><strong>Boa</strong></div>
          <div className="health-track"><i style={{ width: "72%" }} /></div>
          <p>Você comprometeu 54% da renda. Continue assim.</p>
        </div>
        <div className="sidebar-colors">
          <span>Cor do menu</span>
          <div role="group" aria-label="Escolha a cor do menu lateral">
            <button className={sidebarTheme === "sage" ? "color-choice active" : "color-choice"} data-color="sage" aria-label="Menu verde sálvia" title="Verde sálvia" onClick={() => changeSidebarTheme("sage")} />
            <button className={sidebarTheme === "sand" ? "color-choice active" : "color-choice"} data-color="sand" aria-label="Menu areia clara" title="Areia clara" onClick={() => changeSidebarTheme("sand")} />
            <button className={sidebarTheme === "mist" ? "color-choice active" : "color-choice"} data-color="mist" aria-label="Menu azul névoa" title="Azul névoa" onClick={() => changeSidebarTheme("mist")} />
          </div>
        </div>
        <div className="profile">
          <div className="avatar">CD</div>
          <div><strong>Família Couto Dias</strong><small>Ambiente protegido</small></div>
          {supabase && session
            ? <button className="signout" aria-label="Sair do ambiente protegido" title="Sair" onClick={() => void signOut()}>Sair</button>
            : <span>•••</span>}
        </div>
      </aside>

      <section className="content">
        <header className="topbar">
          <div>
            <p className="eyebrow">FINANÇAS DA FAMÍLIA</p>
            <h1>{section === "overview" ? "Visão geral" : navigation.find((item) => item[0] === section)?.[2]}</h1>
          </div>
          <div className="top-actions">
            <div className="month-switcher">
              <button aria-label="Mês anterior" onClick={() => changeMonth(-1)}>‹</button>
              <span>{monthLabel}</span>
              <button aria-label="Próximo mês" onClick={() => changeMonth(1)}>›</button>
            </div>
            {!["overview", "settings"].includes(section) && <>
              <button className="secondary-button import-button" onClick={openStatementImport}><span>⇩</span>Importar extrato</button>
              <button className="primary-button" onClick={openNewEntry}><span>＋</span>Novo lançamento</button>
            </>}
          </div>
        </header>

        {section === "settings" ? (
          <SettingsView
            templates={incomeTemplates}
            monthLabel={monthLabel}
            onSave={saveIncomeTemplate}
            onDelete={deleteIncomeTemplate}
            onLaunch={launchIncomeTemplate}
          />
        ) : section === "investments" ? (
          <InvestmentView reserve={reserve} entries={investmentEntries} month={month} onEdit={openEditEntry} onDelete={deleteEntry} />
        ) : (
          <>
            <section className={section === "overview" ? "summary-grid overview-summary-grid" : "summary-grid"} aria-label="Resumo financeiro">
              <SummaryCard label="Entradas" value={totals.income} note={totals.plannedFixedIncome ? `inclui ${money.format(totals.plannedFixedIncome)} de entradas fixas` : "renda prevista"} tone="green" symbol="↙" />
              <SummaryCard label="Gastos do mês" value={totals.fixed + totals.daily} note={`${Math.round(((totals.fixed + totals.daily) / Math.max(totals.income, 1)) * 100)}% da renda`} tone="blue" symbol="↗" />
              <SummaryCard label="Contas pendentes" value={totals.pending} note={`${active.filter((entry) => !Boolean(entry.paid) && entry.kind !== "income").length} pagamentos`} tone="red" symbol="!" />
              <SummaryCard label="Saldo projetado" value={totals.balance} note="ao fim do mês" tone="cream" symbol="≈" />
              {section !== "overview" && <SummaryCard label="Reserva de emergência" value={reserve} note="patrimônio protegido" tone="sage" symbol="◇" />}
            </section>

            {section === "overview" && (
              <section className="dashboard-grid overview-flow-grid">
                <article className="card chart-card">
                  <div className="card-heading">
                    <div><p className="eyebrow">FLUXO MENSAL</p><h2>Para onde vai seu dinheiro</h2></div>
                    <span className="trend">↓ 8,4% vs. junho</span>
                  </div>
                  <div className="donut-area">
                    <div className="donut">
                      <div><strong>{money.format(totals.fixed + totals.daily + totals.investments)}</strong><span>total previsto</span></div>
                    </div>
                    <div className="legend">
                      <Legend color="#18342e" label="Contas fixas" value={totals.fixed} />
                      <Legend color="#ecb85c" label="Dia a dia" value={totals.daily} />
                      <Legend color="#ef7b63" label="Parcelamentos" value={active.filter((e) => e.kind === "installment").reduce((s, e) => s + e.amount, 0)} />
                      <Legend color="#8aa69f" label="Investimentos" value={totals.investments} />
                    </div>
                  </div>
                </article>
              </section>
            )}

            <section className={section === "overview" ? "lower-grid overview-projection-grid" : section === "fixed" ? "lower-grid fixed-bills-grid" : "lower-grid"}>
              {section !== "overview" && <article className="card bills-card">
                <div className="card-heading">
                  <div><p className="eyebrow">{section === "income" ? "ENTRADAS DO MÊS" : section === "extra" ? "CONTAS EXTRAS" : section === "daily" ? "GASTOS VARIÁVEIS" : section === "installment" ? "COMPRAS PARCELADAS" : "PRÓXIMOS PAGAMENTOS"}</p><h2>{section === "income" ? "Rendas recebidas e previstas" : section === "extra" ? "Lançamentos extras" : section === "daily" ? "Dia a dia" : section === "installment" ? "Parcelamentos ativos" : "Contas do mês"}</h2></div>
                  <button className="text-button" onClick={openNewEntry}>Adicionar</button>
                </div>
                <div className="bill-list">
                  {selectedRows.map((entry) => (
                    <div className={`bill-row ${entry.month < month ? "overdue" : ""}`} key={entry.id}>
                      {entry.kind === "income"
                        ? <div className="check paid income-check" aria-hidden="true">↙</div>
                        : <button className={Boolean(entry.paid) ? "check paid" : "check"} aria-label={`Marcar ${entry.name} como ${Boolean(entry.paid) ? "pendente" : "paga"}`} onClick={() => togglePaid(entry)}>{Boolean(entry.paid) ? "✓" : ""}</button>}
                      <div className="bill-icon">{entry.kind === "income" ? "↙" : entry.kind === "daily" ? "◌" : entry.kind === "installment" ? "▦" : "⌂"}</div>
                      <div className="bill-name">
                        <strong>{entry.name}</strong>
                        <span>
                          {entry.kind === "income"
                            ? Boolean(entry.recurring) ? "Entrada fixa" : "Entrada deste mês"
                            : entry.month < month ? <em>Atrasada • acumulada</em> : entry.kind === "installment" ? `Parcela ${entry.installment_current} de ${entry.installment_total}` : entry.due_day ? `Vence dia ${entry.due_day}` : entry.category}
                          {Boolean(entry.recurring) && entry.kind !== "income" && <small> conta fixa</small>}
                        </span>
                        <div className="bill-actions">
                          <button onClick={() => openEditEntry(entry)}>Editar</button>
                          {entry.kind === "fixed" && Boolean(entry.recurring) && <button onClick={() => void stopFixedSeries(entry)}>Tirar de fixa</button>}
                          <button className="delete-action" onClick={() => void deleteEntry(entry)}>Excluir</button>
                        </div>
                      </div>
                      <div className="bill-value"><strong>{money.format(entry.amount)}</strong><span className={Boolean(entry.paid) ? "status paid-status" : "status"}>{entry.kind === "income" ? Boolean(entry.paid) ? "Recebida" : "Prevista" : Boolean(entry.paid) ? "Pago" : "Pendente"}</span></div>
                    </div>
                  ))}
                  {!selectedRows.length && <div className="empty-state">Nenhum lançamento para este período.</div>}
                </div>
              </article>}

              {section !== "fixed" && <article className="card projection-card">
                <div className="card-heading"><div><p className="eyebrow">PROJEÇÃO</p><h2>Próximos 12 meses</h2></div><span className="projection-total">média {money.format(projectionAverage)}</span></div>
                <div className="bar-chart">
                  {projection.map((item) => (
                    <div className="bar-item" key={item.month}>
                      <span>{money.format(item.value).replace(",00", "").replace("R$", "")}</span>
                      <div className={item.month === projectionPeak.month ? "bar peak" : "bar"} style={{ height: `${Math.max(item.value > 0 ? 8 : 0, (item.value / projectionMax) * 150)}px` }} />
                      <small>{item.label}</small>
                    </div>
                  ))}
                </div>
                <div className="projection-note"><span>●</span><p><strong>{projectionPeak.fullLabel} pede atenção.</strong><br />É o maior gasto projetado{peakDifference > 0 ? `, ${peakDifference}% acima da média anual` : " para o período"}.</p></div>
              </article>}
            </section>

            {section === "income" && <SettingsView
              templates={incomeTemplates}
              monthLabel={monthLabel}
              onSave={saveIncomeTemplate}
              onDelete={deleteIncomeTemplate}
              onLaunch={launchIncomeTemplate}
            />}
          </>
        )}
      </section>

      <nav className="mobile-nav" aria-label="Navegação principal no celular">
        {navigation.map(([id, icon, label]) => (
          <button
            key={id}
            className={section === id ? "mobile-nav-item active" : "mobile-nav-item"}
            aria-current={section === id ? "page" : undefined}
            aria-label={label}
            onClick={() => {
              setSection(id);
              window.scrollTo({ top: 0, behavior: "smooth" });
            }}
          >
            <span aria-hidden="true">{icon}</span>
            <small>{id === "overview" ? "Início" : id === "income" ? "Entradas" : id === "fixed" ? "Contas" : id === "extra" ? "Extras" : id === "daily" ? "Dia a dia" : id === "installment" ? "Parcelas" : id === "investments" ? "Investir" : "Ajustes"}</small>
          </button>
        ))}
      </nav>

      {modal && (
        <div className="modal-backdrop" role="presentation" onMouseDown={closeEntryModal}>
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title" onMouseDown={(event) => event.stopPropagation()}>
            <div className="modal-head"><div><p className="eyebrow">{editingEntry ? "EDITAR REGISTRO" : "NOVO REGISTRO"}</p><h2 id="modal-title">{editingEntry ? "Editar lançamento" : "Adicionar lançamento"}</h2></div><button onClick={closeEntryModal} aria-label="Fechar">×</button></div>
            <form key={editingEntry ? String(editingEntry.id) : `new-${newEntryPreset?.category ?? "default"}`} onSubmit={saveEntry}>
              <label>Tipo<select name="kind" defaultValue={editingEntry?.kind ?? newEntryPreset?.kind ?? "fixed"} onChange={(event) => setFormKind(event.target.value as Entry["kind"])} required><option value="fixed">Conta fixa</option><option value="daily">Gasto do dia a dia</option><option value="income">Entrada</option><option value="installment">Compra parcelada</option><option value="investment">Investimento</option><option value="reserve">Reserva emergencial</option></select></label>
              <label>{formKind === "income" ? "Origem dos fundos" : formKind === "reserve" && formCategory === reserveWithdrawalCategory ? "Motivo da retirada" : formKind === "reserve" ? "Descrição do lançamento" : "Descrição"}<input name="name" defaultValue={editingEntry?.name ?? ""} placeholder={formKind === "income" ? "Ex.: Salário, venda, reembolso ou renda extra" : formKind === "reserve" && formCategory === reserveWithdrawalCategory ? "Ex.: Reparo emergencial ou despesa médica" : formKind === "reserve" ? "Ex.: Aporte mensal na reserva" : "Ex.: Energia elétrica"} required /></label>
              <div className="form-row"><label>Categoria<select name="category" defaultValue={editingEntry?.category ?? newEntryPreset?.category ?? "Casa"} onChange={(event) => setFormCategory(event.target.value)} required>{categoryOptions.map((category) => <option key={category} value={category}>{category}</option>)}</select></label><label>Valor<input name="amount" inputMode="decimal" defaultValue={editingEntry ? String(editingEntry.amount).replace(".", ",") : ""} placeholder="0,00" required /></label></div>
              {editingEntry?.kind === "fixed" && editingEntry.month < month && <label className="current-month-field">Valor do mês atual<input name="currentMonthAmount" inputMode="decimal" placeholder="0,00" /><small>Este valor será criado como uma nova conta no mês atual. A pendência anterior continuará separada.</small></label>}
              <div className="form-row"><label>Mês<input name="entryMonth" type="month" defaultValue={editingEntry?.month ?? month} required /></label><label>Dia do vencimento<input name="dueDay" type="number" min="1" max="31" defaultValue={editingEntry?.due_day ?? ""} placeholder="10" /></label></div>
              <label>Parcela atual / total<div className="installment-fields"><input name="installmentCurrent" type="number" min="1" defaultValue={editingEntry?.installment_current ?? ""} placeholder="1" /><span>/</span><input name="installmentTotal" type="number" min="1" defaultValue={editingEntry?.installment_total ?? ""} placeholder="12" /></div></label>
              {!["reserve", "investment"].includes(formKind) && <label className="toggle-label"><input type="checkbox" name="paid" defaultChecked={Boolean(editingEntry?.paid)} />Pagamento realizado</label>}
              {formKind !== "income" && <label className="toggle-label"><input type="checkbox" name="recurring" defaultChecked={Boolean(editingEntry?.recurring)} />Marcar como conta fixa mensal</label>}
              <div className="modal-actions"><button type="button" className="secondary-button" onClick={closeEntryModal}>Cancelar</button><button type="submit" className="primary-button">{editingEntry ? "Salvar alterações" : "Salvar lançamento"}</button></div>
            </form>
          </div>
        </div>
      )}
      {importModal && (
        <div className="modal-backdrop" role="presentation" onMouseDown={closeStatementImport}>
          <div className="modal statement-modal" role="dialog" aria-modal="true" aria-labelledby="statement-modal-title" onMouseDown={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <div><p className="eyebrow">IMPORTAÇÃO INTELIGENTE</p><h2 id="statement-modal-title">Revisar extrato bancário</h2><p className="modal-subtitle">O arquivo é lido no seu aparelho. Nada será salvo antes da sua confirmação.</p></div>
              <button onClick={closeStatementImport} aria-label="Fechar">×</button>
            </div>

            <label className={importFileName ? "statement-upload has-file" : "statement-upload"}>
              <input type="file" accept=".pdf,.csv,.ofx,application/pdf,text/csv,application/x-ofx" onChange={(event) => void readStatementFile(event)} disabled={readingStatement} />
              <span className="statement-upload-icon">⇩</span>
              <span><strong>{readingStatement ? "Lendo o extrato…" : importFileName || "Escolher extrato do banco"}</strong><small>{importFileName ? "Clique para trocar o arquivo" : "PDF do C6 Bank, CSV ou OFX · até 10 MB"}</small></span>
            </label>

            {importError && <div className="import-error" role="alert">{importError}</div>}

            {pdfNeedsPassword && (
              <form className="pdf-password-panel" onSubmit={(event) => void unlockStatementPdf(event)}>
                <div><span className="pdf-lock" aria-hidden="true">●</span><div><strong>PDF protegido</strong><p>A senha é usada somente para abrir o arquivo neste aparelho e não será armazenada.</p></div></div>
                <div className="pdf-password-action"><label>Senha do PDF<input type="password" value={pdfPassword} onChange={(event) => setPdfPassword(event.target.value)} autoComplete="off" autoFocus aria-label="Senha do PDF" /></label><button type="submit" className="primary-button" disabled={readingStatement}>{readingStatement ? "Abrindo…" : "Ler extrato"}</button></div>
              </form>
            )}

            {importRows.length > 0 && (() => {
              const selectedRows = importRows.filter((row) => row.selected);
              const totalIncome = selectedRows.filter((row) => row.kind === "income").reduce((sum, row) => sum + row.amount, 0);
              const totalExpense = selectedRows.filter((row) => row.kind !== "income").reduce((sum, row) => sum + row.amount, 0);
              const allSelected = importRows.every((row) => row.selected);
              return <>
                <div className="import-summary">
                  <div><span>Encontradas</span><strong>{importRows.length}</strong></div>
                  <div className="import-income"><span>Entradas selecionadas</span><strong>{money.format(totalIncome)}</strong></div>
                  <div className="import-expense"><span>Saídas selecionadas</span><strong>{money.format(totalExpense)}</strong></div>
                  <button className="text-button" onClick={() => setImportRows((rows) => rows.map((row) => ({ ...row, selected: !allSelected })))}>{allSelected ? "Desmarcar todas" : "Selecionar todas"}</button>
                </div>

                <div className="statement-review" role="region" aria-label="Movimentações encontradas" tabIndex={0}>
                  <table>
                    <thead><tr><th aria-label="Importar" /><th>Data e descrição</th><th>Tipo</th><th>Categoria sugerida</th><th>Valor</th></tr></thead>
                    <tbody>
                      {importRows.map((row) => (
                        <tr key={row.reviewId} className={!row.selected ? "not-selected" : row.duplicate ? "possible-duplicate" : ""}>
                          <td><input type="checkbox" checked={row.selected} onChange={(event) => updateImportRow(row.reviewId, { selected: event.target.checked })} aria-label={`Importar ${row.description}`} /></td>
                          <td>
                            <time dateTime={row.date}>{row.date.split("-").reverse().join("/")}</time>
                            <input className="description-input" value={row.description} maxLength={120} onChange={(event) => updateImportRow(row.reviewId, { description: event.target.value })} aria-label="Descrição da movimentação" />
                            <span className={`confidence ${row.duplicate ? "duplicate" : row.confidence}`} title={row.classificationReason}>{row.duplicate ? "Possível duplicado" : row.confidence === "high" ? "Boa sugestão" : row.confidence === "medium" ? "Verifique" : "Precisa revisar"}</span>
                          </td>
                          <td><select value={row.kind} onChange={(event) => updateImportRow(row.reviewId, { kind: event.target.value as Entry["kind"], direction: event.target.value === "income" ? "income" : "expense" })} aria-label="Tipo da movimentação"><option value="income">Entrada</option><option value="daily">Gasto do dia</option><option value="fixed">Conta fixa</option><option value="investment">Investimento</option><option value="reserve">Reserva</option></select></td>
                          <td><select value={row.category} onChange={(event) => updateImportRow(row.reviewId, { category: event.target.value, confidence: "high" })} aria-label="Categoria da movimentação">{categoryOptions.map((category) => <option key={category} value={category}>{category}</option>)}</select></td>
                          <td className={row.kind === "income" ? "amount-income" : "amount-expense"}><strong>{row.kind === "income" ? "+" : "−"} {money.format(row.amount)}</strong></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="import-footnote"><span>✓</span><p>As sugestões corrigidas por você passam a fazer parte do histórico e ajudam nas próximas classificações.</p></div>
                <div className="modal-actions statement-actions"><button type="button" className="secondary-button" onClick={closeStatementImport} disabled={importing}>Cancelar</button><button type="button" className="primary-button" onClick={() => void approveStatementImport()} disabled={importing || !selectedRows.length}>{importing ? "Salvando…" : `Confirmar ${selectedRows.length} ${selectedRows.length === 1 ? "lançamento" : "lançamentos"}`}</button></div>
              </>;
            })()}
          </div>
        </div>
      )}
      {toast && <div className="toast">✓ {toast}</div>}
      {loading && <div className="sync-dot" aria-label="Sincronizando" />}
    </main>
  );
}

function AuthScreen() {
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function authenticate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase) return;
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email")).trim();
    const password = String(form.get("password"));
    setSubmitting(true);
    setMessage("");

    if (mode === "signup" && !authorizedFamilyEmails.has(email.toLowerCase())) {
      setMessage("Este e-mail não está autorizado para acessar a Família Couto Dias.");
      setSubmitting(false);
      return;
    }

    const { data, error } = mode === "signin"
      ? await supabase.auth.signInWithPassword({ email, password })
      : await supabase.auth.signUp({ email, password });

    if (error) {
      setMessage(error.message === "Invalid login credentials"
        ? "E-mail ou senha incorretos."
        : "Não foi possível autenticar. Confira os dados e tente novamente.");
    } else if (mode === "signup" && !data.session) {
      setMessage("Cadastro criado. Confirme o e-mail para entrar no espaço da família.");
    }
    setSubmitting(false);
  }

  return (
    <main className="auth-shell">
      <section className="auth-brand">
        <img src="/brasao-couto-dias.png" alt="Brasão da Família Couto Dias" />
        <p className="eyebrow">CASA EM DIA</p>
        <h1>Família Couto Dias</h1>
        <p>Organização hoje. Tranquilidade para o futuro.</p>
        <div className="auth-security"><span>✓</span><p><strong>Ambiente protegido</strong><br />Seus dados financeiros ficam isolados por família.</p></div>
      </section>
      <section className="auth-panel">
        <div>
          <p className="eyebrow">ACESSO DA FAMÍLIA</p>
          <h2>{mode === "signin" ? "Entre na sua casa" : "Crie o acesso protegido"}</h2>
          <p>{mode === "signin" ? "Use seu e-mail e senha para continuar." : "Use um dos e-mails autorizados e crie sua própria senha."}</p>
        </div>
        <form onSubmit={authenticate}>
          <label>E-mail<input name="email" type="email" autoComplete="email" placeholder="familia@exemplo.com" required /></label>
          <label>Senha<input name="password" type="password" minLength={8} autoComplete={mode === "signin" ? "current-password" : "new-password"} placeholder="Mínimo de 8 caracteres" required /></label>
          <button className="primary-button" type="submit" disabled={submitting}>{submitting ? "Aguarde…" : mode === "signin" ? "Entrar com segurança" : "Criar acesso"}</button>
        </form>
        {message && <p className="auth-message" role="status">{message}</p>}
        <button className="auth-switch" type="button" onClick={() => {
          setMessage("");
          setMode(mode === "signin" ? "signup" : "signin");
        }}>{mode === "signin" ? "Primeiro acesso? Criar conta" : "Já tem acesso? Entrar"}</button>
      </section>
    </main>
  );
}

function PasswordSetup({ onComplete }: { onComplete: () => void }) {
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function savePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase) return;
    const form = new FormData(event.currentTarget);
    const password = String(form.get("password"));
    const confirmation = String(form.get("confirmation"));

    if (password !== confirmation) {
      setMessage("As senhas não são iguais.");
      return;
    }

    setSubmitting(true);
    setMessage("");
    const { error } = await supabase.auth.updateUser({ password });
    if (error) {
      setMessage("Não foi possível salvar a senha. Tente novamente.");
      setSubmitting(false);
      return;
    }

    const { data: stillRequiresPassword, error: verificationError } = await supabase.rpc("couto_dias_requires_password_setup");
    if (verificationError || stillRequiresPassword) {
      setMessage("A senha não pôde ser confirmada pelo ambiente seguro.");
      setSubmitting(false);
      return;
    }

    onComplete();
  }

  return (
    <main className="auth-shell">
      <section className="auth-brand">
        <img src="/brasao-couto-dias.png" alt="Brasão da Família Couto Dias" />
        <p className="eyebrow">CASA EM DIA</p>
        <h1>Família Couto Dias</h1>
        <p>Seu convite foi confirmado com segurança.</p>
      </section>
      <section className="auth-panel">
        <div>
          <p className="eyebrow">PRIMEIRO ACESSO</p>
          <h2>Crie sua senha</h2>
          <p>Defina uma senha pessoal para entrar novamente quando precisar.</p>
        </div>
        <form onSubmit={savePassword}>
          <label>Nova senha<input name="password" type="password" minLength={8} autoComplete="new-password" placeholder="Mínimo de 8 caracteres" required /></label>
          <label>Confirmar senha<input name="confirmation" type="password" minLength={8} autoComplete="new-password" placeholder="Digite a senha novamente" required /></label>
          <button className="primary-button" type="submit" disabled={submitting}>{submitting ? "Salvando…" : "Salvar senha e entrar"}</button>
        </form>
        {message && <p className="auth-message" role="status">{message}</p>}
      </section>
    </main>
  );
}

function SummaryCard({ label, value, note, tone, symbol }: { label: string; value: number; note: string; tone: string; symbol: string }) {
  return <article className={`summary-card ${tone}`}><div className="summary-top"><span>{label}</span><i>{symbol}</i></div><strong>{money.format(value)}</strong><p>{note}</p></article>;
}

function Legend({ color, label, value }: { color: string; label: string; value: number }) {
  return <div className="legend-row"><i style={{ background: color }} /><span>{label}</span><strong>{money.format(value)}</strong></div>;
}

function SettingsView({
  templates,
  monthLabel,
  onSave,
  onDelete,
  onLaunch,
}: {
  templates: IncomeTemplate[];
  monthLabel: string;
  onSave: (template: Omit<IncomeTemplate, "id">, templateId?: IncomeTemplate["id"]) => Promise<boolean>;
  onDelete: (template: IncomeTemplate) => Promise<void>;
  onLaunch: (template: IncomeTemplate) => Promise<void>;
}) {
  const [editing, setEditing] = useState<IncomeTemplate | null>(null);
  const [saving, setSaving] = useState(false);

  async function submitTemplate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const amount = Number(String(form.get("amount")).replace(",", "."));
    setSaving(true);
    const saved = await onSave({
      name: String(form.get("name")).trim(),
      category: String(form.get("category") || "Renda"),
      amount,
    }, editing?.id);
    setSaving(false);
    if (saved) {
      setEditing(null);
      formElement.reset();
    }
  }

  return <section className="settings-view">
    <article className="card settings-intro-card">
      <div>
        <p className="eyebrow">ENTRADAS FIXAS</p>
        <h2>Cadastre salário e outras rendas recorrentes</h2>
        <p>Essas fontes entram automaticamente no total previsto do painel. Para confirmar o recebimento no mês ou registrar uma entrada única, use os lançamentos.</p>
      </div>
      <span className="settings-icon" aria-hidden="true">↙</span>
    </article>

    <div className="settings-grid">
      <article className="card income-template-form-card">
        <p className="eyebrow">{editing ? "EDITAR ENTRADA FIXA" : "NOVA ENTRADA FIXA"}</p>
        <h2>{editing ? "Atualizar renda" : "Adicionar renda"}</h2>
        <form key={editing ? String(editing.id) : "new-income-template"} onSubmit={(event) => void submitTemplate(event)}>
          <label>Nome da entrada<input name="name" defaultValue={editing?.name ?? ""} placeholder="Ex.: Salário" required maxLength={120} /></label>
          <div className="form-row">
            <label>Categoria<select name="category" defaultValue={editing?.category ?? "Renda"}><option value="Renda">Renda</option><option value="Outros">Outros</option></select></label>
            <label>Valor padrão<input name="amount" inputMode="decimal" defaultValue={editing ? String(editing.amount).replace(".", ",") : ""} placeholder="0,00" required /></label>
          </div>
          <div className="settings-form-actions">
            {editing && <button type="button" className="secondary-button" onClick={() => setEditing(null)}>Cancelar</button>}
            <button type="submit" className="primary-button" disabled={saving}>{saving ? "Salvando…" : editing ? "Salvar alterações" : "Cadastrar entrada"}</button>
          </div>
        </form>
      </article>

      <article className="card income-sources-card">
        <div className="card-heading">
          <div><p className="eyebrow">FONTES FIXAS CADASTRADAS</p><h2>Entradas da família</h2></div>
          <span className="portfolio-count">{templates.length} {templates.length === 1 ? "entrada" : "entradas"}</span>
        </div>
        <p className="portfolio-intro">“Lançar em {monthLabel}” confirma o recebimento no mês atual, sem somar duas vezes ao total previsto.</p>
        <div className="income-source-list">
          {templates.map((template) => (
            <div className="income-source-row" key={template.id}>
              <div className="income-source-icon">↙</div>
              <div><strong>{template.name}</strong><span>{template.category}</span></div>
              <strong>{money.format(template.amount)}</strong>
              <div className="bill-actions">
                <button onClick={() => void onLaunch(template)}>Lançar no mês</button>
                <button onClick={() => setEditing(template)}>Editar</button>
                <button className="delete-action" onClick={() => void onDelete(template)}>Excluir</button>
              </div>
            </div>
          ))}
          {!templates.length && <div className="empty-state">Nenhuma entrada principal cadastrada. Comece pelo salário da família.</div>}
        </div>
      </article>
    </div>
  </section>;
}

function InvestmentView({
  reserve,
  entries,
  month,
  onEdit,
  onDelete,
}: {
  reserve: number;
  entries: Entry[];
  month: string;
  onEdit: (entry: Entry) => void;
  onDelete: (entry: Entry) => Promise<void>;
}) {
  const investedTotal = entries.reduce((sum, entry) => sum + entry.amount, 0);
  const monthlyInvested = entries
    .filter((entry) => entry.month === month)
    .reduce((sum, entry) => sum + entry.amount, 0);
  const assets = Array.from(
    entries.reduce((grouped, entry) => {
      const current = grouped.get(entry.name) ?? { name: entry.name, category: entry.category, amount: 0 };
      current.amount += entry.amount;
      grouped.set(entry.name, current);
      return grouped;
    }, new Map<string, { name: string; category: string; amount: number }>())
      .values(),
  ).sort((a, b) => b.amount - a.amount);

  return <section className="investment-view">
    <div className="investment-hero">
      <p className="eyebrow">PATRIMÔNIO REGISTRADO</p><h2>{money.format(reserve + investedTotal)}</h2><p>Investimentos e reserva acompanhados em um só lugar.</p>
      <div className="growth-line"><i /><i /><i /><i /><i /><i /><i /></div>
    </div>
    <div className="investment-cards">
      <article className="card"><p className="eyebrow">INVESTIMENTOS</p><h2>{money.format(investedTotal)}</h2><p>Aporte neste mês: <strong>{money.format(monthlyInvested)}</strong></p><div className="asset-row"><span>Aplicações registradas</span><strong>{assets.length}</strong></div><div className="asset-row"><span>Participação no patrimônio</span><strong>{Math.round((investedTotal / Math.max(investedTotal + reserve, 1)) * 100)}%</strong></div></article>
      <article className="card"><p className="eyebrow">RESERVA EMERGENCIAL</p><h2>{money.format(reserve)}</h2><p>Meta: {money.format(30000)}</p><div className="reserve-track"><i style={{ width: `${Math.min((reserve / 30000) * 100, 100)}%` }} /></div><div className="reserve-foot"><span>{Math.round((reserve / 30000) * 100)}% da meta</span><strong>Meta: 10 meses</strong></div></article>
    </div>
    <article className="card portfolio-card">
      <div className="card-heading">
        <div><p className="eyebrow">CARTEIRA</p><h2>Onde você investiu</h2></div>
        <span className="portfolio-count">{assets.length} {assets.length === 1 ? "aplicação" : "aplicações"}</span>
      </div>
      <p className="portfolio-intro">Os valores abaixo representam o total de aportes registrados no gestor.</p>
      <div className="portfolio-list">
        {assets.map((asset) => {
          const share = (asset.amount / Math.max(investedTotal, 1)) * 100;
          return <div className="portfolio-row" key={asset.name}>
            <div className="portfolio-icon">↗</div>
            <div className="portfolio-details">
              <div><strong>{asset.name}</strong><span>{asset.category}</span></div>
              <div className="portfolio-track"><i style={{ width: `${share}%` }} /></div>
            </div>
            <div className="portfolio-value"><strong>{money.format(asset.amount)}</strong><span>{Math.round(share)}% da carteira</span></div>
          </div>;
        })}
        {!assets.length && <div className="empty-state">Nenhum investimento registrado. Use “Novo lançamento” e selecione o tipo Investimento.</div>}
      </div>
    </article>
    <article className="card investment-records-card">
      <div className="card-heading">
        <div><p className="eyebrow">LANÇAMENTOS</p><h2>Editar investimentos</h2></div>
        <span className="portfolio-count">{entries.length} {entries.length === 1 ? "registro" : "registros"}</span>
      </div>
      <p className="portfolio-intro">Edite ou exclua cada aporte individualmente sem alterar os demais investimentos.</p>
      <div className="investment-record-list">
        {[...entries].sort((a, b) => b.month.localeCompare(a.month)).map((entry) => (
          <div className="investment-record-row" key={entry.id}>
            <div className="portfolio-icon">↗</div>
            <div className="investment-record-name">
              <strong>{entry.name}</strong>
              <span>{entry.category} • {monthNames[Number(entry.month.slice(5)) - 1]} {entry.month.slice(0, 4)}</span>
            </div>
            <strong>{money.format(entry.amount)}</strong>
            <div className="bill-actions">
              <button onClick={() => onEdit(entry)}>Editar</button>
              <button className="delete-action" onClick={() => void onDelete(entry)}>Excluir</button>
            </div>
          </div>
        ))}
        {!entries.length && <div className="empty-state">Nenhum investimento disponível para editar.</div>}
      </div>
    </article>
  </section>;
}
