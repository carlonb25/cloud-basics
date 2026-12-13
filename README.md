# Cloud-Computing Basics

An introductory cloud-computing course project for CS-6460 Educational Technology at Georgia Tech. The site is built with HTML, CSS, JavaScript, and it has no build step. Firebase Authentication handles sign-in, and Cloud Firestore stores learner progress.

## Use the hosted course

Visit **[Cloud-Computing Concepts, Made Clear](https://carlonb25.github.io/cloud-basics/)** to open the course. Create an account with your first name, last name, a valid email address (for example, `you@example.com`), and a password of at least eight characters with at least one special character. After account creation, Firebase signs you in automatically and the site opens your dashboard with a greeting using your first name.

Each learner can read and update only their own progress. Do not share your password. Course records can include quiz answers, scores, and written reflections. Before creating an account, note that the project owner and enabled admins may review stored course records; avoid entering sensitive personal details. The site includes a **Privacy** page with more detail about stored data, access, and retention.

## Set up Firebase for your own copy

If you only want to use the hosted course, you do not need to create a Firebase project. If you are hosting your own copy and want its sign-in and saved progress to work, create and configure a Firebase project:

1. In the [Firebase console](https://console.firebase.google.com/), create a project.
2. Go to **Build → Authentication → Get started → Sign-in method** and enable **Email/Password**.
3. Go to **Build → Firestore Database → Create database**. Choose production mode and a region suitable for your users.
4. In **Firestore Database → Rules**, publish the rules from [`firestore.rules`](./firestore.rules). The rules restrict learner records and quiz attempts to their owners and allow explicitly enabled admins to read them.
5. Go to **Project settings → Your apps**, register a Web app, and copy its Firebase web configuration into [`firebase-config.js`](./firebase-config.js), replacing the example project's configuration.
6. In **Authentication → Settings → Authorized domains**, add `localhost` for local testing and `YOUR-GITHUB-USERNAME.github.io` for GitHub Pages. Add only the domains where you will host the site.

The Firebase web configuration identifies the web app and is expected to be present in browser code. Never put service-account credentials, private keys, or user passwords in this repository. Firestore rules are essential: do not make the database publicly readable or writable.

Publishing `firestore.rules` to GitHub does not update Firebase. After changing rules, copy the file contents into **Firestore Database → Rules** in the Firebase console and click **Publish**. The retake feature requires the current rules to allow learners to create and read their own quiz-attempt records.

## Run and test locally

You need Python 3 to run a simple local web server. From the project folder, run:

```sh
python3 -m http.server 8000
```

Then open <http://localhost:8000>. To stop the server, return to the terminal and press **Ctrl+C**. If port 8000 is already in use, choose another port, for example:

```sh
python3 -m http.server 8001
```

Then open <http://localhost:8001>. Do not open `index.html` directly from the file system; the browser needs an HTTP server to load JavaScript modules.

Test account creation and sign-in, lesson/scenario feedback, quiz submission and retakes, attempt history, and progress persistence. Use separate test learner accounts when checking that one learner cannot see another learner's data.
## Publish your copy with GitHub Pages

1. Create a GitHub repository, for example `cloud-basics`.
2. From the project folder, initialize Git and add the site files:

   ```sh
   git init -b main
   git add index.html app.js content.js styles.css firebase-config.js firestore.rules README.md
   git status
   ```

3. Review `git status` and make sure it lists only files you intend to publish. Commit them:

   ```sh
   git commit -m "Publish Cloud Basics site"
   ```

4. Connect the local project to your repository and push the `main` branch. Replace `YOUR-GITHUB-USERNAME` with your username:

   ```sh
   git remote add origin https://github.com/YOUR-GITHUB-USERNAME/cloud-basics.git
   git push -u origin main
   ```

   If the GitHub repository was created with a README or other files, reconcile those files before pushing; do not force-push.

5. On GitHub, open the repository's **Settings → Pages**. Under **Build and deployment**, choose **Deploy from a branch**, select **`main`** and **`/(root)`**, and save.
6. Wait for the Pages deployment to complete. The site URL will be:

   `https://YOUR-GITHUB-USERNAME.github.io/cloud-basics/`

7. Visit the URL and test sign-up and sign-in. If Firebase reports an unauthorized-domain error, add `YOUR-GITHUB-USERNAME.github.io` under Firebase **Authentication → Settings → Authorized domains**.

There is no build command or generated output folder: GitHub Pages serves `index.html` and the other site files from the repository root.

## Learner accounts and admin access

### Learner accounts

Learners select **Create an account**, enter their first name, last name, a valid email address, and a password of at least eight characters with at least one special character, and are signed in after account creation. Their name is saved to their Firebase Authentication profile; their progress is stored in a Firestore document at `users/{uid}`. Learners can access only their own document; never grant learner accounts admin access.

### Grant or revoke admin access

Admin access is assigned by the Firebase project owner in the Firebase console, not from the website:

1. Create the intended account through the site's **Create an account** page.
2. In Firebase **Authentication → Users**, find that account and copy its UID.
3. In **Firestore Database → Data**, create a collection named `admins`.
4. Create a document in `admins` with the exact UID as its document ID. Add a boolean field named `enabled` and set it to `true`.
5. Sign out and sign back in with that account. The **Admin** tab should show the read-only learner overview.
6. To revoke access, delete the corresponding `admins/{uid}` document or set `enabled` to `false`.

Admins can read learner records, which may contain personally identifiable information, quiz answers, scores, and reflections. Give admin access only to trusted project owners. Admin permissions apply to the Firebase project used by the site's configuration.

### Verify account separation

Create two test learner accounts and submit different work in each. Sign out between accounts. Confirm each learner sees only their own dashboard, quiz-attempt history, and no **Admin** tab. Then sign in as an enabled admin and confirm that the admin overview can see both learner records. Do not use a real learner's account or share passwords while testing.

For class testing with participants, follow your instructor's directions for voluntary participation, what data to collect, and how to handle it. This project notice is for transparency and is not a substitute for any course-required consent or review process.

## Course content and results

- Edit quiz, lesson, scenario, and reflection content in [`content.js`](./content.js). The UI and dashboard flows are in [`app.js`](./app.js).
- The course introduces Infrastructure as a Service (IaaS), Platform as a Service (PaaS), Software as a Service (SaaS), and public, private, hybrid, and multi-cloud.
- Lesson and scenario checks provide immediate feedback. Pre-test and post-test explanations appear after the whole test is submitted, preserving the initial assessment baseline.
- Learners can retake the pre-test and post-test as often as they like. Each submission is saved as a separate `users/{uid}/quizAttempts/{attemptId}` document; the dashboard shows up to the latest 20 attempts and compares each test's latest score with its previous attempt. All saved attempts are retained; the dashboard loads up to the 100 most recent for history and comparison.
- The pre-test and post-test pair questions by alignment ID, use identical topic labels and matched introductory difficulty, and compare results only when both attempts use the current quiz version. The current assessment pair is version 4; older scores remain saved but are not compared with the new version.
- The dashboard journey shows Before, During, Practice, After, and Reflection. Topics flagged under **Worth reviewing** link directly to the relevant lesson section.
- The dashboard's **Up next** action links to the next incomplete step in the learning path. Lesson completion is saved by lesson; the site does not currently bookmark a position within an unfinished lesson.
- Scenario reasoning is saved with each response and scored locally from 0–2 against the same two criteria for every scenario: citing evidence from the situation and linking that evidence to the selected option with an explanation. The check uses keyword cues rather than interpreting meaning or calling an AI service, so equivalent wording may not be recognized. Each scenario includes an example rationale.
- The dashboard's before-and-after comparison uses the latest pre-test and post-test and is shown only when both use the current quiz version. Its interpretation note explains that the short matched quizzes are a snapshot, not a validated test or grade, and that an observed score change alone does not establish that the course caused it.
- The **Privacy** page describes the data stored in Firebase, who may access it under the published Firestore rules, retention, and how to contact the project owner about data removal. It is a project transparency notice, not a formal legal privacy policy.
- The signed-in **Cloud landscape** tab provides illustrative vendor and product examples. It is not an exhaustive directory or a market-share ranking.
- Lesson and scenario pages include references. The course also links to NIST SP 800-145 and primary cloud-provider documentation where I referenced.

## Data model

Each learner's `users/{uid}` document contains the latest pre-test and post-test results, lesson completion, scenario responses, reflection text and ratings, and timestamps. Every quiz submission is preserved separately under `users/{uid}/quizAttempts`. The project owner can inspect or export records in Firebase **Firestore Database → Data → users** and each learner's `quizAttempts` subcollection. Handle exported records as sensitive data.
