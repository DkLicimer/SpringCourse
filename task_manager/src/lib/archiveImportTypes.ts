// src/lib/archiveImportTypes.ts

export interface ArchiveTableAccess {
  tableName: string;
  canRead: boolean;
  canWrite: boolean;
}

export interface ArchiveUser {
  id: string;
  email: string;
  name: string;
  initials: string;
  role: "ADMIN" | "EMPLOYEE" | string;
  department: string | null;
  reportingPeriodType: string;
  periodStartDate: string | null;
  periodEndDate: string | null;
  mainDuties: string;
  extraDuties: string;
  orderDuties: string;
  createdAt: string;
  tableAccesses: ArchiveTableAccess[];
}

export interface ArchiveSocialPassport {
  id: string;
  userId: string | null;
  fullName: string;
  department: string;
  position: string | null;
  mobilePhone: string | null;
  workPhone: string | null;
  birthDate: string | null;
  maritalStatus: string | null;
  livingAddress: string | null;
  hasOwnHousing: string | null;
  childrenInfo: string | null;
  hobbies: string | null;
  achievements: string | null;
  preferredGifts: string | null;
  notes: string | null;
}

export interface ArchiveGoal {
  id: string;
  title: string;
  color: string;
  isTemplate: boolean;
  createdAt: string;
}

export interface ArchiveTaskAssignment {
  id: string;
  userId: string;
  statusId: string;
  sequenceOrder: number;
  isBlocked: boolean;
  stepInstruction: string | null;
  reportText: string | null;
  completedAt: string | null;
}

export interface ArchiveComment {
  id: string;
  userId: string;
  text: string;
  createdAt: string;
}

export interface ArchiveExtensionRequest {
  id: string;
  userId: string;
  reason: string | null;
  requestedDeadline: string | null;
  status: string;
  createdAt: string;
}

export interface ArchiveTask {
  id: string;
  taskNumber: number;
  title: string;
  description: string | null;
  deadline: string | null;
  intermediateControl: boolean;
  controlReport: string | null;
  adminNotes: string | null;
  assignmentType: "INDIVIDUAL" | "SIMULTANEOUS" | "SEQUENTIAL";
  isPriority: boolean;
  isRecurring: boolean;
  recurringDayOfWeek?: number | null;
  isPerspective: boolean;
  reminderDate: string | null;
  goalId: string;
  createdById: string;
  protocolId?: string | null;
  parentTaskId: string | null;
  createdAt: string;
  assignments: ArchiveTaskAssignment[];
  comments: ArchiveComment[];
  extensionRequests: ArchiveExtensionRequest[];
}

export interface ArchiveContact {
  id: string;
  fullName: string;
  department: string;
  position: string;
  phone: string | null;
  email: string | null;
  notes: string | null;
}

export interface ArchiveTeambuilding {
  id: string;
  eventName: string;
  date: string;
  budget: number;
  participantsCount: number;
  notes: string | null;
}

export interface ArchiveContentPlan {
  id: string;
  topic: string;
  platform: string;
  publishDate: string;
  status: string;
  authorId: string | null;
  mediaMaterial: string | null;
  notes: string | null;
}

export interface ArchivePostRequest {
  id: string;
  topic: string;
  description: string;
  platform: string;
  requestedDate: string;
  status: string;
  userId: string;
}

export interface ArchiveCalendarEvent {
  id: string;
  title: string;
  startTime: string;
  endTime: string;
  type: "FREE" | "GC" | "BUSY";
  description: string | null;
  bookedById: string;
  participantIds: string[];
}

export interface ArchiveGlobalFocus {
  focusWeek: string;
  staffAttention: string;
  importantNow: string;
  content: string;
  updatedAt: string | null;
}

export interface ArchiveDailyReport {
  id: string;
  userId: string;
  dateStr: string;
  reportDate: string;
  generalComment: string | null;
  tasksData: unknown;
  createdAt: string;
}

