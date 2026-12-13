// Loopback-only API fixture for layout QA. Email operations are simulated in memory.
import { createServer } from "node:http";

const at = "2026-12-06T16:00:00Z";
const common = { id: "example", name: "Avery Example", firstName: "Avery", lastName: "Example", title: "Winter season",
  displayName: "Demo Staff", email: "avery@example.test", status: "Active", isActive: true, isPublished: true,
  createdAtUtc: at, updatedAtUtc: at, startDateTimeUtc: at, eventType: "Practice", locationName: "Indoor track",
  question: "When does practice start?", slug: "winter-season", key: "team-intro", displayOrder: 1,
  role: "Coach", year: 2027, media: [], recipients: [], performances: [], variants: [], options: [], modifierGroups: [],
  visualizerLayers: [], images: [], items: [], notes: [], timeline: [], refunds: [], emails: [] };
const contact = { ...common, status: "New", inquiryType: "General", phone: "555-0100", message: "Where should our family meet for the first practice?" };
const order = { ...common, orderReference: "DEMO-0042", status: "NeedsReview", paymentStatus: "Paid", currency: "USD",
  subtotalMinor: 3000, taxMinor: 0, totalMinor: 3000, customerName: "Avery Example", customerEmail: "avery@example.test", customerPhone: "555-0100",
  items: [{ id: "tee", sku: "TEE-YM", productName: "Club training tee", variantName: "Youth medium", quantity: 1, unitPriceMinor: 3000, lineTotalMinor: 3000, configuration: [] }] };
const catalog = { ...common, name: "Club training tee", categoryName: "Team apparel", status: "Draft", currency: "USD",
  basePriceMinor: 3000, variantCount: 3, totalAvailable: 12, lowStockVariantCount: 0 };
const season = { year: 2027, title: "Demo season", revision: "example", isOpen: true, firstPracticeDate: "2027-02-07",
  openingDate: "2026-11-27", availability: { publicState: "Open", openingBlockedReason: null } };
const athlete = { id: "example", athleteFirstName: "Jordan", status: "FollowUp", revision: "example", kind: "Application",
  receiptReference: "EL-EXAMPLE", transfer: "NotNeeded", competitionReady: false, submittedAtUtc: at };
const returning = { ...athlete, id: "returning-example", athleteFirstName: "Morgan", kind: "Returning", status: "Enrolled", receiptReference: "EL-RETURNING" };
const rows = { "contact-submissions": contact, "orders": order, "products": catalog, "invitations": { ...common, status: "Pending" },
  "media": { ...common,title:"Club mark",publicUrl:"/brand/el1te-mark-black.png",altText:"Club mark",width:1000,height:1000,fileSizeBytes:30000 },
  "inventory": { ...common, productId: "tee", variantId: "youth-medium", productName: "Club training tee", variantName: "Youth medium", sku: "TEE-YM", onHandQuantity: 14, reservedQuantity: 2, availableQuantity: 12, isLowStock: false, isSoldOut: false },
  "activity": { ...common, action: "Updated", actorDisplayName: "Demo Staff", summary: "Updated the sample record." } };
