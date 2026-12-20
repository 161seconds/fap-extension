export const ACADEMIC_REPORTS = {
  attendance: {
    label: "Điểm danh", path: "/Report/Attendance",
    table: "table.attendance-session-sheet", filters: "attendance-report",
  },
  grades: {
    label: "Điểm chi tiết", path: "/Report/Grade",
    table: "table.student-mark-sheet", filters: "grade-report",
  },
  transcript: {
    label: "Bảng điểm tích lũy", path: "/Report/Transcript",
    table: "table.fap-sheet", filters: undefined,
  },
} as const;

export type AcademicKind = keyof typeof ACADEMIC_REPORTS;
export const ACADEMIC_KINDS = Object.keys(ACADEMIC_REPORTS) as AcademicKind[];

export function isAcademicKind(value: string): value is AcademicKind {
  return Object.hasOwn(ACADEMIC_REPORTS, value);
}

export type AcademicOption = { id: string; label: string };
export type AcademicSelection = { termId?: string; courseId?: string };
export type AcademicCell = { text: string; rowSpan?: number; colSpan?: number; heading?: true };
export type AcademicRow = AcademicCell[];
export type AcademicTable = { title?: string; head: AcademicRow[]; bodies: AcademicRow[][]; foot: AcademicRow[] };
export type AcademicItem = {
  term?: AcademicOption;
  course?: AcademicOption;
  tables: AcademicTable[];
  empty?: string;
};
export type AcademicPage = Pick<AcademicItem, "tables" | "empty"> & AcademicSelection & {
  terms: AcademicOption[];
  courses: AcademicOption[];
};
