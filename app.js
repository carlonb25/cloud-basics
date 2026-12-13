import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, onAuthStateChanged, createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut, sendPasswordResetEmail, updateProfile } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore, doc, getDoc, setDoc, serverTimestamp, collection, getDocs, query, orderBy, limit, writeBatch } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";
import { STACK, PRETEST_QUIZ, POSTTEST_QUIZ, QUIZ_PAIRS, QUIZ_VERSION, LESSONS, SCENARIOS, REFLECTION_PROMPTS, CLOUD_LANDSCAPE, COURSE_SOURCES, QUESTION_METHOD } from "./content.js";

const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const blank = () => ({ pretest: null, posttest: null, lessons: {}, scenarios: {}, reflection: null });
const SCENARIO_REASONING_CRITERIA = [
  { label: "Evidence from the situation", question: "Did you point to a specific detail in the scenario?" },
  { label: "Link to the concept", question: "Did you connect that detail to your selected option and say why it fits?" }
];
const merge = (a, b) => { for (const k in b) { const v = b[k]; a[k] = v && typeof v === "object" && !Array.isArray(v) ? merge(a[k] && typeof a[k] === "object" ? a[k] : {}, v) : v; } return a; };

let app, auth, db, user = null, data = blank(), isAdmin = false, quizAttempts = [];
const configured = !firebaseConfig.apiKey.startsWith("YOUR_");

/* ---------- data layer ---------- */
async function load() {
  const snap = await getDoc(doc(db, "users", user.uid));
  data = merge(blank(), snap.exists() ? snap.data() : {});
  const [adminSnap, attemptsSnap] = await Promise.all([
    getDoc(doc(db, "admins", user.uid)),
    getDocs(query(collection(db, "users", user.uid, "quizAttempts"), orderBy("at", "desc"), limit(100)))
  ]);
  isAdmin = adminSnap.exists() && adminSnap.data().enabled === true;
  quizAttempts = attemptsSnap.docs.map(attempt => ({ id: attempt.id, ...attempt.data() }));
}
async function save(patch) {
  merge(data, patch);
  try { await setDoc(doc(db, "users", user.uid), { ...patch, email: user.email, updatedAt: serverTimestamp() }, { merge: true }); }
  catch (e) { toast("Your answer could not be saved. Check your connection and try again."); throw e; }
}
async function saveQuizAttempt(kind, attempt) {
  const batch = writeBatch(db);
  const userRef = doc(db, "users", user.uid);
  const attemptsRef = collection(db, "users", user.uid, "quizAttempts");
  const attemptRef = doc(attemptsRef);
  const migratedAttempts = [];

  if (!data.quizAttemptHistoryMigrated) {
    for (const testKind of ["pretest", "posttest"]) {
      const previousAttempts = [
        ...(Array.isArray(data[`${testKind}History`]) ? data[`${testKind}History`] : []),
        ...(data[testKind] ? [data[testKind]] : [])
      ];
      for (const previous of previousAttempts) {
        const previousRef = doc(attemptsRef);
        const savedPrevious = { ...previous, kind: testKind, at: Number(previous.at) || Date.now() };
        batch.set(previousRef, savedPrevious);
        migratedAttempts.push({ id: previousRef.id, ...savedPrevious });
      }
    }
  }

  batch.set(attemptRef, { ...attempt, kind });
  batch.set(userRef, {
    [kind]: attempt,
    quizAttemptHistoryMigrated: true,
    email: user.email,
    updatedAt: serverTimestamp()
  }, { merge: true });

  try {
    await batch.commit();
  } catch (e) {
    toast("Your test result could not be saved. Check your connection and Firestore rules, then try again.");
    throw e;
  }
  merge(data, { [kind]: attempt, quizAttemptHistoryMigrated: true });
  quizAttempts = [...quizAttempts, ...migratedAttempts, { id: attemptRef.id, ...attempt, kind }]
    .sort((a, b) => Number(b.at || 0) - Number(a.at || 0))
    .slice(0, 100);
}
function toast(msg) { const t = $("#toast") || document.body.appendChild(Object.assign(document.createElement("div"), { id: "toast", role: "status" })); t.textContent = msg; t.hidden = false; setTimeout(() => t.hidden = true, 5000); }