const page = items => ({ items, totalCount: items.length, page: 1, pageSize: 20, totalPages: 1 });
const listNames = new Set(["users","announcements","events","coaches","contact-submissions","sponsors","gallery-albums","faqs","content-blocks","hall-of-fame-inductees","media","all-americans","products","orders","activity","invitations","inventory"]);
const emailPreviews = new Map();
const emailHistory = [];
createServer(async (req,res) => {
  const path = new URL(req.url, "http://127.0.0.1").pathname;
  const json = (status, value) => { res.writeHead(status, {"Content-Type":"application/json","Cache-Control":"no-store"}); res.end(JSON.stringify(value)); };
  const booster = req.headers.authorization === "Bearer local-visual-booster";
  const emailAdmin = req.headers.authorization === "Bearer local-visual-email-admin";
  if (!booster && !emailAdmin && req.headers.authorization !== "Bearer local-visual-fixture") return json(401,{});
  if (booster && !["/api/auth/me", "/api/admin/club/announcements", "/api/admin/club/booster-roster"].includes(path)) return json(403,{});
  const emailActions = ["/update-preview","/update-email-draft","/update-send"];
  const emailAction = emailActions.find(action => path === "/api/admin/registration" + action);
  if (req.method === "POST" && ((emailAdmin && emailAction) || ["/api/admin/registration/queue", "/api/admin/registration/detail"].includes(path))) {
    let raw = "";
    for await (const chunk of req) {
      raw += chunk;
      if (raw.length > 8192) return json(413,{});
    }
    let input;
    try { input = JSON.parse(raw); } catch { return json(400,{}); }
    if (emailAction === "/update-preview") {
      const id = String(emailPreviews.size + 1);
      const draft = {id, subject:input.subject, body:input.body+"\n\nEl1te Spr1nt Athlet1cs · Current-season club update", count:1, seasonYear:2027, canOpenDraft:input.body.length < 500};
      emailPreviews.set(id,draft);
      return json(200,draft);
    }
    if (emailAction) {
      const draft = emailPreviews.get(input.id);
      if (!draft) return json(404,{});
      if (emailAction === "/update-email-draft") return draft.canOpenDraft
        ? json(200,{mailto:"mailto:?bcc=avery%40example.test&subject="+encodeURIComponent(draft.subject)+"&body="+encodeURIComponent(draft.body.replaceAll("\n","\r\n"))})
        : json(409,{message:"Use the portal instead."});
      emailHistory.unshift({id:draft.id,subject:draft.subject,sentBy:"Demo Staff",queuedAtUtc:at,simulated:1,queued:0,accepted:0,needsReview:0,skipped:0});
      return json(200,{id:draft.id});
    }
    if (path.endsWith("/queue")) {
      const isReturning = input.kind === "Returning";
      return json(200,{items:[isReturning ? returning : athlete],count:1,page:1,totalPages:1,bucketCounts:{AllActive:1,New:0,FollowUp:isReturning?0:1,AwaitingFamily:0,Interested:0,NotInterested:0,Enrolled:isReturning?1:0,Closed:0,Duplicates:0}});
    }
    return json(200,{ ...(input.id === returning.id ? returning : athlete), athleteLastName:"Example",guardianName:contact.name,
      guardianEmail:contact.email,guardianPhone:contact.phone,history:[],seasonYear:2027 });
  }
  if (req.method !== "GET") return json(405,{message:"Read-only visual fixture"});
  if (path === "/api/auth/me") return json(200,{...common,role:booster ? "Booster" : emailAdmin ? "Admin" : "SuperAdmin",firstName:"Demo",displayName:booster ? "Demo Booster" : "Demo Staff"});
  if (path === "/api/admin/club/roster") return json(200,{year:2027,seasons:[season,{...season,year:2026,title:"Prior season"}],total:1,recipientCount:1,athletes:[
    {id:"example",athleteFirstName:"Jordan",athleteLastName:"Example",kind:"Application",reason:"Enrolled",receiptReference:"EL-EXAMPLE",primary:"Included",secondary:"Not recorded"}
  ]});
  if (path === "/api/admin/club/booster-roster" && booster) return json(200,{year:2027,total:1,athletes:[
    {id:"example",athleteFirstName:"Jordan",athleteLastName:"Example",primary:{name:"Avery Example",email:"avery@example.test",phone:"412-555-0100"},secondary:{name:null,email:null,phone:null}}
  ]});
  if (path === "/api/admin/club/announcements") return json(200,{year:2027,count:1,enabled:true,simulated:true,booster,announcements:[
    {id:"example",subject:"Spring volunteer check-in",body:"Please check the schedule before practice.",seasonYear:2027,
      recipientSubject:"[El1te Boosters] Spring volunteer check-in",recipientBody:"Please check the schedule before practice.\n\nEl1te Boosters",
      previewReady:booster,previewRecipientCount:1, queuedAtUtc:booster?null:at,sentBy:"Demo Booster",simulated:booster?0:1}
  ]});
  if (path === "/api/admin/registration/seasons") return json(200,{seasons:[season],counts:[],closeoutEligibleYears:[],canUseTools:true});
  if (path === "/api/admin/registration/tools") return json(200,{allowed:!emailAdmin,canManage:!emailAdmin,emailEnabled:emailAdmin,simulated:emailAdmin,exportEnabled:false,activeYear:2027});
  if (path === "/api/admin/registration/updates" && emailAdmin) return json(200,emailHistory);
  if (path === "/api/admin/registration/tools-team") return json(200,[{id:"example",name:"Demo Staff",enabled:true}]);
  if (path === "/api/admin/registration/dashboard") return json(200,{year:2027,intake:"Open",needsFollowUp:1,applications:3,returning:1,enrolled:2});
  if (path === "/api/admin/site-settings") return json(200,{clubName:"El1te Spr1nt Athlet1cs"});
  if (path === "/api/admin/store/categories") return json(200,[{...common,name:"Team apparel",productCount:1}]);
  if (path === "/api/admin/store/dashboard") return json(200,{publishedProducts:3,draftProducts:1,activeVariants:6,totalOnHand:14,lowStockVariants:1,soldOutVariants:0});
  if (path === "/api/admin/store/operations-dashboard") return json(200,{cancellationHold:0,needsReview:1,inProduction:0,readyForHandoff:0,emailFailures:0,refundFailures:0});
  if (path === "/api/admin/historical-photos") return json(200,{...page([]), collections:[]});
  const parts = path.split("/"); const key = parts.at(-1);
  if (path.startsWith("/api/admin/") && listNames.has(key)) return json(200,page([rows[key] ?? common]));
  if (key === "example" && listNames.has(parts.at(-2))) return json(200,rows[parts.at(-2)] ?? common);
  return json(404,{});
}).listen(5136,"127.0.0.1",()=>console.log("Fictional Admin API ready on loopback port 5136 (simulations only)"));
