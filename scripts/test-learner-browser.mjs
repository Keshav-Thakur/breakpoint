import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import pg from "pg";

const { SUPABASE_DB_HOST: host, SUPABASE_DB_USER: user, SUPABASE_DB_PASSWORD: password, SUPABASE_DB_CA_FILE: caFile } = process.env;
if (!host || !user || !password || !caFile) throw new Error("Missing test database configuration.");
const key = randomBytes(32).toString("hex");
const keyDigest = createHash("sha256").update(key).digest("hex");
const name = `Temporary browser verification ${randomUUID()}`;
const database = new pg.Client({ host, user, password, database: "postgres",
  ssl: { ca: await readFile(caFile), rejectUnauthorized: true }, connectionTimeoutMillis: 10_000 });
let keyId, learnerId, target, socket;
const pending = new Map();
let sequence = 0;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function command(method, params = {}) {
  const id = ++sequence;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(id); reject(new Error("Browser command timed out.")); }, 15_000);
    pending.set(id, { resolve: (value) => { clearTimeout(timer); resolve(value); }, reject: (error) => { clearTimeout(timer); reject(error); } });
    socket.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(expression) {
  const result = await command("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) throw new Error("Browser evaluation failed.");
  return result.result.value;
}
async function wait(expression, label) {
  const deadline = Date.now() + 40_000;
  while (Date.now() < deadline) {
    if (await evaluate(`!!(${expression})`)) return;
    await sleep(250);
  }
  throw new Error(`Timed out waiting for ${label}.`);
}
const button = (text) => `Array.from(document.querySelectorAll('button')).find(e => e.textContent.trim() === ${JSON.stringify(text)})`;

try {
  await database.connect();
  const created = await database.query(`INSERT INTO breakpoint_private.access_keys (key_digest, display_name)
    VALUES (decode($1, 'hex'), $2) RETURNING id, learner_id`, [keyDigest, name]);
  keyId = created.rows[0].id; learnerId = created.rows[0].learner_id;
  const debug = "http://127.0.0.1:48183";
  target = await (await fetch(`${debug}/json/new?https://breakpoint-test.invalid:48182/sign-in`, { method: "PUT" })).json();
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.id) {
      const request = pending.get(message.id);
      if (!request) return;
      pending.delete(message.id);
      if (message.error) request.reject(new Error("Browser command failed.")); else request.resolve(message.result);
    } else if (message.method === "Page.javascriptDialogOpening") {
      void command("Page.handleJavaScriptDialog", { accept: true }).catch(() => { console.error("Could not accept the test confirmation."); process.exitCode = 1; });
    }
  };
  await command("Page.enable"); await command("Runtime.enable");
  await wait("document.querySelector('#learner-name') && document.querySelector('#learner-key')", "learner form");
  await evaluate("document.querySelector('#learner-name').focus()");
  await command("Input.insertText", { text: name });
  await evaluate("document.querySelector('#learner-key').focus()");
  await command("Input.insertText", { text: key });
  await evaluate(`${button("Sign in")}.click()`);
  await wait("document.body.innerText.includes('Signed in as')", "sign-in confirmation");
  await command("Page.navigate", { url: "https://breakpoint-test.invalid:48182/lab/01" });
  await wait("document.body.innerText.includes('Engine connected') && document.body.innerText.includes('Saved in this browser') && document.body.innerText.includes('Cloud account:')", "lab and cloud account");
  const initialNodes = await evaluate("document.querySelectorAll('.react-flow__node').length");
  await wait(`${button("Upload to cloud")} && !${button("Upload to cloud")}.disabled`, "upload control");
  await evaluate(`${button("Upload to cloud")}.click()`);
  await wait("document.body.innerText.includes('Uploaded cloud revision 1')", "cloud upload");
  await evaluate("Array.from(document.querySelectorAll('.node-palette button')).find(e => e.textContent.trim() === 'Cache').click()");
  await wait(`document.querySelectorAll('.react-flow__node').length === ${initialNodes + 1} && document.body.innerText.includes('Saved in this browser')`, "local edit");
  await evaluate(`${button("Download from cloud")}.click()`);
  await wait(`document.querySelectorAll('.react-flow__node').length === ${initialNodes} && document.body.innerText.includes('Cloud draft loaded locally') && document.body.innerText.includes('Saved in this browser')`, "cloud restore");
  await command("Page.reload");
  await wait(`document.querySelectorAll('.react-flow__node').length === ${initialNodes} && document.body.innerText.includes('Saved in this browser')`, "restored draft persistence");
  await command("Page.navigate", { url: "https://breakpoint-test.invalid:48182/sign-in" });
  await wait(`${button("Sign out")}`, "sign-out control");
  await evaluate(`${button("Sign out")}.click()`);
  await wait("document.querySelector('#learner-key')", "signed-out form");
  console.log("Browser sign-in, cloud upload, restore, persistence, and sign-out passed.");
} catch (error) {
  console.error("Browser learner test failed:", error instanceof Error ? error.message : "unknown error");
  process.exitCode = 1;
} finally {
  if (socket) socket.close();
  if (target?.id) await fetch(`http://127.0.0.1:48183/json/close/${target.id}`).catch(() => { console.error("Could not close the test browser tab."); process.exitCode = 1; });
  try {
    if (keyId && learnerId) {
      await database.query("BEGIN");
      const found = await database.query("SELECT learner_id FROM breakpoint_private.access_keys WHERE id = $1 AND key_digest = decode($2, 'hex') FOR UPDATE", [keyId, keyDigest]);
      if (found.rows[0]?.learner_id !== learnerId) throw new Error(`Could not verify temporary key ${keyId} for cleanup.`);
      await database.query("DELETE FROM breakpoint_private.workspaces WHERE learner_id = $1", [learnerId]);
      await database.query("DELETE FROM breakpoint_private.sessions WHERE access_key_id = $1", [keyId]);
      await database.query("DELETE FROM breakpoint_private.access_keys WHERE id = $1", [keyId]);
      await database.query("DELETE FROM breakpoint_private.learners WHERE id = $1", [learnerId]);
      await database.query("COMMIT");
    }
  } catch (error) {
    await database.query("ROLLBACK");
    console.error("Temporary learner cleanup failed:", error instanceof Error ? error.message : "unknown error");
    process.exitCode = 1;
  } finally { await database.end(); }
}
