// Run only against the disposable local web server configured with admin-visual-fixture.mjs
// and LEGACY_MEDIA_ARCHIVE_ENABLED=true.
// Usage: node scripts/check-admin-layout.mjs /absolute/output/directory [route substring]
import { chromium, webkit } from "@playwright/test";
import { readdir, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

const output = process.argv[2]; assert(output && path.isAbsolute(output), "Supply an absolute screenshot directory");
await mkdir(output, { recursive: true });
const port = process.env.ADMIN_QA_PORT ?? "3136";
assert(["3136","3146"].includes(port),"Only the disposable loopback test ports are supported");
const base = "http://127.0.0.1:" + port;
const pages = [];
async function walk(dir, suffix = "") {
  for (const e of await readdir(dir,{withFileTypes:true})) {
    if (e.isDirectory()) await walk(path.join(dir,e.name),suffix+(e.name.startsWith("(")?"":"/"+e.name.replace("[id]","example")));
    else if(e.name==="page.tsx") pages.push("/admin"+suffix);
  }
}
await walk(fileURLToPath(new URL("../app/admin",import.meta.url)));
pages.push("/admin/registration?view=settings");
const manifest = JSON.parse(await readFile(new URL("../public/admin/manifest.webmanifest",import.meta.url),"utf8"));
assert.equal(manifest.display,"standalone");
assert(manifest.scope.startsWith("/admin") && pages.every(route => route.startsWith(manifest.scope)), "Admin dashboard and nested pages should stay in the shortcut");
const rows = [], failures = [];
const modes = [["small-phone",320,700],["phone",390,844],["duo-cover",466,678],["duo-portrait",669,951],["duo-landscape",951,669],["desktop",1440,900],
  ["duo-standalone-portrait",669,951],["duo-standalone-landscape",951,669]];
const selected = modes.filter(([mode]) => !process.env.ADMIN_QA_MODES || process.env.ADMIN_QA_MODES.split(",").includes(mode));
assert(selected.length,"Choose at least one valid visual mode");
const browser = selected.some(([m])=>m!=="desktop"&&!m.includes("standalone")) ? await webkit.launch() : null;
const desktop = selected.some(([m])=>m==="desktop") ? await chromium.launch() : null;
try {
  for (const [mode,width,height] of selected) {
    const standalone = mode.includes("standalone"), mobile = mode!=="desktop";
    const engine = mobile && !standalone ? browser : desktop;
    const options = {baseURL:base,viewport:{width,height},isMobile:mobile,hasTouch:mobile,reducedMotion:"reduce"};
    // CSS-media overrides do not make a normal tab standalone. Start an actual app
    // window in a fresh temporary profile, and verify its display mode on each route.
    const context = standalone
      ? await chromium.launchPersistentContext("",{baseURL:base,viewport:null,channel:"chromium",headless:true,args:["--app="+base+"/admin/login"]})
      : await engine.newContext(options);
    const appPage = standalone ? (context.pages()[0] ?? await context.waitForEvent("page")) : null;
    if (appPage) {
      await appPage.setViewportSize({width,height});
      await appPage.emulateMedia({reducedMotion:"reduce"});
      assert(await appPage.evaluate(()=>matchMedia("(display-mode: standalone)").matches),"Test browser did not create an app window");
    }
    await context.route("**/*",r=>r.request().url().startsWith(base+"/") || r.request().url().startsWith("data:") ? r.continue() : r.abort());
    for (const url of pages.filter(x=>!process.argv[3] || x.includes(process.argv[3]))) {
      const page = appPage ?? await context.newPage();
      try {
        const auth = /^\/admin\/(login|access-denied|invitations|password-)/.test(url);
        if(auth) await context.clearCookies();
        else await context.addCookies([{name:"el1te_admin_session",value:"local-visual-fixture",url:base}]);
        const resp = await page.goto(url,{waitUntil:"load",timeout:60000});
        const h = await page.locator("main h1").first().innerText({timeout:3500});
        assert(resp?.ok() && !/unexpected error|something went wrong|page not found|couldn.t load/i.test(h),h);
        assert(new URL(page.url()).pathname===url.split("?")[0],"unexpected redirect to "+page.url());
        if (standalone) assert(await page.evaluate(()=>matchMedia("(display-mode: standalone)").matches),"standalone media not applied");
        const dims = await page.evaluate(()=>({scroll:document.documentElement.scrollWidth,width:innerWidth,client:document.documentElement.clientWidth}));
        assert(dims.scroll<=width+1 && dims.client<=width+1,JSON.stringify(dims));
        if(!auth) assert.equal(await page.getByRole("navigation",{name:"Admin navigation",exact:true}).isVisible(),width>=640 && url!=="/admin/boosters","rail visibility");
        if(url==="/admin/registration") await page.getByRole("button",{name:"Review Jordan",exact:true}).waitFor({timeout:15000});
        const key=url.replace(/^\/admin\/?/,"").replaceAll("/","-").replace("?view=","-")||"dashboard";
        const screenshot = suffix => page.screenshot({path:path.join(output,mode+"_"+key+suffix+".png"),animations:"disabled",caret:"initial"});
        if (url === "/admin/password-reset") await page.getByRole("link", {name:"Return to sign in"}).waitFor();
        await screenshot("");
        if(url==="/admin/registration") {
          await page.evaluate(()=>Object.defineProperty(navigator,"clipboard",{configurable:true,value:{
            writeText:async value=>{ document.documentElement.dataset.testClipboard=value; }
          }}));
          await page.getByRole("button",{name:"Review Jordan",exact:true}).click();
          await page.getByRole("button",{name:"Copy reference",exact:true}).click();
          assert.equal(await page.locator("html").getAttribute("data-test-clipboard"),"EL-EXAMPLE");
          const code = await page.getByText("EL-EXAMPLE",{exact:true}).boundingBox();
          const copy = await page.getByRole("button",{name:"Copy reference",exact:true}).boundingBox();
          assert(code && copy && Math.abs(code.y+code.height/2-copy.y-copy.height/2) < 2 && copy.x-code.x-code.width < 8,
            "The reference and copy icon should sit together on one line");
          const actions = page.getByRole("group",{name:"Contact parent or guardian"});
          const call = await actions.getByRole("link",{name:"Call"}).boundingBox({timeout:10000});
          const text = await actions.getByRole("link",{name:"Text"}).boundingBox();
          const email = await actions.getByRole("link",{name:"Email"}).boundingBox();
          assert(call && text && email && Math.abs(call.y-text.y) < 2 && Math.abs(call.y-email.y) < 2,
            "Call, Text, and Email should share a row");
          await screenshot("-record");
          await page.getByRole("button",{name:"Back to queue"}).click();
          await page.getByRole("button",{name:"Review Jordan",exact:true}).waitFor();
          await page.getByRole("button",{name:"Returning Check-Ins",exact:true}).click();
          await page.getByRole("button",{name:"Review Morgan",exact:true}).click();
          await page.getByRole("button",{name:"Copy reference",exact:true}).click();
          assert.equal(await page.locator("html").getAttribute("data-test-clipboard"),"EL-RETURNING");
          await page.getByText("Add or edit second guardian email").click();
          await page.getByLabel("Second guardian email",{exact:true}).waitFor();
          const saveGuardian = page.getByRole("button",{name:"Save second guardian email"});
          await saveGuardian.evaluate(element => element.scrollIntoView({block:"center"}));
          await saveGuardian.click({trial:true});
          await screenshot("-returning-guardian");
        }
        if (url === "/admin/club-roster") {
          await page.getByRole("link", {name:"Back to member tools"}).waitFor();
          assert.equal(await page.locator('#admin-navigation-panel a[href="/admin/registration"]').getAttribute("aria-current"), "page");
          await page.getByRole("link", {name:"Booster send history"}).waitFor();
        }
        if (url === "/admin/registration/operations") {
          await context.addCookies([{name:"el1te_admin_session",value:"local-visual-email-admin",url:base}]);
          await page.reload();
          const subject = page.getByLabel("Email subject");
          const message = page.getByLabel("Club update",{exact:true});
          const preview = page.getByRole("button",{name:"Preview email and audience"});
          const send = page.getByRole("button",{name:"Simulate send"});
          const draft = page.getByRole("button",{name:"Prepare email draft"});
          const confirm = page.getByRole("checkbox",{name:/I checked the message/});
          const history = page.getByRole("region",{name:"Send history"});
          const sample = "Winter practice reminder · " + mode;
          assert.equal(await page.getByRole("heading",{name:/AAU athlete exports/}).count(),0);
          await subject.fill(sample);
          await message.fill("Hi families,\n\nPlease use the west entrance for indoor practice.");
          await screenshot("-compose");
          await preview.click();
          const renderedSubject = page.getByRole("heading",{name:sample,exact:true});
          await renderedSubject.waitFor();
          await page.waitForFunction(()=>document.activeElement?.textContent === "Recipient preview");
          assert(await send.isDisabled() && await draft.isDisabled(),"staged email actions require confirmation");
          await confirm.check();
          await confirm.scrollIntoViewIfNeeded();
          await screenshot("-preview");
          await draft.click();
          const mail = page.getByRole("link",{name:"Open email draft"});
          await mail.waitFor();
          await page.waitForFunction(()=>document.activeElement?.textContent === "Draft ready · not sent");
          const uri = new URL(await mail.getAttribute("href"));
          assert.equal(uri.pathname,"");
          assert.equal(uri.searchParams.get("bcc"),"avery@example.test");
          assert.equal(uri.searchParams.get("to"),null);
          assert.equal(uri.searchParams.get("cc"),null);
          assert.equal(uri.searchParams.get("subject"),sample);
          assert(uri.searchParams.get("body").endsWith("Current-season club update"));
          assert.equal(await send.count(),0,"portal send should not be offered while a mail handoff is open");
          await mail.evaluate(element=>element.scrollIntoView({block:"center"}));
          await mail.click({trial:true});
          await screenshot("-draft");
          assert(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1),"draft overflow");
          await page.getByRole("button",{name:"Cancel draft handoff"}).click();
          assert(await send.isDisabled());
          await confirm.check();
          await send.click();
          await history.getByRole("status").getByText("Demo send recorded. No emails delivered.").waitFor();
          await history.getByText(/1 simulated · No emails delivered/).first().waitFor();
          assert.equal(await subject.inputValue(),"");
          await history.getByText(sample,{exact:true}).first().scrollIntoViewIfNeeded();
          await screenshot("-history");
          await subject.fill("Long-form roster update");
          await message.fill("Long practice update. ".repeat(25));
          await preview.click();
          await page.getByText(/won’t fit safely/).waitFor();
          assert.equal(await draft.count(),0);
          assert(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1),"long preview overflow");
        }
        if (url === "/admin/store/products/new") {
          const footer = page.locator(".staff-wizard-footer");
          const submit = footer.getByRole("button",{name:"Save product"});
          if (width < 640) {
            const nav = await page.getByRole("navigation",{name:"Merchandise workspace"}).boundingBox();
            const bounds = await submit.boundingBox();
            assert(nav && bounds && bounds.y+bounds.height <= nav.y+1,"Product save button overlaps bottom navigation");
          }
          if (width < 900) await page.getByLabel(/Setup step/).selectOption("4");
          else await page.getByRole("navigation",{name:"Product setup progress"}).getByRole("button",{name:/Preview/}).click();
          await page.getByRole("heading",{name:"Review product"}).waitFor();
          await screenshot("-preview");
        }
        if (url === "/admin/boosters") {
          await page.getByRole("link",{name:"Back to club roster"}).waitFor();
          await page.getByText("Demo send recorded",{exact:true}).waitFor();
          await context.addCookies([{name:"el1te_admin_session",value:"local-visual-booster",url:base}]);
          await page.reload();
          assert.equal(await page.getByRole("link",{name:"Back to club roster"}).count(),0);
          await page.getByText("Recipient preview",{exact:true}).waitFor();
          await page.getByRole("heading",{name:"[El1te Boosters] Spring volunteer check-in",exact:true}).waitFor();
          assert.equal(await page.getByRole("button",{name:"Prepare email draft"}).count(),0);
          await screenshot("-preview");
          await page.getByRole("button",{name:"New announcement"}).click();
          await page.getByRole("heading",{name:"Draft an announcement"}).waitFor();
          await screenshot("-author");
          await page.getByRole("link",{name:"Roster",exact:true}).click();
          await page.getByText("avery@example.test",{exact:true}).waitFor();
          await screenshot("-roster");
        }
        rows.push({mode,url,h,width,height});
      } catch(error) {failures.push({mode,url,error:String(error).split("\n")[0]}); console.error("FAIL",JSON.stringify(failures.at(-1))); }
      finally { if(!appPage) await page.close(); }
    }
    if (!process.argv[3]) {
      const page = appPage ?? await context.newPage();
      await context.addCookies([{name:"el1te_admin_session",value:"local-visual-fixture",url:base}]);
      await page.goto("/admin/contact-submissions?status=New");
      await page.getByRole("link",{name:"View submission from Avery Example"}).click();
      await page.getByRole("link",{name:"Back to contact submissions",exact:true}).first().click();
      await page.waitForURL("**/contact-submissions?status=New");
    }
    await context.close(); console.log(mode, "complete", rows.length, "checks passed so far");
  }
} finally {
  await Promise.all([browser?.close(),desktop?.close()]);
  await writeFile(path.join(output,"results.json"),JSON.stringify({rows,failures},null,2));
}
assert.equal(failures.length,0,"See results.json for failed routes");