/* ---------- helpers ---------- */
const view = html => { $("#view").innerHTML = html; $("#view").focus({ preventScroll: true }); window.scrollTo(0, 0); };
const pct = (n, d) => d ? Math.round(100 * n / d) : 0;
const score = t => t ? t.score : null;
const quizFor = kind => kind === "pretest" ? PRETEST_QUIZ : POSTTEST_QUIZ;
const currentQuiz = t => t?.quizVersion === QUIZ_VERSION;
function attemptsFor(kind) {
  if (data.quizAttemptHistoryMigrated) return quizAttempts.filter(attempt => attempt.kind === kind);
  return [
    ...(Array.isArray(data[`${kind}History`]) ? data[`${kind}History`] : []),
    ...(data[kind] ? [data[kind]] : [])
  ].map(attempt => ({ ...attempt, kind })).sort((a, b) => Number(b.at || 0) - Number(a.at || 0));
}
const signedChange = change => `${change > 0 ? "+" : ""}${change}`;
function attemptSummary(kind) {
  const attempts = attemptsFor(kind);
  if (!attempts.length) return kind === "pretest" ? "Ready when you are" : "Take it after practice";
  const latest = attempts[0];
  if (attempts.length < 2) return kind === "pretest" ? "Your starting point" : "Your course result";
  const previous = attempts[1];
  if (latest.quizVersion !== previous.quizVersion || latest.quizLength !== previous.quizLength) {
    return "Latest attempt · earlier version kept";
  }
  return `Latest attempt · ${signedChange(latest.score - previous.score)} vs. prior`;
}
function attemptChangeMessage(kind) {
  const attempts = attemptsFor(kind);
  if (attempts.length < 2) return "";
  const [latest, previous] = attempts;
  if (latest.quizVersion !== previous.quizVersion || latest.quizLength !== previous.quizLength) {
    return "Your previous result is saved, but it used a different quiz version and cannot be compared directly.";
  }
  const change = latest.score - previous.score;
  return `Compared with your previous attempt: ${signedChange(change)} question${Math.abs(change) === 1 ? "" : "s"}.`;
}
function attemptHistoryHTML() {
  const grouped = { pretest: attemptsFor("pretest"), posttest: attemptsFor("posttest") };
  const attempts = [...grouped.pretest, ...grouped.posttest]
    .sort((a, b) => Number(b.at || 0) - Number(a.at || 0))
    .slice(0, 20);
  if (!attempts.length) return "";
  const counts = { pretest: grouped.pretest.length, posttest: grouped.posttest.length };
  const rows = attempts.map(attempt => {
    const sameKind = grouped[attempt.kind];
    const index = sameKind.indexOf(attempt);
    const previous = sameKind[index + 1];
    const comparable = previous
      && attempt.quizVersion === previous.quizVersion
      && attempt.quizLength === previous.quizLength;
    const change = comparable ? `${signedChange(attempt.score - previous.score)} vs. prior` : previous ? "Version changed" : "No prior loaded";
    const date = attempt.at ? new Date(attempt.at).toLocaleString() : "Date unavailable";
    const label = attempt.kind === "pretest" ? "Pre-test" : "Post-test";
    return `<tr><td>${label}</td><td>${esc(date)}</td><td>${esc(attempt.score)} / ${esc(attempt.quizLength || 0)}</td><td>${esc(change)}</td></tr>`;
  }).join("");
  return `<section class="dashboard-panel attempt-history"><p class="eyebrow">Assessment history</p><h2>Your attempts</h2><p class="hint">Loaded up to 100 recent attempts: pre-test ${counts.pretest}, post-test ${counts.posttest}. Showing the latest 20 here; all saved attempts are retained.</p><div class="attempt-table-wrap"><table><thead><tr><th scope="col">Test</th><th scope="col">Date</th><th scope="col">Score</th><th scope="col">Change</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
}
const COURSE_TOPICS = [
  { id: "iaas", label: "IaaS", description: "Infrastructure as a Service: rent virtual machines, storage, and networking while managing the operating system and software you install. Examples include Amazon EC2, Azure Virtual Machines, and Google Compute Engine." },
  { id: "paas", label: "PaaS", description: "Platform as a Service: deploy your application while a provider manages the runtime and underlying infrastructure. Examples include Azure App Service, Google App Engine, and AWS Elastic Beanstalk." },
  { id: "saas", label: "SaaS", description: "Software as a Service: use a complete application operated by its provider; you configure users, settings, and your data. Examples include Microsoft 365 and Google Workspace." },
  { id: "public-cloud", label: "Public cloud", description: "Use cloud services on provider-operated infrastructure that serves multiple customers, with resources separated logically. Major providers include AWS, Microsoft Azure, and Google Cloud." },
  { id: "private-cloud", label: "Private cloud", description: "Learn how a cloud environment dedicated to one organization can provide more control, along with the added operational responsibilities it may bring." },
  { id: "hybrid-cloud", label: "Hybrid cloud", description: "Connect private and public cloud environments and understand the planning needed for identity, networking, and moving data between them." },
  { id: "fundamentals", label: "Cloud fundamentals", description: "Learn what cloud computing means, why organizations use it, and how to distinguish service models from deployment models." },
  { id: "on-demand", label: "On-demand access", description: "Explore how cloud resources can be provisioned when needed, adjusted as demand changes, and billed based on usage." },
  { id: "responsibility", label: "Shared responsibility", description: "Understand which security and maintenance tasks belong to the provider and which remain with you—and how that changes between IaaS, PaaS, and SaaS." },
  { id: "security", label: "Security basics", description: "Build foundational habits for cloud accounts and data, including managing identities, limiting access, and understanding provider-versus-customer responsibilities." },
  { id: "cost", label: "Cost awareness", description: "Learn why cloud usage can grow into a bill and how to think about unused resources, capacity, budgets, and monitoring." }
];
const REVIEW_TARGETS = {
  "cloud-basics": ["what-is-cloud", "computing-as-a-service"],
  iaas: ["service-models", "iaas-control-over-virtual-infrastructure"],
  paas: ["service-models", "paas-focus-on-your-application"],
  saas: ["service-models", "saas-use-a-finished-application"],
  public: ["deployment-models", "public-cloud"],
  private: ["deployment-models", "private-cloud"],
  hybrid: ["deployment-models", "hybrid-cloud"],
  "shared-responsibility": ["cloud-decisions", "security-is-shared"],
  "Service models": ["service-models", "one-stack-different-responsibility-lines"],
  "Deployment models": ["deployment-models", "choose-based-on-requirements"],
  "Cloud fundamentals": ["what-is-cloud", "computing-as-a-service"],
  "Cloud decisions": ["cloud-decisions", "keep-an-eye-on-cost"]
};
const lessonSectionId = heading => heading.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const nextStep = () => {
  if (!data.pretest) return { href: "#/pretest", label: "Take the 8-question pre-test" };
  if (!currentQuiz(data.pretest)) return { href: "#/pretest/current", label: "Update your pre-test" };
  const l = LESSONS.find(l => !data.lessons[l.id]?.done);
  if (l) return { href: `#/lesson/${l.id}`, label: `Continue: ${l.title}` };
  if (SCENARIOS.some(s => !data.scenarios[s.id])) return { href: "#/scenarios", label: "Practice with scenarios" };
  if (!data.posttest || !currentQuiz(data.posttest)) return { href: data.posttest ? "#/posttest/current" : "#/posttest", label: data.posttest ? "Update your post-test" : "Take the post-test" };
  if (!data.reflection) return { href: "#/reflection", label: "Write your reflection" };
  return null;
};

/* ---------- shell ---------- */
function header() {
  const h = location.hash || "#/";
  const link = (href, text) => `<a href="${href}" ${h.startsWith(href) ? 'aria-current="page"' : ""}>${text}</a>`;
  $("#top").innerHTML = user ? `<div class="bar"><a class="brand" href="#/">Cloud Basics</a>
    <nav aria-label="Main">${link("#/dashboard", "Dashboard")}${link("#/pretest", "Pre-test")}${link("#/lesson", "Lessons")}${link("#/scenarios", "Scenarios")}${link("#/posttest", "Post-test")}${link("#/landscape", "Cloud landscape")}${link("#/reflection", "Reflection")}${link("#/privacy", "Privacy")}${isAdmin ? link("#/admin", "Admin") : ""}</nav>
    <button class="ghost" id="out">Sign out</button></div>` : `<div class="bar"><span class="brand">Cloud Basics</span></div>`;
  $("#out")?.addEventListener("click", () => signOut(auth));
}

/* ---------- stack diagram ---------- */
function stackHTML(model) {
  const n = STACK.youManage[model];
  return `<ul class="stack" aria-label="${model} responsibility stack">${STACK.layers.map((l, i) =>
    `<li class="${i < n ? "you" : "prov"}"><span>${l}</span><b>${i < n ? "You manage" : "Provider manages"}</b></li>`).join("")}</ul>`;
}

