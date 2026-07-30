import { sql } from "drizzle-orm";
import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const financeEntries = sqliteTable("finance_entries", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  kind: text("kind").notNull(),
  name: text("name").notNull(),
  category: text("category").notNull(),
  amount: real("amount").notNull(),
  month: text("month").notNull(),
  dueDay: integer("due_day"),
  paid: integer("paid", { mode: "boolean" }).notNull().default(false),
  recurring: integer("recurring", { mode: "boolean" }).notNull().default(false),
  installmentCurrent: integer("installment_current"),
  installmentTotal: integer("installment_total"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});
