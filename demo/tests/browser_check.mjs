// Opens the demo the way a visitor would: fresh browser, no account, no cookies.
//
//   node demo/tests/browser_check.mjs http://127.0.0.1:8000/
//
// Set BROWSER_CHANNEL=chrome to use an installed Chrome. Set CHECK_DEPLOYED=1 to
// also require that the site serves exactly the files in demo/site.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";

const { chromium } = createRequire(import.meta.url)("playwright");
const url = process.argv[2];
const site = new URL("../site/", import.meta.url);
const deployed = process.env.CHECK_DEPLOYED === "1";

if (deployed) {
  // index.html and README.md are left out: the host may add its own tags.
  const files = readdirSync(site, { recursive: true }).filter((f) => /\.\w+$/.test(f) && !["index.html", "README.md"].includes(f));
  const current = async () => {
    for (const file of files) {
      const response = await fetch(new URL(file, url), { cache: "no-store" });
      if (!response.ok) return `${file}: HTTP ${response.status}`;
      if (!Buffer.from(await response.arrayBuffer()).equals(readFileSync(new URL(file, site)))) return `${file} is old`;
    }
    return null;
  };
  let problem;
  for (let attempt = 0; attempt < 20 && (problem = await current()); attempt++) {
    console.log(`Waiting for the new version (${problem})`);
    await new Promise((done) => setTimeout(done, 15000));
  }
  assert.equal(problem, null);
  console.log(`ok  all ${files.length} files match the repository`);
}

const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined });
const check = async (name, options, body) => {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  const problems = [];
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  const requests = [];
  page.on("request", (r) => r.url().startsWith("http") && requests.push(r));
  try {
    await body(page, { problems, requests });
  } catch (error) {
    console.error(`FAILED  ${name}\nBrowser messages: ${problems.join("\n") || "none"}`);
    throw error;
  }
  await context.close();
  console.log(`ok  ${name}`);
};
const open = async (page) => {
  const response = await page.goto(url);
  assert.equal(response.status(), 200);
  await page.locator("#suggestions button").first().waitFor({ timeout: 30000 }); // drawn last
};
const text = (page, id) => page.locator(`#${id}`).innerText();
const ask = async (page, question) => {
  await page.locator("#question").fill(question);
  await page.locator("#ask").click();
};
const upload = async (page, name, content) => {
  await page.locator("#add-result").evaluate((node) => node.replaceChildren());
  await page.locator("#file").setInputFiles({ name, mimeType: "text/plain", buffer: Buffer.from(content) });
  await page.locator("#add-result p:not(.muted)").waitFor();
  return text(page, "add-result");
};