/* ---------- multiple choice ---------- */
function mcq(el, id, q, saved, cb, opts = {}) {
  const name = `q-${id}`;
  el.innerHTML = `<fieldset><legend>${esc(q.q || q.text)}</legend>${q.options.map((o, i) =>
    `<label class="opt"><input type="radio" name="${name}" value="${i}" ${saved && saved.choice === i ? "checked" : ""}><span>${esc(o)}</span></label>`).join("")}</fieldset>
    ${opts.reason ? `<div class="reasoning-criteria"><b>Use the same two criteria for every scenario:</b><ol>${SCENARIO_REASONING_CRITERIA.map((criterion, index) => `<li><b>${esc(criterion.label)}:</b> ${esc(criterion.question)}</li>`).join("")}</ol></div>
    <label class="reason">Which clue in the scenario decided it? <span class="hint">(explain in at least four words)</span><textarea rows="2" aria-describedby="reason-help-${id}">${esc(saved?.reasoning || "")}</textarea><span class="hint" id="reason-help-${id}">After you check your answer, your response gets a 0–2 keyword-cue score against these criteria.</span></label>` : ""}
    <button class="btn">${saved ? "Check again" : "Check answer"}</button><div class="fb" aria-live="polite"></div>`;
  const fb = el.querySelector(".fb");
  const normalizeReasoning = text => ` ${String(text).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;
  const hasCue = (text, cues) => cues.some(cue => text.includes(normalizeReasoning(cue)));
  const reasoningLinks = ["because", "so", "since", "therefore", "thus", "which means", "that means", "which is why", "as a result", "allows", "lets", "provides", "requires", "helps", "gives", "supports", "handles", "addresses", "combines", "indicates", "stops"];
  const show = (c, correct, reason = "") => {
    fb.className = "fb " + (correct ? "ok" : "bad");
    let reasoningFeedback = "";
    if (opts.reason) {
      const normalizedReason = normalizeReasoning(reason);
      const evidenceMet = hasCue(normalizedReason, q.reasoningEvidence || []);
      const results = [
        evidenceMet,
        evidenceMet && hasCue(normalizedReason, q.reasoningOptionKeywords?.[c] || []) && hasCue(normalizedReason, reasoningLinks)
      ];
      const matched = results.filter(Boolean).length;
      reasoningFeedback = `<section class="reason-feedback"><p><b>Reasoning score: ${matched}/2 criteria met</b></p>
        <ol aria-label="Reasoning criteria results">${results.map((met, index) => `<li class="${met ? "criterion-matched" : "criterion-missing"}"><label class="reasoning-check"><input type="checkbox" disabled ${met ? "checked" : ""}><span><b>${esc(SCENARIO_REASONING_CRITERIA[index].label)}:</b> ${met ? "Met" : "Not met yet"} — ${esc(SCENARIO_REASONING_CRITERIA[index].question)}</span></label></li>`).join("")}</ol>
        <p class="hint">This local score checks scenario-detail words, your selected option, and reasoning-link words. It cannot judge meaning or use AI; different wording may not be recognized.</p>
        <p><b>Example reasoning:</b> ${esc(q.exampleReasoning || q.why)}</p></section>`;
    }
    fb.innerHTML = (correct
      ? `<b>Correct.</b> ${esc(q.options[q.answer])} is the best answer. <b>Why:</b> ${esc(q.why)}`
      : `<b>Not quite.</b> You chose ${esc(q.options[c])}. ${esc(q.miss || "")} The best answer is ${esc(q.options[q.answer])}. <b>Why:</b> ${esc(q.why)}`)
      + (opts.reason ? `<p><b>Your reasoning:</b> ${esc(reason || "No reasoning entered.")}</p>${reasoningFeedback}` : "");
  };
  if (saved) show(saved.choice, saved.choice === q.answer, saved.reasoning || "");
  el.querySelector("button").addEventListener("click", async e => {
    const sel = el.querySelector(`input[name="${name}"]:checked`);
    if (!sel) { fb.className = "fb bad"; fb.textContent = "Select an answer first."; return; }
    const reason = el.querySelector("textarea")?.value.trim() || "";
    if (opts.reason && reason.split(/\s+/).filter(Boolean).length < 4) {
      fb.className = "fb bad";
      fb.textContent = "Add at least four words explaining which scenario clue led to your answer.";
      el.querySelector("textarea").focus();
      return;
    }
    const c = +sel.value, correct = c === q.answer;
    show(c, correct, reason);
    e.target.disabled = true;
    try { await cb(c, correct, reason); } finally { e.target.disabled = false; e.target.textContent = "Check again"; }
  });
}

/* ---------- views ---------- */
function authView(mode = "signin") {
  const up = mode === "signup";
  view(`<section class="auth-layout">
    <div class="auth-story">
      <h1>Cloud-Computing Concepts, Made Clear.</h1>
      <p class="auth-intro">Build a solid foundation in how cloud services work, who manages what, and how to choose the right model.</p>
      <div class="auth-topics" id="auth-topics" aria-label="Course topics">
        ${COURSE_TOPICS.map(t => `<span class="topic-bubble-wrap"><button type="button" class="topic-bubble" aria-describedby="topic-tip-${t.id}" aria-expanded="false" data-topic="${t.id}">${t.label}</button><span class="topic-tip" role="tooltip" id="topic-tip-${t.id}"><strong>${t.label}</strong><br>${t.description}</span></span>`).join("")}
      </div>
    </div>
    <form id="auth" class="auth-card" novalidate>
      <h2>${up ? "Create your account" : "Sign in to continue"}</h2>
      <p class="hint">${up ? "Save your learning progress and return anytime." : "Your lessons and progress are saved to your account."}</p>
    ${configured ? "" : `<p class="fb bad">Firebase is not configured yet. Add your keys to firebase-config.js.</p>`}
    ${up ? `<label>First name<input type="text" name="firstName" autocomplete="given-name" placeholder="First name" required></label>
    <label>Last name<input type="text" name="lastName" autocomplete="family-name" placeholder="Last name" required></label>` : ""}
    <label>Email address<input type="email" name="email" autocomplete="email" placeholder="you@example.com" required></label>
    <label>Password<input type="password" name="pw" autocomplete="${up ? "new-password" : "current-password"}" minlength="${up ? "8" : "6"}" placeholder="${up ? "8+ characters and one symbol" : "Enter your password"}" required></label>
    <div class="fb bad" id="err" aria-live="polite" hidden></div>
    <button class="btn auth-submit">${up ? "Create account" : "Sign in"} <span aria-hidden="true">→</span></button>
    <p class="auth-alt">${up ? `Already have an account? <a href="#/signin">Sign in</a>` : `New to Cloud Basics? <a href="#/signup">Create an account</a>`}</p>
    ${up ? "" : `<p class="auth-reset"><a href="#" id="reset">Forgot your password?</a></p>`}
    <p class="auth-footnote">Free, self-paced learning · Progress saved securely · <a href="#/privacy">Privacy &amp; data use</a></p>
    </form>
    <footer class="auth-credit"><span>Final Project · CS6460</span><span aria-hidden="true">·</span><span>Created by <strong>Carlon Brown</strong></span><span aria-hidden="true">·</span><a href="mailto:cbrown420@gatech.edu">cbrown420@gatech.edu</a></footer>
  </section>`);
  const topics = $("#auth-topics");
  topics.addEventListener("click", e => {
    const selected = e.target.closest(".topic-bubble");
    if (!selected) return;
    const shouldOpen = selected.getAttribute("aria-expanded") !== "true";
    topics.querySelectorAll(".topic-bubble").forEach(button => {
      button.setAttribute("aria-expanded", button === selected && shouldOpen ? "true" : "false");
    });
  });
  topics.addEventListener("keydown", e => {
    if (e.key !== "Escape") return;
    topics.querySelectorAll('.topic-bubble[aria-expanded="true"]').forEach(button => button.setAttribute("aria-expanded", "false"));
  });
  const err = m => { const e = $("#err"); e.textContent = m; e.hidden = false; };
  const msg = c => ({ "auth/invalid-credential": "That email and password do not match.", "auth/email-already-in-use": "An account with that email already exists. Sign in instead.", "auth/weak-password": "Use at least 8 characters and at least one special character.", "auth/invalid-email": "Enter a valid email address.", "auth/missing-password": "Enter your password." }[c] || "Something went wrong. Try again.");
  $("#auth").addEventListener("submit", async e => {
    e.preventDefault();
    const f = new FormData(e.target), email = f.get("email").trim(), pw = f.get("pw");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return err("Enter a valid email address with a domain ending, such as name@example.com.");
    if (up && pw.length < 8) return err("Use a password with at least 8 characters.");
    if (up && !/[\p{P}\p{S}]/u.test(pw)) return err("Add at least one special character to your password.");
    try {
      if (up) {
        const firstName = f.get("firstName").trim(), lastName = f.get("lastName").trim();
        const credential = await createUserWithEmailAndPassword(auth, email, pw);
        await updateProfile(credential.user, { displayName: `${firstName} ${lastName}` });
        user = credential.user;
        route();
      } else {
        await signInWithEmailAndPassword(auth, email, pw);
      }
    }
    catch (x) { err(msg(x.code)); }
  });
  $("#reset")?.addEventListener("click", async e => {
    e.preventDefault();
    const email = $("#auth").email.value.trim();
    if (!email) return err("Enter your email above, then select Reset password.");
    try { await sendPasswordResetEmail(auth, email); err("Reset link sent. Check your inbox."); } catch { err("Could not send a reset link to that address."); }
  });
}

function dashboardView() {
  const firstName = user.displayName?.trim().split(/\s+/)[0];
  const lessonsDone = LESSONS.filter(l => data.lessons[l.id]?.done).length;
  const answered = SCENARIOS.filter(s => data.scenarios[s.id]);
  const right = answered.filter(s => data.scenarios[s.id].choice === s.answer).length;
  const pre = score(data.pretest), post = score(data.posttest);
  const preTotal = data.pretest?.quizLength || PRETEST_QUIZ.length, postTotal = data.posttest?.quizLength || POSTTEST_QUIZ.length;
  const comparable = currentQuiz(data.pretest) && currentQuiz(data.posttest);
  const wrong = new Map();
  const flagForReview = (concept, label) => {
    const target = REVIEW_TARGETS[concept];
    if (target) wrong.set(`${target[0]}:${target[1]}`, { label, target });
  };
  const reviewAttempt = [...attemptsFor("pretest"), ...attemptsFor("posttest")]
    .filter(attempt => currentQuiz(attempt))
    .sort((a, b) => Number(b.at || 0) - Number(a.at || 0))[0];
  const t = reviewAttempt || data.posttest || data.pretest;
  if (reviewAttempt) {
    const quiz = quizFor(reviewAttempt.kind);
    quiz.forEach((question, index) => {
      if (reviewAttempt.answers[index] !== question.answer) flagForReview(question.concept, question.conceptLabel);
    });
  }
  SCENARIOS.forEach(s => {
    const a = data.scenarios[s.id];
    if (a && a.choice !== s.answer) flagForReview(s.concept, s.concept);
  });
  const n = nextStep();
  const stepsDone = Number(currentQuiz(data.pretest)) + lessonsDone + answered.length + Number(currentQuiz(data.posttest)) + Number(Boolean(data.reflection));
  const stepsTotal = LESSONS.length + SCENARIOS.length + 3;
  const progress = pct(stepsDone, stepsTotal);
  const journeyCurrent = !currentQuiz(data.pretest) ? 0
    : lessonsDone < LESSONS.length ? 1
      : answered.length < SCENARIOS.length ? 2
        : !currentQuiz(data.posttest) ? 3 : 4;
  const journey = [
    { label: "Before", href: "#/pretest", complete: currentQuiz(data.pretest) },
    { label: "During", href: "#/lesson", complete: lessonsDone === LESSONS.length },
    { label: "Practice", href: "#/scenarios", complete: answered.length === SCENARIOS.length },
    { label: "After", href: "#/posttest", complete: currentQuiz(data.posttest) },
    { label: "Reflection", href: "#/reflection", complete: Boolean(data.reflection) }
  ];
  view(`<section class="dashboard-page">
    <div class="dashboard-welcome">
      <div><p class="eyebrow">Your learning space</p><h1>Welcome back${firstName ? `, ${esc(firstName)}` : ""}</h1><p class="dashboard-email">${esc(user.email)} <span>·</span> Your progress saves automatically</p></div>
      <div class="dashboard-progress"><div class="row"><span>Course progress</span><b>${progress}%</b></div><progress aria-label="Course progress" max="${stepsTotal}" value="${stepsDone}"></progress><span class="hint">${stepsDone} of ${stepsTotal} activities complete</span></div>
    </div>
    <nav class="learning-journey" aria-label="Learning journey"><ol>${journey.map((step, index) => {
      const active = index === journeyCurrent;
      return `<li class="journey-step ${step.complete ? "complete" : ""} ${active ? "current" : ""}"><a href="${step.href}" ${active ? 'aria-current="step"' : ""}><span class="journey-marker" aria-hidden="true">${step.complete ? "✓" : index + 1}</span><span>${step.label}</span>${active ? `<small>${step.complete ? "Completed" : "Current step"}</small>` : ""}</a></li>`;
    }).join("")}</ol></nav>
    <section class="dashboard-next">
      <div class="next-copy"><p class="eyebrow">${n ? "Up next" : "Course complete"}</p><h2>${n ? "Your next step is ready." : "You made it through the course."}</h2><p>${n ? "Continue from the next incomplete activity in your learning path." : "Review your progress and see how your understanding changed."}</p></div>
      ${n ? `<a class="btn dashboard-cta" href="${n.href}">${esc(n.label)} <span aria-hidden="true">→</span></a>` : `<span class="tag done">All activities complete</span>`}
    </section>
    <div class="dashboard-section-heading"><div><p class="eyebrow">At a glance</p><h2>Your progress</h2></div><span class="hint">A little progress adds up.</span></div>
    <div class="dashboard-stats">
      <section class="stat-card"><span class="stat-icon" aria-hidden="true">01</span><p class="stat-label">Starting quiz</p><p class="big-num">${pre === null ? "—" : `${pre}<span> / ${preTotal}</span>`}</p><p class="hint">${esc(attemptSummary("pretest"))}</p></section>
      <section class="stat-card"><span class="stat-icon" aria-hidden="true">02</span><p class="stat-label">Lessons</p><p class="big-num">${lessonsDone}<span> / ${LESSONS.length}</span></p><progress aria-label="Lessons completed" max="${LESSONS.length}" value="${lessonsDone}"></progress><p class="hint">${lessonsDone === LESSONS.length ? "All lessons complete" : "Build your cloud foundation"}</p></section>
      <section class="stat-card"><span class="stat-icon" aria-hidden="true">03</span><p class="stat-label">Scenarios</p><p class="big-num">${answered.length}<span> / ${SCENARIOS.length}</span></p><p class="hint">${right} answered correctly</p></section>
      <section class="stat-card"><span class="stat-icon" aria-hidden="true">04</span><p class="stat-label">Final quiz</p><p class="big-num">${post === null ? "—" : `${post}<span> / ${postTotal}</span>`}</p><p class="hint">${esc(attemptSummary("posttest"))}</p></section>
    </div>
    ${pre !== null && post !== null ? comparable
      ? `<section class="dashboard-panel comparison-panel"><div><p class="eyebrow">Your growth</p><h2>Before and after</h2><p>Comparing your latest pre-test (${pre} / ${PRETEST_QUIZ.length}) and latest post-test (${post} / ${POSTTEST_QUIZ.length}): <b>${post - pre >= 0 ? "+" : ""}${post - pre} question${Math.abs(post - pre) === 1 ? "" : "s"} (${post - pre >= 0 ? "+" : ""}${pct(post, POSTTEST_QUIZ.length) - pct(pre, PRETEST_QUIZ.length)} percentage points).</b></p></div>
        <div><ul class="topic-results">${QUIZ_PAIRS.map(pair => {
          const before = data.pretest.answers[pair.pretestIndex] === pair.pretest.answer;
          const after = data.posttest.answers[pair.posttestIndex] === pair.posttest.answer;
          return `<li><span>${esc(pair.conceptLabel)}</span><span class="topic-change ${after ? "topic-correct" : ""}">${before ? "✓" : "–"} <span aria-hidden="true">→</span> ${after ? "✓" : "–"}</span></li>`;
        }).join("")}</ul><details class="comparison-explainer"><summary>How to interpret this comparison</summary><p>The quizzes cover the same topics at matched introductory difficulty, but use different questions. This eight-question comparison is a small snapshot, not a validated test or a grade. A score change shows a difference in these attempts; it cannot by itself prove the course caused that change. Guessing, timing, and retakes can affect results.</p><p>This compares your latest pre-test with your latest post-test, which may not have been taken in that order. For a fresh before-and-after comparison, take a new pre-test first, then a new post-test.</p></details></div></section>`
      : `<section class="dashboard-panel"><p class="eyebrow">Your growth</p><h2>Before and after</h2><p>Both scores are saved, but they use different quiz versions, so a direct comparison would not be reliable. Use the current-version pre-test and post-test links to create a matched comparison; earlier scores are preserved.</p></section>` : ""}
    <section class="dashboard-panel retake-panel"><div><p class="eyebrow">Keep practicing</p><h2>Take a new assessment</h2><p class="hint">Every attempt is saved. Your latest score is compared with your previous attempt, and your latest pre-test and post-test are compared above.</p></div><div class="retake-actions"><a class="btn" href="#/pretest/current">Take a new pre-test</a><a class="btn" href="#/posttest/current">Take a new post-test</a></div></section>
    ${attemptHistoryHTML()}
    <section class="dashboard-panel review-panel"><div><p class="eyebrow">Keep building</p><h2>Worth reviewing</h2><p class="hint">${wrong.size ? "Choose a topic to reopen its lesson section." : "Topics you miss on a quiz or scenario will appear here as links to the lesson."}</p></div>${wrong.size ? `<ul>${[...wrong.values()].map(({ label, target }) => `<li><a href="#/lesson/${target[0]}/section/${target[1]}" aria-label="Review ${esc(label)} in its lesson section"><span>${esc(label)}</span><span class="review-link-action">Review lesson <span aria-hidden="true">→</span></span></a></li>`).join("")}</ul>` : `<p>${t || answered.length ? "Nothing flagged right now. Nice work." : "Topics you miss will show up here."}</p>`}</section>
  </section>`);
}

function privacyView() {
  view(`<article class="privacy-page">
    <p class="eyebrow">Cloud Basics · Data use</p>
    <h1>Privacy and course data</h1>
    <p class="lede">This page explains what this learning project stores and who may access it. It is a project transparency notice, not a formal legal privacy policy.</p>
    <section class="dashboard-panel"><h2>What is stored</h2><p>Firebase Authentication manages your sign-in account, including the name you provide when signing up. The course does not store your password in its Firestore progress records. Firestore may store your email, latest pre-test and post-test scores and answers, assessment attempt history, lesson completion, scenario choices and written reasoning, reflection text and ratings, and timestamps.</p></section>
    <section class="dashboard-panel"><h2>Who can access your course records</h2><p>The application is designed so a signed-in learner can read their own progress. When the rules in <code>firestore.rules</code> are published to the Firebase project, enabled admins can also read learner records for course administration; other learners are denied access by those rules. The project owner manages the Firebase project and admin access.</p></section>
    <section class="dashboard-panel"><h2>Retention and sensitive information</h2><p>Course records are retained in the Firebase project until the project owner removes them. The site does not currently provide a self-service download or delete control. Avoid entering sensitive personal details in answers or reflections. For a class activity, follow your instructor's guidance on voluntary participation and data handling.</p></section>
    <section class="dashboard-panel"><h2>Questions or a data-removal request?</h2><p>Contact the project owner at <a href="mailto:cbrown420@gatech.edu">cbrown420@gatech.edu</a>. Do not send your password or include sensitive information in email.</p></section>
    <div class="retake-actions">${user ? `<a class="btn" href="#/dashboard">Back to dashboard</a>` : `<a class="btn" href="#/signup">Create an account</a><a class="text-link" href="#/signin">Sign in</a>`}</div>
  </article>`);
}

async function adminView() {
  if (!isAdmin) {
    view(`<section class="dashboard-page"><h1>Admin access required</h1><p class="lede">This account is not authorized to view learner records.</p><a class="btn" href="#/dashboard">Return to dashboard</a></section>`);
    return;
  }

  view(`<section class="dashboard-page"><p class="eyebrow">Restricted area</p><h1>Admin learner overview</h1><p class="lede">Read-only view of learner records and progress. These records can contain personal reflections; only access them for authorized course administration.</p><p id="admin-status" class="hint" role="status">Loading learner records…</p><div id="admin-records"></div></section>`);
  try {
    const snapshot = await getDocs(collection(db, "users"));
    const records = await Promise.all(snapshot.docs.map(async s => {
      const value = s.data();
      let attempts = [];
      try {
        const attemptsSnap = await getDocs(query(
          collection(db, "users", s.id, "quizAttempts"),
          orderBy("at", "desc"),
          limit(100)
        ));
        attempts = attemptsSnap.docs.map(attempt => ({ id: attempt.id, ...attempt.data() }));
      } catch (error) {
        console.error(`Could not load quiz attempts for ${s.id}.`, error);
      }
      return { id: s.id, value, attempts };
    }));
    const list = $("#admin-records");
    if (!list) return;
    if (!records.length) {
      $("#admin-status").textContent = "No learner accounts have saved course data yet.";
      return;
    }
    $("#admin-status").textContent = `${records.length} learner record${records.length === 1 ? "" : "s"}`;
    list.innerHTML = records.map(({ id, value, attempts }) => {
      const timestampValue = at => {
        if (at?.toMillis) return at.toMillis();
        if (at?.seconds) return at.seconds * 1000;
        return Number(at) || 0;
      };
      const formatDate = at => timestampValue(at)
        ? new Date(timestampValue(at)).toLocaleString()
        : "Date unavailable";
      const legacyAttempts = kind => [
        ...(Array.isArray(value[`${kind}History`]) ? value[`${kind}History`] : []),
        ...(value[kind] ? [value[kind]] : [])
      ].map((attempt, index) => ({ id: `legacy-${kind}-${index}`, ...attempt, kind }));
      const allAttempts = [...attempts];
      for (const kind of ["pretest", "posttest"]) {
        for (const legacy of legacyAttempts(kind)) {
          if (!allAttempts.some(attempt =>
            attempt.kind === kind
            && attempt.at && timestampValue(attempt.at) === timestampValue(legacy.at)
            && attempt.score === legacy.score
          )) allAttempts.push(legacy);
        }
      }
      allAttempts.sort((a, b) => timestampValue(b.at) - timestampValue(a.at));

      const groupedAttempts = kind => allAttempts
        .filter(attempt => attempt.kind === kind)
        .sort((a, b) => timestampValue(b.at) - timestampValue(a.at));
      const latestPre = groupedAttempts("pretest")[0] || value.pretest;
      const latestPost = groupedAttempts("posttest")[0] || value.posttest;
      const lessonCount = LESSONS.filter(l => value.lessons?.[l.id]?.done).length;
      const scenarioCount = SCENARIOS.filter(s => value.scenarios?.[s.id]).length;
      const preTotal = latestPre?.quizLength || PRETEST_QUIZ.length;
      const postTotal = latestPost?.quizLength || POSTTEST_QUIZ.length;

      const canCompare = latestPre?.quizVersion === QUIZ_VERSION
        && latestPost?.quizVersion === QUIZ_VERSION
        && Array.isArray(latestPre.answers)
        && Array.isArray(latestPost.answers);
      const difference = canCompare ? latestPost.score - latestPre.score : null;
      const growthLabel = difference === null
        ? "Comparison unavailable"
        : difference > 0
          ? `Improved by ${difference}`
          : difference < 0
            ? `Declined by ${Math.abs(difference)}`
            : "No overall change";
      const trendLabel = kind => {
        const kindAttempts = groupedAttempts(kind);
        if (kindAttempts.length < 2) return "Not enough attempts";
        const latest = kindAttempts[0], previous = kindAttempts[1];
        if (latest.quizVersion !== previous.quizVersion || latest.quizLength !== previous.quizLength) {
          return "Different quiz versions";
        }
        const change = latest.score - previous.score;
        if (change > 0) return `Improving (+${change})`;
        if (change < 0) return `Declining (${change})`;
        return "Holding steady";
      };

      const attemptRows = allAttempts.map((attempt, index) => {
        const kindAttempts = groupedAttempts(attempt.kind);
        const kindIndex = kindAttempts.indexOf(attempt);
        const previous = kindAttempts[kindIndex + 1];
        let change = "No prior loaded";
        if (previous) {
          const comparable = attempt.quizVersion === previous.quizVersion
            && attempt.quizLength === previous.quizLength;
          change = comparable
            ? `${signedChange(attempt.score - previous.score)} vs. prior`
            : "Version changed";
        }
        const label = attempt.kind === "pretest" ? "Pre-test" : "Post-test";
        return `<tr><td>${label}</td><td>${esc(formatDate(attempt.at))}</td><td>${esc(attempt.score)} / ${esc(attempt.quizLength || 0)}</td><td>${esc(change)}</td></tr>`;
      }).join("");

      const topicRows = canCompare ? QUIZ_PAIRS.map(pair => {
        const before = latestPre.answers[pair.pretestIndex] === pair.pretest.answer;
        const after = latestPost.answers[pair.posttestIndex] === pair.posttest.answer;
        let status = "Stayed incorrect";
        if (!before && after) status = "Improved";
        else if (before && after) status = "Stayed correct";
        else if (before && !after) status = "Declined";
        return `<tr><td>${esc(pair.conceptLabel)}</td><td>${before ? "Correct" : "Incorrect"}</td><td>${after ? "Correct" : "Incorrect"}</td><td><b>${status}</b></td></tr>`;
      }).join("") : "";

      const scenarioRows = SCENARIOS.map(scenario => {
        const saved = value.scenarios?.[scenario.id];
        if (!saved) return "";
        const choice = Number.isInteger(saved.choice) ? scenario.options[saved.choice] : "No choice";
        return `<tr><td>${esc(scenario.id)} · ${esc(scenario.concept)}</td><td>${esc(choice)}</td><td>${saved.correct ? "Correct" : "Incorrect"}</td><td>${esc(saved.reasoning || "No reasoning saved")}</td></tr>`;
      }).filter(Boolean).join("");

      const reflection = value.reflection;
      const reflectionHTML = reflection
        ? `<section class="admin-detail-section admin-reflection"><p class="eyebrow">Reflection</p><h2>Learner reflection</h2><p class="hint">Saved ${esc(formatDate(reflection.at))}</p><div class="reflection-grid"><div><h3>What they understand better</h3><p>${esc(reflection.learned || "Not answered")}</p></div><div><h3>What is still unclear</h3><p>${esc(reflection.confusing || "Not answered")}</p></div></div><ul class="reflection-ratings"><li>Clarity: <b>${esc(reflection.clarity || "—")} / 5</b></li><li>Feedback: <b>${esc(reflection.feedback || "—")} / 5</b></li><li>Navigation: <b>${esc(reflection.navigation || "—")} / 5</b></li><li>Dashboard: <b>${esc(reflection.dashboard || "—")} / 5</b></li></ul></section>`
        : `<section class="admin-detail-section admin-reflection"><p class="eyebrow">Reflection</p><h2>No reflection saved</h2><p class="hint">This learner has not submitted the reflection form.</p></section>`;

      const reflectionSummary = reflection
        ? reflection.learned
          ? `Saved · ${reflection.learned.slice(0, 72)}${reflection.learned.length > 72 ? "…" : ""}`
          : "Saved · no text entered"
        : "Not yet";

      const completedLessons = LESSONS.filter(l => value.lessons?.[l.id]?.done);
      const lessonHTML = LESSONS.map(l => {
        const saved = value.lessons?.[l.id];
        return `<li class="${saved?.done ? "done" : ""}"><span>${saved?.done ? "✓" : "–"}</span> ${esc(l.title)}</li>`;
      }).join("");

      return `<details class="admin-record">
        <summary>
          <span class="admin-learner">${esc(value.email || "Email not recorded")}<small>${esc(id)}</small></span>
          <span>Pre-test <b>${latestPre ? `${esc(latestPre.score)} / ${preTotal}` : "—"}</b></span>
          <span>Post-test <b>${latestPost ? `${esc(latestPost.score)} / ${postTotal}` : "—"}</b></span>
          <span>Growth <b>${difference === null ? "—" : `${difference >= 0 ? "+" : ""}${difference}`}</b></span>
          <span>Lessons <b>${lessonCount} / ${LESSONS.length}</b></span>
          <span>Scenarios <b>${scenarioCount} / ${SCENARIOS.length}</b></span>
          <span>Reflection <b>${esc(reflectionSummary)}</b></span>
        </summary>
        <div class="admin-detail">
          ${reflectionHTML}
          <section class="admin-detail-section admin-growth">
            <div><p class="eyebrow">Before and after</p><h2>${growthLabel}</h2>
              ${canCompare
                ? `<p>Latest pre-test: ${esc(latestPre.score)} / ${preTotal}. Latest post-test: ${esc(latestPost.score)} / ${postTotal}.</p>`
                : `<p>Both current quizzes are needed for a reliable before-and-after comparison. Scores and previous quiz versions are preserved.</p>`}
            </div>
            ${topicRows ? `<div class="attempt-table-wrap"><table><thead><tr><th>Topic</th><th>Before</th><th>After</th><th>Change</th></tr></thead><tbody>${topicRows}</tbody></table></div>` : ""}
          </section>
          <section class="admin-detail-section">
            <p class="eyebrow">Assessment trends</p>
            <h2>Test attempts and improvement</h2>
            <p class="admin-trends"><span>Pre-test: <b>${esc(trendLabel("pretest"))}</b></span><span>Post-test: <b>${esc(trendLabel("posttest"))}</b></span></p>
            ${attemptRows
              ? `<div class="attempt-table-wrap"><table><thead><tr><th>Test</th><th>Date</th><th>Score</th><th>Change</th></tr></thead><tbody>${attemptRows}</tbody></table></div>`
              : `<p class="hint">No quiz attempts saved yet.</p>`}
          </section>
          <section class="admin-detail-section">
            <p class="eyebrow">Scenario practice</p><h2>Choices and reasoning</h2>
            ${scenarioRows
              ? `<div class="attempt-table-wrap"><table><thead><tr><th>Scenario</th><th>Learner choice</th><th>Result</th><th>Reasoning</th></tr></thead><tbody>${scenarioRows}</tbody></table></div>`
              : `<p class="hint">No scenario answers saved yet.</p>`}
          </section>
          <section class="admin-detail-section">
            <p class="eyebrow">Lessons</p><h2>${completedLessons.length} of ${LESSONS.length} completed</h2>
            <ul class="admin-lessons">${lessonHTML}</ul>
          </section>
          <details class="admin-detail-section admin-raw"><summary>Saved learner record (JSON)</summary><pre>${esc(JSON.stringify(value, null, 2))}</pre></details>
        </div>
      </details>`;
    }).join("");
  } catch (error) {
    console.error("Could not load admin learner records.", error);
    const status = $("#admin-status");
    if (status) {
      status.className = "fb bad";
      status.textContent = "Could not load learner records. Confirm this account has admin access and that the latest Firestore rules are published.";
    }
  }
}

function lessonIndex() {
  view(`<h1>Lessons</h1><p class="lede">Follow this path from cloud fundamentals through service models, deployment choices, and responsible cloud decisions. Each lesson ends with a quick understanding check.</p><ol class="list">${LESSONS.map(l =>
    `<li class="card row"><div><h2><a href="#/lesson/${l.id}">${esc(l.title)}</a></h2><p class="hint">About ${l.minutes} minutes</p></div><span class="tag ${data.lessons[l.id]?.done ? "done" : ""}">${data.lessons[l.id]?.done ? "Complete" : "Not started"}</span></li>`).join("")}</ol>`);
}

function lessonView(id, sectionId = null) {
  const L = LESSONS.find(l => l.id === id); if (!L) return lessonIndex();
  const st = data.lessons[id] || {}, i = LESSONS.indexOf(L), nxt = LESSONS[i + 1];
  view(`<article class="lesson"><h1>${esc(L.title)}</h1><p class="hint">About ${L.minutes} minutes</p>${referencesHTML(L.sourceIds, "Lesson content is original instructional writing based on these references.")}${L.objectives?.length ? `<section class="card"><h2>By the end, you can</h2><ul>${L.objectives.map(o => `<li>${esc(o)}</li>`).join("")}</ul></section>` : ""}${L.body.map(b => b.stack
    ? `<div class="explorer"><p class="hint">Compare who manages each layer. Gold indicates customer-managed work; blue indicates provider-managed work.</p><div role="tablist" aria-label="Service model">${["IaaS", "PaaS", "SaaS"].map((m, k) => `<button type="button" role="tab" class="seg" id="tab-${m}" data-m="${m}" aria-controls="stackview" aria-selected="${k === 0}" tabindex="${k === 0 ? 0 : -1}">${m}</button>`).join("")}</div><div id="stackview" role="tabpanel" tabindex="0" aria-labelledby="tab-IaaS"></div><p id="stacknote"></p></div>`
    : `<h2 id="${lessonSectionId(b.h)}" tabindex="-1">${esc(b.h)}</h2><p>${esc(b.p)}</p>`).join("")}
    <section class="card check"><h2>Check your understanding</h2><div id="chk"></div></section>
    <div class="row"><a href="#/lesson">All lessons</a>${nxt ? `<a class="btn" href="#/lesson/${nxt.id}">Next lesson</a>` : `<a class="btn" href="#/scenarios">Go to scenarios</a>`}</div></article>`);
  const draw = m => {
    $("#stackview").innerHTML = stackHTML(m);
    $("#stackview").setAttribute("aria-labelledby", `tab-${m}`);
    $("#stacknote").textContent = STACK.notes[m];
    document.querySelectorAll(".seg").forEach(button => {
      const selected = button.dataset.m === m;
      button.setAttribute("aria-selected", selected);
      button.tabIndex = selected ? 0 : -1;
    });
  };
  if ($(".seg")) {
    draw("IaaS");
    const tabs = [...document.querySelectorAll(".seg")];
    tabs.forEach((button, index) => {
      button.onclick = () => draw(button.dataset.m);
      button.onkeydown = event => {
        const nextIndex = event.key === "ArrowRight" ? (index + 1) % tabs.length
          : event.key === "ArrowLeft" ? (index - 1 + tabs.length) % tabs.length
            : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : -1;
        if (nextIndex < 0) return;
        event.preventDefault();
        tabs[nextIndex].focus();
        draw(tabs[nextIndex].dataset.m);
      };
    });
  }
  if (sectionId) requestAnimationFrame(() => {
    const section = document.getElementById(sectionId);
    if (!section) return;
    section.focus({ preventScroll: true });
    section.scrollIntoView({
      block: "start",
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth"
    });
  });
  mcq($("#chk"), id, L.check, st.check, (c, ok) => save({ lessons: { [id]: { done: ok, check: { choice: c, correct: ok } } } }));
}

function scenariosView() {
  view(`<h1>Scenario practice</h1><p class="lede">Read the situation, pick the best fit, and say why. Feedback appears right away.</p>${referencesHTML(["nist", "aws-models", "shared-responsibility", "google-cloud"], "Scenarios are original practice situations written for this course. The references support the cloud concepts used to build the questions; scenario wording is not copied from these sources.")}${SCENARIOS.map((s, i) =>
    `<section class="card"><h2>Scenario ${i + 1}</h2><div id="${s.id}"></div></section>`).join("")}<a class="btn" href="#/posttest">Continue to the post-test</a>`);
  SCENARIOS.forEach(s => mcq($("#" + s.id), s.id, s, data.scenarios[s.id], (c, ok, r) => save({ scenarios: { [s.id]: { choice: c, correct: ok, reasoning: r } } }), { reason: true }));
}

function sourceLinksHTML() {
  return sourceLinksHTMLFor(COURSE_SOURCES);
}

function referencesHTML(sourceIds, note) {
  const sources = COURSE_SOURCES.filter(source => sourceIds.includes(source.id));
  return `<aside class="content-references" aria-label="References"><h2>References</h2>${note ? `<p>${esc(note)}</p>` : ""}<ul class="source-list">${sourceLinksHTMLFor(sources)}</ul></aside>`;
}

function sourceLinksHTMLFor(sources) {
  return sources.map(source => `<li><a href="${esc(source.url)}" target="_blank" rel="noopener noreferrer">${esc(source.title)}</a> <span class="hint">— ${esc(source.organization)}</span><small>${esc(source.use)}</small></li>`).join("");
}

function landscapeView() {
  view(`<article class="landscape-page">
    <p class="eyebrow">A map of cloud computing</p>
    <h1>Cloud providers, products, and models</h1>
    <p class="lede">Cloud computing is an ecosystem—not one company or one kind of product. This guide maps service models to illustrative vendors and products, then separates those from deployment models.</p>
    <aside class="landscape-note"><b>How to read this map:</b> examples are illustrative, not an exhaustive vendor list, endorsement, or market-share ranking. One company may offer products in several categories. Service models describe what the provider manages; deployment models describe how cloud environments are arranged.</aside>
    <section aria-labelledby="service-map-title">
      <div class="landscape-heading"><p class="eyebrow">Service models</p><h2 id="service-map-title">From more customer control to more provider management</h2></div>
      <div class="service-spectrum" aria-hidden="true"><span>Customer manages more</span><span class="spectrum-line"></span><span>Provider manages more</span></div>
      <div class="provider-grid">${CLOUD_LANDSCAPE.map((group, i) => `<section class="provider-card">
        <span class="provider-step">0${i + 1}</span><p class="eyebrow">${i === 0 ? "Infrastructure" : i === 1 ? "Application platform" : "Finished software"}</p>
        <h3>${esc(group.title)}</h3><p>${esc(group.description)}</p>
        <ul>${group.companies.map(c => `<li><span><b>${esc(c.name)}</b><small>${esc(c.example)}</small></span><a href="${esc(c.url)}" target="_blank" rel="noopener noreferrer" aria-label="Visit ${esc(c.name)} product information">↗</a></li>`).join("")}</ul>
      </section>`).join("")}</div>
    </section>
    <section class="deployment-section" aria-labelledby="deployment-map-title">
      <div class="landscape-heading"><p class="eyebrow">Deployment models</p><h2 id="deployment-map-title">Where and for whom cloud environments are arranged</h2></div>
      <div class="deployment-grid">
        <article class="deployment-card"><h3>Public cloud</h3><p>A provider offers services on infrastructure used by many customers, with their resources logically separated.</p></article>
        <article class="deployment-card"><h3>Private cloud</h3><p>A cloud environment is dedicated to one organization. It can be on the organization's premises or hosted elsewhere.</p></article>
        <article class="deployment-card"><h3>Hybrid cloud</h3><p>Connected private and public environments work together. Identity, network, and data integration need planning.</p></article>
        <article class="deployment-card"><h3>Multi-cloud</h3><p>An organization uses services from multiple cloud providers. It can overlap with hybrid cloud, but does not require a private cloud.</p></article>
      </div>
    </section>
    <section class="source-panel">
      <p class="eyebrow">References and question design</p><h2>Where the course content comes from</h2>
      <p>${esc(QUESTION_METHOD)}</p>
      <ul class="source-list">${sourceLinksHTML()}</ul>
      <p class="hint">Vendor product pages illustrate examples; they are not used to rank vendors. Cloud products and market positions change, so this page avoids presenting a live market-share ranking.</p>
    </section>
  </article>`);
}

function testView(kind, refresh = false) {
  const post = kind === "posttest", t = refresh ? null : data[kind], title = post ? "Post-test" : "Pre-test", quiz = quizFor(kind);
  if (t) {
    const oldVersion = !currentQuiz(t), previousTotal = t.quizLength || quiz.length;
    const changeMessage = attemptChangeMessage(kind);
    return view(`<h1>${title} result</h1><p class="big-num">${t.score} / ${oldVersion ? previousTotal : quiz.length}</p>
      ${changeMessage ? `<p class="lede">${esc(changeMessage)}</p>` : ""}
      ${post && data.pretest ? `<p class="lede">Your latest pre-test score was ${data.pretest.score} / ${data.pretest.quizLength || PRETEST_QUIZ.length}.</p>` : ""}
      ${oldVersion
        ? `<p class="lede">This result was recorded with an earlier version of the course, so its question-by-question explanations are no longer available. The saved score is preserved.</p><a class="btn" href="#/${kind}/current">Take the current ${title.toLowerCase()} (keep this earlier score)</a>`
        : `<p class="lede">${post ? "Here is your feedback for each question." : "This is your starting point. Feedback is shown now, after the starting score has been recorded."}</p>
          ${quiz.map((q, i) => {
            const correct = t.answers[i] === q.answer, picked = t.answers[i];
            return `<section class="card"><h2>${i + 1}. ${esc(q.q)}</h2><p class="fb ${correct ? "ok" : "bad"}"><b>${correct ? "Correct." : "Not quite."}</b> ${picked === null || picked === undefined ? "No answer selected. " : correct ? `Answer: ${esc(q.options[q.answer])}. ` : `Your answer: ${esc(q.options[picked])}. ${esc(q.miss || "")} Correct answer: ${esc(q.options[q.answer])}. `}<b>Why:</b> ${esc(q.why)}</p></section>`;
          }).join("")}`}
      <div class="retake-actions"><a class="btn" href="${post ? "#/reflection" : "#/lesson"}">${post ? "Write your reflection" : "Start the lessons"}</a><a class="btn secondary-btn" href="#/${kind}/current">Take a new ${post ? "post" : "pre"}-test</a><a class="text-link" href="#/dashboard">Back to dashboard</a></div>`);
  }
  view(`<h1>${title}</h1><p class="lede">${post ? "This matched quiz covers the same topics as the pre-test with different questions. Submit all answers to see explanations; this keeps feedback from influencing your remaining answers." : "Eight quick questions show what you know before the lessons. Guessing is fine. Submit all answers to see explanations, so feedback does not affect your starting-point score."}</p>
    <details class="source-note"><summary>How these questions were written and sourced</summary><p>${esc(QUESTION_METHOD)}</p><ul class="source-list">${sourceLinksHTML()}</ul></details>
    <form id="test">${quiz.map((q, i) => `<fieldset class="card"><legend>${i + 1}. ${esc(q.q)}</legend><p class="question-topic">Topic: ${esc(q.conceptLabel)}</p>${q.options.map((o, k) =>
      `<label class="opt"><input type="radio" name="q${i}" value="${k}"><span>${esc(o)}</span></label>`).join("")}</fieldset>`).join("")}
      <div class="fb bad" id="err" hidden></div><button class="btn">Submit ${title.toLowerCase()}</button></form>`);
  $("#test").addEventListener("submit", async e => {
    e.preventDefault();
    const answers = quiz.map((_, i) => { const r = e.target.querySelector(`input[name="q${i}"]:checked`); return r ? +r.value : null; });
    if (answers.includes(null)) { const er = $("#err"); er.hidden = false; er.textContent = "Answer every question before submitting."; return; }
    const sc = answers.filter((a, i) => a === quiz[i].answer).length;
    const previousAttempt = attemptsFor(kind)[0];
    const attempt = { score: sc, answers, quizVersion: QUIZ_VERSION, quizLength: quiz.length, at: Math.max(Date.now(), Number(previousAttempt?.at || 0) + 1) };
    const submit = e.target.querySelector("button");
    submit.disabled = true;
    submit.textContent = "Saving…";
    try {
      await saveQuizAttempt(kind, attempt);
      testView(kind);
    } catch {
      submit.disabled = false;
      submit.textContent = `Submit ${title.toLowerCase()}`;
    }
  });
}

