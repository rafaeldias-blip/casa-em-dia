export type FinanceKind = "income" | "fixed" | "daily" | "installment" | "investment" | "reserve";

export type ClassificationConfidence = "high" | "medium" | "review";

export type ClassificationHistoryEntry = {
  name: string;
  category: string;
  kind: FinanceKind;
};

export type StatementTransaction = {
  sourceId: string;
  date: string;
  description: string;
  amount: number;
  direction: "income" | "expense";
  kind: FinanceKind;
  category: string;
  confidence: ClassificationConfidence;
  classificationReason: string;
};

type RawTransaction = {
  sourceId?: string;
  date: string;
  description: string;
  signedAmount: number;
};

const ignoredDescriptions = [
  "saldo anterior",
  "saldo do dia",
  "saldo final",
  "saldo inicial",
  "total de entradas",
  "total de saidas",
];

const categoryRules: Array<{
  category: string;
  kind?: FinanceKind;
  terms: string[];
}> = [
  { category: "Alimentação", terms: ["supermercado", "mercado", "atacadao", "atacarejo", "hortifruti", "assai", "carrefour", "pao de acucar", "ifood", "99 food", "restaurante", "lanchonete", "padaria", "delivery", "refeicao", "temaki"] },
  { category: "Transporte", terms: ["posto ", "combustivel", "gasolina", "petrocal", "uber", "99app", "99 app", "99 tecnologia", "taxi", "parking", "allpark", "estacionamento", "pedagio", "sem parar", "metro", "passagem"] },
  { category: "Saúde", terms: ["farmacia", "farma", "drogaria", "drogasil", "hospital", "hapvida", "clinica", "laboratorio", "consulta", "plano de saude", "odont", "medic"] },
  { category: "Moradia", kind: "fixed", terms: ["aluguel", "financiamento", "condominio", "prestacao imovel"] },
  { category: "Casa", kind: "fixed", terms: ["energia", "eletricidade", "enel", "equatorial", "neoenergia", "agua", "saneamento", "internet", "telefonia", "claro", "vivo", "tim ", "oi fibra", "gas encanado"] },
  { category: "Educação", terms: ["escola", "colegio", "faculdade", "universidade", "curso", "livraria", "mensalidade escolar"] },
  { category: "Lazer", terms: ["cinema", "teatro", "show", "viagem", "hotel", "ingresso", "spotify", "netflix", "prime video", "disney", "hbo"] },
  { category: "Assinaturas", kind: "fixed", terms: ["assinatura", "mensalidade", "google one", "icloud", "adobe", "microsoft 365"] },
  { category: "Tecnologia", terms: ["amazon", "mercado livre", "magalu", "kabum", "apple.com", "eletronico", "celular", "computador"] },
  { category: "Impostos", terms: ["iptu", "ipva", "darF", "imposto", "tributo", "receita federal", "licenciamento"] },
  { category: "Investimentos", kind: "investment", terms: ["aplicacao", "investimento", "tesouro", "cdb", "lci", "lca", "corretora", "b3 ", "renda fixa"] },
  { category: "Reserva de emergência", kind: "reserve", terms: ["reserva de emergencia", "reserva emergencia"] },
];

const incomeTerms = [
  "salario",
  "pagamento salario",
  "pix recebido",
  "transferencia recebida",
  "ted recebida",
  "deposito",
  "provento",
  "rendimento",
  "reembolso",
  "estorno",
  "cashback",
];

