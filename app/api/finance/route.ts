import { env } from "cloudflare:workers";

type EntryPayload = {
  id?: number;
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

export async function GET() {
  try {
    await ensureDatabase();
    const result = await env.DB.prepare("SELECT * FROM finance_entries ORDER BY id").all();
    return Response.json({ entries: result.results });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Erro inesperado" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    await ensureDatabase();
    const body = (await request.json()) as EntryPayload;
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
    await ensureDatabase();
    const body = (await request.json()) as EntryPayload;
    if (!body.id) return Response.json({ error: "Lançamento inválido." }, { status: 400 });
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
    await ensureDatabase();
    const body = (await request.json()) as EntryPayload;
    if (!body.id) return Response.json({ error: "Lançamento inválido." }, { status: 400 });
    await env.DB.prepare("DELETE FROM finance_entries WHERE id = ?")
      .bind(body.id)
      .run();
    return Response.json({ ok: true });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Erro inesperado" }, { status: 500 });
  }
}