function reflectionView() {
  const r = data.reflection || {};
  const sel = (n, label, v) => `<label>${label}<select name="${n}"><option value="">Choose</option>${[1, 2, 3, 4, 5].map(k => `<option ${v == k ? "selected" : ""}>${k}</option>`).join("")}</select></label>`;
  view(`<h1>Reflection</h1><p class="lede">${esc(REFLECTION_PROMPTS.ratings)} Think about your pre-test, lessons, scenarios, and post-test.</p>
    <form id="ref" class="card"><label>${esc(REFLECTION_PROMPTS.learned)}<textarea name="learned" rows="4">${esc(r.learned)}</textarea></label>
    <label>${esc(REFLECTION_PROMPTS.confusing)}<textarea name="confusing" rows="4">${esc(r.confusing)}</textarea></label>
    <div class="grid">${sel("clarity", "Clarity of explanations", r.clarity)}${sel("feedback", "Usefulness of feedback", r.feedback)}${sel("navigation", "Ease of navigation", r.navigation)}${sel("dashboard", "Usefulness of dashboard", r.dashboard)}</div>
    <button class="btn">Save reflection</button><div class="fb ok" id="done" hidden>Reflection saved. Thank you.</div></form>`);
  $("#ref").addEventListener("submit", async e => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    await save({ reflection: { ...f, at: Date.now() } });
    $("#done").hidden = false;
  });
}

