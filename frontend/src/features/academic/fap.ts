import { FapError, normalize, text } from "../schedule/fap.ts";
import {
  ACADEMIC_REPORTS, type AcademicKind, type AcademicPage, type AcademicRow, type AcademicSelection,
  type AcademicTable,
} from "./model.ts";

const emptyReport = /^(?:no (?:data|attendance|grades?|marks?|courses?|classes|subjects|results)|(?:khong|chua) co (?:du lieu|diem|ket qua|bao cao|mon|lop|buoi hoc)|(?:please )?(?:select|choose) (?:a |the )?(?:term|course)|(?:vui long )?chon (?:hoc ky|ky hoc|mon|lop))\b/;

function options(select: HTMLSelectElement) {
  return Array.from(select.options)
    .filter(option => option.value && !option.disabled && !option.closest("optgroup[disabled]"))
    .map(option => ({ id: option.value, label: text(option) || option.value }));
}

function readRows(rows: HTMLCollectionOf<HTMLTableRowElement>): AcademicRow[] {
  return Array.from(rows, row => Array.from(row.cells, cell => ({
    text: text(cell),
    rowSpan: cell.rowSpan === 1 ? undefined : cell.rowSpan,
    colSpan: cell.colSpan === 1 ? undefined : cell.colSpan,
    heading: cell.tagName === "TH" ? true : undefined,
  })));
}

function readTable(table: HTMLTableElement): AcademicTable {
  if (!table.tHead?.rows.length || !table.tHead.rows[0].cells.length || !table.tBodies.length) {
    throw new FapError("load", "FAP trả bảng báo cáo sai cấu trúc.");
  }
  return {
    title: text(table.caption ?? table.closest(".card")?.querySelector(".card-header, .card-title, h5")) || undefined,
    head: readRows(table.tHead.rows),
    bodies: Array.from(table.tBodies, body => readRows(body.rows)),
    foot: table.tFoot ? readRows(table.tFoot.rows) : [],
  };
}

export function readAcademicPage(doc: Document, kind: AcademicKind, selection: AcademicSelection = {}): AcademicPage {
  const report = ACADEMIC_REPORTS[kind];
  const root = doc.querySelector(".content-page") ?? doc;
  const tables = Array.from(root.querySelectorAll<HTMLTableElement>(report.table), readTable);
  const empty = tables.length ? undefined : Array.from(root.querySelectorAll(".alert, .fap-result-card .text-muted"))
    .map(text).find(message => emptyReport.test(normalize(message)));
  let terms: AcademicPage["terms"] = [];
  let courses: AcademicPage["courses"] = [];
  let termId: string | undefined;
  let courseId: string | undefined;
  if (report.filters) {
    const term = root.querySelector<HTMLSelectElement>(`select#${report.filters}-term`);
    const course = root.querySelector<HTMLSelectElement>(`select#${report.filters}-course`);
    if (!term || !course) throw new FapError("load", "Không đọc được bộ lọc báo cáo FAP.");
    terms = options(term);
    courses = options(course);
    termId = terms.find(option => option.id === term.value)?.id;
    courseId = courses.find(option => option.id === course.value)?.id;
    if ((selection.termId && termId !== selection.termId) || (selection.courseId && courseId !== selection.courseId)) {
      throw new FapError("load", "FAP trả báo cáo sai kỳ hoặc sai môn.");
    }
  }

  if (!tables.length && !empty && !(report.filters && terms.length && !courseId)) {
    throw new FapError("load", "Không nhận diện được bảng báo cáo FAP.");
  }
  return { tables, empty, terms, courses, termId, courseId };
}