export interface ArchiveMeetingProtocol {
  id: string;
  protocolNumber: string;
  title: string;
  meetingDate: string;
  startTime: string | null;
  endTime: string | null;
  location: string | null;
  calendarEventId: string | null;
  chairmanId: string;
  secretaryId: string | null;
  agenda: string | null;
  discussionText: string | null;
  decisionsText: string | null;
  status: string;
  attendeeIds: string[];
  taskIds: string[];
  createdAt: string;
}

export interface ArchiveGeneralMessage {
  id: string;
  userId: string;
  text: string;
  createdAt: string;
}

export interface ArchiveSnapshot {
  version: number;
  archiveYear?: number;
  snapshotDate: string;
  source: string;
  users: ArchiveUser[];
  socialPassports: ArchiveSocialPassport[];
  goals: ArchiveGoal[];
  tasks: ArchiveTask[];
  contacts: ArchiveContact[];
  teambuildings: ArchiveTeambuilding[];
  contentPlans: ArchiveContentPlan[];
  postRequests: ArchivePostRequest[];
  calendarEvents: ArchiveCalendarEvent[];
  globalFocus: ArchiveGlobalFocus | null;
  dailyReports?: ArchiveDailyReport[];
  meetingProtocols?: ArchiveMeetingProtocol[];
  generalMessages?: ArchiveGeneralMessage[];
}

// =========================================================================
// СРЕЗ ТЕКУЩЕЙ ЖИВОЙ БД ДЛЯ СРАВНЕНИЯ
// =========================================================================

export interface LiveUserSummary {
  id: string;
  email: string;
  name: string;
  initials: string;
  role: string;
  department: string | null;
  isAssignable: boolean;
  mainDuties: string | null;
  extraDuties: string | null;
  orderDuties: string | null;
}

export interface LivePassportSummary {
  id: string;
  userId: string | null;
  fullName: string;
  department: string;
  position: string | null;
  mobilePhone: string | null;
  workPhone: string | null;
  birthDate: string | null;
  maritalStatus: string | null;
  livingAddress: string | null;
  hasOwnHousing: string | null;
  childrenInfo: string | null;
  hobbies: string | null;
  achievements: string | null;
  preferredGifts: string | null;
  notes: string | null;
}

export interface LiveGoalSummary {
  id: string;
  title: string;
  color: string;
  isTemplate: boolean;
}

export interface LiveTaskSummary {
  id: string;
  taskNumber: number;
  title: string;
  description: string | null;
  adminNotes: string | null;
  deadline: string | null;
  isDone: boolean;
  goalTitle: string;
  assigneeNames: string[];
}

export interface LiveContactSummary {
  id: string;
  fullName: string;
  department: string;
  position: string;
  phone: string | null;
  email: string | null;
}

export interface LiveTeambuildingSummary {
  id: string;
  eventName: string;
  date: string;
  budget: number;
}

export interface LiveContentPlanSummary {
  id: string;
  topic: string;
  platform: string;
  publishDate: string;
  status: string;
}

export interface LivePostRequestSummary {
  id: string;
  topic: string;
  platform: string;
  requestedDate: string;
  status: string;
}

export interface LiveCalendarEventSummary {
  id: string;
  title: string;
  startTime: string;
  endTime: string;
  type: string;
}

export interface LiveDailyReportSummary {
  id: string;
  userId: string;
  dateStr: string;
}

export interface LiveProtocolSummary {
  id: string;
  protocolNumber: string;
  title: string;
  meetingDate: string;
}

export interface LiveDbContext {
  users: LiveUserSummary[];
  passports: LivePassportSummary[];
  goals: LiveGoalSummary[];
  tasks: LiveTaskSummary[];
  contacts: LiveContactSummary[];
  teambuildings: LiveTeambuildingSummary[];
  contentPlans: LiveContentPlanSummary[];
  postRequests: LivePostRequestSummary[];
  calendarEvents: LiveCalendarEventSummary[];
  dailyReports: LiveDailyReportSummary[];
  protocols: LiveProtocolSummary[];
  globalFocus: {
    focusWeek: string | null;
    staffAttention: string | null;
    importantNow: string | null;
  } | null;
}

