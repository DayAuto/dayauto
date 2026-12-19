// Exam·ExamSession·CurriculumUnit 멱등 시드.
// 원본: docs/prototype/seed/curriculum.json(검수된 실제 데이터)이 있으면 그것을, 없으면 curriculum.sample.json을 읽는다.
// 실행: npm run db:seed (prisma db seed → tsx prisma/seed.ts)
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, type TaskType } from "../src/generated/prisma/client";

try {
  process.loadEnvFile(".env.local");
} catch {
  // .env.local 없음 — 환경변수에 이미 있을 수 있다
}

/** 검수된 실제 커리큘럼. 있으면 이 파일을 쓴다 */
const REAL_SEED_PATH = "docs/prototype/seed/curriculum.json";
/** 테스트·폴백용 샘플 (수정하지 않는다) */
const SAMPLE_SEED_PATH = "docs/prototype/seed/curriculum.sample.json";

interface SeedFile {
  exams: {
    name: string;
    sessions: { name: string; examDate: string }[];
    units: {
      subject: string;
      unitName: string;
      taskType: TaskType;
      estimatedChunks: number;
    }[];
  }[];
}

const TASK_TYPES = new Set<string>([
  "CONCEPT",
  "SET_PRACTICE",
  "PRACTICE",
  "REVIEW",
  "MEMORIZE",
  "UNKNOWN",
]);

const isNonEmpty = (v: unknown): v is string =>
  typeof v === "string" && v.trim() !== "";

