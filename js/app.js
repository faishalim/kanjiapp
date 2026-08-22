// ============================================================
// app.js — orkestrasi utama aplikasi
// ============================================================
import * as db from "./db.js";
import { fetchAllFromSheet } from "./api.js";
import * as sync from "./sync.js";
import * as progress from "./progress.js";

// ---------- state ----------
let allRows = [];
let session = null; // { grupLabel, queue: [...], index, results: {Baru:0,...} }

// ---------- element refs ----------
const el = (id) => document.getElementById(id);

const views = {
  loading: el("view-loading"),
  error: el("view-error"),
  dashboard: el("view-dashboard"),
  review: el("view-review"),
  summary: el("view-summary"),
};

function showView(name) {
  Object.values(views).forEach((v) => v.classList.add("hidden"));
  views[name].classList.remove("hidden");
}

// ============================================================
// BOOTSTRAP
// ============================================================
async function boot() {
  sync.onPendingChange(renderPendingBadge);
  renderPendingBadge(db.pendingCount());

  if (db.hasCache()) {
    // Instant load dari cache — tidak nunggu network sama sekali.
    allRows = db.loadAll();
    renderDashboard();
    showView("dashboard");
    sync.attemptFlush();
  } else {
    // First load — wajib fetch dari Sheet.
    showView("loading");
    await loadFromNetwork();
  }
}

async function loadFromNetwork() {
  try {
    const rows = await fetchAllFromSheet();
    // Merge: kalau ada update level lokal yang masih pending, jangan ketiban data lama dari Sheet.
    const pending = db.getPendingQueue();
    const pendingMap = new Map(pending.map((p) => [p.id, p.level]));
    const merged = rows.map((r) => (pendingMap.has(r.ID) ? { ...r, Level: pendingMap.get(r.ID) } : r));

    db.saveAll(merged);
    allRows = merged;
    renderDashboard();
    showView("dashboard");
  } catch (err) {
    el("error-message").textContent = err.message || "Terjadi kesalahan tak terduga.";
    showView("error");
  }
}

el("btn-retry").addEventListener("click", loadFromNetwork);

el("btn-refresh").addEventListener("click", async () => {
  const btn = el("btn-refresh");
  btn.disabled = true;
  btn.style.opacity = "0.5";
  try {
    await loadFromNetwork();
  } finally {
    btn.disabled = false;
    btn.style.opacity = "1";
  }
});

// ============================================================
// DASHBOARD
// ============================================================
function renderDashboard() {
  const overall = progress.overallProgress(allRows);
  el("overall-percent").textContent = overall.percent + "%";
  el("overall-bar-fill").style.width = overall.percent + "%";
  el("overall-count").textContent = `${overall.memorized} dari ${overall.total} kanji sudah Hafal/Mahir`;

  const bucket = progress.unmemorizedRows(allRows);
  el("bucket-count").textContent = bucket.length;

  const mastered = progress.masteredRows(allRows);
  el("quiz-count").textContent = mastered.length;
  const btnQuiz = el("btn-quiz");
  btnQuiz.disabled = mastered.length === 0;
  btnQuiz.classList.toggle("btn-disabled", mastered.length === 0);
  btnQuiz.title =
    mastered.length === 0 ? "Belum ada kanji Hafal/Mahir buat di-quiz" : "";

  const grupList = el("grup-list");
  grupList.innerHTML = "";
  progress.sortedGrupList(allRows).forEach((grup) => {
    const gp = progress.grupProgress(allRows, grup);
    const li = document.createElement("li");
    li.className = "bab-row" + (gp.percent >= 100 ? " complete" : "");
    li.innerHTML = `
      <div class="bab-row-top">
        <span class="bab-name">${escapeHtml(grup)}</span>
        <span class="bab-percent">${gp.percent}%</span>
      </div>
      <div class="bab-mini-bar"><div class="bab-mini-fill" style="width:${gp.percent}%"></div></div>
    `;
    li.addEventListener("click", () => startSession(grup));
    grupList.appendChild(li);
  });

  const lastSync = db.getLastSync();
  el("last-sync").textContent = lastSync ? "Data terakhir diambil: " + formatTime(lastSync) : "";
}

