import {
  parseBankStatement,
  type ClassificationHistoryEntry,
  type StatementTransaction,
} from "./bank-statement";

type PdfTextItem = {
  str: string;
  transform: number[];
};

type PositionedText = {
  text: string;
  x: number;
  y: number;
};

type PdfRow = {
  y: number;
  items: PositionedText[];
};

export class PdfPasswordRequiredError extends Error {
  constructor(message = "Este PDF é protegido por senha.") {
    super(message);
    this.name = "PdfPasswordRequiredError";
  }
}

function groupTextRows(items: PdfTextItem[]) {
  const rows: PdfRow[] = [];
  for (const item of items) {
    const text = item.str.trim();
    if (!text) continue;
    const x = item.transform[4] ?? 0;
    const y = item.transform[5] ?? 0;
    let row = rows.find((candidate) => Math.abs(candidate.y - y) < 1.6);
    if (!row) {
      row = { y, items: [] };
      rows.push(row);
    }
    row.items.push({ text, x, y });
  }

  return rows
    .sort((left, right) => right.y - left.y)
    .map((row) => ({ ...row, items: row.items.sort((left, right) => left.x - right.x) }));
}

function parseBrazilianAmount(value: string) {
  const normalized = value.replace(/\s/g, "").replace(/R\$/gi, "");
  const negative = normalized.startsWith("-");
  const amount = Number(normalized.replace(/-/g, "").replace(/\./g, "").replace(",", "."));
  if (!Number.isFinite(amount) || amount === 0) return Number.NaN;
  return negative ? -amount : amount;
}

function csvCell(value: string) {
  return `"${value.replace(/"/g, '""')}"`;
}

function findStatementYear(rows: PdfRow[]) {
  const months = "janeiro|fevereiro|março|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro";
  for (const row of rows) {
    const line = row.items.map((item) => item.text).join(" ");
    const monthYear = line.match(new RegExp(`(?:${months})\\s+(20\\d{2})`, "i"));
    if (monthYear) return monthYear[1];
  }
  return "";
}

function c6Transactions(rows: PdfRow[], year: string) {
  const transactions: Array<{ date: string; description: string; signedAmount: number }> = [];
  for (const row of rows) {
    const first = row.items[0];
    if (!first || !/^\d{2}\/\d{2}$/.test(first.text) || first.x > 60) continue;

    const dates = row.items.filter((item) => /^\d{2}\/\d{2}$/.test(item.text) && item.x < 130);
    const type = row.items.find((item) => item.x >= 130 && item.x < 220)?.text ?? "";
    const description = row.items
      .filter((item) => item.x >= 220 && item.x < 500)
      .map((item) => item.text)
      .join(" ")
      .trim();
    const amountText = row.items
      .filter((item) => item.x >= 495)
      .map((item) => item.text)
      .join("");
    const signedAmount = parseBrazilianAmount(amountText);

    if (!dates.length || !description || !type || !Number.isFinite(signedAmount)) continue;
    transactions.push({
      date: `${dates[0].text}/${year}`,
      description,
      signedAmount,
    });
  }
  return transactions;
}

export async function parsePdfBankStatement(
  data: ArrayBuffer,
  password: string,
  history: ClassificationHistoryEntry[],
): Promise<StatementTransaction[]> {
  const pdfjs = await import("pdfjs-dist/legacy/webpack.mjs");
  let document;
  try {
    document = await pdfjs.getDocument({
      data: new Uint8Array(data),
      password: password || undefined,
      isEvalSupported: false,
    }).promise;
  } catch (error) {
    if (error instanceof Error && error.name === "PasswordException") {
      throw new PdfPasswordRequiredError(password ? "Senha incorreta. Confira e tente novamente." : undefined);
    }
    throw error;
  }

  const allRows: PdfRow[] = [];
  for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
    const page = await document.getPage(pageNumber);
    const content = await page.getTextContent();
    allRows.push(...groupTextRows(content.items.filter((item): item is PdfTextItem => "str" in item) as PdfTextItem[]));
  }

  const joinedText = allRows.flatMap((row) => row.items.map((item) => item.text)).join(" ");
  const year = findStatementYear(allRows);
  if (!year || !/extrato/i.test(joinedText) || !/data\s+lançamento/i.test(joinedText)) {
    throw new Error("Este modelo de PDF ainda não é reconhecido. No momento, o leitor aceita extratos em PDF do C6 Bank.");
  }

  const transactions = c6Transactions(allRows, year);
  if (!transactions.length) {
    throw new Error("Não encontramos movimentações válidas neste extrato do C6 Bank.");
  }

  const csv = [
    "Data;Descrição;Valor",
    ...transactions.map((transaction) => [
      transaction.date,
      csvCell(transaction.description),
      transaction.signedAmount.toFixed(2).replace(".", ","),
    ].join(";")),
  ].join("\n");

  return parseBankStatement("extrato-c6.csv", csv, history);
}