/** YYYY-MM-DD 형식이면서 실제로 존재하는 날짜인지 (예: 2027-02-30은 거짓) */
function isValidDate(v: unknown): v is string {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/**
 * 시드 JSON 형식 검증. 문제를 모두 모아 한 번에 던진다.
 * 잘못된 데이터가 DB에 일부만 들어가는 것을 막기 위해 DB 연결 전에 호출한다.
 */
function validateSeedFile(data: unknown): SeedFile {
  const exams = (data as { exams?: unknown })?.exams;
  if (!Array.isArray(exams) || exams.length === 0) {
    throw new Error("시드 파일 오류: exams 배열이 비어 있거나 없습니다.");
  }

  const errors: string[] = [];
  const examNames = new Set<string>();
  exams.forEach((exam, ei) => {
    const label = isNonEmpty(exam?.name) ? exam.name : `exams[${ei}]`;
    if (!isNonEmpty(exam?.name)) errors.push(`${label}: name이 없습니다.`);
    else if (examNames.has(exam.name))
      errors.push(`${label}: 종목 이름이 중복됩니다.`);
    else examNames.add(exam.name);

    if (!Array.isArray(exam?.sessions) || exam.sessions.length === 0) {
      errors.push(`${label}: sessions가 비어 있습니다.`);
    } else {
      const dates = new Set<string>();
      exam.sessions.forEach((s: Record<string, unknown>, si: number) => {
        if (!isNonEmpty(s?.name))
          errors.push(`${label} 회차[${si}]: name이 없습니다.`);
        if (!isValidDate(s?.examDate))
          errors.push(
            `${label} 회차[${si}]: examDate는 YYYY-MM-DD 형식의 실제 날짜여야 합니다 (${String(s?.examDate)}).`,
          );
        else if (dates.has(s.examDate))
          errors.push(
            `${label} 회차[${si}]: 시험일이 중복됩니다 (${s.examDate}).`,
          );
        else dates.add(s.examDate);
      });
    }

    if (!Array.isArray(exam?.units) || exam.units.length === 0) {
      errors.push(`${label}: units가 비어 있습니다.`);
    } else {
      exam.units.forEach((u: Record<string, unknown>, ui: number) => {
        const at = `${label} 단원[${ui}]`;
        if (!isNonEmpty(u?.subject)) errors.push(`${at}: subject가 없습니다.`);
        if (!isNonEmpty(u?.unitName))
          errors.push(`${at}: unitName이 없습니다.`);
        if (!TASK_TYPES.has(String(u?.taskType)))
          errors.push(`${at}: 알 수 없는 taskType (${String(u?.taskType)}).`);
        if (
          !Number.isInteger(u?.estimatedChunks) ||
          (u.estimatedChunks as number) < 1
        )
          errors.push(
            `${at}: estimatedChunks는 1 이상의 정수여야 합니다 (${String(u?.estimatedChunks)}).`,
          );
      });
    }
  });

  if (errors.length > 0) {
    throw new Error(
      `시드 파일 오류 ${errors.length}건:\n- ${errors.join("\n- ")}`,
    );
  }
  return data as SeedFile;
}

/**
 * JSON 파일을 읽는다. 메모장 등이 붙이는 맨 앞 BOM(\uFEFF)은 제거하고,
 * 문법 오류면 어느 파일이 틀렸는지 한국어로 알려 준다.
 */
function readSeedJson(file: string): unknown {
  const text = readFileSync(file, "utf-8").replace(/^\uFEFF/, "");
  try {
    return JSON.parse(text);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(
      `시드 파일의 JSON 문법이 틀렸습니다: ${path.relative(process.cwd(), file)}\n` +
        `  (쉼표·따옴표·괄호를 확인하세요. 원본 메시지: ${detail})`,
    );
  }
}

async function main() {
  // 실제 파일이 있으면 그것을, 없으면 샘플을 읽는다
  const realPath = path.resolve(process.cwd(), REAL_SEED_PATH);
  const isSample = !existsSync(realPath);
  const file = isSample
    ? path.resolve(process.cwd(), SAMPLE_SEED_PATH)
    : realPath;

  // DB 연결 전에 파일부터 검증한다 (잘못된 파일이면 DB를 건드리지 않음)
  const seed = validateSeedFile(readSeedJson(file));
  console.log(
    `시드 원본: ${path.relative(process.cwd(), file)}${isSample ? " (샘플 — 검수 전 가안)" : ""}`,
  );

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL이 설정되지 않았습니다.");
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

  try {
    for (const exam of seed.exams) {
      const e = await db.exam.upsert({
        where: { name: exam.name },
        update: {},
        create: { name: exam.name },
      });

      const seedDates: Date[] = [];
      for (const s of exam.sessions) {
        const examDate = new Date(`${s.examDate}T00:00:00.000Z`);
        seedDates.push(examDate);
        await db.examSession.upsert({
          where: { examId_examDate: { examId: e.id, examDate } },
          update: { name: s.name },
          create: { examId: e.id, name: s.name, examDate },
        });
      }

      // JSON에서 빠진 회차(예: 가상 회차) 정리. 목표가 연결된 회차는 지우지 않고 남긴다 (06 문서 N-33)
      const removed = await db.examSession.deleteMany({
        where: {
          examId: e.id,
          examDate: { notIn: seedDates },
          goals: { none: {} },
        },
      });
      const kept = await db.examSession.findMany({
        where: { examId: e.id, examDate: { notIn: seedDates } },
        select: { name: true, examDate: true },
      });
      if (removed.count > 0) {
        console.log(`[${exam.name}] JSON에 없는 회차 ${removed.count}개 삭제`);
      }
      for (const k of kept) {
        console.warn(
          `[${exam.name}] JSON에 없지만 목표가 연결되어 남긴 회차: ${k.examDate.toISOString().slice(0, 10)} ${k.name} — 목표 삭제 후 다시 시드하면 정리된다`,
        );
      }

      for (const [i, u] of exam.units.entries()) {
        const sortOrder = i + 1;
        const data = {
          subject: u.subject,
          unitName: u.unitName,
          taskType: u.taskType,
          estimatedChunks: u.estimatedChunks,
        };
        await db.curriculumUnit.upsert({
          where: { examId_sortOrder: { examId: e.id, sortOrder } },
          update: data,
          create: { examId: e.id, sortOrder, ...data },
        });
      }
      // JSON에서 줄어든 단원은 정리 (이미 복사된 Task는 curriculumUnitId가 SetNull)
      await db.curriculumUnit.deleteMany({
        where: { examId: e.id, sortOrder: { gt: exam.units.length } },
      });
    }

    // JSON에서 빠진 옛 종목(예: 이름이 바뀐 종목) 정리 (06 문서 N-33).
    // 종목을 지우면 회차·단원이 Cascade로 함께 지워지고 목표의 examId·examSessionId는 비워지므로,
    // 종목에 직접 연결된 목표도, 그 종목의 회차에 연결된 목표도 없을 때만 삭제한다.
    const seedExamNames = seed.exams.map((x) => x.name);
    const removedExams = await db.exam.deleteMany({
      where: {
        name: { notIn: seedExamNames },
        goals: { none: {} },
        sessions: { every: { goals: { none: {} } } },
      },
    });
    if (removedExams.count > 0) {
      console.log(`JSON에 없는 옛 종목 ${removedExams.count}개 삭제`);
    }
    const keptExams = await db.exam.findMany({
      where: { name: { notIn: seedExamNames } },
      select: { name: true },
    });
    for (const k of keptExams) {
      console.warn(
        `JSON에 없지만 목표가 연결되어 남긴 종목: ${k.name} — 목표 삭제 후 다시 시드하면 정리된다`,
      );
    }

    const [exams, sessions, units] = await Promise.all([
      db.exam.count(),
      db.examSession.count(),
      db.curriculumUnit.count(),
    ]);
    console.log(
      `시드 완료: Exam ${exams}, ExamSession ${sessions}, CurriculumUnit ${units}`,
    );
  } finally {
    await db.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