export function normalizeStatementText(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function meaningfulTokens(value: string) {
  const ignored = new Set(["pix", "pagamento", "compra", "debito", "credito", "transferencia", "recebido", "enviado", "para", "por"]);
  return normalizeStatementText(value)
    .split(" ")
    .filter((token) => token.length >= 3 && !ignored.has(token));
}

function historyMatch(description: string, history: ClassificationHistoryEntry[]) {
  const normalized = normalizeStatementText(description);
  const tokens = meaningfulTokens(description);
  let best: { entry: ClassificationHistoryEntry; score: number } | null = null;

  for (const entry of history) {
    const historical = normalizeStatementText(entry.name);
    if (!historical) continue;
    let score = normalized === historical ? 1 : 0;
    if (!score && (normalized.includes(historical) || historical.includes(normalized)) && Math.min(normalized.length, historical.length) >= 5) {
      score = 0.92;
    }
    if (!score) {
      const previousTokens = meaningfulTokens(entry.name);
      const shared = tokens.filter((token) => previousTokens.includes(token));
      score = shared.length / Math.max(tokens.length, previousTokens.length, 1);
    }
    if (score >= 0.6 && (!best || score > best.score)) best = { entry, score };
  }

  return best;
}

function classify(raw: RawTransaction, history: ClassificationHistoryEntry[]): Omit<StatementTransaction, "sourceId" | "date" | "description" | "amount"> {
  const direction = raw.signedAmount >= 0 ? "income" : "expense";
  const normalized = normalizeStatementText(raw.description);
  const previous = historyMatch(raw.description, history);

  if (previous && (direction === "income") === (previous.entry.kind === "income")) {
    return {
      direction,
      kind: previous.entry.kind,
      category: previous.entry.category,
      confidence: "high",
      classificationReason: "Baseado em um lançamento semelhante do seu histórico",
    };
  }

  if (direction === "income") {
    const matchedIncome = incomeTerms.find((term) => normalized.includes(normalizeStatementText(term)));
    return {
      direction,
      kind: "income",
      category: "Renda",
      confidence: matchedIncome ? "high" : "medium",
      classificationReason: matchedIncome ? `Reconhecido como entrada (${matchedIncome})` : "O valor positivo indica uma entrada",
    };
  }

  for (const rule of categoryRules) {
    const matchedTerm = rule.terms.find((term) => normalized.includes(normalizeStatementText(term)));
    if (matchedTerm) {
      return {
        direction,
        kind: rule.kind ?? "daily",
        category: rule.category,
        confidence: "high",
        classificationReason: `Categoria sugerida por “${matchedTerm.trim()}”`,
      };
    }
  }

  return {
    direction,
    kind: "daily",
    category: "Outros",
    confidence: "review",
    classificationReason: "Não encontramos uma categoria conhecida; revise este item",
  };
}

function parseDelimitedRows(text: string, delimiter: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (character === '"') {
      if (quoted && text[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (character === delimiter && !quoted) {
      row.push(cell.trim());
      cell = "";
    } else if ((character === "\n" || character === "\r") && !quoted) {
      if (character === "\r" && text[index + 1] === "\n") index += 1;
      row.push(cell.trim());
      if (row.some(Boolean)) rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += character;
    }
  }

  row.push(cell.trim());
  if (row.some(Boolean)) rows.push(row);
  return rows;
}

function delimiterFor(text: string) {
  const sample = text.split(/\r?\n/).find((line) => line.trim()) ?? "";
  const candidates = [";", ",", "\t"];
  return candidates.sort((left, right) => sample.split(right).length - sample.split(left).length)[0];
}

function findColumn(headers: string[], candidates: string[]) {
  return headers.findIndex((header) => candidates.some((candidate) => header === candidate || header.includes(candidate)));
}

function parseMoney(value: string) {
  const raw = value.trim();
  if (!raw) return Number.NaN;
  const negative = /^-/.test(raw) || /^\(.*\)$/.test(raw);
  let cleaned = raw.replace(/[^0-9,.-]/g, "").replace(/-/g, "");
  const lastComma = cleaned.lastIndexOf(",");
  const lastDot = cleaned.lastIndexOf(".");
  if (lastComma > lastDot) cleaned = cleaned.replace(/\./g, "").replace(",", ".");
  else if (lastDot > lastComma) cleaned = cleaned.replace(/,/g, "");
  else cleaned = cleaned.replace(",", ".");
  const number = Number(cleaned);
  return negative ? -number : number;
}

function parseDate(value: string) {
  const clean = value.trim().replace(/["']/g, "");
  const iso = clean.match(/^(\d{4})[-/.]?(\d{2})[-/.]?(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const local = clean.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
  if (local) {
    const year = local[3].length === 2 ? `20${local[3]}` : local[3];
    return `${year}-${local[2].padStart(2, "0")}-${local[1].padStart(2, "0")}`;
  }
  return "";
}

function parseCsv(text: string): RawTransaction[] {
  const rows = parseDelimitedRows(text.replace(/^\uFEFF/, ""), delimiterFor(text));
  if (rows.length < 2) throw new Error("O CSV não possui linhas suficientes para importar.");

  const headers = rows[0].map(normalizeStatementText);
  const dateIndex = findColumn(headers, ["data", "date", "data movimento", "data lancamento"]);
  const descriptionIndex = findColumn(headers, ["descricao", "historico", "lancamento", "memo", "detalhes", "description", "estabelecimento"]);
  const amountIndex = findColumn(headers, ["valor", "amount", "valor lancamento"]);
  const debitIndex = findColumn(headers, ["debito", "saida", "valor debito"]);
  const creditIndex = findColumn(headers, ["credito", "entrada", "valor credito"]);
  const typeIndex = findColumn(headers, ["tipo", "natureza", "credito debito", "c d"]);
  const idIndex = findColumn(headers, ["id", "fitid", "identificador", "documento"]);

  if (dateIndex < 0 || descriptionIndex < 0 || (amountIndex < 0 && debitIndex < 0 && creditIndex < 0)) {
    throw new Error("Não reconhecemos as colunas de data, descrição e valor deste CSV.");
  }

  return rows.slice(1).flatMap((row, rowIndex) => {
    const date = parseDate(row[dateIndex] ?? "");
    const description = (row[descriptionIndex] ?? "").trim();
    const normalizedDescription = normalizeStatementText(description);
    if (!date || !description || ignoredDescriptions.some((ignored) => normalizedDescription.includes(ignored))) return [];

    let signedAmount = amountIndex >= 0 ? parseMoney(row[amountIndex] ?? "") : Number.NaN;
    const debit = debitIndex >= 0 ? parseMoney(row[debitIndex] ?? "") : Number.NaN;
    const credit = creditIndex >= 0 ? parseMoney(row[creditIndex] ?? "") : Number.NaN;
    if (Number.isFinite(credit) && credit !== 0) signedAmount = Math.abs(credit);
    else if (Number.isFinite(debit) && debit !== 0) signedAmount = -Math.abs(debit);

    const transactionType = normalizeStatementText(typeIndex >= 0 ? row[typeIndex] ?? "" : "");
    if (transactionType && Number.isFinite(signedAmount)) {
      if (["d", "debito", "saida"].includes(transactionType)) signedAmount = -Math.abs(signedAmount);
      if (["c", "credito", "entrada"].includes(transactionType)) signedAmount = Math.abs(signedAmount);
    }

    if (!Number.isFinite(signedAmount) || signedAmount === 0) return [];
    return [{ sourceId: row[idIndex] || `csv-${rowIndex + 2}`, date, description, signedAmount }];
  });
}

function ofxValue(block: string, tag: string) {
  const match = block.match(new RegExp(`<${tag}>([^<\\r\\n]+)`, "i"));
  return match?.[1]?.trim() ?? "";
}

function parseOfx(text: string): RawTransaction[] {
  const blocks = text.match(/<STMTTRN>[\s\S]*?(?=<\/STMTTRN>|<STMTTRN>|<\/BANKTRANLIST>)/gi) ?? [];
  const transactions = blocks.flatMap((block, index) => {
    const date = parseDate(ofxValue(block, "DTPOSTED"));
    const signedAmount = parseMoney(ofxValue(block, "TRNAMT"));
    const name = ofxValue(block, "NAME");
    const memo = ofxValue(block, "MEMO");
    const description = [name, memo].filter(Boolean).filter((part, partIndex, all) => all.indexOf(part) === partIndex).join(" — ");
    if (!date || !description || !Number.isFinite(signedAmount) || signedAmount === 0) return [];
    return [{ sourceId: ofxValue(block, "FITID") || `ofx-${index + 1}`, date, description, signedAmount }];
  });
  if (!transactions.length) throw new Error("Não encontramos movimentações válidas neste OFX.");
  return transactions;
}

export function parseBankStatement(fileName: string, text: string, history: ClassificationHistoryEntry[]): StatementTransaction[] {
  const isOfx = fileName.toLowerCase().endsWith(".ofx") || /<OFX>|<STMTTRN>/i.test(text);
  const rawTransactions = isOfx ? parseOfx(text) : parseCsv(text);
  if (!rawTransactions.length) throw new Error("Nenhuma movimentação válida foi encontrada no extrato.");

  return rawTransactions.map((raw, index) => ({
    sourceId: raw.sourceId || `transaction-${index + 1}`,
    date: raw.date,
    description: raw.description.replace(/\s+/g, " ").trim(),
    amount: Math.abs(raw.signedAmount),
    ...classify(raw, history),
  }));
}
