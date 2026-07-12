// App shell — daily 18-hole round (Front 9 / Back 9), scorecard, PBs, share, stats, free play.
const { useState: useS, useEffect: useE, useRef: useR, useMemo: useM, useCallback: useC } = React;

// ============ STORAGE ============
const LS_DAILY = "bbp_daily_v3";
const LS_STATS = "bbp_stats_v1";
const LS_HIST = "bbp_hist_v1";
const LS_PREFS = "bbp_prefs_v1";
const LS_HOWTO = "bbp_howto_v3";

function lsGet(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (e) { return fallback; }
}
function lsSet(key, val) {
  try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) {}
}

const EMPTY_STATS = { played: 0, streak: 0, maxStreak: 0, lastDayNum: null, dist: {} };
const DIST_ROWS = [
  { key: "ace", label: "ACE", color: "#7ecfff" },
  { key: "eagle", label: "EAGLE", color: "#8be88b" },
  { key: "birdie", label: "BIRDIE", color: "#8be88b" },
  { key: "par", label: "PAR", color: "#eaeadd" },
  { key: "bogey", label: "BOGEY", color: "#e8c84d" },
  { key: "double", label: "DOUBLE", color: "#e8884d" },
  { key: "worse", label: "+3 & UP", color: "#e84d3c" },
];

function bucketFor(strokes, par) {
  const d = strokes - par;
  if (strokes === 1) return "ace";
  if (d <= -2) return "eagle";
  if (d === -1) return "birdie";
  if (d === 0) return "par";
  if (d === 1) return "bogey";
  if (d === 2) return "double";
  return "worse";
}

function resultLabel(strokes, par, pickedUp) {
  if (pickedUp) return "PICKED UP";
  const d = strokes - par;
  if (strokes === 1) return "HOLE IN ONE!";
  if (d <= -2) return "EAGLE!";
  if (d === -1) return "BIRDIE";
  if (d === 0) return "PAR";
  if (d === 1) return "BOGEY";
  if (d === 2) return "DOUBLE BOGEY";
  return "+" + d;
}

const BUCKET_SQUARE = { ace: "🟦", eagle: "🟦", birdie: "🟩", par: "⬜", bogey: "🟨", double: "🟧", worse: "🟥" };
const BUCKET_COLOR = { ace: "#7ecfff", eagle: "#7ecfff", birdie: "#8be88b", par: "#eaeadd", bogey: "#e8c84d", double: "#e8884d", worse: "#e84d3c" };

function relStr(rel) { return rel === 0 ? "E" : rel > 0 ? "+" + rel : String(rel); }

function seqEmoji(seq, pickedUp) {
  const out = [];
  let lastPutt = -1;
  seq.forEach((s, i) => { if (s === "P") lastPutt = i; });
  seq.forEach((s, i) => {
    if (s === "S") out.push("🔵");
    else if (i === lastPutt && !pickedUp) out.push("⛳");
    else out.push("⚪");
  });
  if (pickedUp) out.push("❌");
  return out.join("");
}

function totals(results) {
  let strokes = 0, par = 0;
  results.forEach((r) => { strokes += r.strokes; par += r.par; });
  return { strokes, par, rel: strokes - par };
}

function buildShareText(plan, results, stats, isPB) {
  const t = totals(results);
  const anyRedo = results.some((r) => r.redo);
  const squares = results.map((r) => r.pickedUp ? "🟥" : BUCKET_SQUARE[bucketFor(r.strokes, r.par)]);
  const lines = [];
  lines.push("⛳ BLIND BREAK PUTT #" + plan.dayNum);
  lines.push("ROUND: " + t.strokes + " (PAR " + t.par + ") " + relStr(t.rel) + (anyRedo ? "*" : ""));
  lines.push(squares.slice(0, 9).join(""));
  lines.push(squares.slice(9).join(""));
  if (isPB) lines.push("🏆 NEW PERSONAL BEST");
  if (stats.streak > 1) lines.push("🔥 " + stats.streak + " DAY STREAK");
  return lines.join("\n");
}

function fmtCountdown(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
  return String(h).padStart(2, "0") + ":" + String(m).padStart(2, "0") + ":" + String(ss).padStart(2, "0");
}