el("btn-lanjut").addEventListener("click", () => {
  const grup = progress.nextIncompleteGrup(allRows);
  if (grup) startSession(grup);
});

el("btn-review-bucket").addEventListener("click", () => {
  startSession(null, true);
});

el("btn-quiz").addEventListener("click", () => {
  startQuizSession();
});

function formatTime(date) {
  return date.toLocaleString("id-ID", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "short" });
}

function escapeHtml(str) {
  const d = document.createElement("div");
  d.textContent = str;
  return d.innerHTML;
}

// ============================================================
// PENDING SYNC BADGE
// ============================================================
function renderPendingBadge(count) {
  el("pending-badge").classList.toggle("hidden", count === 0);
}

// ============================================================
// REVIEW SESSION
// ============================================================
function startSession(grupLabel, bucketMode = false) {
  const rows = bucketMode ? progress.unmemorizedRows(allRows) : progress.rowsForGrup(allRows, grupLabel);
  if (rows.length === 0) return;

  session = {
    mode: "flashcard",
    title: bucketMode ? "Review Belum Dihafal" : grupLabel,
    queue: progress.shuffle(rows),
    index: 0,
    results: { Belajar: 0, Hafal: 0, Mahir: 0 },
  };

  el("review-title").textContent = session.title;
  showView("review");
  renderCurrentCard();
}

function startQuizSession() {
  const pool = progress.masteredRows(allRows);
  if (pool.length === 0) return;

  // Sesi pendek & acak (maks 15 kanji), bukan ngetes ulang SEMUA yang
  // udah dihafal sekaligus — biar tetap fokus dan gak bikin capek.
  // Tiap kartu juga dapet tipe soal acak: nguji Arti atau Cara Baca.
  const queue = progress.sampleForQuiz(pool).map((row) => ({
    ...row,
    quizField: progress.pickQuizField(),
  }));

  session = {
    mode: "quiz",
    title: "Quiz Maintenance",
    queue,
    index: 0,
    results: { Belajar: 0, Hafal: 0, Mahir: 0 },
    quizStats: { correct: 0, total: 0 },
  };

  el("review-title").textContent = session.title;
  showView("review");
  renderCurrentCard();
}

const QUIZ_FIELD_LABEL = { Arti: "Arti", CaraBaca: "Cara Baca" };

function renderCurrentCard() {
  const item = session.queue[session.index];
  el("review-progress").textContent = `${session.index + 1} / ${session.queue.length}`;
  el("card-kanji").textContent = item.Kanji;
  document.querySelectorAll(".stamp-btn").forEach((b) => {
    b.classList.remove("stamped", "suggested");
  });

  if (session.mode === "quiz") {
    el("card-carabaca").classList.add("hidden");
    el("card-arti").classList.add("hidden");
    el("reveal-zone").classList.add("hidden");
    el("rating-zone").classList.add("hidden");
    el("quiz-prompt").textContent = `${QUIZ_FIELD_LABEL[item.quizField]} yang benar?`;
    el("quiz-prompt").classList.remove("hidden");
    renderQuizOptions(item);
    el("quiz-options").classList.remove("hidden");
  } else {
    el("quiz-prompt").classList.add("hidden");
    el("quiz-options").classList.add("hidden");
    el("card-carabaca").textContent = item.CaraBaca;
    el("card-arti").textContent = item.Arti;
    el("card-carabaca").classList.add("hidden");
    el("card-arti").classList.add("hidden");
    el("reveal-zone").classList.remove("hidden");
    el("rating-zone").classList.add("hidden");
  }
}

function renderQuizOptions(item) {
  const options = progress.buildQuizOptions(item, allRows, item.quizField);
  const container = el("quiz-options");
  container.innerHTML = "";
  container.dataset.answered = "false";

  options.forEach((opt) => {
    const btn = document.createElement("button");
    btn.className = "quiz-option-btn";
    btn.textContent = opt.text;
    btn.dataset.correct = opt.correct ? "true" : "false";
    btn.addEventListener("click", () => handleQuizAnswer(btn, opt.correct));
    container.appendChild(btn);
  });
}

