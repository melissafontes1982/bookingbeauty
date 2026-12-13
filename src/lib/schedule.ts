export type ScheduleSetting = {
  weekday: number;
  is_open: boolean;
  open_time: string;
  close_time: string;
  break_start: string | null;
  break_end: string | null;
};

export type BusyInterval = { start: number; end: number };

export const WEEKDAY_LABELS = [
  "Domingo",
  "Segunda",
  "Terça",
  "Quarta",
  "Quinta",
  "Sexta",
  "Sábado",
];

export const WEEKDAY_SHORT = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

/** "14:30:00" | "14:30" -> minutos desde meia-noite */
export function toMinutes(time: string): number {
  const parts = time.split(":");
  return Number(parts[0] ?? 0) * 60 + Number(parts[1] ?? 0);
}

export function toTime(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function parseISO(isoDate: string): [number, number, number] {
  const parts = isoDate.split("-");
  return [Number(parts[0] ?? 0), Number(parts[1] ?? 1), Number(parts[2] ?? 1)];
}

/** "2026-03-18" -> dia da semana (0 = domingo), sem deslocamento de fuso */
export function weekdayOfDate(isoDate: string): number {
  const [y, m, d] = parseISO(isoDate);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function todayISO(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

/** A marcação já começou? (data + hora de início já passaram, na hora local) */
export function hasStarted(isoDate: string, startTime: string, now: Date = new Date()): boolean {
  return hasEnded(isoDate, startTime, now);
}

/** Já passou o horário final desta marcação? Compara a data e a hora final com a hora local. */
export function hasEnded(isoDate: string, endTime: string, now: Date = new Date()): boolean {
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  if (isoDate < today) return true;
  if (isoDate > today) return false;
  const [h = 0, m = 0] = endTime.split(":").map(Number);
  return h * 60 + m <= now.getHours() * 60 + now.getMinutes();
}

/**
 * Conta como atendimento realizado (entra no caixa): as marcações concluídas e as confirmadas cujo
 * horário final já passou, mesmo que ninguém tenha carregado em "Concluir".
 * Nunca conta canceladas, nem "pendentes" (sinal pedido e confirmação ainda não enviada).
 */
export function isRealized(
  a: { status: string; appointment_date: string; end_time: string },
  now: Date = new Date(),
): boolean {
  if (a.status === "concluido") return true;
  return a.status === "confirmado" && hasEnded(a.appointment_date, a.end_time, now);
}

type CashRow = { status: string; appointment_date: string; end_time: string; deposit_amount?: number | null };

/**
 * Valor que já entrou no caixa por esta marcação.
 * - cancelada: 0
 * - faltou ("Não compareceu"): só o sinal recebido, nunca o valor do serviço
 * - restantes: o valor do serviço, se já foi realizada (ver isRealized)
 */
export function realizedValue(a: CashRow, servicePrice: number, now: Date = new Date()): number {
  if (a.status === "cancelado") return 0;
  if (a.status === "faltou") return Number(a.deposit_amount ?? 0) || 0;
  return isRealized(a, now) ? servicePrice : 0;
}

/** Valor previsto: tudo o que não foi cancelado. Numa falta, só conta o sinal. */
export function expectedValue(a: CashRow, servicePrice: number): number {
  if (a.status === "cancelado") return 0;
  if (a.status === "faltou") return Number(a.deposit_amount ?? 0) || 0;
  return servicePrice;
}

export function addDaysISO(isoDate: string, days: number): string {
  const [y, m, d] = parseISO(isoDate);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

export function formatDateBR(isoDate: string): string {
  const [y, m, d] = isoDate.split("-");
  return `${d}/${m}/${y}`;
}

export function formatLongDateBR(isoDate: string): string {
  const [, m, d] = parseISO(isoDate);
  const wd = weekdayOfDate(isoDate);
  return `${WEEKDAY_LABELS[wd]}, ${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}`;
}

export function formatPriceEUR(value: number): string {
  return value.toLocaleString("pt-PT", { style: "currency", currency: "EUR" });
}

export function overlaps(a: BusyInterval, b: BusyInterval): boolean {
  return a.start < b.end && b.start < a.end;
}

const SLOT_STEP = 15;

/**
 * Calcula os horários livres para um serviço em um dia, respeitando o
 * funcionamento, a pausa, os agendamentos existentes (com higienização)
 * e os bloqueios manuais.
 */
export function computeSlots(params: {
  date: string;
  setting: ScheduleSetting | undefined;
  durationMin: number;
  bufferMin: number;
  busy: BusyInterval[];
  nowMinutes?: number | null;
}): string[] {
  const { date, setting, durationMin, bufferMin, busy } = params;
  if (!setting || !setting.is_open) return [];

  const open = toMinutes(setting.open_time);
  const close = toMinutes(setting.close_time);
  const breakStart = setting.break_start ? toMinutes(setting.break_start) : null;
  const breakEnd = setting.break_end ? toMinutes(setting.break_end) : null;

  const slots: string[] = [];
  for (let start = open; start + durationMin <= close; start += SLOT_STEP) {
    const candidate = { start, end: start + durationMin + bufferMin };
    const visible = { start, end: start + durationMin };

    if (params.nowMinutes != null && date === todayISO() && start <= params.nowMinutes) continue;
    if (breakStart != null && breakEnd != null && overlaps(visible, { start: breakStart, end: breakEnd })) {
      continue;
    }
    if (busy.some((b) => overlaps(candidate, b))) continue;

    slots.push(toTime(start));
  }
  return slots;
}

/** Link de contato direto com o número de WhatsApp do espaço. */
export function buildContactWhatsAppLink(phone: string, message?: string): string | null {
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 8) return null;
  const text = message ?? "Olá! Gostaria de mais informações sobre os atendimentos.";
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

export type MsgLang = "pt" | "en";

const PT_CODES = ["351", "55", "244", "258", "238", "245", "239", "670"];

/** Sugere o idioma pelo código do país do telefone (lusófono = PT, resto = EN). */
export function detectLang(phone: string): MsgLang {
  const d = phone.replace(/\D/g, "");
  if (d.length <= 9) return "pt";
  return PT_CODES.some((c) => d.startsWith(c)) ? "pt" : "en";
}

function formatDateEN(iso: string): string {
  const [y = 0, m = 1, d = 1] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", {
    day: "numeric", month: "long", year: "numeric", timeZone: "UTC",
  });
}

type MsgParams = {
  phone: string;
  clientName: string;
  serviceName: string;
  date: string;
  time: string;
  kind?: MsgKind;
  manageUrl?: string;
  lang?: MsgLang;
};

export type MsgKind = "confirm" | "cancel" | "remind" | "deposit";
export type MessageTemplates = Partial<Record<MsgLang, Partial<Record<MsgKind, string>>>>;
export const TEMPLATE_VARS = ["{cliente}", "{servico}", "{data}", "{horario}", "{estabelecimento}", "{contato}", "{link}"] as const;
/** Etiquetas extra, só para o pedido de sinal. */
export const DEPOSIT_VARS = ["{valor}", "{mbway}", "{prazo}"] as const;

export const DEFAULT_TEMPLATES: Record<MsgLang, Record<MsgKind, string>> = {
  pt: {
    confirm: "Olá, {cliente}! Seu agendamento para {servico} em {estabelecimento} foi confirmado para o dia {data} às {horario}. Para cancelar ou reagendar, acesse: {link} (use os 4 últimos dígitos do seu telemóvel). {contato} Aguardamos você!",
    cancel: "Olá, {cliente}! Informamos que o seu agendamento para {servico} em {estabelecimento}, marcado para o dia {data} às {horario}, foi cancelado. {contato} Estamos à disposição para reagendar.",
    remind: "Olá, {cliente}! Passando para lembrar do seu horário de {servico} em {estabelecimento} amanhã, dia {data}, às {horario}. Se precisar cancelar ou reagendar: {link}. {contato} Até breve!",
    deposit: "Olá, {cliente}! Recebemos o seu pedido de marcação de {servico} em {estabelecimento} para o dia {data} às {horario}. Para que o horário fique confirmado, é necessário um sinal de {valor}, por transferência MB WAY para o número {mbway}. Se comparecer, o valor do sinal é descontado no preço do serviço. Se não comparecer, ou não avisar com pelo menos {prazo} horas de antecedência, o sinal não será reembolsado. Assim que recebermos o pagamento, enviamos a confirmação. {contato}",
  },
  en: {
    confirm: "Hello, {cliente}! Your {servico} appointment at {estabelecimento} has been confirmed for {data} at {horario}. To cancel or reschedule, visit: {link} (use the last 4 digits of your phone number). {contato} See you soon!",
    cancel: "Hello, {cliente}! We would like to inform you that your {servico} appointment at {estabelecimento}, scheduled for {data} at {horario}, has been cancelled. {contato} We are happy to help you reschedule.",
    remind: "Hello, {cliente}! Friendly reminder of your {servico} appointment at {estabelecimento} tomorrow, {data}, at {horario}. To cancel or reschedule: {link}. {contato} See you soon!",
    deposit: "Hello, {cliente}! We have received your booking request for {servico} at {estabelecimento} on {data} at {horario}. To confirm your appointment, a deposit of {valor} is required, by MB WAY transfer to {mbway}. If you attend, the deposit is deducted from the price of the service. If you do not attend, or do not let us know at least {prazo} hours in advance, the deposit is non-refundable. As soon as we receive the payment, we will send you the confirmation. {contato}",
  },
};

type MessageConfig = {
  templates: MessageTemplates;
  businessName: string;
  contact: string;
  contactEn?: string;
  depositAmount?: string;
  depositMbway?: string;
  depositHours?: string;
};
let messageConfig: MessageConfig | null = null;
/** Define os modelos personalizados usados por buildWhatsAppLink/buildSmsLink. */
export function setMessageConfig(cfg: MessageConfig | null) {
  messageConfig = cfg;
}

/** Dados do sinal (adiantamento). Devolve null enquanto o número MB WAY não estiver definido. */
export function getDepositConfig(): { amount: string; mbway: string; hours: string } | null {
  const mbway = messageConfig?.depositMbway?.trim() ?? "";
  if (!mbway) return null;
  return {
    amount: messageConfig?.depositAmount?.trim() || "10",
    mbway,
    hours: messageConfig?.depositHours?.trim() || "24",
  };
}

function formatDeposit(amount: string, lang: MsgLang): string {
  const n = Number(amount.replace(",", "."));
  if (!Number.isFinite(n) || n <= 0) return amount;
  return lang === "en" ? `€${n.toFixed(2)}` : formatPriceEUR(n);
}

export function fillTemplate(tpl: string, v: Record<string, string>): string {
  return tpl
    .replace(/\{(cliente|servico|data|horario|estabelecimento|contato|link|valor|mbway|prazo)\}/g, (_, k: string) => v[k] ?? "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/ +([.,!?])/g, "$1")
    .trim();
}

function buildMessage(p: MsgParams, bold: boolean): string {
  // O pedido de sinal só faz sentido com os dados configurados; nunca cai na mensagem de confirmação.
  if (p.kind === "deposit" && !messageConfig) return "";
  if (messageConfig) {
    const lang = p.lang ?? detectLang(p.phone);
    const kind = p.kind ?? "confirm";
    const custom = messageConfig.templates[lang]?.[kind]?.trim();
    const tpl = custom || DEFAULT_TEMPLATES[lang][kind];
    const b = (t: string) => (bold && t ? `*${t}*` : t);
    return fillTemplate(tpl, {
      cliente: b(p.clientName), servico: b(p.serviceName),
      data: b(lang === "en" ? formatDateEN(p.date) : formatDateBR(p.date)), horario: b(p.time),
      estabelecimento: messageConfig.businessName,
      contato: lang === "en" ? (messageConfig.contactEn ?? "") : messageConfig.contact,
      link: p.manageUrl ?? "",
      valor: b(formatDeposit(messageConfig.depositAmount?.trim() || "10", lang)),
      mbway: b(messageConfig.depositMbway?.trim() ?? ""),
      prazo: b(messageConfig.depositHours?.trim() || "24"),
    });
  }
  return buildLegacyMessage(p, bold);
}

function buildLegacyMessage(p: MsgParams, bold: boolean): string {
  const b = (t: string) => (bold ? `*${t}*` : t);
  const lang = p.lang ?? detectLang(p.phone);
  const n = b(p.clientName), s = b(p.serviceName), t = b(p.time);
  if (lang === "en") {
    const d = b(formatDateEN(p.date));
    if (p.kind === "remind")
      return `Hello, ${n}! Friendly reminder of your ${s} appointment tomorrow, ${d}, at ${t}. ` +
        (p.manageUrl ? `To cancel or reschedule: ${p.manageUrl}. ` : "") + `See you soon!`;
    if (p.kind === "cancel")
      return `Hello, ${n}! We would like to inform you that your ${s} appointment scheduled for ${d} at ${t} has been cancelled. ` +
        `If you would like to reschedule or have any questions, we are happy to help.`;
    return `Hello, ${n}! Your ${s} appointment has been confirmed for ${d} at ${t}. ` +
      (p.manageUrl
        ? `To cancel or reschedule, visit: ${p.manageUrl} (use the last 4 digits of your phone number). See you soon!`
        : `If you need to cancel or reschedule, please contact us. See you soon!`);
  }
  const d = b(formatDateBR(p.date));
  if (p.kind === "remind")
    return `Olá, ${n}! Passando para lembrar do seu horário de ${s} amanhã, dia ${d}, às ${t}. ` +
      (p.manageUrl ? `Se precisar cancelar ou reagendar: ${p.manageUrl}. ` : "") + `Até breve!`;
  if (p.kind === "cancel")
    return `Olá, ${n}! Informamos que o seu agendamento para ${s} marcado para o dia ${d} às ${t} foi cancelado. ` +
      `Caso deseje reagendar para outra data ou tenha qualquer dúvida, estamos à disposição.`;
  return `Olá, ${n}! Seu agendamento para ${s} foi confirmado para o dia ${d} às ${t}. ` +
    (p.manageUrl
      ? `Para cancelar ou reagendar, acesse: ${p.manageUrl} (use os 4 últimos dígitos do seu telemóvel). Aguardamos você!`
      : `Caso precise desmarcar ou reagendar, entre em contato conosco. Aguardamos você!`);
}

function withCountry(phone: string) {
  const digits = phone.replace(/\D/g, "");
  return digits.length <= 9 ? `351${digits}` : digits;
}

/** Monta o link do WhatsApp com a mensagem (PT ou EN). */
export function buildWhatsAppLink(params: MsgParams): string {
  return `https://wa.me/${withCountry(params.phone)}?text=${encodeURIComponent(buildMessage(params, true))}`;
}

/** Monta um link sms: com texto puro (PT ou EN). */
export function buildSmsLink(params: MsgParams): string {
  return `sms:+${withCountry(params.phone)}?body=${encodeURIComponent(buildMessage(params, false))}`;
}

export const COUNTRY_CODES = [
  { code: "351", name: "Portugal", flag: "🇵🇹" },
  { code: "55", name: "Brasil", flag: "🇧🇷" },
  { code: "34", name: "Espanha", flag: "🇪🇸" },
  { code: "33", name: "França", flag: "🇫🇷" },
  { code: "44", name: "Reino Unido", flag: "🇬🇧" },
  { code: "49", name: "Alemanha", flag: "🇩🇪" },
  { code: "39", name: "Itália", flag: "🇮🇹" },
  { code: "41", name: "Suíça", flag: "🇨🇭" },
  { code: "352", name: "Luxemburgo", flag: "🇱🇺" },
  { code: "32", name: "Bélgica", flag: "🇧🇪" },
  { code: "31", name: "Países Baixos", flag: "🇳🇱" },
  { code: "1", name: "EUA/Canadá", flag: "🇺🇸" },
  { code: "244", name: "Angola", flag: "🇦🇴" },
  { code: "258", name: "Moçambique", flag: "🇲🇿" },
  { code: "238", name: "Cabo Verde", flag: "🇨🇻" },
] as const;
