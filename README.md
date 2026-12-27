# SCORM Packager

Convert a ZIP or folder of built static HTML, CSS, JavaScript, images, and audio into a single-SCO SCORM 1.2 ZIP for Cornerstone. Select the HTML entry, build locally, and download one ZIP. The packager does not execute your files, send them anywhere, or keep them after reload. `docs/` is the GitHub Pages web root.

## Quick use

1. Use the static build output rather than a source project that needs a server. Keep asset paths relative. Select a ZIP or directory; pick the HTML launch file and course title.
2. Choose automatic completion (the packager reads the course's own state), manual completion (learner clicks Finish), JavaScript completion, launch only, or direct launch for HTML already wired to the SCORM 1.2 API. All but direct launch open the unchanged HTML in an iframe inside the SCO wrapper. Choose direct launch only when the content already initializes and finishes its own LMS session. Existing SCORM ZIPs should go straight to a player, not through this tool.
3. Use Advanced for package ID/version, menu item title, language/description, launch query, LMS launch data, mastery score, time limit/action, JavaScript resume, output filename/compression, and whether to strip a shared ZIP wrapper folder. IDs are generated from the title and entry unless supplied. Set a stable ID for rebuilds; Cornerstone's versioning and catalog settings are separate.
4. Download the ZIP. Optionally open it separately in [scorm.dev](https://scorm.dev/) to inspect SCORM API calls. It needs an already-packaged `imsmanifest.xml`. Only open trusted content in your simulator or LMS.
5. In [Cornerstone Content Uploader](https://help.csod.com/help/csod_0/Content/Content/Content_Uploader/Create_New_Online_Course/Content_Uploader_-_Upload_Files.htm), upload the ZIP intact to make a draft. Preview it and confirm completion and resume in that tenant before publishing.

## Automatic completion from the course's own state

Pick **Automatic completion** and the packager looks inside the ZIP for the course's own stage model: an array of stages or levels (each with a number and usually an `available`/`enabled`/`unlocked` flag), and a per-stage list of items (guests, tasks, questions, steps) that each carry a done flag (`resolved`, `done`, `completed`, `solved`, …). When it finds that shape it writes a completion rule, shows you the rule and the exact lines it came from, and pre-selects this mode. Nothing is hard-coded per course: a course that gains a stage is covered by the same rule, because the rule counts whatever the course declares at run time.

At run time the packaged wrapper evaluates that rule inside the course page every 0.7 seconds, and reports `completed` the first time it returns true. The rule is plain JavaScript that only reads state, for example:

```js
(function(){var S=STAGES_META;var C=stageData;if(!Array.isArray(S))return false;
var P=S.filter(function(s){return s&&s.available!==false;});if(!P.length)return false;
return P.every(function(s){var v=C[s.num];if(!v)return false;var a=v.guests;
return Array.isArray(a)&&a.every(function(i){return i&&i.resolved===true;});});})()
```

You can edit the rule: replace it with any expression that returns true when the course is finished (a flag the course sets, a DOM marker, a count), as long as it runs in the course page and has no side effects. Detection is a guess with evidence attached, not a promise; check the rule against the ZIP before you rely on it.

Where it stops, honestly:

- **It only reads state that exists in the page.** A course that keeps progress on a server, in a worker, or only in pixels it draws gives the rule nothing to read. Use manual completion for those.
- **Renaming the course's variables or flags breaks the rule.** Re-pack and re-check after the game changes. The tool warns about this on every automatic package.
- **A page whose Content-Security-Policy forbids `eval` cannot be read this way.** The rule then never runs. After about six seconds of failing checks the wrapper shows the learner a plain "Finish course" button, so nobody is stranded, and it keeps checking in case the course signals later.
- **A declared stage with no content in the ZIP blocks completion**, because that stage never reports done. Check the detected summary says the number of stages you expect.
- This is a single-SCO packager. Nothing here scores, and nothing reports partial progress.

## JavaScript bridge

Choose **JavaScript completion** and call `window.parent.ScormPackager` from your own same-origin course JavaScript (the bridge is in the packaged wrapper). Call the completion method only when your course logic says the learner is finished. The converter cannot infer outcomes from arbitrary HTML. Completion methods return `true` after the LMS accepts the write and commit, or if the attempt is already completed; `false` means it was not confirmed. If your player runs the course inside another iframe of its own, your code should get the bridge from the course's own parent or wire it from the entry page.

```js
const scorm = window.parent.ScormPackager;
const restored = scorm?.loadState();          // JSON value, or null
const saved = scorm?.saveState({ level: 2 });  // JSON, up to 4096 UTF-8 bytes
scorm?.bookmark('level-2');                  // up to 255 UTF-8 bytes
const lastPlace = scorm?.getBookmark();

// At your real success condition:
if (quizFinished && points >= 75) {
  if (scorm?.setScore(points) && scorm.pass()) showSuccess();
} else if (quizFinished) {
  scorm?.setScore(points);
  scorm?.fail();
}
// For completion without a score: scorm?.complete();
```

In automatic mode the same bridge is exposed, so a course can also call `complete()` itself; whichever happens first wins. `connected()`, `launchData()`, `lessonMode()`, `masteryScore()`, `maxTimeAllowed()` and `timeLimitAction()` report LMS-provided values. Optional fields may be empty. Resume stores state, not page history: use your application code to restore the page or stage. This is a single-SCO packager, not a multi-SCO editor. SCORM 1.2 does not define the full sequencing model of SCORM 2004. Time-limit values are written to the manifest, not enforced by the wrapper; implement timing in your course if you need it. Mastery behavior and catalog metadata mapping depend on the LMS. Fixed dependency checks only inspect some HTML/CSS references; JavaScript URLs, full CSS/HTML semantics and externally hosted assets are not validated. Some iframe-incompatible or server-backed apps will need changes. The UI caps input at 100 MiB compressed, 250 MiB expanded and 5,000 entries; on memory-constrained phones use smaller files and ZIP instead of directory selection.

## Preview and verify

Serve `docs/` over HTTP (for example `python3 -m http.server --directory docs`) and choose the built-in synthetic practice sample. The sample source is in `test/fixture/course`. This repository does not include any user's course or course assets.

Third-party: [zip.js](https://github.com/gildas-lormeau/zip.js) 2.29.0, local native build with its license in `docs/vendor`. The SCORM 1.2 XSDs are from the ADL test suite copies in the [SCORM 1.2 conformance port](https://github.com/actyra/scorm12-conformance-port/tree/09b60659f4cdd143c139fa78ca5ab04619f3a07f/port/cp/xsd), with ADL's required notice in source and exports. `ims_xml.xsd` drops the legacy default declaration of the reserved XML namespace so modern validating parsers can read it; its target namespace and schema declarations are unchanged. The IMS metadata schema narrows its extension element wildcard to other namespaces to remove ambiguity with its own named metadata elements in XSD 1.0 validators. Technical reference: [SCORM 1.2 Runtime](https://scorm.com/scorm-explained/technical-scorm/run-time/run-time-reference/).

The local regression tests run Chromium via Playwright and validate outputs with Python `lxml`. They cover all five completion modes, including automatic completion driven by a synthetic three-stage game (`test/fixture/stages`) that is packaged, launched against a SCORM 1.2 mock and played to the end, and the fallback path where a broken rule must still leave the learner a finish button: install `playwright` and its Chromium browser plus Python `lxml`, then run `node test/e2e.cjs`. Use `PLAYWRIGHT_MODULE` and `CHROME_PATH` if using local installations and `PROOF_DIR` to keep screenshots and example exports. To check one packaged game end to end, `node test/play-campus-quest.cjs path/to/packaged.zip` plays a packaged Campus Quest build inside a SCORM 1.2 mock and asserts the course reports completion; it drives that game's own UI, so it applies to that game only.