/* ---------- router ---------- */
function route() {
  header();
  if (!user) return location.hash === "#/privacy" ? privacyView() : authView(location.hash === "#/signup" ? "signup" : "signin");
  const [, p, id, sectionType, sectionId] = (location.hash || "#/dashboard").split("/");
  ({ dashboard: dashboardView, admin: adminView, landscape: landscapeView, privacy: privacyView, pretest: () => testView("pretest", id === "current"), posttest: () => testView("posttest", id === "current"), scenarios: scenariosView, reflection: reflectionView,
    lesson: () => id ? lessonView(id, sectionType === "section" ? sectionId : null) : lessonIndex() }[p] || dashboardView)();
}

if (!configured) { route(); }
else {
  app = initializeApp(firebaseConfig); auth = getAuth(app); db = getFirestore(app);
  onAuthStateChanged(auth, async u => {
    user = u;
    isAdmin = false;
    data = blank();
    quizAttempts = [];
    if (u) {
      try { await load(); }
      catch (error) {
        console.error("Could not load account data.", error);
        isAdmin = false;
        toast("Could not load your saved progress. Check your connection and Firestore rules.");
      }
      if (["", "#/", "#/signin", "#/signup"].includes(location.hash)) location.hash = "#/dashboard";
    }
    route();
  });
  window.addEventListener("hashchange", route);
}
