import { useState } from "react";
import type { AcademicItem, AcademicRow } from "./model.ts";

function Rows({ rows, header = false }: { rows: AcademicRow[]; header?: boolean }) {
  return rows.map((row, index) => (
    <tr key={index}>
      {row.map((cell, column) => {
        const Cell = header || cell.heading ? "th" : "td";
        return (
          <Cell key={column} rowSpan={cell.rowSpan} colSpan={cell.colSpan}
            scope={header ? (cell.colSpan ? "colgroup" : "col") : cell.heading ? "row" : undefined}>
            {cell.text || "—"}
          </Cell>
        );
      })}
    </tr>
  ));
}

export function AcademicPanel({ items, reportName }: { items: AcademicItem[]; reportName: string }) {
  const [selectedTerm, setTerm] = useState("");
  const [selectedCourse, setCourse] = useState("");
  const terms = new Map(items.flatMap(({ term }) => term ? [[term.id, term.label] as const] : []));
  const term = terms.has(selectedTerm) ? selectedTerm : terms.keys().next().value;
  const inTerm = items.filter(item => item.term?.id === term);
  const current = inTerm.find(item => item.course?.id === selectedCourse) ?? inTerm[0];

  return (
    <>
      {terms.size > 0 && (
        <div className="academic-filters">
          <label className="report-select">
            Học kỳ
            <select value={term} onChange={event => { setTerm(event.currentTarget.value); setCourse(""); }}>
              {Array.from(terms, ([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
          {current?.course && (
            <label className="report-select">
              Môn hoặc lớp
              <select value={current.course.id} onChange={event => setCourse(event.currentTarget.value)}>
                {inTerm.map(({ course }) => course && <option key={course.id} value={course.id}>{course.label}</option>)}
              </select>
            </label>
          )}
        </div>
      )}
      {current?.tables.length ? current.tables.map((table, index) => (
        <div className="report-table" role="region" aria-label={table.title || reportName} tabIndex={0} key={index}>
          <table>
            {table.title && <caption>{table.title}</caption>}
            <thead><Rows rows={table.head} header /></thead>
            {table.bodies.map((rows, index) => <tbody key={index}><Rows rows={rows} /></tbody>)}
            {table.foot.length > 0 && <tfoot><Rows rows={table.foot} /></tfoot>}
          </table>
        </div>
      )) : <p className="empty">{current?.empty || "Không có dữ liệu."}</p>}
    </>
  );
}