// Full-round scorecard grid (9 columns × 2 rows)
function Scorecard({ results, defs }) {
  const rows = [results.slice(0, 9), results.slice(9)];
  return (
    <div className="bb-scorecard">
      {rows.map((row, ri) => {
        const rt = totals(row);
        return (
          <div className="bb-sc-nine" key={ri}>
            <div className="bb-sc-label">{ri === 0 ? "OUT" : "IN"}</div>
            <div className="bb-sc-cells">
              {row.map((r, i) => (
                <span
                  key={i}
                  className="bb-sc-cell"
                  style={{ background: r ? (r.pickedUp ? "#e84d3c" : BUCKET_COLOR[bucketFor(r.strokes, r.par)]) : "#2a2a3d" }}
                >{r ? r.strokes : ""}</span>
              ))}
              {Array.from({ length: 9 - row.length }).map((_, i) => (
                <span key={"e" + i} className="bb-sc-cell bb-sc-empty">·</span>
              ))}
            </div>
            <div className="bb-sc-sum">{row.length > 0 ? rt.strokes : ""}</div>
          </div>
        );
      })}
    </div>
  );
}

// ============ APP ============
function App() {
  const B = window.BBP;
  const plan = useM(() => B.dayPlan(), []);
  const defs = useM(() => B.roundHoles(plan), [plan]);
  const nHoles = 18;

  const prefs0 = useM(() => lsGet(LS_PREFS, { sound: true }), []);
  const rec0 = useM(() => {
    const r = lsGet(LS_DAILY, null);
    return r && r.dateStr === plan.dateStr ? r : null;
  }, [plan]);

  const soundRef = useR(null);
  if (!soundRef.current) soundRef.current = new B.SoundEngine();
  useE(() => { soundRef.current.attachUnlock(); }, []);

  // --- persistent records ---
  const [rec, setRec] = useS(() => rec0 || {
    dateStr: plan.dateStr, dayNum: plan.dayNum, done: false,
    holeIdx: 0, results: [], surveysLeft: plan.surveysPerHole, redo: [], progress: null,
  });
  const [stats, setStats] = useS(() => lsGet(LS_STATS, EMPTY_STATS));
  const [hist, setHist] = useS(() => lsGet(LS_HIST, { bestRel: null, rounds: [] }));
  const [isPB, setIsPB] = useS(false);

  const recRef = useR(rec);
  const saveRec = useC((r) => { recRef.current = r; setRec(r); lsSet(LS_DAILY, r); }, []);

  // --- play state ---
  const [mode, setMode] = useS("daily"); // daily | free | training
  const [freeHole, setFreeHole] = useS(null);
  const [attempt, setAttempt] = useS(0);
  const [holeIdx, setHoleIdx] = useS(rec0 ? rec0.holeIdx : 0);
  const [sessionResults, setSessionResults] = useS(rec0 && !rec0.done ? rec0.results : []);
  const [strokes, setStrokes] = useS(rec0 && rec0.progress ? rec0.progress.strokes : 0);
  const [surveysLeft, setSurveysLeft] = useS(rec0 ? rec0.surveysLeft : plan.surveysPerHole);
  const [surveyArmed, setSurveyArmed] = useS(false);
  const [phase, setPhase] = useS("transition");
  const [soundOn, setSoundOn] = useS(prefs0.sound);
  const [copied, setCopied] = useS(false);
  const [countdown, setCountdown] = useS(B.msUntilTomorrow());
  const [freeResult, setFreeResult] = useS(null);
  const [overlay, setOverlay] = useS(() =>
    !lsGet(LS_HOWTO, false) ? "howto" : (rec0 && rec0.done ? "result" : null)
  );

  const sessionRef = useR(sessionResults);
  sessionRef.current = sessionResults;
  const surveysRef = useR(surveysLeft);
  surveysRef.current = surveysLeft;
  const holeIdxRef = useR(holeIdx);
  holeIdxRef.current = holeIdx;

  useE(() => { soundRef.current.enabled = soundOn; }, [soundOn]);
  useE(() => { lsSet(LS_PREFS, { sound: soundOn }); }, [soundOn]);

  useE(() => {
    if (overlay !== "result") return;
    const t = setInterval(() => {
      const ms = B.msUntilTomorrow();
      setCountdown(ms);
      if (ms < 1000) window.location.reload();
    }, 1000);
    return () => clearInterval(t);
  }, [overlay]);

  // --- current hole ---
  const isDaily = mode === "daily";
  const def = isDaily ? defs[holeIdx] : (freeHole ? freeHole.def : defs[0]);
  const nine = holeIdx < 9 ? "FRONT 9" : "BACK 9";
  const surveysAllotted = isDaily ? plan.surveysPerHole : 1;
  const palette = useM(
    () => B.greenPalette(isDaily ? plan.holes[holeIdx].rampIdx : (freeHole ? freeHole.rampIdx : 6), def.night),
    [isDaily, holeIdx, freeHole, def]
  );
  const defKey = isDaily
    ? "daily-" + plan.dateStr + "-h" + holeIdx + "-a" + attempt
    : "free-" + (freeHole ? freeHole.seed : 0);

  const practiceMode = isDaily && rec.done;

  const intro = useM(() => {
    if (!isDaily) return { tag: "FREE PLAY", title: "PRACTICE GREEN", sub: "DOESN'T COUNT", color: "#8be88b" };
    const holeTag = "HOLE " + (holeIdx + 1) + " OF 18 · " + nine;
    if (practiceMode) return { tag: "PRACTICE · " + holeTag, title: "DAILY #" + plan.dayNum, sub: "ALREADY CARDED", color: "#8be88b" };
    const sub = "PAR " + def.par + (rec.redo[holeIdx] ? " · REDO *" : "");
    return { tag: holeTag, title: "DAILY #" + plan.dayNum, sub, color: holeIdx < 9 ? "#7ecfff" : "#e8c84d" };
  }, [isDaily, holeIdx, practiceMode, plan, def, rec.redo, attempt]);

  // --- persistence ---
  const persistProgress = useC((snap) => {
    const r = recRef.current;
    if (mode !== "daily" || r.done) return;
    saveRec({ ...r, holeIdx: holeIdxRef.current, surveysLeft: surveysRef.current, progress: snap });
  }, [mode, saveRec]);

  // --- canvas events ---
  const onUpdate = useC(({ strokes: n }) => setStrokes(n), []);

  const onSurveyFired = useC(() => {
    setSurveysLeft((v) => {
      const nv = Math.max(0, v - 1);
      surveysRef.current = nv;
      const r = recRef.current;
      if (mode === "daily" && !r.done) saveRec({ ...r, surveysLeft: nv });
      return nv;
    });
    setSurveyArmed(false);
  }, [mode, saveRec]);

  const onBallStopped = useC((snap) => persistProgress(snap), [persistProgress]);

  const onFinish = useC(({ strokes: finalStrokes, pickedUp, seq }) => {
    if (mode === "free") {
      setFreeResult({ strokes: finalStrokes, par: def.par, pickedUp });
      setTimeout(() => setOverlay("freeResult"), 900);
      return;
    }
    const r = recRef.current;
    const idx = holeIdxRef.current;
    const result = { strokes: finalStrokes, par: def.par, pickedUp, seq, redo: !!r.redo[idx] };
    const newResults = [...sessionRef.current, result];
    setSessionResults(newResults);
    const last = idx === nHoles - 1;
    const frontDone = idx === 8;

    if (!r.done) {
      saveRec({
        ...r, results: newResults, progress: null,
        holeIdx: last ? idx : idx + 1,
        surveysLeft: last ? 0 : plan.surveysPerHole,
        done: last,
      });
      if (last) {
        const t = totals(newResults);
        const newStats = { ...stats, dist: { ...stats.dist } };
        newStats.played += 1;
        newStats.streak = stats.lastDayNum === plan.dayNum - 1 ? stats.streak + 1 : 1;
        newStats.maxStreak = Math.max(newStats.streak, stats.maxStreak);
        newStats.lastDayNum = plan.dayNum;
        newResults.forEach((res) => {
          const bk = res.pickedUp ? "worse" : bucketFor(res.strokes, res.par);
          newStats.dist[bk] = (newStats.dist[bk] || 0) + 1;
        });
        setStats(newStats);
        lsSet(LS_STATS, newStats);
        const pb = hist.bestRel === null || t.rel < hist.bestRel;
        setIsPB(pb);
        const newHist = {
          bestRel: pb ? t.rel : hist.bestRel,
          rounds: [...hist.rounds, { dayNum: plan.dayNum, strokes: t.strokes, par: t.par, rel: t.rel }].slice(-60),
        };
        setHist(newHist);
        lsSet(LS_HIST, newHist);
        if (t.rel <= 0 || pb) setTimeout(() => soundRef.current.fanfare(), 500);
      }
    }
    setTimeout(() => setOverlay(last ? "result" : (frontDone ? "nineDone" : "holeDone")), 900);
  }, [mode, def, plan, stats, hist, saveRec]);

  const onPhase = useC((p) => setPhase(p), []);

  // --- actions ---
  const nextHole = () => {
    const idx = holeIdxRef.current + 1;
    setHoleIdx(idx);
    setStrokes(0);
    setSurveyArmed(false);
    setSurveysLeft(plan.surveysPerHole);
    surveysRef.current = plan.surveysPerHole;
    const r = recRef.current;
    if (!r.done) saveRec({ ...r, holeIdx: idx, surveysLeft: plan.surveysPerHole, progress: null });
    setOverlay(null);
  };

  const doRedo = () => {
    if (phase === "rolling" || phase === "transition") return;
    if (mode === "free") {
      setFreeHole(B.randomFreeHole());
      setStrokes(0);
      setSurveysLeft(1);
      setSurveyArmed(false);
      setFreeResult(null);
      setOverlay(null);
      setAttempt((a) => a + 1);
      return;
    }
    const r = recRef.current;
    if (r.done) {
      setSessionResults([]);
      setHoleIdx(0);
      setStrokes(0);
      setSurveysLeft(plan.surveysPerHole);
      surveysRef.current = plan.surveysPerHole;
      setSurveyArmed(false);
      setOverlay(null);
      setAttempt((a) => a + 1);
      return;
    }
    const idx = holeIdxRef.current;
    const redo = r.redo.slice();
    redo[idx] = true;
    saveRec({ ...r, redo, progress: null, surveysLeft: plan.surveysPerHole });
    setStrokes(0);
    setSurveysLeft(plan.surveysPerHole);
    surveysRef.current = plan.surveysPerHole;
    setSurveyArmed(false);
    setOverlay(null);
    setAttempt((a) => a + 1);
  };

  const startFreePlay = () => {
    setMode("free");
    setFreeHole(B.randomFreeHole());
    setStrokes(0);
    setSurveysLeft(1);
    setSurveyArmed(false);
    setFreeResult(null);
    setOverlay(null);
    setAttempt((a) => a + 1);
  };

  const backToDaily = () => {
    setMode("daily");
    setHoleIdx(recRef.current.holeIdx);
    setStrokes(recRef.current.progress ? recRef.current.progress.strokes : 0);
    setSurveysLeft(recRef.current.done ? 0 : recRef.current.surveysLeft);
    surveysRef.current = recRef.current.surveysLeft;
    setSurveyArmed(false);
    setFreeResult(null);
    setOverlay(recRef.current.done ? "result" : null);
    setAttempt((a) => a + 1);
  };

  const doShare = async () => {
    const text = buildShareText(plan, rec.results, stats, isPB);
    let shared = false;
    if (navigator.share) {
      try { await navigator.share({ text }); shared = true; } catch (e) {}
    }
    if (!shared) {
      try {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
      } catch (e) {}
    }
  };

  const startTraining = () => {
    lsSet(LS_HOWTO, true);
    setMode("training");
    setOverlay(null);
  };

  const exitTraining = () => {
    setMode("daily");
    const r = recRef.current;
    setHoleIdx(r.holeIdx);
    // restore mid-hole state so training can't wipe strokes already taken
    setStrokes(r.progress ? r.progress.strokes : 0);
    setSurveysLeft(r.done ? 0 : r.surveysLeft);
    surveysRef.current = r.surveysLeft;
    setSurveyArmed(false);
    setOverlay(r.done ? "result" : null);
    setAttempt((a) => a + 1);
  };

  const dismissHowto = () => {
    lsSet(LS_HOWTO, true);
    setOverlay(rec.done ? "result" : null);
  };

  if (mode === "training") {
    return <Training sound={soundRef.current} onExit={exitTraining}></Training>;
  }

  // --- derived ---
  const pips = B.featureCount(def);
  const t = totals(rec.done ? rec.results : sessionResults);
  const lastResult = sessionResults[sessionResults.length - 1];

  const instruction = (() => {
    if (overlay || phase === "transition" || phase === "holed") return "\u00A0";
    if (phase === "rolling") return "...";
    if (surveyArmed) return "Survey armed — free scout ball.";
    if (practiceMode) return "practice replay — round already carded";
    return "Drag anywhere → release to putt.";
  })();

  // ============ RENDER ============
  return (
    <div className="bb-app" data-screen-label={isDaily ? "daily-game" : "free-play"}>
      <header className="bb-header">
        <div className="bb-title">★ BLIND BREAK PUTT ★</div>
        <div className="bb-header-btns">
          <button className="bb-icon-btn" onClick={() => setOverlay("howto")} aria-label="How to play">?</button>
          <button className="bb-icon-btn" onClick={() => setOverlay("stats")} aria-label="Stats">▦</button>
        </div>
      </header>

      <div className="bb-chips">
        {isDaily ? (
          <React.Fragment>
            <span className="chip chip-cyan">DAILY #{plan.dayNum}</span>
            <span className="chip" style={{ color: holeIdx < 9 ? "#7ecfff" : "#e8c84d" }}>{nine}</span>
            {sessionResults.length > 0 && !rec.done && <span className="chip">{relStr(totals(sessionResults).rel)} THRU {sessionResults.length}</span>}
          </React.Fragment>
        ) : (
          <span className="chip chip-green">FREE PLAY · NO STAKES</span>
        )}
        <span className="chip chip-gold">{"◆".repeat(pips)}{"◇".repeat(Math.max(0, 4 - pips))}</span>
        {def.dusk && <span className="chip chip-dusk">DUSK</span>}
        {def.night && <span className="chip chip-green">NIGHT</span>}
      </div>

      <div className="bb-hud">
        <div className="bb-hud-cell">
          <div className="bb-hud-label">Hole</div>
          <div className="bb-hud-val">{isDaily ? (holeIdx + 1) + "/18" : "—"}</div>
        </div>
        <div className="bb-hud-cell">
          <div className="bb-hud-label">Par</div>
          <div className="bb-hud-val">{def.par}</div>
        </div>
        <div className="bb-hud-cell">
          <div className="bb-hud-label">Strokes</div>
          <div className="bb-hud-val">{strokes}</div>
        </div>
        <div className="bb-hud-cell">
          <div className="bb-hud-label">Surveys</div>
          <div className="bb-hud-val bb-hud-cyan">
            {"●".repeat(surveysLeft)}{"○".repeat(Math.max(0, surveysAllotted - surveysLeft))}
          </div>
        </div>
      </div>

      <div className="bb-stage">
        <div className="bb-canvas-wrap">
          <GameCanvas
            defKey={defKey}
            def={def}
            palette={palette}
            intro={intro}
            sound={soundRef.current}
            hintOn={false}
            hardMode={false}
            surveyArmed={surveyArmed}
            surveysLeft={surveysLeft}
            initState={isDaily && !rec.done && rec.progress && rec.holeIdx === holeIdx ? rec.progress : null}
            onUpdate={onUpdate}
            onSurveyFired={onSurveyFired}
            onBallStopped={onBallStopped}
            onFinish={onFinish}
            onPhase={onPhase}
          ></GameCanvas>

          {overlay === "howto" && (
            <div className="bb-overlay" data-screen-label="how-to-play">
              <div className="bb-ov-tag">A NEW COURSE EVERY DAY</div>
              <div className="bb-ov-title">HOW TO PLAY</div>
              <div className="bb-howto">
                <p><b>Drag &amp; release</b> anywhere to putt.</p>
                <p>The green hides slopes and bumps. <b>Your tracers are your map.</b></p>
                <p><b>SURVEY</b> = free scout ball. 1 per hole.</p>
                <p>18 holes daily · par 72 · same course for everyone.</p>
              </div>
              <div className="bb-btn-row">
                <button className="bb-btn secondary" onClick={startTraining}>TRAINING</button>
                <button className="bb-btn" onClick={dismissHowto}>PLAY ▶</button>
              </div>
            </div>
          )}

          {overlay === "holeDone" && lastResult && (
            <div className="bb-overlay" data-screen-label="hole-done">
              <div className="bb-ov-tag">
                {(practiceMode ? "PRACTICE · " : "") + "HOLE " + sessionResults.length + " OF 18"}
              </div>
              <div className={"bb-ov-title" + (lastResult.pickedUp ? " bb-red" : "")}>
                {resultLabel(lastResult.strokes, lastResult.par, lastResult.pickedUp)}{lastResult.redo ? "*" : ""}
              </div>
              <div className="bb-ov-sub">
                {lastResult.pickedUp
                  ? "Max strokes — carded " + lastResult.strokes
                  : <span>Sunk in <b>{lastResult.strokes}</b> · Par {lastResult.par}</span>}
              </div>
              <div className="bb-emoji-row">{seqEmoji(lastResult.seq, lastResult.pickedUp)}</div>
              <div className="bb-fineprint">{relStr(totals(sessionResults).rel)} thru {sessionResults.length}</div>
              <button className="bb-btn" onClick={nextHole}>HOLE {sessionResults.length + 1} ▶</button>
            </div>
          )}

          {overlay === "nineDone" && (
            <div className="bb-overlay" data-screen-label="nine-done">
              <div className="bb-ov-tag">FRONT 9 COMPLETE</div>
              <div className="bb-ov-title">{relStr(totals(sessionResults).rel)}</div>
              <div className="bb-ov-sub">OUT: <b>{totals(sessionResults).strokes}</b> · Par {totals(sessionResults).par}</div>
              <Scorecard results={sessionResults} defs={defs}></Scorecard>
              <div className="bb-fineprint">the back 9 waits — no rush, it saves</div>
              <button className="bb-btn" onClick={nextHole}>BACK 9 ▶</button>
            </div>
          )}

          {overlay === "result" && rec.done && (
            <div className="bb-overlay" data-screen-label="round-result">
              <div className="bb-ov-tag">DAILY #{plan.dayNum} · FULL ROUND</div>
              <div className={"bb-ov-title" + (t.rel <= 0 ? " bb-green" : "")}>
                {t.strokes} ({relStr(t.rel)}){rec.results.some((r) => r.redo) ? "*" : ""}
              </div>
              {isPB && <div className="bb-pb">🏆 NEW PERSONAL BEST</div>}
              <Scorecard results={rec.results} defs={defs}></Scorecard>
              {rec.results.some((r) => r.redo) && <div className="bb-fineprint">* used redo</div>}
              <div className="bb-streak-row">
                STREAK {stats.streak} · BEST {hist.bestRel === null ? "—" : relStr(hist.bestRel)} · ROUNDS {stats.played}
              </div>
              <div className="bb-countdown">
                <span className="bb-countdown-label">NEXT COURSE IN</span>
                <span className="bb-countdown-time">{fmtCountdown(countdown)}</span>
              </div>
              <div className="bb-btn-row">
                <button className="bb-btn" onClick={doShare}>{copied ? "COPIED!" : "SHARE"}</button>
                <button className="bb-btn secondary" onClick={startFreePlay}>FREE PLAY</button>
              </div>
              <div className="bb-link-row">
                <button className="bb-link" onClick={doRedo}>replay (practice)</button>
                <button className="bb-link" onClick={() => setOverlay("stats")}>stats</button>
              </div>
            </div>
          )}

          {overlay === "freeResult" && freeResult && (
            <div className="bb-overlay" data-screen-label="free-result">
              <div className="bb-ov-tag">FREE PLAY · NO STAKES</div>
              <div className="bb-ov-title bb-green">
                {resultLabel(freeResult.strokes, freeResult.par, freeResult.pickedUp)}
              </div>
              <div className="bb-ov-sub">
                {freeResult.pickedUp
                  ? "Max strokes — " + freeResult.strokes
                  : <span>Sunk in <b>{freeResult.strokes}</b> · Par {freeResult.par}</span>}
              </div>
              <div className="bb-btn-row">
                <button className="bb-btn" onClick={startFreePlay}>NEXT HOLE ▶</button>
                <button className="bb-btn secondary" onClick={backToDaily}>DAILY</button>
              </div>
            </div>
          )}

          {overlay === "stats" && (
            <div className="bb-overlay" data-screen-label="stats">
              <div className="bb-ov-title">STATS</div>
              <div className="bb-stats-grid">
                <div className="bb-stat"><div className="bb-stat-val">{stats.played}</div><div className="bb-stat-label">Rounds</div></div>
                <div className="bb-stat"><div className="bb-stat-val">{stats.streak}</div><div className="bb-stat-label">Streak</div></div>
                <div className="bb-stat"><div className="bb-stat-val">{hist.bestRel === null ? "—" : relStr(hist.bestRel)}</div><div className="bb-stat-label">Best</div></div>
              </div>
              {hist.rounds.length > 0 && (
                <div className="bb-hist">
                  {hist.rounds.slice(-7).map((r, i) => (
                    <div className="bb-hist-row" key={i}>
                      <span className="bb-hist-day">#{r.dayNum}</span>
                      <span className="bb-hist-score">{r.strokes}</span>
                      <span className="bb-hist-rel" style={{ color: r.rel <= 0 ? "#8be88b" : "#e8c84d" }}>{relStr(r.rel)}</span>
                    </div>
                  ))}
                </div>
              )}
              <div className="bb-dist">
                {DIST_ROWS.map((row) => {
                  const n = stats.dist[row.key] || 0;
                  const max = Math.max(1, ...DIST_ROWS.map((r) => stats.dist[r.key] || 0));
                  return (
                    <div className="bb-dist-row" key={row.key}>
                      <span className="bb-dist-label">{row.label}</span>
                      <span className="bb-dist-bar-track">
                        <span className="bb-dist-bar" style={{ width: Math.max(n > 0 ? 12 : 4, (n / max) * 100) + "%", background: n > 0 ? row.color : "#2a2a3d" }}></span>
                      </span>
                      <span className="bb-dist-n">{n}</span>
                    </div>
                  );
                })}
              </div>
              <div className="bb-link-row">
                <button className="bb-link" onClick={startTraining}>training</button>
              </div>
              <button className="bb-btn secondary" onClick={() => setOverlay(rec.done && isDaily ? "result" : null)}>CLOSE</button>
            </div>
          )}
        </div>
      </div>

      <div className="bb-instr">
        {practiceMode && !overlay && phase === "aim" ? (
          <button className="bb-link" onClick={() => setOverlay("result")}>view today's card ▸</button>
        ) : instruction}
      </div>

      <div className="bb-controls">
        <button
          className={"bb-toggle bb-toggle-survey" + (surveyArmed ? " on" : "") + (surveysLeft === 0 ? " disabled" : "")}
          onClick={() => surveysLeft > 0 && phase === "aim" && setSurveyArmed(!surveyArmed)}
          disabled={surveysLeft === 0}
        >
          <span className="bb-toggle-glyph">◌</span>SURVEY {surveysLeft}
        </button>
        <button className={"bb-toggle" + (soundOn ? " on" : "")} onClick={() => setSoundOn(!soundOn)}>
          <span className="bb-toggle-glyph">{soundOn ? "♪" : "×"}</span>SND
        </button>
        <button className="bb-toggle" onClick={doRedo}>
          <span className="bb-toggle-glyph">↺</span>REDO
        </button>
      </div>
    </div>
  );
}

ReactDOM.createRoot(document.getElementById("root")).render(<App></App>);