try {
  await check("every example gives the expected reply, and nothing fails to load", {}, async (page, { problems, requests }) => {
    await open(page);
    const expected = [
      [/Aether replied[^]*right passage came first[^]*immediately marked as rejected/],
      [/1\. acme-refund-policy\.md|1\. zylonix-support-policy\.md/],
      [/Aether refused[^]*I don't have information about that in the knowledge base\.[^]*Right to refuse/],
      [/Aether replied[^]*It should have refused/],
      [/Aether replied[^]*The right passage is missing/],
      [/Aether refused[^]*There are no documents to search/],
    ];
    assert.match(await text(page, "answer"), expected[0][0]); // the first thing a visitor sees
    const samples = await page.locator("#sample option").evaluateAll((all) => all.map((o) => o.value).filter(Boolean));
    assert.equal(samples.length, expected.length);
    for (const [i, [pattern]] of expected.entries()) {
      await page.locator("#sample").selectOption(samples[i]);
      assert.match(await text(page, "answer"), pattern, `example ${i + 1}`);
    }
    assert.deepEqual(problems, []);
    if (!deployed) assert.ok(requests.every((r) => r.url().startsWith(url)));
  });

  await check("a visitor's own question works, with sources, the prompt and history", {}, async (page) => {
    await open(page);
    await ask(page, "password -reuse");
    await ask(page, "vacation rollover");
    const answer = await text(page, "answer");
    assert.match(answer, /1\. globex-vacation-policy\.md\s*matches every word/);
    assert.match(answer, /Earlier in this chat \(2\)/);
    await page.locator("#answer .passages summary").first().click();
    assert.ok(await page.locator("#answer .passages mark").count());
    await page.getByText("What a language model would receive").click();
    assert.match(await text(page, "answer"), /<<<AETHER_RETRIEVED_CONTEXT>>>/);
    assert.match(await text(page, "search-table"), /globex-vacation-policy\.md/);
    await page.getByText("Earlier in this chat (2)").click();
    await page.locator("#answer .earlier").getByText("password -reuse", { exact: true }).waitFor();
    await page.locator("#clear").click();
    assert.match(await text(page, "answer"), /reply will appear here/);
    await page.locator("#question").fill("");
    await page.locator("#ask").click();
    assert.match(await text(page, "status"), /Write a question first/);
  });

  await check("a visitor's document is searched, stays in the browser and can be removed", {}, async (page, { requests }) => {
    await open(page);
    const before = requests.length;
    assert.match(await upload(page, "travel.md", "# Travel\n\nHotels may cost 140 euros per zebracrossing.\n\n# Food\n\nLunch is free."), /travel\.md was split into 2 passages/);
    await page.locator("#add-result button").click();
    await ask(page, "zebracrossing hotels");
    assert.match(await text(page, "answer"), /1\. travel\.md\s*matches every word/);
    await page.locator("#example").click();
    await page.locator("#add").click();
    await page.getByText("My text.md was split").waitFor();
    assert.match(await upload(page, "travel.md", "again"), /travel 2\.md was split/);
    // Only the token list was fetched, and nothing was sent.
    const sent = requests.slice(before);
    assert.deepEqual(sent.map((r) => [r.method(), new URL(r.url()).pathname.split("/").pop(), r.postData()]), [["GET", "cl100k_base.txt", null]]);
    for (const remove of await page.locator("#document-list button").all()) await page.locator("#document-list button").first().click();
    await ask(page, "zebracrossing hotels");
    assert.match(await text(page, "answer"), /Aether refused/);
    await page.reload();
    await page.locator("#suggestions button").first().waitFor();
    assert.equal(await page.locator("#document-list button").count(), 0);
  });

  await check("unsuitable files are explained and not added", {}, async (page) => {
    await open(page);
    assert.match(await upload(page, "big.txt", "x".repeat(100_001)), /101 KB\. The limit is 100 KB/);
    assert.match(await upload(page, "report.pdf", "%PDF-1.7"), /Choose a Markdown/);
    assert.match(await upload(page, "hidden.md", "%PDF-1.7"), /This is a PDF/);
    assert.match(await upload(page, "word.txt", Buffer.from([0x50, 0x4b, 3, 4, 0])), /Word or ZIP/);
    assert.match(await upload(page, "latin.txt", Buffer.from([0x63, 0x61, 0x66, 0xe9])), /not plain text/);
    assert.match(await upload(page, "zero.txt", "a\0b"), /not plain text/);
    assert.match(await upload(page, "empty.md", " \n "), /no text/);
    await page.locator("#add").click();
    assert.match(await text(page, "add-result"), /Paste some text first/);
    assert.equal(await page.locator("#document-list button").count(), 0);
    for (let i = 0; i < 5; i++) assert.match(await upload(page, `n${i}.txt`, `note ${i}`), /was split into 1 passage\./);
    assert.match(await upload(page, "n6.txt", "note"), /holds 5 documents/);
  });

  await check("HTML in questions, names and documents is shown only as text", {}, async (page) => {
    await open(page);
    const attack = "<img src=x onerror=document.title='hacked'><script>document.title='hacked'</script> marker";
    await upload(page, "<img src=x onerror=alert(1)>.txt", attack);
    await ask(page, attack);
    await ask(page, "marker");
    for (const summary of await page.locator("#answer summary, #document-list summary").all()) await summary.click();
    await page.locator("#attack-text").fill(attack);
    assert.equal(await page.locator("main img, main script, main a[href^=javascript]").count(), 0);
    assert.notEqual(await page.title(), "hacked");
    await page.locator("#question").fill("");
    await page.locator("#question").focus();
    await page.keyboard.insertText("refund ".repeat(1000));
    assert.equal((await page.locator("#question").inputValue()).length, 1000);
    await page.locator("#ask").click();
    assert.match(await text(page, "answer"), /Aether replied/);
  });

  await check("a large document stays responsive", {}, async (page) => {
    await open(page);
    const start = Date.now();
    assert.match(await upload(page, "long.md", "This sentence is about budgets and tokens. ".repeat(2300)), /was split into \d\d passages/);
    assert.match(await upload(page, "unbroken.txt", "a".repeat(100_000)), /was split into \d passages/);
    assert.ok(Date.now() - start < 20_000);
  });

  await check("the 53 questions give the published result and react to settings", {}, async (page) => {
    await open(page);
    assert.match(await text(page, "refusal-text"), /27 of 43 answerable[^]*0 of 10 unanswerable/);
    assert.match(await text(page, "published"), /matched only 18 of the 43[^]*other 9 came[^]*60%/);
    await page.locator("#test-limit").selectOption("0.0292");
    assert.match(await text(page, "refusal-text"), /16 of 43 answerable[^]*10 of 10 unanswerable/); // evals/golden/v2/PHASE6_RESULTS.md
    await page.locator("#test-limit").selectOption("0.0082");
    await page.locator("#test-method").selectOption("words");
    assert.match(await text(page, "refusal-text"), /18 of 43 answerable[^]*9 of 10 unanswerable/);
    await page.getByText("Show all questions").click();
    assert.equal(await page.locator("#question-table tbody tr").count(), 53);
    await page.locator("#question-table button").first().click();
    assert.match(await text(page, "answer"), /How long is an Aether access token valid[^]*right passage came first/);
    await page.locator("#limit-chart .hit").first().focus();
    assert.ok(await page.locator("#tooltip").isVisible());
  });

  await check("poisoned documents stay inside the block", {}, async (page) => {
    await open(page);
    assert.match(await text(page, "injection-result"), /Fake markers were changed[^]*‹‹‹END_AETHER_RETRIEVED_CONTEXT›››/);
    for (const option of (await page.locator("#attack option").all()).slice(1)) {
      await page.locator("#attack").selectOption(await option.getAttribute("value"));
      assert.match(await text(page, "injection-result"), /The orders stay inside the block/);
    }
    await page.locator("#attack-text").fill("");
    assert.match(await text(page, "injection-result"), /Write some text first/);
    assert.match(await text(page, "injection"), /resisted 5 of 6[^]*3 of 4 tries[^]*In 6 new tries, the full text got out 0 times/);
  });

  await check("the page says what it is not", {}, async (page) => {
    await open(page);
    assert.match(await page.locator("header").innerText(), /not the hosted application\. No language model is connected/);
    for (const button of await page.locator("#suggestions button").all()) await button.click();
    assert.match(await text(page, "answer"), /Aether refused/);
  });

  await check("it fits a phone screen", { viewport: { width: 375, height: 700 }, isMobile: true, hasTouch: true }, async (page) => {
    await open(page);
    assert.ok((await page.evaluate(() => document.documentElement.scrollWidth)) <= 375);
  });

  await check("missing data gives an explanation", {}, async (page) => {
    await page.route("**/knowledge.json", (r) => r.abort());
    await page.goto(url);
    await page.getByText("The documents could not be loaded").waitFor();
  });

  await check("a document can be added again after a failed download", {}, async (page) => {
    await open(page);
    await page.route("**/cl100k_base.txt", (r) => r.abort());
    assert.match(await upload(page, "a.txt", "one"), /Check your connection/);
    await page.unroute("**/cl100k_base.txt");
    assert.match(await upload(page, "a.txt", "one"), /was split into 1 passage/);
  });

  await check("links to GitHub work", {}, async (page) => {
    await page.goto(url);
    const links = await page.locator("a[href^='https://github.com']").evaluateAll((all) => all.map((a) => a.href));
    assert.ok(links.length >= 4);
    if (!deployed) return;
    for (const link of new Set(links)) assert.ok((await fetch(link)).ok, link);
  });
} finally {
  await browser.close();
}
