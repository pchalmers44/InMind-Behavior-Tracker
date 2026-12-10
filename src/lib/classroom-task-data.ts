export type StudentCountDataPoint = {
  id: string;
  timestamp: string;
  count: number;
  classSize?: number | null;
};

type TaskBehavior = {
  id?: string | null;
  type?: string | null;
  measureType?: string | null;
  count?: number | null;
  legacyStudentCount?: number | null;
  studentCountDataPoints?: unknown;
};

const taskLabels = { "cls-on-task": "On-Task", "cls-off-task": "Off-Task" };

export function normalizeObservationType(type?: string | null) {
  return (type ?? "").trim().toLowerCase();
}

export function isClassroomTaskBehavior(behavior: TaskBehavior): behavior is TaskBehavior & { id: keyof typeof taskLabels } {
  return (behavior.id === "cls-on-task" || behavior.id === "cls-off-task")
    && behavior.type === "frequency" && behavior.measureType === "student-count";
}

export function isStudentCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function classroomSize(value: unknown) {
  return isStudentCount(value) && value > 0 ? value : null;
}

export function classroomTaskPercent(count: number, size: unknown) {
  const students = classroomSize(size);
  return students === null || count > students ? null : count / students * 100;
}

export function isValidTaskCount(value: unknown, size: unknown): value is number {
  const students = classroomSize(size);
  return isStudentCount(value) && (students === null || value <= students);
}

export function classroomTaskDataPoints(behavior: TaskBehavior): StudentCountDataPoint[] {
  if (!Array.isArray(behavior.studentCountDataPoints)) return [];
  return behavior.studentCountDataPoints.filter((point): point is StudentCountDataPoint =>
    point && typeof point.id === "string" && typeof point.timestamp === "string"
    && Number.isFinite(Date.parse(point.timestamp)) && isStudentCount(point.count)
  ).sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
}

function legacyStudentCount(behavior: TaskBehavior) {
  if (isStudentCount(behavior.legacyStudentCount)) return behavior.legacyStudentCount;
  return !Array.isArray(behavior.studentCountDataPoints) && isStudentCount(behavior.count) ? behavior.count : null;
}

export function withClassroomTaskDataPoints<T extends TaskBehavior>(behavior: T, points: StudentCountDataPoint[]): T {
  const legacy = legacyStudentCount(behavior);
  return { ...behavior, ...(legacy === null ? {} : { legacyStudentCount: legacy }), studentCountDataPoints: points };
}

export function classroomTaskMeasurement(behavior: TaskBehavior, legacyClassSize?: unknown) {
  const points = classroomTaskDataPoints(behavior);
  const legacyCount = points.length ? null : legacyStudentCount(behavior);
  const legacy = legacyCount !== null;
  const measurements = points.length || (legacy ? 1 : 0);
  const total = points.reduce((sum, point) => sum + point.count, legacyCount ?? 0);
  // Untimestamped legacy counts can use the saved visit size. A timestamped
  // sample needs its own denominator to avoid reinterpreting it after edits.
  const percents = points.map(point => classroomTaskPercent(point.count, point.classSize));
  const averagePercent = legacy ? classroomTaskPercent(legacyCount, legacyClassSize)
    : percents.length > 0 && percents.every(percent => percent !== null)
      ? percents.reduce((sum, percent) => sum + percent, 0) / percents.length : null;
  return { points, legacy, measurements, total, average: measurements ? total / measurements : null, averagePercent };
}

// Pool the recorded samples. An old single count contributes one untimestamped reading.
export function summarizeClassroomTaskCounts(visits: Iterable<{
  type?: string | null;
  behaviors?: TaskBehavior[] | null;
}>) {
  const summaries = new Map<string, {
    label: string; category: string; total: number; measurements: number; visits: number;
  }>();
  for (const visit of visits) {
    if (normalizeObservationType(visit.type) !== "classroom") continue;
    for (const behavior of visit.behaviors || []) {
      if (!isClassroomTaskBehavior(behavior)) continue;
      const { total, measurements } = classroomTaskMeasurement(behavior);
      if (!measurements) continue;
      const summary = summaries.get(behavior.id) ?? {
        label: taskLabels[behavior.id], category: behavior.id === "cls-on-task" ? "positive" : "challenging",
        total: 0, measurements: 0, visits: 0,
      };
      summary.total += total;
      summary.measurements += measurements;
      summary.visits++;
      summaries.set(behavior.id, summary);
    }
  }
  return [...summaries.values()].map(({ total, ...summary }) => ({
    ...summary, average: Number((total / summary.measurements).toFixed(2)),
  }));
}
