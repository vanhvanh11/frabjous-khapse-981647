(() => {
  const STORAGE_KEY = "eduquiz_study_hub_v2";
  const LETTERS = ["A", "B", "C", "D", "E", "F", "G", "H"];
  const GRID_PAGE_SIZE = 100;

  const { subjects, questions: allQuestions } = window.QUIZ_DATA;
  const questionById = Object.fromEntries(allQuestions.map((q) => [q.id, q]));

  const state = {
    subject: "all",       // "all" | "tthcm" | "mmt" | "web" | "ktct"
    deck: "all",          // "all" | "tthcm-156" | "tthcm-428" | "ktct-mcq" | "ktct-bt"
    mode: "study",        // "study" | "exam" | "flashcard"
    filterWrongOnly: false,
    searchQuery: "",
    order: allQuestions.map((q) => q.id),
    currentId: allQuestions[0].id,
    answers: {},          // { [qid]: number[] }
    flags: {},            // { [qid]: true }
    revealed: {},         // { [qid]: true }
    examConfigCount: "40",
    examConfigMinutes: 30,
    examIds: [],          // sampled question IDs for active mock exam
    examOptionMaps: {},   // { [qid]: number[] } shuffled option permutation
    examAnswers: {},      // { [qid]: number[] } (using shuffled indices)
    examSubmitted: false,
    secondsLeft: 30 * 60,
    timerId: null
  };

  const els = {
    countAll: document.getElementById("count-all"),
    countTthcm: document.getElementById("count-tthcm"),
    countMmt: document.getElementById("count-mmt"),
    countWeb: document.getElementById("count-web"),
    countKtct: document.getElementById("count-ktct"),
    countPldc: document.getElementById("count-pldc"),
    countCtdl: document.getElementById("count-ctdl"),
    tabBtns: document.querySelectorAll(".tab-btn"),
    modeBtns: document.querySelectorAll(".mode-btn"),
    deckFilter: document.getElementById("deck-filter"),
    deckPills: document.getElementById("deck-pills"),
    timerDisplay: document.getElementById("timer-display"),
    statAnswered: document.getElementById("stat-answered"),
    statCorrect: document.getElementById("stat-correct"),
    statWrong: document.getElementById("stat-wrong"),
    progressFill: document.getElementById("progress-fill"),
    filterWrongOnly: document.getElementById("filter-wrong-only"),
    searchInput: document.getElementById("search-input"),
    gridPages: document.getElementById("grid-pages"),
    questionGrid: document.getElementById("question-grid"),
    btnShuffle: document.getElementById("btn-shuffle"),
    btnReset: document.getElementById("btn-reset"),
    examBanner: document.getElementById("exam-banner"),
    examBannerTitle: document.getElementById("exam-banner-title"),
    examBannerDesc: document.getElementById("exam-banner-desc"),
    examCountSelect: document.getElementById("exam-count-select"),
    examTimeSelect: document.getElementById("exam-time-select"),
    btnNewRandomExam: document.getElementById("btn-new-random-exam"),
    btnSubmitExam: document.getElementById("btn-submit-exam"),
    questionCard: document.getElementById("question-card"),
    emptyState: document.getElementById("empty-state"),
    btnClearFilter: document.getElementById("btn-clear-filter"),
    qSubjectBadge: document.getElementById("q-subject-badge"),
    qIndexLabel: document.getElementById("q-index-label"),
    qMultiBadge: document.getElementById("q-multi-badge"),
    qSourceLink: document.getElementById("q-source-link"),
    btnFlag: document.getElementById("btn-flag"),
    qText: document.getElementById("q-text"),
    qCode: document.getElementById("q-code"),
    qCodeInner: document.getElementById("q-code-inner"),
    optionsList: document.getElementById("options-list"),
    flashcardControls: document.getElementById("flashcard-controls"),
    btnRevealAnswer: document.getElementById("btn-reveal-answer"),
    explanationBox: document.getElementById("explanation-box"),
    explanationStatus: document.getElementById("explanation-status"),
    explanationText: document.getElementById("explanation-text"),
    btnPrev: document.getElementById("btn-prev"),
    btnNext: document.getElementById("btn-next")
  };

  function shuffleArray(arr) {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function sameSet(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    const sa = [...a].sort((x, y) => x - y);
    const sb = [...b].sort((x, y) => x - y);
    return sa.every((v, idx) => v === sb[idx]);
  }

  function loadSaved() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (saved.answers && typeof saved.answers === "object") state.answers = saved.answers;
      if (saved.flags && typeof saved.flags === "object") state.flags = saved.flags;
      if (saved.subject && (saved.subject === "all" || subjects[saved.subject])) state.subject = saved.subject;
      if (saved.deck && typeof saved.deck === "string") state.deck = saved.deck;
    } catch {
      // Ignore corrupt storage
    }
  }

  function persist() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        subject: state.subject,
        deck: state.deck,
        answers: state.answers,
        flags: state.flags
      }));
    } catch {
      // Ignore quota errors
    }
  }

  function getBankPool() {
    return state.order
      .map((id) => questionById[id])
      .filter((q) => {
        if (!q) return false;
        if (state.subject !== "all" && q.subject !== state.subject) return false;
        if (state.deck !== "all" && q.deck !== state.deck) return false;
        return true;
      });
  }

  function getActivePool() {
    if (state.mode === "exam") {
      return state.examIds.map((id) => questionById[id]).filter(Boolean);
    }
    return getBankPool();
  }

  function isQuestionGradedCorrect(q) {
    const ansMap = state.mode === "exam" ? state.examAnswers : state.answers;
    const picked = ansMap[q.id];
    if (!Array.isArray(picked) || picked.length === 0) return null;
    const expected = getExpectedIndices(q);
    return sameSet(picked, expected);
  }

  function getVisibleQuestions() {
    const base = getActivePool();
    const qLower = state.searchQuery.trim().toLowerCase();
    return base.filter((q, idx) => {
      if (state.filterWrongOnly) {
        const res = isQuestionGradedCorrect(q);
        const isWrong = res === false;
        const isFlagged = !!state.flags[q.id];
        if (!isWrong && !isFlagged) return false;
      }
      if (qLower) {
        const numMatch = String(idx + 1) === qLower || q.id.toLowerCase().includes(qLower);
        const textMatch = q.question.toLowerCase().includes(qLower)
          || (q.code && q.code.toLowerCase().includes(qLower))
          || q.options.some((o) => o.toLowerCase().includes(qLower));
        if (!numMatch && !textMatch) return false;
      }
      return true;
    });
  }

  function getOptionsForRender(q) {
    if (state.mode === "exam" && state.examOptionMaps[q.id]) {
      return state.examOptionMaps[q.id].map((origIdx) => q.options[origIdx]);
    }
    return q.options;
  }

  function getExpectedIndices(q) {
    if (state.mode === "exam" && state.examOptionMaps[q.id]) {
      const perm = state.examOptionMaps[q.id];
      return q.correctIndices.map((orig) => perm.indexOf(orig)).sort((a, b) => a - b);
    }
    return q.correctIndices;
  }

  function startNewRandomExam() {
    const bank = getBankPool().filter((q) => Array.isArray(q.options) && q.options.length > 0 && q.correctIndices.length > 0);
    const desired = state.examConfigCount === "all" ? bank.length : Math.min(bank.length, Number(state.examConfigCount) || 40);
    const sampled = shuffleArray(bank).slice(0, desired);

    state.examIds = sampled.map((q) => q.id);
    state.examOptionMaps = {};
    for (const q of sampled) {
      const indices = q.options.map((_, i) => i);
      state.examOptionMaps[q.id] = shuffleArray(indices);
    }
    state.examAnswers = {};
    state.examSubmitted = false;
    state.secondsLeft = Math.max(1, Number(state.examConfigMinutes) || 30) * 60;
    state.filterWrongOnly = false;
    state.searchQuery = "";
    els.filterWrongOnly.checked = false;
    els.searchInput.value = "";
    state.currentId = state.examIds[0] || "";
    startTimer();
    render();
  }

  function ensureValidCurrent(visible) {
    if (!visible.length) return null;
    const found = visible.find((q) => q.id === state.currentId);
    if (found) return found;
    state.currentId = visible[0].id;
    return visible[0];
  }

  function stopTimer() {
    if (state.timerId !== null) {
      clearInterval(state.timerId);
      state.timerId = null;
    }
  }

  function startTimer() {
    stopTimer();
    updateTimerDisplay();
    state.timerId = setInterval(() => {
      if (state.examSubmitted || state.mode !== "exam") {
        stopTimer();
        return;
      }
      state.secondsLeft = Math.max(0, state.secondsLeft - 1);
      updateTimerDisplay();
      if (state.secondsLeft === 0) {
        submitExam();
      }
    }, 1000);
  }

  function updateTimerDisplay() {
    const m = String(Math.floor(state.secondsLeft / 60)).padStart(2, "0");
    const s = String(state.secondsLeft % 60).padStart(2, "0");
    els.timerDisplay.textContent = `${m}:${s}`;
  }

  function submitExam() {
    state.examSubmitted = true;
    stopTimer();
    render();
  }

  function renderCounts() {
    const tthcmTotal = allQuestions.filter((q) => q.subject === "tthcm").length;
    const mmtTotal = allQuestions.filter((q) => q.subject === "mmt").length;
    const webTotal = allQuestions.filter((q) => q.subject === "web").length;
    const ktctTotal = allQuestions.filter((q) => q.subject === "ktct").length;
    const pldcTotal = allQuestions.filter((q) => q.subject === "pldc").length;
    const ctdlTotal = allQuestions.filter((q) => q.subject === "ctdl").length;
    els.countAll.textContent = String(allQuestions.length);
    els.countTthcm.textContent = String(tthcmTotal);
    els.countMmt.textContent = String(mmtTotal);
    els.countWeb.textContent = String(webTotal);
    if (els.countKtct) els.countKtct.textContent = String(ktctTotal);
    if (els.countPldc) els.countPldc.textContent = String(pldcTotal);
    if (els.countCtdl) els.countCtdl.textContent = String(ctdlTotal);
  }

  function renderDecks() {
    const subj = subjects[state.subject];
    if (!subj || !Array.isArray(subj.decks) || subj.decks.length === 0) {
      els.deckFilter.hidden = true;
      els.deckPills.innerHTML = "";
      return;
    }
    els.deckFilter.hidden = false;
    els.deckPills.innerHTML = "";
    subj.decks.forEach((dk) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "deck-pill" + (state.deck === dk.id ? " is-active" : "");
      btn.textContent = dk.label;
      btn.addEventListener("click", () => {
        state.deck = dk.id;
        persist();
        if (state.mode === "exam") startNewRandomExam();
        else render();
      });
      els.deckPills.appendChild(btn);
    });
  }

  function renderStats(activePool) {
    const total = activePool.length;
    const ansMap = state.mode === "exam" ? state.examAnswers : state.answers;
    let answered = 0;
    let correct = 0;
    let wrong = 0;

    for (const q of activePool) {
      const picked = ansMap[q.id];
      if (Array.isArray(picked) && picked.length > 0) {
        if (q.correctIndices.length === 1 || picked.length >= q.correctIndices.length || state.examSubmitted) {
          answered += 1;
          if (sameSet(picked, getExpectedIndices(q))) correct += 1;
          else wrong += 1;
        }
      }
    }

    const hideScore = state.mode === "exam" && !state.examSubmitted;
    els.statAnswered.textContent = `${answered} / ${total}`;
    els.statCorrect.textContent = hideScore ? "—" : String(correct);
    els.statWrong.textContent = hideScore ? "—" : String(wrong);
    const pct = total ? Math.round((answered / total) * 100) : 0;
    els.progressFill.style.width = `${pct}%`;

    if (state.mode === "exam") {
      els.examBanner.hidden = false;
      const bankSize = getBankPool().length;
      if (state.examSubmitted) {
        const score10 = total ? ((correct / total) * 10).toFixed(2) : "0.00";
        els.examBannerTitle.textContent = `Kết quả thi thử: ${correct}/${total} câu đúng (${score10} / 10 điểm)`;
        els.examBannerDesc.textContent = `Đề trích ngẫu nhiên từ kho ${bankSize} câu. Bấm "Đề ngẫu nhiên mới" để sinh bộ câu khác.`;
        els.btnSubmitExam.hidden = true;
      } else {
        els.examBannerTitle.textContent = `Đề thi ngẫu nhiên (${total} / ${bankSize} câu · Đảo đáp án)`;
        els.examBannerDesc.textContent = `Đã làm ${answered}/${total} câu. Mỗi lượt đều trích ngẫu nhiên tập câu hỏi khác nhau.`;
        els.btnSubmitExam.hidden = false;
        els.btnSubmitExam.textContent = "Nộp bài & Chấm điểm";
      }
    } else {
      els.examBanner.hidden = true;
    }
  }

  function renderGrid(visible) {
    els.questionGrid.innerHTML = "";
    els.gridPages.innerHTML = "";
    const hideFeedback = state.mode === "exam" && !state.examSubmitted;
    const ansMap = state.mode === "exam" ? state.examAnswers : state.answers;

    const total = visible.length;
    if (total === 0) {
      els.gridPages.hidden = true;
      return;
    }

    const curIdx = Math.max(0, visible.findIndex((q) => q.id === state.currentId));
    const currentPage = Math.floor(curIdx / GRID_PAGE_SIZE);
    const totalPages = Math.ceil(total / GRID_PAGE_SIZE);

    if (totalPages > 1) {
      els.gridPages.hidden = false;
      for (let p = 0; p < totalPages; p++) {
        const start = p * GRID_PAGE_SIZE + 1;
        const end = Math.min(total, (p + 1) * GRID_PAGE_SIZE);
        const pBtn = document.createElement("button");
        pBtn.type = "button";
        pBtn.className = "grid-page-btn" + (p === currentPage ? " is-active" : "");
        pBtn.textContent = `${start}–${end}`;
        pBtn.addEventListener("click", () => {
          state.currentId = visible[p * GRID_PAGE_SIZE].id;
          render();
        });
        els.gridPages.appendChild(pBtn);
      }
    } else {
      els.gridPages.hidden = true;
    }

    const sliceStart = currentPage * GRID_PAGE_SIZE;
    const sliceEnd = Math.min(total, sliceStart + GRID_PAGE_SIZE);

    for (let idx = sliceStart; idx < sliceEnd; idx++) {
      const q = visible[idx];
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "q-cell";
      btn.textContent = String(idx + 1);
      btn.title = `Câu ${idx + 1}`;

      const picked = ansMap[q.id];
      if (q.id === state.currentId) btn.classList.add("is-current");
      if (state.flags[q.id]) btn.classList.add("is-flagged");

      if (Array.isArray(picked) && picked.length > 0) {
        if (hideFeedback || (q.correctIndices.length > 1 && picked.length < q.correctIndices.length)) {
          btn.classList.add("is-selected");
        } else if (sameSet(picked, getExpectedIndices(q))) {
          btn.classList.add("is-ok");
        } else {
          btn.classList.add("is-err");
        }
      }

      btn.addEventListener("click", () => {
        state.currentId = q.id;
        render();
      });
      els.questionGrid.appendChild(btn);
    }
  }

  function renderQuestion(visible, q) {
    if (!q) {
      els.questionCard.hidden = true;
      els.emptyState.hidden = false;
      return;
    }

    els.questionCard.hidden = false;
    els.emptyState.hidden = true;

    const idx = visible.findIndex((item) => item.id === q.id);
    const subj = subjects[q.subject];
    const expected = getExpectedIndices(q);
    const isMulti = expected.length > 1;

    els.qSubjectBadge.textContent = subj.name;
    els.qSubjectBadge.className = `subject-badge is-${q.subject}`;
    els.qIndexLabel.textContent = `Câu ${idx + 1} / ${visible.length}`;
    els.qMultiBadge.hidden = !isMulti;
    if (isMulti) {
      els.qMultiBadge.textContent = `Chọn ${expected.length} đáp án`;
    }

    els.qSourceLink.textContent = `Nguồn: ${q.examTitle}`;
    if (q.examSlug === "70IS-HUCE" || q.examSlug === "KTCT-USSH" || q.examSlug === "WEB-LT" || q.examSlug === "PLDC-VNU" || q.examSlug === "CTDL-V2") {
      els.qSourceLink.removeAttribute("href");
      els.qSourceLink.removeAttribute("target");
    } else {
      els.qSourceLink.href = `https://eduquiz.vn/de-thi/${q.examSlug}`;
      els.qSourceLink.target = "_blank";
    }

    const isFlagged = !!state.flags[q.id];
    els.btnFlag.setAttribute("aria-pressed", String(isFlagged));
    els.btnFlag.textContent = isFlagged ? "Đã đánh dấu" : "Đánh dấu";

    els.qText.textContent = q.question;
    if (q.code) {
      els.qCode.hidden = false;
      els.qCodeInner.textContent = q.code;
    } else {
      els.qCode.hidden = true;
      els.qCodeInner.textContent = "";
    }

    const ansMap = state.mode === "exam" ? state.examAnswers : state.answers;
    const picked = Array.isArray(ansMap[q.id]) ? ansMap[q.id] : [];
    const isExercise = !Array.isArray(q.options) || q.options.length === 0;
    const isFlashcard = state.mode === "flashcard" || isExercise;
    const isStudyComplete = !isExercise && state.mode === "study" && picked.length >= expected.length;
    const isExamGraded = state.mode === "exam" && state.examSubmitted;
    const isFlashRevealed = isFlashcard && !!state.revealed[q.id];
    const showResult = isStudyComplete || isExamGraded || isFlashRevealed;

    const displayOptions = getOptionsForRender(q);
    els.optionsList.innerHTML = "";
    displayOptions.forEach((optText, optIdx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "option-btn";

      const keySpan = document.createElement("span");
      keySpan.className = "option-key";
      keySpan.textContent = LETTERS[optIdx] || String(optIdx + 1);

      const textSpan = document.createElement("span");
      textSpan.textContent = optText;

      btn.appendChild(keySpan);
      btn.appendChild(textSpan);

      const isPicked = picked.includes(optIdx);
      const isCorrectOpt = expected.includes(optIdx);

      if (showResult) {
        if (isCorrectOpt) {
          btn.classList.add("is-correct");
        } else if (isPicked) {
          btn.classList.add("is-wrong");
        }
        if (isExamGraded || isFlashRevealed) {
          btn.disabled = true;
        }
      } else if (isPicked) {
        btn.classList.add("is-selected");
      }

      btn.addEventListener("click", () => selectOption(q, optIdx));
      els.optionsList.appendChild(btn);
    });

    if (isFlashcard && !isFlashRevealed) {
      els.flashcardControls.hidden = false;
    } else {
      els.flashcardControls.hidden = true;
    }

    if (showResult) {
      els.explanationBox.hidden = false;
      els.explanationBox.className = "explanation-box";
      const expectedLetters = expected.map((i) => LETTERS[i]).join(", ");
      if (isExercise) {
        els.explanationBox.classList.add("is-ok");
        els.explanationStatus.textContent = "Đáp án & Lời giải";
      } else if (picked.length > 0 && !isFlashcard) {
        const isRight = sameSet(picked, expected);
        els.explanationBox.classList.add(isRight ? "is-ok" : "is-err");
        els.explanationStatus.textContent = isRight
          ? `Chính xác (${expectedLetters})`
          : `Chưa đúng · Đáp án đúng: ${expectedLetters}`;
      } else {
        els.explanationBox.classList.add("is-ok");
        els.explanationStatus.textContent = `Đáp án đúng: ${expectedLetters}`;
      }
      if (state.mode === "exam") {
        const correctTexts = expected.map((i) => `${LETTERS[i]}. ${displayOptions[i]}`).join(" | ");
        els.explanationText.textContent = (q.examSlug === "70IS-HUCE" || q.examSlug === "KTCT-USSH" || q.examSlug === "WEB-LT" || q.examSlug === "PLDC-VNU" || q.examSlug === "CTDL-V2") ? q.explanation : `Đáp án đúng: ${correctTexts}`;
      } else {
        els.explanationText.textContent = q.explanation;
      }
    } else {
      els.explanationBox.hidden = true;
    }

    els.btnPrev.disabled = idx <= 0;
    els.btnNext.disabled = idx >= visible.length - 1;
  }

  function selectOption(q, optIdx) {
    if (state.mode === "exam" && state.examSubmitted) return;
    const expected = getExpectedIndices(q);
    const ansMap = state.mode === "exam" ? state.examAnswers : state.answers;

    if (expected.length > 1) {
      const cur = Array.isArray(ansMap[q.id]) ? [...ansMap[q.id]] : [];
      const pos = cur.indexOf(optIdx);
      if (pos !== -1) cur.splice(pos, 1);
      else if (cur.length < expected.length || state.mode === "exam") cur.push(optIdx);
      else {
        cur.shift();
        cur.push(optIdx);
      }
      ansMap[q.id] = cur;
    } else {
      ansMap[q.id] = [optIdx];
    }

    if (state.mode === "flashcard") {
      if (ansMap[q.id].length >= expected.length) {
        state.revealed[q.id] = true;
      }
    } else if (state.mode === "study") {
      persist();
    }
    render();
  }

  function render() {
    els.tabBtns.forEach((b) => {
      b.classList.toggle("is-active", b.dataset.subject === state.subject);
    });
    els.modeBtns.forEach((b) => {
      const active = b.dataset.mode === state.mode;
      b.classList.toggle("is-active", active);
      b.setAttribute("aria-selected", String(active));
    });
    els.timerDisplay.hidden = state.mode !== "exam";
    els.btnShuffle.hidden = state.mode === "exam";

    renderDecks();
    const activePool = getActivePool();
    const visible = getVisibleQuestions();
    const currentQ = ensureValidCurrent(visible);

    renderStats(activePool);
    renderGrid(visible);
    renderQuestion(visible, currentQ);
  }

  // Event bindings
  els.tabBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      state.subject = btn.dataset.subject;
      state.deck = "all";
      persist();
      if (state.mode === "exam") startNewRandomExam();
      else render();
    });
  });

  els.modeBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      const nextMode = btn.dataset.mode;
      if (nextMode === state.mode) return;
      state.mode = nextMode;
      stopTimer();
      if (nextMode === "exam") {
        startNewRandomExam();
      } else {
        loadSaved();
        render();
      }
    });
  });

  els.examCountSelect.addEventListener("change", () => {
    state.examConfigCount = els.examCountSelect.value;
    if (state.mode === "exam") startNewRandomExam();
  });

  els.examTimeSelect.addEventListener("change", () => {
    state.examConfigMinutes = Number(els.examTimeSelect.value) || 30;
    if (state.mode === "exam") startNewRandomExam();
  });

  els.btnNewRandomExam.addEventListener("click", () => {
    startNewRandomExam();
  });

  els.filterWrongOnly.addEventListener("change", () => {
    state.filterWrongOnly = els.filterWrongOnly.checked;
    render();
  });

  els.searchInput.addEventListener("input", () => {
    state.searchQuery = els.searchInput.value;
    render();
  });

  els.btnClearFilter.addEventListener("click", () => {
    state.filterWrongOnly = false;
    state.searchQuery = "";
    els.filterWrongOnly.checked = false;
    els.searchInput.value = "";
    render();
  });

  els.btnFlag.addEventListener("click", () => {
    if (!state.currentId) return;
    if (state.flags[state.currentId]) delete state.flags[state.currentId];
    else state.flags[state.currentId] = true;
    persist();
    render();
  });

  els.btnRevealAnswer.addEventListener("click", () => {
    if (!state.currentId) return;
    state.revealed[state.currentId] = true;
    render();
  });

  els.btnSubmitExam.addEventListener("click", () => {
    submitExam();
  });

  els.btnPrev.addEventListener("click", () => moveQuestion(-1));
  els.btnNext.addEventListener("click", () => moveQuestion(1));

  function moveQuestion(delta) {
    const visible = getVisibleQuestions();
    const idx = visible.findIndex((q) => q.id === state.currentId);
    const target = idx + delta;
    if (target >= 0 && target < visible.length) {
      state.currentId = visible[target].id;
      render();
    }
  }

  els.btnShuffle.addEventListener("click", () => {
    state.order = shuffleArray(state.order);
    const visible = getVisibleQuestions();
    if (visible.length) state.currentId = visible[0].id;
    render();
  });

  els.btnReset.addEventListener("click", () => {
    if (state.mode === "exam") {
      startNewRandomExam();
      return;
    }
    state.answers = {};
    state.flags = {};
    state.revealed = {};
    state.filterWrongOnly = false;
    state.searchQuery = "";
    els.filterWrongOnly.checked = false;
    els.searchInput.value = "";
    state.order = allQuestions.map((q) => q.id);
    persist();
    const visible = getVisibleQuestions();
    if (visible.length) state.currentId = visible[0].id;
    render();
  });

  document.addEventListener("keydown", (e) => {
    if (e.target && ["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName)) return;
    const visible = getVisibleQuestions();
    const q = visible.find((item) => item.id === state.currentId);
    if (!q) return;

    if (e.key === "ArrowLeft") {
      e.preventDefault();
      moveQuestion(-1);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      moveQuestion(1);
    } else if (e.key.toLowerCase() === "f") {
      e.preventDefault();
      els.btnFlag.click();
    } else {
      const keyMap = {
        "1": 0, "2": 1, "3": 2, "4": 3, "5": 4, "6": 5, "7": 6, "8": 7,
        "a": 0, "b": 1, "c": 2, "d": 3, "e": 4, "f": 5, "g": 6, "h": 7
      };
      const k = e.key.toLowerCase();
      // Note: 'f' is bound to flag above unless question has >= 6 options? Keep 'f' for flag!
      if (k === "f") return;
      const idx = keyMap[k];
      if (idx !== undefined && idx < q.options.length) {
        e.preventDefault();
        selectOption(q, idx);
      }
    }
  });

  loadSaved();
  renderCounts();
  render();
})();