function handleQuizAnswer(chosenBtn, isCorrect) {
  const container = el("quiz-options");
  if (container.dataset.answered === "true") return; // cegah double-tap
  container.dataset.answered = "true";

  container.querySelectorAll(".quiz-option-btn").forEach((btn) => {
    btn.disabled = true;
    if (btn.dataset.correct === "true") btn.classList.add("correct");
  });
  if (!isCorrect) chosenBtn.classList.add("incorrect");

  const item = session.queue[session.index];
  session.quizStats.total += 1;
  if (isCorrect) session.quizStats.correct += 1;

  // Lanjut ke rating stamp yang sama kayak flashcard — user tetap yang
  // mutusin level akhirnya. Bedanya: sekarang ada saran otomatis dari
  // hasil jawaban — salah -> disaranin turun ke Belajar, benar -> disaranin
  // pertahanin level saat ini. User tetap yang nge-tap sendiri.
  setTimeout(() => {
    el("card-carabaca").textContent = item.CaraBaca;
    el("card-carabaca").classList.remove("hidden");
    el("card-arti").textContent = item.Arti;
    el("card-arti").classList.remove("hidden");
    el("rating-zone").classList.remove("hidden");

    const suggestedLevel = isCorrect ? item.Level : "Belajar";
    document.querySelectorAll(".stamp-btn").forEach((btn) => {
      btn.classList.toggle("suggested", btn.dataset.level === suggestedLevel);
    });
  }, 500);
}

el("btn-reveal").addEventListener("click", () => {
  el("card-carabaca").classList.remove("hidden");
  el("card-arti").classList.remove("hidden");
  el("reveal-zone").classList.add("hidden");
  el("rating-zone").classList.remove("hidden");
});

document.querySelectorAll(".stamp-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    const level = btn.dataset.level;
    btn.classList.add("stamped");
    const item = session.queue[session.index];

    sync.submitLevelUpdate(item.ID, level);
    // reflect di allRows lokal juga biar dashboard konsisten kalau balik tanpa reload
    const row = allRows.find((r) => r.ID === item.ID);
    if (row) row.Level = level;

    session.results[level] = (session.results[level] || 0) + 1;

    setTimeout(() => {
      session.index += 1;
      if (session.index >= session.queue.length) {
        finishSession();
      } else {
        renderCurrentCard();
      }
    }, 320);
  });
});

el("btn-review-exit").addEventListener("click", () => {
  renderDashboard();
  showView("dashboard");
  session = null;
});

function finishSession() {
  const r = session.results;
  const isQuiz = session.mode === "quiz";

  el("summary-title").textContent = isQuiz ? "Quiz Selesai" : "Sesi Selesai";

  const banner = el("quiz-score-banner");
  if (isQuiz) {
    const { correct, total } = session.quizStats;
    const pct = total > 0 ? Math.round((correct / total) * 100) : 0;
    banner.innerHTML = `
      <span class="quiz-score-value">${correct}/${total}</span>
      <span class="quiz-score-label">jawaban benar (${pct}%)</span>
    `;
    banner.classList.remove("hidden");
  } else {
    banner.classList.add("hidden");
    banner.innerHTML = "";
  }

  el("summary-breakdown").innerHTML = `
    <div class="summary-chip"><span class="summary-chip-count" style="color:#2C4A6E">${r.Belajar}</span><span class="summary-chip-label">Belajar</span></div>
    <div class="summary-chip"><span class="summary-chip-count" style="color:#5C7A5E">${r.Hafal}</span><span class="summary-chip-label">Hafal</span></div>
    <div class="summary-chip"><span class="summary-chip-count" style="color:#B23A2F">${r.Mahir}</span><span class="summary-chip-label">Mahir</span></div>
  `;
  showView("summary");
}

el("btn-summary-back").addEventListener("click", () => {
  renderDashboard();
  showView("dashboard");
  session = null;
});

// ============================================================
// SERVICE WORKER (installability)
// ============================================================
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js").catch(() => {
      /* non-fatal — app tetap jalan tanpa SW */
    });
  });
}

boot();