// =========================================================================
// УМНОЕ СОПОСТАВЛЕНИЕ (ТОЧНЫЕ И ПОХОЖИЕ СОВПАДЕНИЯ)
// =========================================================================

export type MatchKind = "EXACT" | "SIMILAR" | "NEW";

export interface MatchResult<T> {
  kind: MatchKind;
  matched?: T;
  reason?: string;
}

export function normalizeStr(val: string | null | undefined): string {
  return String(val ?? "")
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function tokenizeWords(val: string | null | undefined): string[] {
  return normalizeStr(val)
    .split(" ")
    .filter((w) => w.length >= 2);
}

export function wordSimilarity(a: string | null | undefined, b: string | null | undefined): number {
  const wordsA = new Set(tokenizeWords(a));
  const wordsB = new Set(tokenizeWords(b));
  if (wordsA.size === 0 || wordsB.size === 0) return 0;

  let intersection = 0;
  for (const w of wordsA) {
    if (wordsB.has(w)) intersection++;
  }
  const union = wordsA.size + wordsB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export function matchArchiveUser(
  arch: ArchiveUser,
  liveUsers: LiveUserSummary[]
): MatchResult<LiveUserSummary> {
  const archEmail = arch.email.trim().toLowerCase();
  const byEmail = liveUsers.find((u) => u.email.trim().toLowerCase() === archEmail);
  if (byEmail) {
    return {
      kind: "EXACT",
      matched: byEmail,
      reason: `Совпадает email (${byEmail.email})`,
    };
  }

  const archNameNorm = normalizeStr(arch.name);
  const byExactName = liveUsers.find((u) => normalizeStr(u.name) === archNameNorm);
  if (byExactName) {
    return {
      kind: "SIMILAR",
      matched: byExactName,
      reason: `Совпадает ФИО, но отличается email (${byExactName.email})`,
    };
  }

  let best: LiveUserSummary | undefined;
  let bestScore = 0;
  for (const lu of liveUsers) {
    const score = wordSimilarity(arch.name, lu.name);
    if (score > bestScore) {
      bestScore = score;
      best = lu;
    }
  }
  if (best && bestScore >= 0.45) {
    return {
      kind: "SIMILAR",
      matched: best,
      reason: `Похожее ФИО в базе: ${best.name} (${best.email})`,
    };
  }

  return { kind: "NEW" };
}

export function findPassportMatch(
  arch: ArchiveSocialPassport,
  live: LiveDbContext
): MatchResult<LivePassportSummary> {
  const archNorm = normalizeStr(arch.fullName);
  const exact = live.passports.find((p) => normalizeStr(p.fullName) === archNorm);
  if (exact) {
    return { kind: "EXACT", matched: exact, reason: `Есть анкета: ${exact.fullName}` };
  }

  let best: LivePassportSummary | undefined;
  let bestScore = 0;
  for (const lp of live.passports) {
    const score = wordSimilarity(arch.fullName, lp.fullName);
    if (score > bestScore) {
      bestScore = score;
      best = lp;
    }
  }
  if (best && bestScore >= 0.45) {
    return {
      kind: "SIMILAR",
      matched: best,
      reason: `Похожая анкета в базе: ${best.fullName}`,
    };
  }

  return { kind: "NEW" };
}

export function getPassportDiffFields(
  arch: ArchiveSocialPassport,
  live?: LivePassportSummary
): string[] {
  const checks: { label: string; archVal: string | null | undefined; liveVal: string | null | undefined }[] = [
    { label: "Должность", archVal: arch.position, liveVal: live?.position },
    { label: "Моб. телефон", archVal: arch.mobilePhone, liveVal: live?.mobilePhone },
    { label: "Раб. телефон", archVal: arch.workPhone, liveVal: live?.workPhone },
    { label: "Дата рождения", archVal: arch.birthDate, liveVal: live?.birthDate },
    { label: "Семейное полож.", archVal: arch.maritalStatus, liveVal: live?.maritalStatus },
    { label: "Адрес", archVal: arch.livingAddress, liveVal: live?.livingAddress },
    { label: "Жильё", archVal: arch.hasOwnHousing, liveVal: live?.hasOwnHousing },
    { label: "Дети", archVal: arch.childrenInfo, liveVal: live?.childrenInfo },
    { label: "Хобби", archVal: arch.hobbies, liveVal: live?.hobbies },
    { label: "Достижения", archVal: arch.achievements, liveVal: live?.achievements },
    { label: "Подарки", archVal: arch.preferredGifts, liveVal: live?.preferredGifts },
    { label: "Примечания", archVal: arch.notes, liveVal: live?.notes },
  ];

  return checks
    .filter((c) => Boolean(c.archVal?.trim()) && !c.liveVal?.trim())
    .map((c) => c.label);
}

export function matchArchiveGoal(
  arch: ArchiveGoal,
  liveGoals: LiveGoalSummary[]
): MatchResult<LiveGoalSummary> {
  const norm = normalizeStr(arch.title);
  const exact = liveGoals.find((g) => normalizeStr(g.title) === norm);
  if (exact) {
    return { kind: "EXACT", matched: exact, reason: `Совпадает с темой «${exact.title}»` };
  }

  let best: LiveGoalSummary | undefined;
  let bestScore = 0;
  for (const lg of liveGoals) {
    const score = wordSimilarity(arch.title, lg.title);
    const contains =
      norm.length >= 4 &&
      (normalizeStr(lg.title).includes(norm) || norm.includes(normalizeStr(lg.title)));
    const effective = contains ? Math.max(score, 0.7) : score;
    if (effective > bestScore) {
      bestScore = effective;
      best = lg;
    }
  }
  if (best && bestScore >= 0.4) {
    return { kind: "SIMILAR", matched: best, reason: `Похожая тема: «${best.title}»` };
  }

  return { kind: "NEW" };
}

export function getArchiveTaskTag(oldTaskNumber: number, archiveLabel = "10.10.2026"): string {
  return `[Архив ${archiveLabel}, старый №${oldTaskNumber}]`;
}

export function hasArchiveTaskTag(
  text: string | null | undefined,
  oldTaskNumber: number,
  archiveLabel?: string
): boolean {
  if (!text) return false;
  if (archiveLabel && text.includes(getArchiveTaskTag(oldTaskNumber, archiveLabel))) {
    return true;
  }
  const escapedNum = String(oldTaskNumber).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`\\[Архив [^\\]]+, старый №${escapedNum}\\]`);
  return pattern.test(text);
}

export function matchArchiveTask(
  arch: ArchiveTask,
  liveTasks: LiveTaskSummary[],
  archiveLabel?: string
): MatchResult<LiveTaskSummary> {
  const alreadyImported = liveTasks.find(
    (lt) =>
      hasArchiveTaskTag(lt.description, arch.taskNumber, archiveLabel) ||
      hasArchiveTaskTag(lt.adminNotes, arch.taskNumber, archiveLabel)
  );
  if (alreadyImported) {
    return {
      kind: "EXACT",
      matched: alreadyImported,
      reason: `Уже перенесена (в новой БД №${alreadyImported.taskNumber})`,
    };
  }

  const archTitleNorm = normalizeStr(arch.title);
  const exactTitle = liveTasks.find((lt) => normalizeStr(lt.title) === archTitleNorm);
  if (exactTitle) {
    return {
      kind: "EXACT",
      matched: exactTitle,
      reason: `Точное совпадение с №${exactTitle.taskNumber} «${exactTitle.title}»`,
    };
  }

  let best: LiveTaskSummary | undefined;
  let bestScore = 0;
  for (const lt of liveTasks) {
    const ltNorm = normalizeStr(lt.title);
    const score = wordSimilarity(arch.title, lt.title);
    const contains =
      archTitleNorm.length >= 6 &&
      ltNorm.length >= 6 &&
      (ltNorm.includes(archTitleNorm) || archTitleNorm.includes(ltNorm));
    const effective = contains ? Math.max(score, 0.65) : score;
    if (effective > bestScore) {
      bestScore = effective;
      best = lt;
    }
  }

  if (best && bestScore >= 0.42) {
    return {
      kind: "SIMILAR",
      matched: best,
      reason: `Похожа на текущую №${best.taskNumber} «${best.title}»`,
    };
  }

  return { kind: "NEW" };
}

export function findContactMatch(
  arch: ArchiveContact,
  live: LiveDbContext
): MatchResult<LiveContactSummary> {
  const exact = live.contacts.find((c) => normalizeStr(c.fullName) === normalizeStr(arch.fullName));
  if (exact) return { kind: "EXACT", matched: exact, reason: `Есть контакт: ${exact.fullName}` };

  const sim = live.contacts.find(
    (c) =>
      wordSimilarity(c.fullName, arch.fullName) >= 0.5 ||
      (arch.email && c.email && arch.email.toLowerCase() === c.email.toLowerCase())
  );
  if (sim) return { kind: "SIMILAR", matched: sim, reason: `Похожий контакт: ${sim.fullName}` };
  return { kind: "NEW" };
}

export function findTeambuildingMatch(
  arch: ArchiveTeambuilding,
  live: LiveDbContext
): MatchResult<LiveTeambuildingSummary> {
  const archDay = arch.date.slice(0, 10);
  const exact = live.teambuildings.find(
    (t) => normalizeStr(t.eventName) === normalizeStr(arch.eventName) && t.date.slice(0, 10) === archDay
  );
  if (exact) return { kind: "EXACT", matched: exact, reason: "Точное совпадение" };

  const sim = live.teambuildings.find(
    (t) =>
      wordSimilarity(t.eventName, arch.eventName) >= 0.45 ||
      t.date.slice(0, 10) === archDay
  );
  if (sim) return { kind: "SIMILAR", matched: sim, reason: `Похоже на «${sim.eventName}»` };
  return { kind: "NEW" };
}

export function findContentPlanMatch(
  arch: ArchiveContentPlan,
  live: LiveDbContext
): MatchResult<LiveContentPlanSummary> {
  const archDay = arch.publishDate.slice(0, 10);
  const exact = live.contentPlans.find(
    (c) => normalizeStr(c.topic) === normalizeStr(arch.topic) && c.publishDate.slice(0, 10) === archDay
  );
  if (exact) return { kind: "EXACT", matched: exact, reason: "Уже есть" };

  const sim = live.contentPlans.find((c) => wordSimilarity(c.topic, arch.topic) >= 0.5);
  if (sim) return { kind: "SIMILAR", matched: sim, reason: `Похоже на «${sim.topic}»` };
  return { kind: "NEW" };
}

export function findPostRequestMatch(
  arch: ArchivePostRequest,
  live: LiveDbContext
): MatchResult<LivePostRequestSummary> {
  const exact = live.postRequests.find((p) => normalizeStr(p.topic) === normalizeStr(arch.topic));
  if (exact) return { kind: "EXACT", matched: exact, reason: "Уже есть" };
  return { kind: "NEW" };
}

export function findCalendarMatch(
  arch: ArchiveCalendarEvent,
  live: LiveDbContext
): MatchResult<LiveCalendarEventSummary> {
  const archStart = arch.startTime.slice(0, 16);
  const exact = live.calendarEvents.find(
    (e) => normalizeStr(e.title) === normalizeStr(arch.title) && e.startTime.slice(0, 16) === archStart
  );
  if (exact) return { kind: "EXACT", matched: exact, reason: "Уже есть в календаре" };

  const archDay = arch.startTime.slice(0, 10);
  const sim = live.calendarEvents.find(
    (e) => e.startTime.slice(0, 10) === archDay && wordSimilarity(e.title, arch.title) >= 0.4
  );
  if (sim) return { kind: "SIMILAR", matched: sim, reason: `Похожее событие в этот день: «${sim.title}»` };
  return { kind: "NEW" };
}