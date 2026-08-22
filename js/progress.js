// ============================================================
// progress.js — semua kalkulasi progress dilakukan di frontend
// dari data mentah (Code.gs tidak menghitung agregat apapun).
// ============================================================
import { UNMEMORIZED_LEVELS } from "./config.js";

const MEMORIZED_LEVELS = ["Hafal", "Mahir"];

/** Urutan Grup alami: "Grup 1", "Grup 2", ... "Grup 10", bukan alfabet ("Grup 1", "Grup 10", "Grup 2"). */
export function grupSortKey(grupLabel) {
  const match = grupLabel.match(/\d+/);
  return match ? parseInt(match[0], 10) : 0;
}

export function sortedGrupList(rows) {
  const set = new Set(rows.map((r) => r.Grup));
  return Array.from(set).sort((a, b) => grupSortKey(a) - grupSortKey(b));
}

export function rowsForGrup(rows, grup) {
  return rows.filter((r) => r.Grup === grup);
}

export function percentMemorized(rows) {
  if (rows.length === 0) return 0;
  const done = rows.filter((r) => MEMORIZED_LEVELS.includes(r.Level)).length;
  return Math.round((done / rows.length) * 100);
}

export function overallProgress(rows) {
  return {
    percent: percentMemorized(rows),
    total: rows.length,
    memorized: rows.filter((r) => MEMORIZED_LEVELS.includes(r.Level)).length,
  };
}

export function grupProgress(rows, grup) {
  const grupRows = rowsForGrup(rows, grup);
  return {
    grup,
    percent: percentMemorized(grupRows),
    total: grupRows.length,
    memorized: grupRows.filter((r) => MEMORIZED_LEVELS.includes(r.Level)).length,
  };
}

/** Kanji dengan level Baru/Belajar — bucket "belum dihafal". */
export function unmemorizedRows(rows, grup = null) {
  const scoped = grup ? rowsForGrup(rows, grup) : rows;
  return scoped.filter((r) => UNMEMORIZED_LEVELS.includes(r.Level));
}

/** Kanji dengan level Hafal/Mahir — buat mode Quiz Maintenance. */
export function masteredRows(rows, grup = null) {
  const scoped = grup ? rowsForGrup(rows, grup) : rows;
  return scoped.filter((r) => MEMORIZED_LEVELS.includes(r.Level));
}

/**
 * Buat 4 opsi pilihan ganda untuk quiz: 1 jawaban benar (Arti dari `item`)
 * + 3 distractor. Distractor diprioritaskan dari grup yang sama (biar makin
 * masuk akal / menantang); kalau kurang, dilengkapi random dari seluruh data.
 * Return array of {text, correct} yang sudah di-shuffle urutannya.
 */
export function buildQuizOptions(item, allRows) {
  const correctArti = item.Arti;

  const sameGrupPool = allRows.filter(
    (r) => r.Grup === item.Grup && r.ID !== item.ID && r.Arti !== correctArti
  );
  const otherPool = allRows.filter(
    (r) => r.Grup !== item.Grup && r.ID !== item.ID && r.Arti !== correctArti
  );

  const distractorArti = new Set();
  for (const r of shuffle(sameGrupPool)) {
    if (distractorArti.size >= 3) break;
    distractorArti.add(r.Arti);
  }
  for (const r of shuffle(otherPool)) {
    if (distractorArti.size >= 3) break;
    distractorArti.add(r.Arti);
  }

  const options = [
    { text: correctArti, correct: true },
    ...Array.from(distractorArti).map((text) => ({ text, correct: false })),
  ];

  return shuffle(options);
}

/** Grup pertama (urut 1->N) yang belum 100% — buat CTA "Lanjut Review". */
export function nextIncompleteGrup(rows) {
  const grups = sortedGrupList(rows);
  for (const grup of grups) {
    if (percentMemorized(rowsForGrup(rows, grup)) < 100) return grup;
  }
  return grups[0] || null; // semua udah 100% -> tetap tawarkan grup pertama (spot-check)
}

export function shuffle(array) {
  const copy = [...array];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}
