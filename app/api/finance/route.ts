import { env } from "cloudflare:workers";
import { createClient } from "@supabase/supabase-js";

type EntryPayload = {
  id?: number;
  resource?: "income-template" | "fixed-series" | "fixed-series-stop";
  kind?: string;
  name?: string;
  category?: string;
  amount?: number;
  month?: string;
  dueDay?: number | null;
  paid?: boolean;
  recurring?: boolean;
  installmentCurrent?: number | null;
  installmentTotal?: number | null;
  entries?: EntryPayload[];
};

function addMonths(month: string, delta: number) {
  const date = new Date(Number(month.slice(0, 4)), Number(month.slice(5)) - 1 + delta, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

const seeds = [
  ["income", "Salário da casa", "Renda", 8200, "2026-07", null, 1, 1, null, null],
  ["fixed", "Financiamento", "Moradia", 2100, "2026-07", 10, 1, 1, null, null],
  ["fixed", "Energia elétrica", "Casa", 287.4, "2026-07", 18, 0, 1, null, null],
  ["fixed", "Internet", "Casa", 119.9, "2026-07", 12, 1, 1, null, null],
  ["fixed", "Água", "Casa", 96.3, "2026-06", 15, 0, 1, null, null],
  ["fixed", "Plano de saúde", "Saúde", 684, "2026-07", 8, 1, 1, null, null],
  ["installment", "Sofá da sala", "Casa", 389.9, "2026-07", 22, 0, 0, 4, 10],
  ["installment", "Celular", "Tecnologia", 249.9, "2026-07", 25, 1, 0, 7, 12],
  ["daily", "Supermercado", "Alimentação", 486.72, "2026-07", null, 1, 0, null, null],
  ["daily", "Combustível", "Transporte", 240, "2026-07", null, 1, 0, null, null],
  ["daily", "Farmácia", "Saúde", 87.45, "2026-07", null, 1, 0, null, null],
  ["daily", "Restaurante", "Lazer", 138.6, "2026-07", null, 1, 0, null, null],
  ["investment", "Tesouro Selic", "Investimentos", 700, "2026-07", null, 1, 1, null, null],
  ["reserve", "Reserva de emergência", "Reserva", 12400, "2026-07", null, 1, 0, null, null],
] as const;

const authorizedFamilyEmails = new Set([
  "rafael.diased@gmail.com",
  "clarafcr@gmail.com",
]);

async function isAuthorizedRequest(request: Request) {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabasePublishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!supabaseUrl || !supabasePublishableKey) return true;

  const authorization = request.headers.get("authorization") ?? "";
  const accessToken = authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
  if (!accessToken) return false;

  const authClient = createClient(supabaseUrl, supabasePublishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error } = await authClient.auth.getUser(accessToken);
  return !error && Boolean(data.user?.email) && authorizedFamilyEmails.has(data.user!.email!.toLowerCase());
}

function unauthorizedResponse() {
  return Response.json({ error: "Acesso não autorizado." }, { status: 401 });
}

async function ensureDatabase() {
  const db = env.DB;
  await db
    .prepare(`CREATE TABLE IF NOT EXISTS finance_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      amount REAL NOT NULL,
      month TEXT NOT NULL,
      due_day INTEGER,
      paid INTEGER NOT NULL DEFAULT 0,
      recurring INTEGER NOT NULL DEFAULT 0,
      installment_current INTEGER,
      installment_total INTEGER,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`)
    .run();
  await db.prepare(`CREATE TABLE IF NOT EXISTS income_templates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'Renda',
    amount REAL NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`).run();
  const count = await db.prepare("SELECT COUNT(*) AS total FROM finance_entries").first<{ total: number }>();
  if (!count?.total) {
    await db.batch(
      seeds.map((entry) =>
        db
          .prepare(
            `INSERT INTO finance_entries
            (kind, name, category, amount, month, due_day, paid, recurring, installment_current, installment_total)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(...entry)
      )
    );
  }
}

async function generateRecurringEntries(targetMonth: string) {
  if (!/^\d{4}-\d{2}$/.test(targetMonth)) return;
  await env.DB.prepare(`
    INSERT INTO finance_entries
      (kind, name, category, amount, month, due_day, paid, recurring, installment_current, installment_total)
    SELECT 'fixed', source.name, source.category, source.amount, ?, source.due_day, 0, 1, NULL, NULL
    FROM (
      SELECT ranked.*
      FROM (
        SELECT entry.*,
          ROW_NUMBER() OVER (
            PARTITION BY lower(trim(entry.name)), entry.category, coalesce(entry.due_day, 0)
            ORDER BY entry.month DESC, entry.id DESC
          ) AS recurring_rank
        FROM finance_entries AS entry
        WHERE entry.kind = 'fixed' AND entry.recurring = 1 AND entry.month < ?
      ) AS ranked
      WHERE ranked.recurring_rank = 1
    ) AS source
    WHERE NOT EXISTS (
      SELECT 1 FROM finance_entries AS existing
      WHERE existing.kind = 'fixed'
        AND existing.recurring = 1
        AND existing.month = ?
        AND lower(trim(existing.name)) = lower(trim(source.name))
        AND existing.category = source.category
        AND coalesce(existing.due_day, 0) = coalesce(source.due_day, 0)
    )
  `).bind(targetMonth, targetMonth, targetMonth).run();
}

export async function GET(request: Request) {
  try {
    if (!(await isAuthorizedRequest(request))) return unauthorizedResponse();
    await ensureDatabase();
    const requestedMonth = new URL(request.url).searchParams.get("month");
    if (requestedMonth && /^\d{4}-\d{2}$/.test(requestedMonth)) {
      const earliest = await env.DB.prepare(
        "SELECT MIN(month) AS month FROM finance_entries WHERE kind = 'fixed' AND recurring = 1"
      ).first<{ month: string | null }>();
      const lastTarget = addMonths(requestedMonth, 1);
      let target = earliest?.month ? addMonths(earliest.month, 1) : lastTarget;
      if (addMonths(target, 119) < lastTarget) target = addMonths(lastTarget, -119);
      let generatedMonths = 0;
      while (target <= lastTarget && generatedMonths < 120) {
        await generateRecurringEntries(target);
        target = addMonths(target, 1);
        generatedMonths += 1;
      }
    }
    const result = await env.DB.prepare("SELECT * FROM finance_entries ORDER BY id").all();
    const templates = await env.DB.prepare("SELECT id, name, category, amount FROM income_templates WHERE active = 1 ORDER BY name").all();
    return Response.json({ entries: result.results, incomeTemplates: templates.results });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Erro inesperado" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    if (!(await isAuthorizedRequest(request))) return unauthorizedResponse();
    await ensureDatabase();
    const body = (await request.json()) as EntryPayload;
    if (body.resource === "income-template") {
      if (!body.name?.trim() || !Number(body.amount)) {
        return Response.json({ error: "Preencha o nome e o valor da entrada principal." }, { status: 400 });
      }
      await env.DB.prepare(
        "INSERT INTO income_templates (name, category, amount) VALUES (?, ?, ?)"
      ).bind(body.name.trim(), body.category?.trim() || "Renda", Number(body.amount)).run();
      return Response.json({ ok: true }, { status: 201 });
    }
    const entries = body.entries ?? [body];
    if (!entries.length || entries.length > 500) {
      return Response.json({ error: "Envie de 1 a 500 lançamentos por vez." }, { status: 400 });
    }
    if (entries.some((entry) => !entry.name?.trim() || !entry.kind || !entry.month || !Number(entry.amount))) {
      return Response.json({ error: "Preencha nome, tipo, mês e valor em todos os lançamentos." }, { status: 400 });
    }

    const statements = entries.map((entry) => env.DB.prepare(
      `INSERT INTO finance_entries
      (kind, name, category, amount, month, due_day, paid, recurring, installment_current, installment_total)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      entry.kind, entry.name!.trim(), entry.category?.trim() || "Outros",
      Number(entry.amount), entry.month, entry.dueDay ?? null, entry.paid ? 1 : 0,
      entry.recurring ? 1 : 0, entry.installmentCurrent ?? null, entry.installmentTotal ?? null
    ));
    const results = await env.DB.batch(statements);
    return Response.json({ inserted: results.length }, { status: 201 });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Erro inesperado" }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  try {
    if (!(await isAuthorizedRequest(request))) return unauthorizedResponse();
    await ensureDatabase();
    const body = (await request.json()) as EntryPayload;
    if (!body.id) return Response.json({ error: "Lançamento inválido." }, { status: 400 });
    if (body.resource === "income-template") {
      if (!body.name?.trim() || !Number(body.amount)) {
        return Response.json({ error: "Preencha o nome e o valor da entrada principal." }, { status: 400 });
      }
      await env.DB.prepare(
        "UPDATE income_templates SET name = ?, category = ?, amount = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?"
      ).bind(body.name.trim(), body.category?.trim() || "Renda", Number(body.amount), body.id).run();
      return Response.json({ ok: true });
    }
    if (body.resource === "fixed-series-stop") {
      if (!body.name?.trim() || !body.category?.trim()) {
        return Response.json({ error: "Conta fixa inválida." }, { status: 400 });
      }
      await env.DB.prepare(`UPDATE finance_entries SET recurring = 0
        WHERE kind = 'fixed'
          AND lower(trim(name)) = lower(trim(?))
          AND lower(trim(category)) = lower(trim(?))
          AND coalesce(due_day, 0) = ?`)
        .bind(body.name, body.category, body.dueDay ?? 0)
        .run();
      return Response.json({ ok: true });
    }
    if (body.name !== undefined) {
      if (!body.name.trim() || !body.kind || !body.month || !Number(body.amount)) {
        return Response.json({ error: "Preencha nome, tipo, mês e valor." }, { status: 400 });
      }
      await env.DB.prepare(
        `UPDATE finance_entries SET
        kind = ?, name = ?, category = ?, amount = ?, month = ?, due_day = ?,
        paid = ?, recurring = ?, installment_current = ?, installment_total = ?
        WHERE id = ?`
      )
        .bind(
          body.kind, body.name.trim(), body.category?.trim() || "Outros",
          Number(body.amount), body.month, body.dueDay ?? null, body.paid ? 1 : 0,
          body.recurring ? 1 : 0, body.installmentCurrent ?? null,
          body.installmentTotal ?? null, body.id
        )
        .run();
    } else {
      await env.DB.prepare("UPDATE finance_entries SET paid = ? WHERE id = ?")
        .bind(body.paid ? 1 : 0, body.id)
        .run();
    }
    return Response.json({ ok: true });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Erro inesperado" }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    if (!(await isAuthorizedRequest(request))) return unauthorizedResponse();
    await ensureDatabase();
    const body = (await request.json()) as EntryPayload;
    if (!body.id) return Response.json({ error: "Lançamento inválido." }, { status: 400 });
    if (body.resource === "income-template") {
      await env.DB.prepare("DELETE FROM income_templates WHERE id = ?").bind(body.id).run();
      return Response.json({ ok: true });
    }
    if (body.resource === "fixed-series") {
      if (!body.name?.trim() || !body.category?.trim() || !body.month) {
        return Response.json({ error: "Conta fixa inválida." }, { status: 400 });
      }
      await env.DB.batch([
        env.DB.prepare(`UPDATE finance_entries SET recurring = 0
          WHERE kind = 'fixed' AND recurring = 1 AND month < ?
            AND lower(trim(name)) = lower(trim(?))
            AND lower(trim(category)) = lower(trim(?))
            AND coalesce(due_day, 0) = ?`)
          .bind(body.month, body.name, body.category, body.dueDay ?? 0),
        env.DB.prepare(`DELETE FROM finance_entries
          WHERE kind = 'fixed' AND month >= ?
            AND lower(trim(name)) = lower(trim(?))
            AND lower(trim(category)) = lower(trim(?))
            AND coalesce(due_day, 0) = ?`)
          .bind(body.month, body.name, body.category, body.dueDay ?? 0),
      ]);
      return Response.json({ ok: true });
    }
    await env.DB.prepare("DELETE FROM finance_entries WHERE id = ?")
      .bind(body.id)
      .run();
    return Response.json({ ok: true });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Erro inesperado" }, { status: 500 });
  }
}
